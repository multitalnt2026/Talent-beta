-- Talent beta, stage A of the urgent security and age fixes.
-- Nothing here breaks the forms that are live today: the old sign-up functions stay until stage B (0019).
--   1. Location: without "share exact", the server keeps only a rounded point (2 decimals). Under 18: never exact.
--   2. Admin invites: open unused ones are closed; a new one lasts 7 days at most; admins list and cancel invites.
--   3. Bit phone and payment link: a scout sees them only after accepting an offer from that talent.
--   4. promoted_talents: no longer a SECURITY DEFINER view.
--   5. Fixed search_path on refund_pct, scout_level_of, age_range; no TRUNCATE/REFERENCES/TRIGGER for app roles.
--   6. Minimum age 16 with a private birth date; a talent under 18 needs a recorded parent approval.

-- ───────────── 6a. Age: one place for the rules ─────────────
create or replace function public.min_age() returns int
language sql immutable set search_path = public as $$ select 16 $$;

-- today in Israel (the age changes at midnight Israel time, not UTC)
create or replace function public.il_today() returns date
language sql stable set search_path = public as $$ select (now() at time zone 'Asia/Jerusalem')::date $$;

create or replace function public.age_on(p_birth date) returns int
language sql stable set search_path = public as $$
  select case when p_birth is null then null else extract(year from age(public.il_today(), p_birth))::int end
$$;

-- Full birth date: only the user and an admin can read it; nobody can change it after sign-up
create table if not exists public.user_birthdates (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  birth_date date not null,
  created_at timestamptz not null default now()
);
alter table public.user_birthdates enable row level security;
revoke all on public.user_birthdates from public, anon, authenticated;
grant select on public.user_birthdates to authenticated;
drop policy if exists "birthdate own or admin" on public.user_birthdates;
create policy "birthdate own or admin" on public.user_birthdates for select
  using (user_id = auth.uid() or public.is_admin());

-- under 18 by a known birth date (unknown = not marked as a minor)
create or replace function public.is_minor(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select public.age_on(b.birth_date) < 18 from user_birthdates b where b.user_id = p_user), false)
$$;
revoke execute on function public.is_minor(uuid) from public, anon, authenticated;

-- checks a sign-up birth date and returns the age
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
  return a;
end $$;
revoke execute on function public.check_birth(date) from public, anon, authenticated;

-- Parent approval for a talent aged 16–17 (admins only; the note is required and kept private)
create table if not exists public.parent_approvals (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  approved_by uuid not null references public.profiles(id),
  note        text not null check (length(trim(note)) >= 3),
  at          timestamptz not null default now()
);
alter table public.parent_approvals enable row level security;
revoke all on public.parent_approvals from public, anon, authenticated;
grant select on public.parent_approvals to authenticated;
drop policy if exists "parent approvals admin" on public.parent_approvals;
create policy "parent approvals admin" on public.parent_approvals for select using (public.is_admin());

create or replace function public.admin_parent_ok(p_user uuid, p_note text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  if length(trim(coalesce(p_note, ''))) < 3 then raise exception 'note needed'; end if;
  if not exists (select 1 from profiles where id = p_user and deleted_at is null) then raise exception 'no such user'; end if;
  insert into parent_approvals(user_id, approved_by, note) values (p_user, auth.uid(), trim(p_note))
  on conflict (user_id) do update set approved_by = excluded.approved_by, note = excluded.note, at = now();
  perform public.admin_log('parent_ok', 'user', p_user, trim(p_note));
end $$;
revoke execute on function public.admin_parent_ok(uuid, text) from public, anon;
grant execute on function public.admin_parent_ok(uuid, text) to authenticated;

-- A talent under 18 is not approved until a parent approval is recorded (every path, not only the admin button)
create or replace function public.guard_minor_approval() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'approved' and old.status is distinct from 'approved'
     and public.is_minor(new.id)
     and not exists (select 1 from parent_approvals where user_id = new.id) then
    raise exception 'parent approval needed';
  end if;
  return new;
end $$;
revoke execute on function public.guard_minor_approval() from public, anon, authenticated;
drop trigger if exists talents_minor_guard on public.talents;
create trigger talents_minor_guard before update of status on public.talents
  for each row execute function public.guard_minor_approval();

-- New sign-up functions with a birth date (the old ones stay until stage B)
create or replace function public.register_scout(p_name text, p_settlement text, p_birth_date date,
                                                 p_interests text[], p_marketing boolean default false)
returns text language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if exists (select 1 from profiles where id = auth.uid()) then
    return (select role from profiles where id = auth.uid());
  end if;
  if length(trim(coalesce(p_name, ''))) not between 2 and 40 then raise exception 'name needed'; end if;
  if length(trim(coalesce(p_settlement, ''))) < 2 then raise exception 'settlement needed'; end if;
  perform public.check_birth(p_birth_date);
  select count(distinct x) into n from unnest(coalesce(p_interests, '{}')) x where x in (select id from categories);
  if n < 3 then raise exception 'three interests'; end if;
  insert into profiles(id, role, display_name, settlement, marketing_consent, access, terms_at)
       values (auth.uid(), 'scout', trim(p_name), trim(p_settlement), coalesce(p_marketing, false), 'pending', now());
  insert into user_birthdates(user_id, birth_date) values (auth.uid(), p_birth_date) on conflict (user_id) do nothing;
  -- the birth year is no longer kept here: the full date lives in user_birthdates
  insert into scout_details(id, birth_year, interests) values (auth.uid(), null, p_interests);
  return 'scout';
end $$;
revoke execute on function public.register_scout(text,text,date,text[],boolean) from public, anon;
grant execute on function public.register_scout(text,text,date,text[],boolean) to authenticated;

create or replace function public.register_talent(p_code text, p_name text, p_settlement text, p_marketing boolean,
                                                  p_employees int, p_declared boolean, p_birth_date date)
returns text language plpgsql security definer set search_path = public as $$
declare r text; a int; i invites;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if exists (select 1 from profiles where id = auth.uid()) then
    return (select role from profiles where id = auth.uid());
  end if;
  select * into i from invites where code = upper(trim(p_code))
     and uses < max_uses and (expires_at is null or expires_at > now());
  if i.code is null then raise exception 'invalid invite'; end if;
  a := public.check_birth(p_birth_date);
  if i.admin and a < 18 then raise exception 'admins must be 18'; end if;
  if i.role = 'talent' and not i.admin then
    if p_employees is null or p_employees > 2 or p_employees < 0 then raise exception 'private only'; end if;
    if not coalesce(p_declared, false) then raise exception 'declaration needed'; end if;
  end if;
  r := public.redeem_invite(p_code, p_name, p_settlement, p_marketing);
  insert into user_birthdates(user_id, birth_date) values (auth.uid(), p_birth_date) on conflict (user_id) do nothing;
  -- lets the guards accept the sign-up fields, for this transaction only
  perform set_config('talent.signup', '1', true);
  update profiles set terms_at = coalesce(terms_at, now()) where id = auth.uid();
  if r = 'talent' then
    update talents set employees = p_employees, declared_at = coalesce(declared_at, now()) where id = auth.uid();
  end if;
  perform set_config('talent.signup', '', true);
  return r;
end $$;
revoke execute on function public.register_talent(text,text,text,boolean,int,boolean,date) from public, anon;
grant execute on function public.register_talent(text,text,text,boolean,int,boolean,date) to authenticated;

-- Interests only: the age is no longer edited after sign-up
create or replace function public.save_scout_details(p_interests text[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from profiles where id = auth.uid() and deleted_at is null) then raise exception 'not signed in'; end if;
  insert into scout_details(id, interests) values (auth.uid(), coalesce(p_interests, '{}'))
  on conflict (id) do update set interests = excluded.interests;
end $$;
revoke execute on function public.save_scout_details(text[]) from public, anon;
grant execute on function public.save_scout_details(text[]) to authenticated;

-- The old one (live site, until stage B): once a birth date is on file, the age it sends is ignored
create or replace function public.save_scout_details(p_age int, p_interests text[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from profiles where id = auth.uid() and deleted_at is null) then raise exception 'not signed in'; end if;
  if exists (select 1 from user_birthdates where user_id = auth.uid()) then
    perform public.save_scout_details(p_interests);
    return;
  end if;
  if p_age is not null and (p_age < 18 or p_age > 110) then raise exception 'under 18'; end if;
  insert into scout_details(id, birth_year, interests)
       values (auth.uid(), case when p_age is not null then extract(year from now())::int - p_age end, coalesce(p_interests, '{}'))
  on conflict (id) do update set birth_year = excluded.birth_year, interests = excluded.interests;
end $$;

-- Age range, never for someone under 18
create or replace function public.age_bucket(a int) returns text
language sql immutable set search_path = public as $$
  select case when a is null or a < 18 then null when a < 25 then '18–24' when a < 35 then '25–34' when a < 45 then '35–44'
              when a < 55 then '45–54' when a < 65 then '55–64' else '65+' end
$$;
create or replace function public.age_range(p_birth_year int) returns text
language sql stable set search_path = public as $$
  select public.age_bucket(extract(year from now())::int - p_birth_year)
$$;
-- what others may see: from the birth date when there is one, else the age given at an older sign-up (18+)
create or replace function public.public_age_range(p_user uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select public.age_bucket(public.age_on(b.birth_date)) from user_birthdates b where b.user_id = p_user),
    case when not exists (select 1 from user_birthdates b where b.user_id = p_user)
         then (select public.age_range(sd.birth_year) from scout_details sd where sd.id = p_user) end)
$$;
revoke execute on function public.public_age_range(uuid) from public, anon, authenticated;

create or replace function public.scout_card(p_scout uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', p.id, 'name', split_part(p.display_name, ' ', 1), 'avatar_url', p.avatar_url, 'settlement', p.settlement,
    'since', p.created_at,
    'age_range', public.public_age_range(p.id),
    'interests', coalesce(to_jsonb(sd.interests), '[]'::jsonb),
    'level', (select public.scout_level_of(coalesce(sum(delta), 0)::int) from token_ledger where user_id = p.id and kind in ('scout_deal','scout_review')),
    'deals_with_me', (select count(*) from deals d where d.scout_id = p.id and d.talent_id = auth.uid()),
    'first_contact', (select min(c.created_at) from conversations c where c.scout_id = p.id and c.talent_id = auth.uid()))
  from profiles p left join scout_details sd on sd.id = p.id
  where p.id = p_scout and p.deleted_at is null
    and exists (select 1 from conversations c where c.scout_id = p_scout and c.talent_id = auth.uid());
$$;

-- Admin lists carry "minor", "age known" and the parent approval (never the date itself)
drop function if exists public.admin_people(text);
create function public.admin_people(p_access text default 'pending')
returns table(id uuid, display_name text, avatar_url text, settlement text, role text, access text,
              age_range text, interests text[], created_at timestamptz, access_at timestamptz,
              minor boolean, age_known boolean, parent_ok boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  return query
  select p.id, p.display_name, p.avatar_url, p.settlement, p.role, p.access,
         public.public_age_range(p.id), sd.interests, p.created_at, p.access_at,
         public.is_minor(p.id),
         exists (select 1 from user_birthdates b where b.user_id = p.id),
         exists (select 1 from parent_approvals pa where pa.user_id = p.id)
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
              is_demo boolean, items int, posts int, minor boolean, age_known boolean, parent_ok boolean)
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
         exists (select 1 from parent_approvals pa where pa.user_id = t.id)
    from talents t join profiles p on p.id = t.id left join profiles ap on ap.id = t.approved_by
   where p.deleted_at is null
   order by (t.status = 'pending') desc, t.created_at desc;
end $$;
revoke execute on function public.admin_talents() from public, anon;
grant execute on function public.admin_talents() to authenticated;

-- ───────────── 1. Location ─────────────
-- Without "share exact" only a rounded point is stored (about 1 km); under 18 never exact.
create or replace function public.talent_location_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if public.is_minor(new.id) then new.share_exact := false; end if;
  if not new.share_exact then
    new.lat := round(new.lat::numeric, 2)::double precision;
    new.lng := round(new.lng::numeric, 2)::double precision;
  end if;
  return new;
end $$;
revoke execute on function public.talent_location_guard() from public, anon, authenticated;
drop trigger if exists talents_location_guard on public.talents;
create trigger talents_location_guard before insert or update on public.talents
  for each row execute function public.talent_location_guard();

-- existing points (the trigger rounds them)
update public.talents set lat = lat where not share_exact and (lat is not null or lng is not null);

-- ───────────── 2. Admin invites ─────────────
alter table public.invites add column if not exists id uuid not null default gen_random_uuid();
create unique index if not exists invites_id on public.invites(id);

-- an admin invite lasts 7 days at most (from when it was created), whatever the app sends
create or replace function public.invite_expiry_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare cap timestamptz;
begin
  if new.admin then
    cap := (case when tg_op = 'INSERT' then now() else old.created_at end) + interval '7 days';
    if new.expires_at is null or new.expires_at > cap then new.expires_at := cap; end if;
  end if;
  return new;
end $$;
revoke execute on function public.invite_expiry_guard() from public, anon, authenticated;
drop trigger if exists invites_expiry_guard on public.invites;
create trigger invites_expiry_guard before insert or update on public.invites
  for each row execute function public.invite_expiry_guard();

-- close every open admin invite that was not used up (no rows are deleted)
update public.invites set expires_at = now()
 where admin and uses < max_uses and (expires_at is null or expires_at > now());

-- the admin list: never the full code, only its last 2 characters
create or replace function public.admin_invites()
returns table(id uuid, code_hint text, role text, admin boolean, note text, uses int, max_uses int,
              expires_at timestamptz, created_at timestamptz, status text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  return query
  select i.id, '••' || right(i.code, 2), i.role, i.admin, i.note, i.uses, i.max_uses, i.expires_at, i.created_at,
         case when i.uses >= i.max_uses then 'used'
              when i.expires_at is not null and i.expires_at <= now() then 'expired'
              else 'open' end
    from invites i
   order by (i.uses < i.max_uses and (i.expires_at is null or i.expires_at > now())) desc, i.created_at desc
   limit 300;
end $$;
revoke execute on function public.admin_invites() from public, anon;
grant execute on function public.admin_invites() to authenticated;

create or replace function public.admin_cancel_invite(p_id uuid, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare i invites;
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  update invites set expires_at = now()
   where id = p_id and uses < max_uses and (expires_at is null or expires_at > now())
  returning * into i;
  if i.code is null then raise exception 'invite not open'; end if;
  perform public.admin_log('invite_cancelled', 'invite', p_id,
    nullif(trim(coalesce(p_note, '')), ''));
end $$;
revoke execute on function public.admin_cancel_invite(uuid, text) from public, anon;
grant execute on function public.admin_cancel_invite(uuid, text) to authenticated;

-- ───────────── 3. Payment details only after an accepted offer ─────────────
drop policy if exists "payment chat" on public.talent_payment;
create policy "payment chat" on public.talent_payment for select using (
  public.is_admin() or exists (select 1 from deals d
                                where d.talent_id = talent_payment.talent_id and d.scout_id = auth.uid()
                                  and d.cancelled_at is null));

-- per-offer details move to their own table, readable by the talent always and by the scout once accepted
create table if not exists public.offer_payment (
  offer_id  uuid primary key references public.offers(id) on delete cascade deferrable initially deferred,
  pay_link  text check (pay_link is null or pay_link ~* '^https://'),
  bit_phone text
);
alter table public.offer_payment enable row level security;
revoke all on public.offer_payment from public, anon, authenticated;
grant select on public.offer_payment to authenticated;
drop policy if exists "offer payment read" on public.offer_payment;
create policy "offer payment read" on public.offer_payment for select using (
  public.is_admin() or exists (
    select 1 from offers o join conversations c on c.id = o.conversation_id
     where o.id = offer_payment.offer_id
       and (c.talent_id = auth.uid()
            or (c.scout_id = auth.uid() and exists (select 1 from deals d where d.offer_id = o.id and d.cancelled_at is null)))));

-- whatever the app writes into offers.pay_link / bit_phone is moved, and the offer row keeps nothing
create or replace function public.offer_pay_move() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.pay_link is not null or new.bit_phone is not null then
    insert into offer_payment(offer_id, pay_link, bit_phone) values (new.id, new.pay_link, new.bit_phone)
    on conflict (offer_id) do update set pay_link = excluded.pay_link, bit_phone = excluded.bit_phone;
    new.pay_link := null; new.bit_phone := null;
  end if;
  return new;
end $$;
revoke execute on function public.offer_pay_move() from public, anon, authenticated;
drop trigger if exists offers_pay_move on public.offers;
create trigger offers_pay_move before insert or update of pay_link, bit_phone on public.offers
  for each row execute function public.offer_pay_move();

insert into public.offer_payment(offer_id, pay_link, bit_phone)
  select id, pay_link, bit_phone from public.offers where pay_link is not null or bit_phone is not null
  on conflict (offer_id) do nothing;
update public.offers set pay_link = null, bit_phone = null where pay_link is not null or bit_phone is not null;

-- ───────────── 4. promoted_talents without SECURITY DEFINER ─────────────
-- talent_features lets each talent read only its own rows, so a narrow function returns
-- only what discover needs: talent, kind, until, for live boosts of approved talents.
create or replace function public.promoted_list()
returns table(talent_id uuid, kind text, until timestamptz)
language sql stable security definer set search_path = public as $$
  select f.talent_id, f.kind, max(f.until)
    from talent_features f join talent_cards c on c.id = f.talent_id
   where f.kind in ('boost','week') and f.until > now()
   group by f.talent_id, f.kind;
$$;
revoke execute on function public.promoted_list() from public;
grant execute on function public.promoted_list() to anon, authenticated;
create or replace view public.promoted_talents with (security_invoker = on) as
  select talent_id, kind, until from public.promoted_list();
revoke all on public.promoted_talents from anon, authenticated;
grant select on public.promoted_talents to anon, authenticated;

-- ───────────── 5. Other advisor warnings ─────────────
alter function public.refund_pct(text, numeric) set search_path = public;
alter function public.scout_level_of(int) set search_path = public;
-- (age_range got one above)

-- App roles never need to empty tables, add foreign keys or triggers
revoke truncate, references, trigger on all tables in schema public from anon, authenticated;
