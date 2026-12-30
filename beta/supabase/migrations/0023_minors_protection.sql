-- 0023 (31.12.2026): users aged 16–18. Owner's decisions of 30.12.2026:
--   * a talent under 18 needs a parent approval by e-mail (the parent confirms through a link); no admin-recorded approval
--   * without an active approval a minor talent can't publish, send an offer, close a deal or save payment details,
--     and the profile is hidden. Checked by the server on every action, not only on approval.
--   * a parent (link in the e-mail) or an admin (with a reason) can revoke. Revoking cancels open unpaid deals
--     and sends paid ones to the admins as an urgent report.
--   * a talent needs a birth date before an admin can approve; existing users without one stay as they are
--   * a switch (off by default) that closes sign-up for 16–17 until a lawyer approves; min_age stays 16
--   * nobody sees another user's age or age range, only a verified admin
--   * a minor's phone is never shown: no Bit phone for minor talents (payment link or cash)
--   * minor scouts: no extra limits (owner's decision); every category and meeting mode stays open
--   * reports that involve a minor are urgent in the admin site
-- Rollback: supabase/rollback/0023_rollback.sql

-- ───────────── 1. Settings: the 16–17 sign-up switch ─────────────
create table if not exists public.app_settings (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.app_settings enable row level security;
revoke all on public.app_settings from public, anon, authenticated;
insert into public.app_settings(key, value) values ('minors_signup_open', 'true') on conflict (key) do nothing;

create or replace function public.minors_signup_open() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select (value #>> '{}')::boolean from app_settings where key = 'minors_signup_open'), true);
$$;
revoke execute on function public.minors_signup_open() from public, anon, authenticated;

-- same as 0018, plus the switch
create or replace function public.check_birth(p_birth date) returns int
language plpgsql stable set search_path = public as $$
declare a int;
begin
  if p_birth is null or p_birth < date '1900-01-01' or p_birth > public.il_today() then
    raise exception 'bad birth date';
  end if;
  a := public.age_on(p_birth);
  if a > 120 then raise exception 'bad birth date'; end if;
  if a < public.min_age() then raise exception 'under 16'; end if;
  if a < 18 and not public.minors_signup_open() then raise exception 'minors closed'; end if;
  return a;
end $$;
revoke execute on function public.check_birth(date) from public, anon, authenticated;

-- an admin (two-step sign-in) turns the switch on or off; logged
create or replace function public.admin_set_minors_signup(p_open boolean, p_note text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  if length(trim(coalesce(p_note, ''))) < 3 then raise exception 'note needed'; end if;
  insert into app_settings(key, value, updated_at) values ('minors_signup_open', to_jsonb(p_open), now())
  on conflict (key) do update set value = excluded.value, updated_at = now();
  perform public.admin_log(case when p_open then 'minors_open' else 'minors_closed' end, 'setting', null, trim(p_note));
end $$;
create or replace function public.admin_minors_signup() returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  return public.minors_signup_open();
end $$;
revoke execute on function public.admin_minors_signup() from public, anon;
grant execute on function public.admin_minors_signup() to authenticated;
revoke execute on function public.admin_set_minors_signup(boolean, text) from public, anon;
grant execute on function public.admin_set_minors_signup(boolean, text) to authenticated;

-- ───────────── 2. Parent approval: by e-mail, revocable ─────────────
alter table public.parent_approvals alter column approved_by drop not null;
alter table public.parent_approvals alter column note drop not null;
alter table public.parent_approvals drop constraint if exists parent_approvals_note_check;
alter table public.parent_approvals add column if not exists method        text not null default 'admin';
alter table public.parent_approvals add column if not exists parent_name   text;
alter table public.parent_approvals add column if not exists parent_email  text;
alter table public.parent_approvals add column if not exists text_version  text;
alter table public.parent_approvals add column if not exists revoked_at    timestamptz;
alter table public.parent_approvals add column if not exists revoked_by    text;   -- 'parent' | 'admin'
alter table public.parent_approvals add column if not exists revoke_reason text;
alter table public.parent_approvals drop constraint if exists parent_approvals_method_check;
alter table public.parent_approvals add constraint parent_approvals_method_check check (method in ('admin', 'email'));
alter table public.parent_approvals drop constraint if exists parent_approvals_revoked_by_check;
alter table public.parent_approvals add constraint parent_approvals_revoked_by_check check (revoked_by is null or revoked_by in ('parent', 'admin'));

-- The e-mail link. Only a hash of the token is kept; the token itself is only in the parent's e-mail.
create table if not exists public.parent_consent_requests (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users(id) on delete cascade,
  parent_email text not null,
  token_hash   text not null unique,
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null default now() + interval '7 days',
  confirmed_at timestamptz
);
create index if not exists parent_consent_requests_user on public.parent_consent_requests(user_id, created_at desc);
alter table public.parent_consent_requests enable row level security;
revoke all on public.parent_consent_requests from public, anon, authenticated;

-- an active (not revoked) approval
create or replace function public.parent_ok(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from parent_approvals where user_id = p_user and revoked_at is null);
$$;
revoke execute on function public.parent_ok(uuid) from public, anon, authenticated;

-- a minor without an active approval: may browse and chat, nothing that publishes or deals
create or replace function public.minor_blocked(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_minor(p_user) and not public.parent_ok(p_user);
$$;
revoke execute on function public.minor_blocked(uuid) from public, anon, authenticated;
-- the caller only (used by the write rules; tells nothing about anyone else)
create or replace function public.me_minor_blocked() returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and public.minor_blocked(auth.uid());
$$;
revoke execute on function public.me_minor_blocked() from public, anon;
grant execute on function public.me_minor_blocked() to authenticated;

-- the admin-recorded approval is closed (owner: e-mail only)
revoke execute on function public.admin_parent_ok(uuid, text) from public, anon, authenticated;

-- Approval needs a birth date, and for a minor an active parent approval (every path, not only the admin button)
create or replace function public.guard_minor_approval() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'approved' and old.status is distinct from 'approved' then
    if not exists (select 1 from user_birthdates where user_id = new.id) then raise exception 'birth date needed'; end if;
    if public.minor_blocked(new.id) then raise exception 'parent approval needed'; end if;
  end if;
  return new;
end $$;
revoke execute on function public.guard_minor_approval() from public, anon, authenticated;

-- A user who has no birth date yet (accounts from before 0018) adds it once; it can't be changed after
create or replace function public.set_my_birth_date(p_birth date) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if exists (select 1 from user_birthdates where user_id = auth.uid()) then raise exception 'birth date fixed'; end if;
  perform public.check_birth(p_birth);
  insert into user_birthdates(user_id, birth_date) values (auth.uid(), p_birth);
end $$;
revoke execute on function public.set_my_birth_date(date) from public, anon;
grant execute on function public.set_my_birth_date(date) to authenticated;

-- What the talent sees about their own approval (the parent's address shown masked)
create or replace function public.my_parent_status() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare pa parent_approvals; r parent_consent_requests; u uuid := auth.uid();
begin
  if u is null then raise exception 'not signed in'; end if;
  select * into pa from parent_approvals where user_id = u;
  select * into r from parent_consent_requests where user_id = u order by created_at desc limit 1;
  return jsonb_build_object(
    'has_birth', exists (select 1 from user_birthdates where user_id = u),
    'minor', public.is_minor(u),
    'state', case when pa.user_id is not null and pa.revoked_at is null then 'approved'
                  when pa.revoked_at is not null and (r.id is null or r.created_at < pa.revoked_at) then 'revoked'
                  when r.id is not null and r.confirmed_at is null and r.expires_at > now() then 'sent'
                  when r.id is not null and r.confirmed_at is null then 'expired'
                  else 'missing' end,
    'sent_to', case when r.id is null then null
                    else left(split_part(r.parent_email, '@', 1), 2) || '•••@' || split_part(r.parent_email, '@', 2) end,
    'sent_at', r.created_at,
    'approved_at', case when pa.revoked_at is null then pa.at end);
end $$;
revoke execute on function public.my_parent_status() from public, anon;
grant execute on function public.my_parent_status() to authenticated;

-- Called only by the parent-consent server function (it sends the e-mail). Returns the token once.
create or replace function public.parent_consent_create(p_user uuid, p_email text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare tok text; e text := lower(trim(coalesce(p_email, ''))); n int; first text; rid uuid;
begin
  if not public.is_minor(p_user) then raise exception 'not a minor'; end if;
  if not exists (select 1 from talents where id = p_user) then raise exception 'talents only'; end if;
  if public.parent_ok(p_user) then raise exception 'already approved'; end if;
  if e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(e) > 254 then raise exception 'bad email'; end if;
  if e = lower(coalesce((select email from auth.users where id = p_user), '')) then raise exception 'own email'; end if;
  select count(*) into n from parent_consent_requests where user_id = p_user and created_at > now() - interval '1 day';
  if n >= 3 then raise exception 'too many'; end if;
  tok := encode(gen_random_bytes(32), 'hex');
  insert into parent_consent_requests(user_id, parent_email, token_hash) values (p_user, e, encode(digest(tok, 'sha256'), 'hex'))
  returning id into rid;
  select split_part(display_name, ' ', 1) into first from profiles where id = p_user;
  return jsonb_build_object('id', rid, 'token', tok, 'email', e, 'child', coalesce(first, ''));
end $$;
revoke execute on function public.parent_consent_create(uuid, text) from public, anon, authenticated;
grant execute on function public.parent_consent_create(uuid, text) to service_role;

-- The parent's page (no sign-in: the link is the proof that they read the e-mail)
create or replace function public.parent_consent_info(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public, extensions as $$
declare r parent_consent_requests; pa parent_approvals;
begin
  select * into r from parent_consent_requests where token_hash = encode(digest(coalesce(p_token, ''), 'sha256'), 'hex');
  if r.id is null then return jsonb_build_object('state', 'invalid'); end if;
  select * into pa from parent_approvals where user_id = r.user_id;
  return jsonb_build_object(
    'child', (select split_part(display_name, ' ', 1) from profiles where id = r.user_id and deleted_at is null),
    'state', case when r.confirmed_at is not null and pa.revoked_at is null and pa.user_id is not null then 'approved'
                  when r.confirmed_at is not null then 'revoked'
                  when pa.revoked_at is not null and pa.revoked_at > r.created_at then 'revoked'
                  when r.expires_at < now() then 'expired'
                  when not public.is_minor(r.user_id) then 'adult'
                  else 'open' end);
end $$;
revoke execute on function public.parent_consent_info(text) from public;
grant execute on function public.parent_consent_info(text) to anon, authenticated;

create or replace function public.parent_consent_confirm(p_token text, p_name text, p_agree boolean, p_version text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare r parent_consent_requests;
begin
  select * into r from parent_consent_requests
   where token_hash = encode(digest(coalesce(p_token, ''), 'sha256'), 'hex') for update;
  if r.id is null then raise exception 'invalid link'; end if;
  if r.confirmed_at is not null then raise exception 'link used'; end if;
  if r.expires_at < now() then raise exception 'link expired'; end if;
  if not coalesce(p_agree, false) then raise exception 'agree needed'; end if;
  if length(trim(coalesce(p_name, ''))) not between 2 and 80 then raise exception 'name needed'; end if;
  if coalesce(p_version, '') !~ '^[a-z0-9.-]{1,20}$' then raise exception 'bad version'; end if;
  if not exists (select 1 from profiles where id = r.user_id and deleted_at is null) then raise exception 'invalid link'; end if;
  update parent_consent_requests set confirmed_at = now() where id = r.id;
  insert into parent_approvals(user_id, approved_by, note, method, parent_name, parent_email, text_version, at,
                               revoked_at, revoked_by, revoke_reason)
       values (r.user_id, null, null, 'email', trim(p_name), r.parent_email, p_version, now(), null, null, null)
  on conflict (user_id) do update set approved_by = null, note = null, method = 'email', parent_name = excluded.parent_name,
       parent_email = excluded.parent_email, text_version = excluded.text_version, at = now(),
       revoked_at = null, revoked_by = null, revoke_reason = null;
end $$;
revoke execute on function public.parent_consent_confirm(text, text, boolean, text) from public;
grant execute on function public.parent_consent_confirm(text, text, boolean, text) to anon, authenticated;

-- What revoking does (parent or admin): open unpaid deals are cancelled, open offers closed,
-- paid open deals go to the admins as an urgent report. The profile hides by itself (talent_listed).
create or replace function public.parent_revoke_effects(p_user uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare d record;
begin
  for d in select dl.id, dl.number, dl.scout_paid_at, dl.talent_paid_at, o.conversation_id
             from deals dl join offers o on o.id = dl.offer_id
            where dl.talent_id = p_user and dl.cancelled_at is null
              and dl.talent_done_at is null and dl.scout_received_at is null loop
    if d.scout_paid_at is null and d.talent_paid_at is null then
      update deals set cancelled_at = now(), cancelled_by = 'system', refund_nis = 0 where id = d.id;
      insert into messages(conversation_id, kind, body) values (d.conversation_id, 'system',
        '❌ עסקה #' || d.number || ' בוטלה: הכישרון לא זמין כרגע. לא סומן תשלום, אין מה להחזיר.');
    else
      insert into reports(reporter_id, target_type, target_id, reason, details)
           values (p_user, 'conversation', d.conversation_id, 'אישור הורה בוטל',
                   'עסקה #' || d.number || ' סומנה כמשולמת ועדיין פתוחה. צריך לטפל בהחזר מול הצדדים.');
    end if;
  end loop;
  update offers o set status = 'cancelled' from conversations c
   where c.id = o.conversation_id and c.talent_id = p_user and o.status = 'sent';
end $$;
revoke execute on function public.parent_revoke_effects(uuid, text) from public, anon, authenticated;

create or replace function public.parent_consent_revoke(p_token text, p_reason text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare r parent_consent_requests;
begin
  select * into r from parent_consent_requests
   where token_hash = encode(digest(coalesce(p_token, ''), 'sha256'), 'hex');
  if r.id is null or r.confirmed_at is null then raise exception 'invalid link'; end if;
  update parent_approvals set revoked_at = now(), revoked_by = 'parent', revoke_reason = left(nullif(trim(coalesce(p_reason, '')), ''), 300)
   where user_id = r.user_id and revoked_at is null;
  if not found then raise exception 'not active'; end if;
  perform public.parent_revoke_effects(r.user_id, p_reason);
end $$;
revoke execute on function public.parent_consent_revoke(text, text) from public;
grant execute on function public.parent_consent_revoke(text, text) to anon, authenticated;

create or replace function public.admin_parent_revoke(p_user uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'note needed'; end if;
  update parent_approvals set revoked_at = now(), revoked_by = 'admin', revoke_reason = trim(p_reason)
   where user_id = p_user and revoked_at is null;
  if not found then raise exception 'not active'; end if;
  perform public.parent_revoke_effects(p_user, p_reason);
  perform public.admin_log('parent_revoked', 'user', p_user, trim(p_reason));
end $$;
revoke execute on function public.admin_parent_revoke(uuid, text) from public, anon;
grant execute on function public.admin_parent_revoke(uuid, text) to authenticated;

alter table public.deals drop constraint if exists deals_cancelled_by_check;
alter table public.deals add constraint deals_cancelled_by_check check (cancelled_by is null or cancelled_by in ('talent', 'scout', 'system'));

-- ───────────── 3. Server checks on every action of a blocked minor talent ─────────────
-- listed = approved and not a blocked minor. Guests may call it: it says no more than the public lists do.
create or replace function public.talent_listed(p_talent uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from talents where id = p_talent and status = 'approved') and not public.minor_blocked(p_talent);
$$;
revoke execute on function public.talent_listed(uuid) from public;
grant execute on function public.talent_listed(uuid) to anon, authenticated;

create or replace function public.talent_visible(t uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from talents where id = t)
     and (public.talent_listed(t) or t = auth.uid() or public.is_admin());
$$;

drop policy if exists "talents read" on public.talents;
create policy "talents read" on public.talents for select using (public.talent_listed(id) or id = auth.uid() or public.is_admin());

-- publishing: reels, stories and catalog items
drop policy if exists "media write" on public.media_posts;
create policy "media write" on public.media_posts for all
  using (talent_id = auth.uid()) with check (talent_id = auth.uid() and not public.me_minor_blocked());
drop policy if exists "catalog write" on public.catalog_items;
create policy "catalog write" on public.catalog_items for all
  using (talent_id = auth.uid()) with check (talent_id = auth.uid() and not public.me_minor_blocked());

-- offers (the talent sends them)
drop policy if exists "offer send" on public.offers;
create policy "offer send" on public.offers for insert with check (
  exists (select 1 from conversations c where c.id = conversation_id and c.talent_id = auth.uid())
  and not public.me_minor_blocked());

-- payment details: none for a blocked minor; a minor's phone is never kept for Bit
create or replace function public.talent_payment_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if public.minor_blocked(new.talent_id) then raise exception 'parent approval needed'; end if;
  if public.is_minor(new.talent_id) then
    if coalesce(new.bit_phone, '') <> '' or new.show_phone then raise exception 'minor phone'; end if;
  end if;
  return new;
end $$;
revoke execute on function public.talent_payment_guard() from public, anon, authenticated;
drop trigger if exists talent_payment_guard on public.talent_payment;
create trigger talent_payment_guard before insert or update on public.talent_payment
  for each row execute function public.talent_payment_guard();

create or replace function public.offer_payment_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare t uuid;
begin
  select c.talent_id into t from offers o join conversations c on c.id = o.conversation_id where o.id = new.offer_id;
  if public.is_minor(t) and coalesce(new.bit_phone, '') <> '' then raise exception 'minor phone'; end if;
  return new;
end $$;
revoke execute on function public.offer_payment_guard() from public, anon, authenticated;
drop trigger if exists offer_payment_guard on public.offer_payment;
create trigger offer_payment_guard before insert or update on public.offer_payment
  for each row execute function public.offer_payment_guard();

-- closing a deal: the scout accepts an offer. Same as 0001, plus the check.
create or replace function public.accept_offer(p_offer uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare o offers; c conversations; d uuid;
begin
  select * into o from offers where id = p_offer for update;
  select * into c from conversations where id = o.conversation_id;
  if c.scout_id <> auth.uid() then raise exception 'not your offer'; end if;
  if o.status <> 'sent' then raise exception 'offer is %', o.status; end if;
  if public.minor_blocked(c.talent_id) or not public.talent_listed(c.talent_id) then raise exception 'talent unavailable'; end if;
  update offers set status = 'accepted' where id = p_offer;
  insert into deals(offer_id, talent_id, scout_id, price_nis)
       values (p_offer, c.talent_id, c.scout_id, o.price_nis) returning id into d;
  insert into messages(conversation_id, kind, body)
       values (c.id, 'system', 'ההצעה אושרה. נוצר אישור עסקה. התשלום בבטא נעשה מחוץ לאפליקציה.');
  return d;
end $$;
revoke execute on function public.accept_offer(uuid) from public, anon;
grant execute on function public.accept_offer(uuid) to authenticated;

-- ───────────── 4. No ages for other users ─────────────
-- same as 0018 without the age range (the owner: only a verified admin sees ages)
create or replace function public.scout_card(p_scout uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', p.id, 'name', split_part(p.display_name, ' ', 1), 'avatar_url', p.avatar_url, 'settlement', p.settlement,
    'since', p.created_at,
    'interests', coalesce(to_jsonb(sd.interests), '[]'::jsonb),
    'level', (select public.scout_level_of(coalesce(sum(delta), 0)::int) from token_ledger where user_id = p.id and kind in ('scout_deal','scout_review')),
    'deals_with_me', (select count(*) from deals d where d.scout_id = p.id and d.talent_id = auth.uid()),
    'first_contact', (select min(c.created_at) from conversations c where c.scout_id = p.id and c.talent_id = auth.uid()))
  from profiles p left join scout_details sd on sd.id = p.id
  where p.id = p_scout and p.deleted_at is null
    and exists (select 1 from conversations c where c.scout_id = p_scout and c.talent_id = auth.uid());
$$;

-- ───────────── 5. Admin site ─────────────
-- parent details for a verified admin only (name, address, when, how; revoked or not)
create or replace function public.admin_parent_info(p_user uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when not public.is_admin() then null else (
    select jsonb_build_object('name', pa.parent_name, 'email', pa.parent_email, 'method', pa.method, 'at', pa.at,
                              'version', pa.text_version, 'revoked_at', pa.revoked_at, 'revoked_by', pa.revoked_by,
                              'revoke_reason', pa.revoke_reason)
      from parent_approvals pa where pa.user_id = p_user) end;
$$;
revoke execute on function public.admin_parent_info(uuid) from public, anon, authenticated;

drop function if exists public.admin_people(text);
create function public.admin_people(p_access text default 'pending')
returns table(id uuid, display_name text, avatar_url text, settlement text, role text, access text,
              age_range text, interests text[], created_at timestamptz, access_at timestamptz,
              minor boolean, age_known boolean, parent_ok boolean, parent jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  return query
  select p.id, p.display_name, p.avatar_url, p.settlement, p.role, p.access,
         public.public_age_range(p.id), sd.interests, p.created_at, p.access_at,
         public.is_minor(p.id),
         exists (select 1 from user_birthdates b where b.user_id = p.id),
         public.parent_ok(p.id),
         public.admin_parent_info(p.id)
    from profiles p left join scout_details sd on sd.id = p.id
   where p.deleted_at is null and (p_access is null or p.access = p_access)
   order by p.created_at desc
   limit 500;
end $$;

revoke execute on function public.admin_people(text) from public, anon;
grant execute on function public.admin_people(text) to authenticated;

drop function if exists public.admin_talents();
create function public.admin_talents()
returns table(id uuid, display_name text, settlement text, category_id text, headline text, bio text, status text,
              media jsonb, created_at timestamptz, approved_at timestamptz, approved_by_name text, is_admin boolean,
              is_demo boolean, items int, posts int, minor boolean, age_known boolean, parent_ok boolean, parent jsonb,
              parent_sent boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  return query
  select t.id, p.display_name, p.settlement, t.category_id, t.headline, p.bio, t.status, t.media,
         t.created_at, t.approved_at, ap.display_name, p.is_admin, p.is_demo,
         (select count(*)::int from catalog_items ci where ci.talent_id = t.id),
         (select count(*)::int from media_posts mp where mp.talent_id = t.id and mp.expires_at > now()),
         public.is_minor(t.id),
         exists (select 1 from user_birthdates b where b.user_id = t.id),
         public.parent_ok(t.id),
         public.admin_parent_info(t.id),
         exists (select 1 from parent_consent_requests r where r.user_id = t.id and r.confirmed_at is null and r.expires_at > now())
    from talents t join profiles p on p.id = t.id left join profiles ap on ap.id = t.approved_by
   where p.deleted_at is null
   order by (t.status = 'pending') desc, t.created_at desc;
end $$;
revoke execute on function public.admin_talents() from public, anon;
grant execute on function public.admin_talents() to authenticated;

-- is any user in a report a minor (reporter, target owner, either side of the chat)
create or replace function public.report_has_minor(p_type text, p_target uuid, p_reporter uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_minor(p_reporter) or coalesce(case p_type
    when 'profile' then public.is_minor(p_target)
    when 'media' then (select public.is_minor(mp.talent_id) from media_posts mp where mp.id = p_target)
    when 'review' then (select public.is_minor(v.talent_id) or public.is_minor(v.scout_id) from reviews v where v.id = p_target)
    when 'conversation' then (select public.is_minor(c.talent_id) or public.is_minor(c.scout_id) from conversations c where c.id = p_target)
    when 'message' then (select public.is_minor(c.talent_id) or public.is_minor(c.scout_id)
                           from messages m join conversations c on c.id = m.conversation_id where m.id = p_target)
  end, false);
$$;
revoke execute on function public.report_has_minor(text, uuid, uuid) from public, anon, authenticated;

drop function if exists public.admin_reports();
create function public.admin_reports()
returns table (id uuid, status text, reason text, details text, created_at timestamptz,
               target_type text, target_id uuid, reporter text, target_label text, target_talent uuid, urgent boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  return query
  select q.* from (
  select r.id, r.status, r.reason, r.details, r.created_at, r.target_type, r.target_id,
         rp.display_name as reporter,
         case r.target_type
           when 'profile' then (select p.display_name from profiles p where p.id = r.target_id)
           when 'message' then (select left(m.body, 140) from messages m where m.id = r.target_id)
           when 'media' then (select coalesce(mp.caption, mp.kind) from media_posts mp where mp.id = r.target_id)
           when 'review' then (select repeat('★', v.rating) || ' · ' || coalesce(left(v.body, 140), 'בלי טקסט') from reviews v where v.id = r.target_id)
           when 'conversation' then (select tp.display_name || ' ↔ ' || sp.display_name
                                       from conversations c join profiles tp on tp.id = c.talent_id
                                       join profiles sp on sp.id = c.scout_id where c.id = r.target_id)
         end as target_label,
         case r.target_type
           when 'profile' then r.target_id
           when 'media' then (select mp.talent_id from media_posts mp where mp.id = r.target_id)
           when 'review' then (select v.talent_id from reviews v where v.id = r.target_id)
           when 'conversation' then (select c.talent_id from conversations c where c.id = r.target_id)
         end as target_talent,
         public.report_has_minor(r.target_type, r.target_id, r.reporter_id) or r.reason = 'אישור הורה בוטל' as urgent
    from reports r join profiles rp on rp.id = r.reporter_id) q
   order by (q.status = 'open') desc, (q.status = 'open' and q.urgent) desc, q.created_at desc;
end $$;
revoke execute on function public.admin_reports() from public, anon;
grant execute on function public.admin_reports() to authenticated;

-- ───────────── 6. Account deletion also removes the parent e-mail links ─────────────
-- account_purge (0020) already deletes user_birthdates and parent_approvals (with the parent's name and address).
-- The e-mail links go with the account (on delete cascade from auth.users) and here, for the soft-deleted account.
create or replace function public.purge_parent_requests() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.deleted_at is not null and old.deleted_at is null then
    delete from parent_consent_requests where user_id = new.id;
    delete from parent_approvals where user_id = new.id;
  end if;
  return new;
end $$;
revoke execute on function public.purge_parent_requests() from public, anon, authenticated;
drop trigger if exists profiles_purge_parent on public.profiles;
create trigger profiles_purge_parent after update of deleted_at on public.profiles
  for each row execute function public.purge_parent_requests();
