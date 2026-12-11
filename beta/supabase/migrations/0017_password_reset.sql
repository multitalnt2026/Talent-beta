-- 0017: "forgot password" without SMS.
--   1. On the sign-in screen the user asks for a reset. The phone keeps a random secret token; the server stores only its hash.
--   2. An admin (after calling the user to make sure it is really them) approves or rejects it in the admin site.
--   3. Only the phone that asked (it holds the token) can then set a new password, within 24 hours of the approval.
-- The answer to a request never says whether the number is registered. Setting the password ends the user's other sessions.

create table if not exists public.password_resets (
  id          uuid primary key default gen_random_uuid(),
  phone       text not null,                                       -- digits only: 9725XXXXXXXX
  user_id     uuid references auth.users(id) on delete cascade,     -- null when the number is not registered
  token_hash  text not null,
  status      text not null default 'pending' check (status in ('pending','approved','rejected','used')),
  created_at  timestamptz not null default now(),
  decided_at  timestamptz,
  decided_by  uuid,
  used_at     timestamptz
);
create index if not exists password_resets_phone on public.password_resets(phone, created_at);
alter table public.password_resets enable row level security;   -- no policies: only the functions below touch it
revoke all on public.password_resets from anon, authenticated;

create or replace function public.reset_hash(p_token text) returns text
language sql immutable set search_path = public, extensions as $$ select encode(extensions.digest(p_token, 'sha256'), 'hex') $$;
revoke execute on function public.reset_hash(text) from public, anon, authenticated;

-- 1. ask for a reset (no session needed). Returns the request id; the app keeps it with the token.
create or replace function public.request_password_reset(p_phone text, p_token text) returns uuid
language plpgsql security definer set search_path = public as $$
declare d text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'); r uuid;
begin
  if d ~ '^05\d{8}$' then d := '972' || substr(d, 2); end if;
  if d !~ '^9725\d{8}$' then raise exception 'bad phone'; end if;
  if length(coalesce(p_token, '')) < 32 then raise exception 'bad token'; end if;
  if (select count(*) from password_resets where phone = d and created_at > now() - interval '1 day') >= 3
     or (select count(*) from password_resets where status = 'pending' and created_at > now() - interval '7 days') >= 100
  then raise exception 'too many requests'; end if;
  insert into password_resets(phone, user_id, token_hash)
  values (d, (select id from auth.users where phone = d limit 1), public.reset_hash(p_token))
  returning id into r;
  return r;
end $$;
revoke execute on function public.request_password_reset(text, text) from public;
grant execute on function public.request_password_reset(text, text) to anon, authenticated;

-- 2. where is my request? pending / approved / rejected / used / expired / unknown
create or replace function public.reset_status(p_id uuid, p_token text) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((
    select case
      when status = 'pending'  and created_at < now() - interval '7 days' then 'expired'
      when status = 'approved' and decided_at < now() - interval '1 day'  then 'expired'
      else status end
    from password_resets where id = p_id and token_hash = public.reset_hash(coalesce(p_token, ''))), 'unknown')
$$;
revoke execute on function public.reset_status(uuid, text) from public;
grant execute on function public.reset_status(uuid, text) to anon, authenticated;

-- 3. set the new password (only with the token, only after approval, only once)
create or replace function public.complete_password_reset(p_id uuid, p_token text, p_password text) returns boolean
language plpgsql security definer set search_path = public as $$
declare r password_resets;
begin
  select * into r from password_resets where id = p_id and token_hash = public.reset_hash(coalesce(p_token, '')) for update;
  if r.id is null or r.status <> 'approved' or r.user_id is null or r.decided_at < now() - interval '1 day'
  then raise exception 'reset not approved'; end if;
  if length(coalesce(p_password, '')) < 8 or p_password !~ '[A-Za-z֐-׿]' or p_password !~ '\d'
     or position(right(r.phone, 7) in p_password) > 0
  then raise exception 'weak password'; end if;
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf', 10)), updated_at = now(),
         raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || '{"pin_set": true}'::jsonb   -- the app won't ask for a password again
   where id = r.user_id;
  -- sign out everywhere else
  delete from auth.refresh_tokens where user_id = r.user_id::text;
  delete from auth.sessions where user_id = r.user_id;
  update password_resets set status = 'used', used_at = now() where id = r.id;
  update password_resets set status = 'rejected', decided_at = now() where user_id = r.user_id and status in ('pending','approved');
  return true;
end $$;
revoke execute on function public.complete_password_reset(uuid, text, text) from public;
grant execute on function public.complete_password_reset(uuid, text, text) to anon, authenticated;

-- admins: open requests (pending, and approved ones not used yet) with who they belong to
create or replace function public.admin_resets()
returns table(id uuid, phone text, user_id uuid, display_name text, role text, access text, status text, created_at timestamptz, decided_at timestamptz, asks_24h int)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  return query
    select r.id, r.phone, r.user_id, p.display_name, p.role, p.access, r.status, r.created_at, r.decided_at,
           (select count(*)::int from password_resets x where x.phone = r.phone and x.created_at > now() - interval '1 day')
      from password_resets r left join profiles p on p.id = r.user_id
     where (r.status = 'pending' and r.created_at > now() - interval '7 days')
        or (r.status = 'approved' and r.decided_at > now() - interval '1 day')
     order by r.created_at;
end $$;
revoke execute on function public.admin_resets() from public, anon;
grant execute on function public.admin_resets() to authenticated;

create or replace function public.admin_decide_reset(p_id uuid, p_approve boolean, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare r password_resets;
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  select * into r from password_resets where id = p_id for update;
  if r.id is null or r.status <> 'pending' then raise exception 'reset not pending'; end if;
  if p_approve and r.user_id is null then raise exception 'number not registered'; end if;
  update password_resets set status = case when p_approve then 'approved' else 'rejected' end,
         decided_at = now(), decided_by = auth.uid() where id = p_id;
  perform public.admin_log(case when p_approve then 'reset_approved' else 'reset_rejected' end, 'user', r.user_id, p_note);
end $$;
revoke execute on function public.admin_decide_reset(uuid, boolean, text) from public, anon;
grant execute on function public.admin_decide_reset(uuid, boolean, text) to authenticated;
