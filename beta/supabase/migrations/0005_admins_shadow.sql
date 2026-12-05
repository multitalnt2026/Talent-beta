-- Talent beta: admins and the shadow (demo) account.
-- 1. "Admin" is no longer a role, it is a flag on the profile. Each admin is also a regular
--    user (scout or talent) and may switch between the two from "My profile".
-- 2. An admin's shop never appears in discover, except the shadow account's
--    (is_demo), which appears with a "sample" label.
-- 3. Invite codes can grant admin (and demo). Admin codes are created by hand, with random codes.

alter table public.profiles add column if not exists is_admin boolean not null default false;
alter table public.profiles add column if not exists is_demo  boolean not null default false;

-- Existing admins keep admin and become scouts
-- (the role guard is paused for this one update: the SQL Editor has no signed-in user)
alter table public.profiles disable trigger profiles_role_guard;
update public.profiles set is_admin = true, role = 'scout' where role = 'admin';
alter table public.profiles enable trigger profiles_role_guard;
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in ('talent','scout'));

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select p.is_admin from profiles p where p.id = auth.uid() and p.deleted_at is null), false);
$$;

-- Only admins change roles or admin/demo flags
create or replace function public.guard_profile_role() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (new.role is distinct from old.role
      or new.is_admin is distinct from old.is_admin
      or new.is_demo is distinct from old.is_demo) and not public.is_admin() then
    raise exception 'role is fixed';
  end if;
  return new;
end $$;

-- Invite codes that make an admin (and the shadow account)
alter table public.invites add column if not exists admin boolean not null default false;
alter table public.invites add column if not exists demo  boolean not null default false;

-- Returns 'admin' for an admin code, so the sign-up screen can say so
create or replace function public.check_invite(p_code text) returns text
language sql stable security definer set search_path = public as $$
  select case when admin then 'admin' else role end from invites
   where code = upper(trim(p_code)) and uses < max_uses
     and (expires_at is null or expires_at > now());
$$;
grant execute on function public.check_invite(text) to anon, authenticated;

create or replace function public.redeem_invite(p_code text, p_name text, p_settlement text,
                                                p_marketing boolean default false)
returns text language plpgsql security definer set search_path = public as $$
declare i invites;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if exists (select 1 from profiles where id = auth.uid()) then
    return (select role from profiles where id = auth.uid());
  end if;
  update invites set uses = uses + 1
   where code = upper(trim(p_code)) and uses < max_uses
     and (expires_at is null or expires_at > now())
  returning * into i;
  if i.code is null then raise exception 'invalid invite'; end if;
  insert into invite_redemptions(code, user_id) values (i.code, auth.uid());
  insert into profiles(id, role, display_name, settlement, marketing_consent, is_admin, is_demo)
       values (auth.uid(), i.role, coalesce(p_name,''), p_settlement, coalesce(p_marketing,false), i.admin, i.demo);
  -- admins get a shop too, so they can switch to the talent view at any time
  if i.role = 'talent' or i.admin then
    insert into talents(id, status, approved_at, approved_by)
         values (auth.uid(),
                 case when i.admin then 'approved' else 'pending' end,
                 case when i.admin then now() end,
                 case when i.admin then auth.uid() end);
  end if;
  return i.role;
end $$;
grant execute on function public.redeem_invite(text,text,text,boolean) to authenticated;

-- Admins switch between the scout view and the talent view
create or replace function public.switch_view(p_role text) returns text
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  if p_role not in ('talent','scout') then raise exception 'bad role'; end if;
  update profiles set role = p_role where id = auth.uid();
  insert into talents(id, status, approved_at, approved_by)
       values (auth.uid(), 'approved', now(), auth.uid())
  on conflict (id) do nothing;
  return p_role;
end $$;
revoke execute on function public.switch_view(text) from public, anon;
grant execute on function public.switch_view(text) to authenticated;

-- Discover: admins' shops are hidden, except the shadow account's. "is_demo" is added at the end.
create or replace view public.talent_cards with (security_invoker = on) as
select t.id, p.display_name, p.avatar_url, p.settlement, p.shabbat_keeper, p.bio,
       t.category_id, t.headline, t.work_mode, t.travel_km, t.availability,
       t.lat, t.lng, t.share_exact,
       (select round(avg(r.rating)::numeric, 1) from reviews r where r.talent_id = t.id) as rating,
       (select count(*) from reviews r where r.talent_id = t.id) as review_count,
       t.media,
       p.is_demo
  from talents t join profiles p on p.id = t.id
 where t.status = 'approved' and p.deleted_at is null
   and (not p.is_admin or p.is_demo)
   and exists (select 1 from jsonb_array_elements(t.media) e where e->>'type' = 'image');

grant select on public.talent_cards to anon, authenticated;
