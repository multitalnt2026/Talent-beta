-- Round 5: sign-up rework.
--  1. Scouts sign up without a code and wait for an admin to approve them (5.1).
--     Until then they browse like a guest: every write needs can_act(), checked by the database.
--  2. A scout's age and interests are private (9ב): their own table, not readable by others.
--     A talent the scout wrote to sees only an age range, via scout_card().
--  3. Talent sign-up: employees (more than 2 = not a private person, stops sign-up), a declaration,
--     frequency, a starting price and what it covers, a cancellation policy (11א).
--  4. Cancelling a deal: the server works out the refund by the talent's policy and writes it in the chat.
-- Existing users stay approved and are not asked to fill the new fields (5.5ב).

-- ───────────── 1. Entry approval ─────────────
alter table public.profiles add column if not exists access text not null default 'approved';
alter table public.profiles drop constraint if exists profiles_access_check;
alter table public.profiles add constraint profiles_access_check check (access in ('pending','approved','rejected'));
alter table public.profiles add column if not exists access_at timestamptz;
alter table public.profiles add column if not exists terms_at timestamptz;

-- Only admins change access (or the admin/demo flags, or someone's role)
create or replace function public.guard_profile_role() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (new.is_admin is distinct from old.is_admin or new.is_demo is distinct from old.is_demo
      or new.access is distinct from old.access or new.access_at is distinct from old.access_at
      or new.terms_at is distinct from old.terms_at)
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

-- May this user write (like, save, message, comment, start a chat)?
create or replace function public.can_act() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and deleted_at is null and access = 'approved');
$$;
revoke execute on function public.can_act() from public, anon;
grant execute on function public.can_act() to authenticated;

-- Restrictive rules: added on top of every existing write rule, so a pending user can't write
-- even by calling the API directly. Reports stay open (anyone signed in may report abuse).
do $$
declare t text;
begin
  foreach t in array array['conversations','messages','offers','likes','saves','post_likes','post_comments',
                           'comment_likes','reviews','catalog_items','media_posts'] loop
    execute format('drop policy if exists "approved users write" on public.%I', t);
    execute format('create policy "approved users write" on public.%I as restrictive for insert to authenticated with check (public.can_act())', t);
  end loop;
end $$;

-- ───────────── 2. Scout details: private ─────────────
create table if not exists public.scout_details (
  id          uuid primary key references public.profiles(id) on delete cascade,
  birth_year  smallint check (birth_year between 1900 and 2100),
  interests   text[] not null default '{}',
  updated_at  timestamptz not null default now()
);
alter table public.scout_details enable row level security;
revoke all on public.scout_details from public, anon, authenticated;
grant select, update on public.scout_details to authenticated;
drop policy if exists "scout details own" on public.scout_details;
create policy "scout details own" on public.scout_details for select using (id = auth.uid() or public.is_admin());
drop policy if exists "scout details edit" on public.scout_details;
create policy "scout details edit" on public.scout_details for update using (id = auth.uid()) with check (id = auth.uid());

-- Interests must be real categories; age 18 and up
create or replace function public.check_scout_details() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.updated_at := now();
  new.interests := array(select distinct x from unnest(new.interests) x where x in (select id from categories));
  if new.birth_year is not null and extract(year from now())::int - new.birth_year < 18 then
    raise exception 'under 18';
  end if;
  return new;
end $$;
revoke execute on function public.check_scout_details() from public, anon, authenticated;
drop trigger if exists scout_details_check on public.scout_details;
create trigger scout_details_check before insert or update on public.scout_details
  for each row execute function public.check_scout_details();

-- Sign up as a scout: no code; waits for approval
create or replace function public.register_scout(p_name text, p_settlement text, p_age int,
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
  if p_age is null or p_age < 18 or p_age > 110 then raise exception 'under 18'; end if;
  select count(distinct x) into n from unnest(coalesce(p_interests, '{}')) x where x in (select id from categories);
  if n < 3 then raise exception 'three interests'; end if;
  insert into profiles(id, role, display_name, settlement, marketing_consent, access, terms_at)
       values (auth.uid(), 'scout', trim(p_name), trim(p_settlement), coalesce(p_marketing, false), 'pending', now());
  insert into scout_details(id, birth_year, interests)
       values (auth.uid(), extract(year from now())::int - p_age, p_interests);
  return 'scout';
end $$;
revoke execute on function public.register_scout(text,text,int,text[],boolean) from public, anon;
grant execute on function public.register_scout(text,text,int,text[],boolean) to authenticated;

-- A scout who signed up before this may add age and interests later (not required)
create or replace function public.save_scout_details(p_age int, p_interests text[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from profiles where id = auth.uid() and deleted_at is null) then raise exception 'not signed in'; end if;
  if p_age is not null and (p_age < 18 or p_age > 110) then raise exception 'under 18'; end if;
  insert into scout_details(id, birth_year, interests)
       values (auth.uid(), case when p_age is not null then extract(year from now())::int - p_age end, coalesce(p_interests, '{}'))
  on conflict (id) do update set birth_year = excluded.birth_year, interests = excluded.interests;
end $$;
revoke execute on function public.save_scout_details(int,text[]) from public, anon;
grant execute on function public.save_scout_details(int,text[]) to authenticated;

create or replace function public.age_range(p_birth_year int) returns text
language sql stable as $$
  select case when p_birth_year is null then null
              else (select case when a < 25 then '18–24' when a < 35 then '25–34' when a < 45 then '35–44'
                                when a < 55 then '45–54' when a < 65 then '55–64' else '65+' end
                      from (select extract(year from now())::int - p_birth_year as a) s) end;
$$;

-- What a talent sees about a scout who wrote to them (9ב): first name, photo, age range, city, interests
create or replace function public.scout_card(p_scout uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', p.id, 'name', split_part(p.display_name, ' ', 1), 'avatar_url', p.avatar_url, 'settlement', p.settlement,
    'since', p.created_at,
    'age_range', public.age_range(sd.birth_year),
    'interests', coalesce(to_jsonb(sd.interests), '[]'::jsonb),
    'level', (select public.scout_level_of(coalesce(sum(delta), 0)::int) from token_ledger where user_id = p.id and kind in ('scout_deal','scout_review')),
    'deals_with_me', (select count(*) from deals d where d.scout_id = p.id and d.talent_id = auth.uid()),
    'first_contact', (select min(c.created_at) from conversations c where c.scout_id = p.id and c.talent_id = auth.uid()))
  from profiles p left join scout_details sd on sd.id = p.id
  where p.id = p_scout and p.deleted_at is null
    and exists (select 1 from conversations c where c.scout_id = p_scout and c.talent_id = auth.uid());
$$;
revoke execute on function public.scout_card(uuid) from public, anon;
grant execute on function public.scout_card(uuid) to authenticated;

-- ───────────── 3. Talent sign-up fields ─────────────
alter table public.talents add column if not exists employees      smallint;
alter table public.talents add column if not exists declared_at    timestamptz;
alter table public.talents add column if not exists frequency      text;
alter table public.talents add column if not exists start_price_nis int;
alter table public.talents add column if not exists price_note     text;
alter table public.talents add column if not exists cancel_policy  text;
alter table public.talents drop constraint if exists talents_employees_check;
alter table public.talents add constraint talents_employees_check check (employees is null or employees between 0 and 2);
alter table public.talents drop constraint if exists talents_frequency_check;
alter table public.talents add constraint talents_frequency_check check (frequency is null or frequency in ('once','weekly','monthly','flexible'));
alter table public.talents drop constraint if exists talents_start_price_check;
alter table public.talents add constraint talents_start_price_check check (start_price_nis is null or start_price_nis >= 50);
alter table public.talents drop constraint if exists talents_price_note_check;
alter table public.talents add constraint talents_price_note_check check (price_note is null or length(price_note) <= 120);
alter table public.talents drop constraint if exists talents_cancel_policy_check;
alter table public.talents add constraint talents_cancel_policy_check check (cancel_policy is null or cancel_policy in ('flexible','moderate','strict'));

-- Sign up as a talent with a code: enters right away (as a scout too); the talent waits for approval.
-- More than 2 employees: not a private person, so no sign-up. The declaration is required.
create or replace function public.register_talent(p_code text, p_name text, p_settlement text, p_marketing boolean,
                                                  p_employees int, p_declared boolean)
returns text language plpgsql security definer set search_path = public as $$
declare r text;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if (select role from invites where code = upper(trim(p_code))) = 'talent'
     and not coalesce((select admin from invites where code = upper(trim(p_code))), false) then
    if p_employees is null or p_employees > 2 or p_employees < 0 then raise exception 'private only'; end if;
    if not coalesce(p_declared, false) then raise exception 'declaration needed'; end if;
  end if;
  r := public.redeem_invite(p_code, p_name, p_settlement, p_marketing);
  -- lets the guards below accept the sign-up fields, for this transaction only
  perform set_config('talent.signup', '1', true);
  update profiles set terms_at = coalesce(terms_at, now()) where id = auth.uid();
  if r = 'talent' then
    update talents set employees = p_employees, declared_at = coalesce(declared_at, now()) where id = auth.uid();
  end if;
  perform set_config('talent.signup', '', true);
  return r;
end $$;
revoke execute on function public.register_talent(text,text,text,boolean,int,boolean) from public, anon;
grant execute on function public.register_talent(text,text,text,boolean,int,boolean) to authenticated;

-- The sign-up details a talent declared can't be edited afterwards
create or replace function public.guard_talent_declared() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (new.declared_at is distinct from old.declared_at) and not public.is_admin()
     and coalesce(current_setting('talent.signup', true), '') <> '1' then
    raise exception 'declaration is fixed';
  end if;
  if new.employees is distinct from old.employees and (new.employees is null) and not public.is_admin() then
    raise exception 'employees needed';
  end if;
  return new;
end $$;
revoke execute on function public.guard_talent_declared() from public, anon, authenticated;
drop trigger if exists talents_declared_guard on public.talents;
create trigger talents_declared_guard before update on public.talents
  for each row execute function public.guard_talent_declared();

-- Discover cards carry the new fields (appended at the end)
create or replace view public.talent_cards with (security_invoker = on) as
select t.id, p.display_name, p.avatar_url, p.settlement, p.shabbat_keeper, p.bio,
       t.category_id, t.headline, t.work_mode, t.travel_km, t.availability,
       t.lat, t.lng, t.share_exact,
       (select round(avg(r.rating)::numeric, 1) from reviews r where r.talent_id = t.id) as rating,
       (select count(*) from reviews r where r.talent_id = t.id) as review_count,
       t.media,
       p.is_demo,
       t.frequency, t.start_price_nis, t.price_note, t.cancel_policy
  from talents t join profiles p on p.id = t.id
 where t.status = 'approved' and p.deleted_at is null
   and exists (select 1 from jsonb_array_elements(t.media) e where e->>'type' = 'image');
grant select on public.talent_cards to anon, authenticated;

-- ───────────── 4. Cancellation ─────────────
-- Full refund when cancelled early enough, half in the middle window, nothing after:
--   flexible: full up to 24h before, then half
--   moderate: full up to 3 days before, half up to 24h, then nothing
--   strict:   full up to 7 days before, half up to 3 days, then nothing
-- A deal without a date, or a talent without a policy: full refund. The talent cancelling: always full.
create or replace function public.refund_pct(p_policy text, p_hours numeric) returns int
language sql immutable as $$
  select case
    when p_hours is null or p_policy is null then 100
    when p_policy = 'flexible' then case when p_hours >= 24 then 100 else 50 end
    when p_policy = 'moderate' then case when p_hours >= 72 then 100 when p_hours >= 24 then 50 else 0 end
    when p_policy = 'strict'   then case when p_hours >= 168 then 100 when p_hours >= 72 then 50 else 0 end
    else 100 end;
$$;

-- The offer keeps the policy that was in force when it was sent
alter table public.offers add column if not exists cancel_policy text;
create or replace function public.offer_policy() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.cancel_policy := (select t.cancel_policy from conversations c join talents t on t.id = c.talent_id
                         where c.id = new.conversation_id);
  return new;
end $$;
revoke execute on function public.offer_policy() from public, anon, authenticated;
drop trigger if exists offers_policy on public.offers;
create trigger offers_policy before insert on public.offers
  for each row execute function public.offer_policy();

alter table public.deals add column if not exists cancelled_at timestamptz;
alter table public.deals add column if not exists cancelled_by text;
alter table public.deals add column if not exists refund_nis   int;
alter table public.deals drop constraint if exists deals_cancelled_by_check;
alter table public.deals add constraint deals_cancelled_by_check check (cancelled_by is null or cancelled_by in ('talent','scout'));

-- A cancelled deal is closed: nothing more is marked on it
create or replace function public.deal_cancel_lock() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.cancelled_at is not null then raise exception 'deal cancelled'; end if;
  return new;
end $$;
revoke execute on function public.deal_cancel_lock() from public, anon, authenticated;
drop trigger if exists deals_cancel_lock on public.deals;
create trigger deals_cancel_lock before update on public.deals
  for each row execute function public.deal_cancel_lock();

-- What a cancellation would refund now (shown before confirming)
create or replace function public.cancel_quote(p_deal uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare d deals; o offers; side text; pct int; paid boolean;
begin
  select * into d from deals where id = p_deal;
  if d.id is null or auth.uid() not in (d.talent_id, d.scout_id) then raise exception 'not your deal'; end if;
  select * into o from offers where id = d.offer_id;
  side := case when auth.uid() = d.talent_id then 'talent' else 'scout' end;
  pct := case when side = 'talent' then 100
              else public.refund_pct(o.cancel_policy, extract(epoch from (o.scheduled_for - now())) / 3600) end;
  paid := d.scout_paid_at is not null or d.talent_paid_at is not null;
  return jsonb_build_object('side', side, 'policy', o.cancel_policy, 'pct', pct, 'paid', paid,
                            'refund_nis', case when paid then round(d.price_nis * pct / 100.0)::int else 0 end,
                            'price_nis', d.price_nis, 'scheduled_for', o.scheduled_for,
                            'can_cancel', d.cancelled_at is null and d.talent_done_at is null and d.scout_received_at is null);
end $$;
revoke execute on function public.cancel_quote(uuid) from public, anon;
grant execute on function public.cancel_quote(uuid) to authenticated;

create or replace function public.cancel_deal(p_deal uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d deals; q jsonb; c uuid; who text; pol text;
begin
  select * into d from deals where id = p_deal for update;
  q := public.cancel_quote(p_deal);
  if not (q->>'can_cancel')::boolean then raise exception 'cannot cancel'; end if;
  select conversation_id into c from offers where id = d.offer_id;
  update deals set cancelled_at = now(), cancelled_by = q->>'side', refund_nis = (q->>'refund_nis')::int where id = p_deal;
  who := case when q->>'side' = 'talent' then 'הכישרון' else 'הסקאוט/ית' end;
  pol := case q->>'policy' when 'flexible' then 'גמישה' when 'moderate' then 'בינונית' when 'strict' then 'קפדנית' else null end;
  insert into messages(conversation_id, kind, body) values (c, 'system',
    '❌ עסקה #' || d.number || ' בוטלה על ידי ' || who || '. ' ||
    case when not (q->>'paid')::boolean then 'לא סומן תשלום, אין מה להחזיר.'
         else 'לפי ' || coalesce('מדיניות ביטול ' || pol, 'התנאים') || ': החזר של ₪' || (q->>'refund_nis') ||
              ' (' || (q->>'pct') || '%). ההחזר עובר ישירות בין הצדדים.' end);
  return q;
end $$;
revoke execute on function public.cancel_deal(uuid) from public, anon;
grant execute on function public.cancel_deal(uuid) to authenticated;

-- My deals now say if a deal was cancelled (new columns at the end)
drop function if exists public.my_deals();
create or replace function public.my_deals() returns table (
  id uuid, number bigint, conversation_id uuid, title text, price_nis int, scheduled_for timestamptz, created_at timestamptz,
  i_am text, other_name text, scout_paid_at timestamptz, talent_paid_at timestamptz, talent_done_at timestamptz, scout_received_at timestamptz, reviewed boolean,
  cancelled_at timestamptz, cancelled_by text, refund_nis int)
language sql stable security definer set search_path = public as $$
  select d.id, d.number, o.conversation_id, o.title, d.price_nis, o.scheduled_for, d.created_at,
         case when d.talent_id = auth.uid() then 'talent' else 'scout' end,
         case when d.talent_id = auth.uid() then sp.display_name else tp.display_name end,
         d.scout_paid_at, d.talent_paid_at, d.talent_done_at, d.scout_received_at,
         exists (select 1 from reviews r where r.deal_id = d.id),
         d.cancelled_at, d.cancelled_by, d.refund_nis
    from deals d join offers o on o.id = d.offer_id
    join profiles tp on tp.id = d.talent_id join profiles sp on sp.id = d.scout_id
   where auth.uid() in (d.talent_id, d.scout_id)
   order by d.created_at desc;
$$;
revoke execute on function public.my_deals() from public, anon;
grant execute on function public.my_deals() to authenticated;

-- ───────────── 5. Admin: people waiting for entry ─────────────
create or replace function public.admin_people(p_access text default 'pending')
returns table (id uuid, display_name text, avatar_url text, settlement text, role text, access text,
               age_range text, interests text[], created_at timestamptz, access_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  return query
  select p.id, p.display_name, p.avatar_url, p.settlement, p.role, p.access,
         public.age_range(sd.birth_year), sd.interests, p.created_at, p.access_at
    from profiles p left join scout_details sd on sd.id = p.id
   where p.deleted_at is null and (p_access is null or p.access = p_access)
   order by p.created_at desc
   limit 500;
end $$;
revoke execute on function public.admin_people(text) from public, anon;
grant execute on function public.admin_people(text) to authenticated;

create or replace function public.admin_set_access(p_user uuid, p_access text, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  if p_access not in ('pending','approved','rejected') then raise exception 'bad access'; end if;
  update profiles set access = p_access, access_at = now() where id = p_user;
  perform public.admin_log('user_' || p_access, 'user', p_user, p_note);
end $$;
revoke execute on function public.admin_set_access(uuid,text,text) from public, anon;
grant execute on function public.admin_set_access(uuid,text,text) to authenticated;

-- The numbers page counts people waiting for entry too
create or replace function public.admin_stats() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  return jsonb_build_object(
    'scouts',          (select count(*) from profiles where deleted_at is null and role = 'scout' and not is_admin),
    'talents',         (select count(*) from profiles where deleted_at is null and role = 'talent' and not is_admin),
    'admins',          (select count(*) from profiles where deleted_at is null and is_admin),
    'signups_7d',      (select count(*) from profiles where created_at > now() - interval '7 days'),
    'waiting_entry',   (select count(*) from profiles where deleted_at is null and access = 'pending'),
    'pending',         (select count(*) from talents where status = 'pending'),
    'approved',        (select count(*) from talents where status = 'approved'),
    'in_discover',     (select count(*) from talent_cards),
    'conversations',   (select count(*) from conversations),
    'offers',          (select count(*) from offers),
    'deals',           (select count(*) from deals),
    'deals_done',      (select count(*) from deals where scout_received_at is not null),
    'deals_cancelled', (select count(*) from deals where cancelled_at is not null),
    'reviews',         (select count(*) from reviews),
    'open_reports',    (select count(*) from reports where status = 'open'),
    'live_reels',      (select count(*) from media_posts where kind = 'reel' and expires_at > now()),
    'live_stories',    (select count(*) from media_posts where kind = 'story' and expires_at > now()),
    'invites_left',    (select coalesce(sum(max_uses - uses), 0) from invites where expires_at is null or expires_at > now())
  );
end $$;
revoke execute on function public.admin_stats() from public, anon;
grant execute on function public.admin_stats() to authenticated;
