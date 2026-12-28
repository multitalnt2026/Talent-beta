-- 0020 (28.12.2026): sign-up, sign-in and data protection.
-- Additive: the live site keeps working. 0021 closes the old paths once the new site is live.
--   1. Server-side attempt limits (invite codes), with an admin view and release.
--   2. The invite code is checked only for a signed-in user (after phone + password), at most 5 wrong codes an hour,
--      and the answer never says that a code belongs to an admin.
--   3. Forgot password (manual path): no shared cap that lets one person block everyone.
--      The new password is set by a server function through the official Supabase Auth API (reset_claim below).
--   4. Account deletion: requests the admin site can follow, the database part of the deletion,
--      and the checks before it (open deal, last admin). Files and the sign-in account are removed by the server function.

-- ───────────── 1. Attempt limits ─────────────
create table if not exists public.rate_hits (
  id      bigserial primary key,
  kind    text not null,                  -- 'invite'
  key     text not null,                  -- a user id, or a hash: never a phone number or a code
  user_id uuid,
  at      timestamptz not null default now()
);
create index if not exists rate_hits_kind_key_at on public.rate_hits(kind, key, at);
alter table public.rate_hits enable row level security;   -- no policies: only the functions below
revoke all on public.rate_hits from public, anon, authenticated;

-- seconds to wait before the next try (0 = go ahead)
create or replace function public.rate_wait(p_kind text, p_key text, p_max int, p_window interval) returns int
language sql stable security definer set search_path = public as $$
  select case when count(*) >= p_max
              then greatest(1, ceil(extract(epoch from min(at) + p_window - now()))::int) else 0 end
    from (select at from rate_hits where kind = p_kind and key = p_key and at > now() - p_window
           order by at desc limit p_max) x;
$$;
create or replace function public.rate_hit(p_kind text, p_key text, p_user uuid) returns void
language sql security definer set search_path = public as $$
  insert into rate_hits(kind, key, user_id) values (p_kind, p_key, p_user);
  delete from rate_hits where at < now() - interval '7 days';
$$;
revoke execute on function public.rate_wait(text, text, int, interval) from public, anon, authenticated;
revoke execute on function public.rate_hit(text, text, uuid) from public, anon, authenticated;

-- admins: who is blocked now, or tried unusually often in the last 24 hours
create or replace function public.admin_rate_limits()
returns table(kind text, key text, user_id uuid, display_name text, tries_24h int, wait_seconds int, last_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  return query
    select h.kind, h.key, max(h.user_id::text)::uuid, max(p.display_name), count(*)::int,
           public.rate_wait(h.kind, h.key, 5, interval '1 hour'), max(h.at)
      from rate_hits h left join profiles p on p.id = h.user_id
     where h.at > now() - interval '1 day'
     group by h.kind, h.key
    having count(*) >= 3
     order by max(h.at) desc;
end $$;
create or replace function public.admin_rate_release(p_kind text, p_key text, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  if length(trim(coalesce(p_note, ''))) < 3 then raise exception 'note needed'; end if;
  select max(user_id::text)::uuid into u from rate_hits where kind = p_kind and key = p_key;
  delete from rate_hits where kind = p_kind and key = p_key;
  perform public.admin_log('rate_released', 'user', u, p_kind || ': ' || trim(p_note));
end $$;
revoke execute on function public.admin_rate_limits() from public, anon;
revoke execute on function public.admin_rate_release(text, text, text) from public, anon;
grant execute on function public.admin_rate_limits() to authenticated;
grant execute on function public.admin_rate_release(text, text, text) to authenticated;

-- ───────────── 2. Invite codes: only after sign-up, limited ─────────────
-- {ok: true, role: 'talent'|'scout'} or {ok: false, wait: seconds}. An admin code answers 'talent'.
-- It returns instead of raising, so a wrong try is counted.
create or replace function public.check_invite_code(p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); w int; i invites;
begin
  if u is null then raise exception 'not signed in'; end if;
  w := public.rate_wait('invite', u::text, 5, interval '1 hour');
  if w > 0 then return jsonb_build_object('ok', false, 'wait', w); end if;
  select * into i from invites where code = upper(trim(coalesce(p_code, '')))
     and uses < max_uses and (expires_at is null or expires_at > now());
  if i.code is null then
    perform public.rate_hit('invite', u::text, u);
    return jsonb_build_object('ok', false, 'wait', public.rate_wait('invite', u::text, 5, interval '1 hour'));
  end if;
  return jsonb_build_object('ok', true, 'role', case when i.admin then 'talent' else i.role end);
end $$;
revoke execute on function public.check_invite_code(text) from public, anon;
grant execute on function public.check_invite_code(text) to authenticated;

-- same limit inside the sign-up itself. A wrong code returns null (and is counted) instead of raising.
create or replace function public.register_talent(p_code text, p_name text, p_settlement text, p_marketing boolean,
                                                  p_employees int, p_declared boolean, p_birth_date date)
returns text language plpgsql security definer set search_path = public as $$
declare r text; a int; i invites; u uuid := auth.uid();
begin
  if u is null then raise exception 'not signed in'; end if;
  if exists (select 1 from profiles where id = u) then
    return (select role from profiles where id = u);
  end if;
  if public.rate_wait('invite', u::text, 5, interval '1 hour') > 0 then raise exception 'too many attempts'; end if;
  select * into i from invites where code = upper(trim(coalesce(p_code, '')))
     and uses < max_uses and (expires_at is null or expires_at > now());
  if i.code is null then perform public.rate_hit('invite', u::text, u); return null; end if;
  a := public.check_birth(p_birth_date);
  if i.admin and a < 18 then raise exception 'admins must be 18'; end if;
  if i.role = 'talent' and not i.admin then
    if p_employees is null or p_employees > 2 or p_employees < 0 then raise exception 'private only'; end if;
    if not coalesce(p_declared, false) then raise exception 'declaration needed'; end if;
  end if;
  r := public.redeem_invite(p_code, p_name, p_settlement, p_marketing);
  insert into user_birthdates(user_id, birth_date) values (u, p_birth_date) on conflict (user_id) do nothing;
  perform set_config('talent.signup', '1', true);
  update profiles set terms_at = coalesce(terms_at, now()) where id = u;
  if r = 'talent' then
    update talents set employees = p_employees, declared_at = coalesce(declared_at, now()) where id = u;
  end if;
  perform set_config('talent.signup', '', true);
  return r;
end $$;
revoke execute on function public.register_talent(text, text, text, boolean, int, boolean, date) from public, anon;
grant execute on function public.register_talent(text, text, text, boolean, int, boolean, date) to authenticated;

-- ───────────── 3. Forgot password, manual path ─────────────
-- No shared cap any more (one person could fill it and block everyone). Per phone: 3 requests a day.
create or replace function public.request_password_reset(p_phone text, p_token text) returns uuid
language plpgsql security definer set search_path = public as $$
declare d text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'); r uuid;
begin
  if d ~ '^05\d{8}$' then d := '972' || substr(d, 2); end if;
  if d !~ '^9725\d{8}$' then raise exception 'bad phone'; end if;
  if length(coalesce(p_token, '')) < 32 then raise exception 'bad token'; end if;
  if (select count(*) from password_resets where phone = d and created_at > now() - interval '1 day') >= 3
  then raise exception 'too many requests'; end if;
  insert into password_resets(phone, user_id, token_hash)
  values (d, (select id from auth.users where phone = d and deleted_at is null limit 1), public.reset_hash(p_token))
  returning id into r;
  return r;
end $$;

-- the server function (service role) claims an approved request, then sets the password through the Auth API.
-- Marks it used, cancels the user's other open requests, and says who it is for.
create or replace function public.reset_claim(p_id uuid, p_token text)
returns table(user_id uuid, phone text) language plpgsql security definer set search_path = public as $$
declare r password_resets;
begin
  select * into r from password_resets where id = p_id and token_hash = public.reset_hash(coalesce(p_token, '')) for update;
  if r.id is null or r.status <> 'approved' or r.user_id is null or r.decided_at < now() - interval '1 day'
  then raise exception 'reset not approved'; end if;
  update password_resets set status = 'used', used_at = now() where id = r.id;
  update password_resets set status = 'rejected', decided_at = now()
   where password_resets.user_id = r.user_id and status in ('pending','approved');
  return query select r.user_id, r.phone;
end $$;
-- sign a user out of every device (after a password reset or a deletion)
create or replace function public.revoke_user_sessions(p_user uuid) returns void
language sql security definer set search_path = public as $$
  delete from auth.refresh_tokens where user_id = p_user::text;
  delete from auth.sessions where user_id = p_user;
$$;
revoke execute on function public.reset_claim(uuid, text) from public, anon, authenticated;
revoke execute on function public.revoke_user_sessions(uuid) from public, anon, authenticated;
grant execute on function public.reset_claim(uuid, text) to service_role;
grant execute on function public.revoke_user_sessions(uuid) to service_role;

-- ───────────── 4. Account deletion ─────────────
create table if not exists public.deletion_requests (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null,
  source      text not null check (source in ('app', 'support')),
  status      text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed', 'blocked')),
  reason      text,                        -- why it failed or is blocked (a code, never personal data)
  chat_paths  text[] not null default '{}',-- chat photos still to remove from storage (kept for a retry)
  requested_by uuid,
  note        text,
  tries       int not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  done_at     timestamptz
);
create index if not exists deletion_requests_user on public.deletion_requests(user_id, created_at);
alter table public.deletion_requests enable row level security;
revoke all on public.deletion_requests from public, anon, authenticated;

-- why this account cannot be deleted now (null = it can)
create or replace function public.deletion_block(p_user uuid) returns text
language sql stable security definer set search_path = public as $$
  select case
    when exists (select 1 from deals d where (d.scout_id = p_user or d.talent_id = p_user)
                   and d.cancelled_at is null and d.scout_received_at is null) then 'open deal'
    when exists (select 1 from profiles where id = p_user and is_admin and not is_demo and deleted_at is null)
     and (select count(*) from profiles where is_admin and not is_demo and deleted_at is null) <= 1 then 'last admin'
  end;
$$;
grant execute on function public.deletion_block(uuid) to service_role;
revoke execute on function public.deletion_block(uuid) from public, anon, authenticated;

-- the app asks before showing the delete button: may I delete my account?
create or replace function public.my_deletion_block() returns text
language sql stable security definer set search_path = public as $$ select public.deletion_block(auth.uid()) $$;
revoke execute on function public.my_deletion_block() from public, anon;
grant execute on function public.my_deletion_block() to authenticated;


-- the deletion (service role only) may suspend the deleted talent; everyone else still needs an admin
create or replace function public.guard_talent_status() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (new.status is distinct from old.status
      or new.approved_at is distinct from old.approved_at
      or new.approved_by is distinct from old.approved_by)
     and not public.is_admin()
     and not (coalesce(current_setting('talent.purge', true), '') = '1' and new.status = 'suspended') then
    raise exception 'only admins change talent status';
  end if;
  return new;
end $$;
revoke execute on function public.guard_talent_status() from public, anon, authenticated;

-- the database part. Deletes or anonymises each kind of data (table approved 28.12.2026) and returns
-- the chat photo paths the server function must remove from storage. Run by the server function only.
create or replace function public.account_purge(p_user uuid) returns text[]
language plpgsql security definer set search_path = public as $$
declare paths text[];
begin
  select coalesce(array_agg(media_path), '{}') into paths from messages where sender_id = p_user and media_path is not null;
  perform set_config('talent.signup', '1', true);   -- the profile guards accept this one change
  perform set_config('talent.purge', '1', true);
  -- profile: an empty card in other people's chats, deals and reviews
  update profiles set display_name = 'משתמש/ת שנמחק/ה', avatar_url = null, bio = null, settlement = null,
         marketing_consent = false, deleted_at = coalesce(deleted_at, now()) where id = p_user;
  update talents set status = 'suspended', headline = null, availability = null, lat = null, lng = null,
         share_exact = false, media = '[]'::jsonb, price_note = null where id = p_user;
  perform set_config('talent.signup', '', true);
  perform set_config('talent.purge', '', true);
  delete from scout_details      where id = p_user;
  delete from user_birthdates    where user_id = p_user;
  delete from parent_approvals   where user_id = p_user;
  delete from talent_payment     where talent_id = p_user;
  delete from offer_payment op using offers o, conversations c
   where op.offer_id = o.id and o.conversation_id = c.id and c.talent_id = p_user;
  delete from token_ledger       where user_id = p_user;
  delete from talent_features    where talent_id = p_user;
  delete from push_subscriptions where user_id = p_user;
  delete from talent_views       where viewer_id = p_user or talent_id = p_user;
  delete from likes              where scout_id = p_user or talent_id = p_user;
  delete from saves              where scout_id = p_user or talent_id = p_user;
  delete from post_likes         where user_id = p_user;
  delete from comment_likes      where user_id = p_user;
  delete from post_comments      where user_id = p_user;
  delete from media_posts        where talent_id = p_user;
  update catalog_items set active = false, photos = '{}', description = null where talent_id = p_user;
  delete from invite_redemptions where user_id = p_user;
  delete from password_resets    where user_id = p_user;
  -- chat photos the user sent: the message stays, the photo goes
  update messages set kind = 'text', body = '(התמונה נמחקה)', media_path = null
   where sender_id = p_user and media_path is not null;
  return paths;
end $$;
revoke execute on function public.account_purge(uuid) from public, anon, authenticated;
grant execute on function public.account_purge(uuid) to service_role;

-- admins: deletion requests and their state
create or replace function public.admin_deletions()
returns table(id uuid, user_id uuid, display_name text, source text, status text, reason text, tries int,
              created_at timestamptz, updated_at timestamptz, done_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  return query select r.id, r.user_id, p.display_name, r.source, r.status, r.reason, r.tries, r.created_at, r.updated_at, r.done_at
    from deletion_requests r left join profiles p on p.id = r.user_id
   order by (r.status in ('failed','blocked','queued','running')) desc, r.created_at desc limit 200;
end $$;
revoke execute on function public.admin_deletions() from public, anon;
grant execute on function public.admin_deletions() to authenticated;

-- ───────────── 5. Admin log labels used by the server functions ─────────────
-- (admin_log itself is unchanged; the server functions write with the acting admin's id)
create or replace function public.admin_log_as(p_admin uuid, p_action text, p_type text, p_id uuid, p_note text)
returns void language sql security definer set search_path = public as $$
  insert into admin_actions(admin_id, action, target_type, target_id, note) values (p_admin, p_action, p_type, p_id, p_note);
$$;
revoke execute on function public.admin_log_as(uuid, text, text, uuid, text) from public, anon, authenticated;
grant execute on function public.admin_log_as(uuid, text, text, uuid, text) to service_role;

-- is this caller a verified admin? (the server function passes the caller's own token)
grant execute on function public.is_admin() to service_role;

-- ───────────── 6. Fields a user may not change on their own row ─────────────
-- Found by the permission tests: a deleted account, with a sign-in token from before the deletion (valid up to an hour),
-- could clear deleted_at and bring its profile back. Users now update only the fields the app edits,
-- and a deleted account can't update anything.
revoke insert, update on public.profiles from anon, authenticated;
grant update (display_name, settlement, avatar_url, bio, shabbat_keeper, marketing_consent) on public.profiles to authenticated;
revoke insert, update on public.talents from anon, authenticated;
grant update (category_id, headline, work_mode, travel_km, availability, media, frequency, start_price_nis,
              price_note, cancel_policy, lat, lng, share_exact) on public.talents to authenticated;

create or replace function public.can_edit_self() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and deleted_at is null);
$$;
revoke execute on function public.can_edit_self() from public, anon;
grant execute on function public.can_edit_self() to authenticated;

drop policy if exists "profiles self" on public.profiles;
create policy "profiles self" on public.profiles for update
  using ((id = auth.uid() and deleted_at is null) or public.is_admin())
  with check ((id = auth.uid() and deleted_at is null) or public.is_admin());
drop policy if exists "talents self" on public.talents;
create policy "talents self" on public.talents for update
  using ((id = auth.uid() and public.can_edit_self()) or public.is_admin())
  with check ((id = auth.uid() and public.can_edit_self()) or public.is_admin());

-- deleted_at changes only through the deletion (or an admin)
create or replace function public.guard_profile_role() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (new.is_admin is distinct from old.is_admin or new.is_demo is distinct from old.is_demo
      or new.access is distinct from old.access or new.access_at is distinct from old.access_at
      or new.terms_at is distinct from old.terms_at or new.deleted_at is distinct from old.deleted_at)
     and not public.is_admin() and coalesce(current_setting('talent.signup', true), '') <> '1' then
    raise exception 'role is fixed';
  end if;
  if new.role is distinct from old.role
     and not (public.is_admin() or (new.id = auth.uid() and public.is_admin_flag())) then
    raise exception 'role is fixed';
  end if;
  return new;
end $$;
revoke execute on function public.guard_profile_role() from public, anon, authenticated;

-- ───────────── 7. Admins never reset a password automatically ─────────────
-- A recovery e-mail to an admin carries a code that never works: the code is cleared as soon as Auth writes it.
-- (The answer to the person asking stays the same as for anyone, so nothing tells which address is an admin's.)
-- Admins reset only through the manual path, approved by another admin.
create or replace function public.guard_admin_recovery() returns trigger
language plpgsql security definer set search_path = public, auth as $$
begin
  if coalesce(new.recovery_token, '') <> '' and new.recovery_token is distinct from old.recovery_token
     and exists (select 1 from public.profiles p where p.id = new.id and p.is_admin) then
    new.recovery_token := '';
  end if;
  return new;
end $$;
revoke execute on function public.guard_admin_recovery() from public, anon, authenticated;
drop trigger if exists guard_admin_recovery on auth.users;
create trigger guard_admin_recovery before update of recovery_token on auth.users
  for each row execute function public.guard_admin_recovery();
-- GoTrue also keeps one-time tokens in auth.one_time_tokens (recovery_token rows): remove an admin's at once
create or replace function public.guard_admin_recovery_ott() returns trigger
language plpgsql security definer set search_path = public, auth as $$
begin
  if new.token_type::text = 'recovery_token' and exists (select 1 from public.profiles p where p.id = new.user_id and p.is_admin) then
    return null;
  end if;
  return new;
end $$;
revoke execute on function public.guard_admin_recovery_ott() from public, anon, authenticated;
drop trigger if exists guard_admin_recovery_ott on auth.one_time_tokens;
create trigger guard_admin_recovery_ott before insert on auth.one_time_tokens
  for each row execute function public.guard_admin_recovery_ott();

-- ───────────── 8. A deleted account can't upload files ─────────────
-- (its sign-in token may stay valid up to an hour after the deletion)
drop policy if exists "media own insert" on storage.objects;
create policy "media own insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text and public.can_edit_self());
drop policy if exists "media own update" on storage.objects;
create policy "media own update" on storage.objects for update to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text and public.can_edit_self());
drop policy if exists "chat photos add" on storage.objects;
create policy "chat photos add" on storage.objects for insert to authenticated
  with check (bucket_id = 'chat' and public.chat_folder_ok(name) and public.can_edit_self());

-- ───────────── 9. Fewer permissions that nobody needs ─────────────
-- Guests never write: every write needs a signed-in user (RLS already refused them; now the permission is gone too).
-- The views are read-only for everyone.
do $$ declare r record; begin
  for r in select c.relname, c.relkind from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relkind in ('r', 'v', 'm', 'p') loop
    execute format('revoke insert, update, delete, truncate, references, trigger on public.%I from anon', r.relname);
    if r.relkind in ('v', 'm') then
      execute format('revoke insert, update, delete, truncate, references, trigger on public.%I from authenticated', r.relname);
    end if;
  end loop;
end $$;
-- new tables don't hand guests write permissions by default
alter default privileges for role postgres in schema public revoke insert, update, delete, truncate, references, trigger on tables from anon;
