-- Rollback of 0018_security_age_stage_a.sql: brings the schema back to how it was after 0017.
-- Not a migration. Run by hand only if stage A has to be undone (and only if stage B was not applied).
-- What can NOT come back (on purpose): exact map points that were rounded (production had none),
-- and admin invites that 0018 closed (production had one; reopen it by hand if needed).
-- Birth dates and parent approvals collected after 0018 are deleted with their tables: export them first if needed.

begin;

-- 3. payment details: per-offer details go back into the offers rows
drop trigger if exists offers_pay_move on public.offers;
update public.offers o set pay_link = p.pay_link, bit_phone = p.bit_phone from public.offer_payment p where p.offer_id = o.id;
drop table if exists public.offer_payment;
drop function if exists public.offer_pay_move();
drop policy if exists "payment chat" on public.talent_payment;
create policy "payment chat" on public.talent_payment for select using (
  is_admin() or exists (select 1 from conversations c
                         where c.talent_id = talent_payment.talent_id and c.scout_id = auth.uid()));

-- 4. promoted_talents back to the old view
drop view if exists public.promoted_talents;
create view public.promoted_talents as
select f.talent_id, f.kind, max(f.until) as until
  from public.talent_features f join public.talent_cards c on c.id = f.talent_id
 where f.kind in ('boost','week') and f.until > now()
 group by f.talent_id, f.kind;
grant select on public.promoted_talents to anon, authenticated;
drop function if exists public.promoted_list();

-- 1. location
drop trigger if exists talents_location_guard on public.talents;
drop function if exists public.talent_location_guard();

-- 2. invites
drop trigger if exists invites_expiry_guard on public.invites;
drop function if exists public.invite_expiry_guard();
drop function if exists public.admin_invites();
drop function if exists public.admin_cancel_invite(uuid, text);
drop index if exists public.invites_id;
alter table public.invites drop column if exists id;

-- 6. age
drop trigger if exists talents_minor_guard on public.talents;
drop function if exists public.guard_minor_approval();
drop function if exists public.admin_parent_ok(uuid, text);
drop function if exists public.register_scout(text, text, date, text[], boolean);
drop function if exists public.register_talent(text, text, text, boolean, int, boolean, date);
drop function if exists public.save_scout_details(text[]);

create or replace function public.save_scout_details(p_age int, p_interests text[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from profiles where id = auth.uid() and deleted_at is null) then raise exception 'not signed in'; end if;
  if p_age is not null and (p_age < 18 or p_age > 110) then raise exception 'under 18'; end if;
  insert into scout_details(id, birth_year, interests)
       values (auth.uid(), case when p_age is not null then extract(year from now())::int - p_age end, coalesce(p_interests, '{}'))
  on conflict (id) do update set birth_year = excluded.birth_year, interests = excluded.interests;
end $$;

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

drop function if exists public.admin_people(text);
create function public.admin_people(p_access text default 'pending')
returns table(id uuid, display_name text, avatar_url text, settlement text, role text, access text,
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

drop function if exists public.admin_talents();
create function public.admin_talents()
returns table(id uuid, display_name text, settlement text, category_id text, headline text, bio text, status text,
              media jsonb, created_at timestamptz, approved_at timestamptz, approved_by_name text, is_admin boolean,
              is_demo boolean, items int, posts int)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  return query
  select t.id, p.display_name, p.settlement, t.category_id, t.headline, p.bio, t.status, t.media,
         t.created_at, t.approved_at, ap.display_name, p.is_admin, p.is_demo,
         (select count(*)::int from catalog_items ci where ci.talent_id = t.id),
         (select count(*)::int from media_posts mp where mp.talent_id = t.id and mp.expires_at > now())
    from talents t join profiles p on p.id = t.id left join profiles ap on ap.id = t.approved_by
   where p.deleted_at is null
   order by (t.status = 'pending') desc, t.created_at desc;
end $$;
revoke execute on function public.admin_talents() from public, anon;
grant execute on function public.admin_talents() to authenticated;

create or replace function public.age_range(p_birth_year int) returns text
language sql stable as $$
  select case when p_birth_year is null then null
              else (select case when a < 25 then '18–24' when a < 35 then '25–34' when a < 45 then '35–44'
                                when a < 55 then '45–54' when a < 65 then '55–64' else '65+' end
                      from (select extract(year from now())::int - p_birth_year as a) s) end;
$$;
alter function public.age_range(int) reset search_path;
drop function if exists public.public_age_range(uuid);
drop function if exists public.age_bucket(int);
drop function if exists public.check_birth(date);
drop function if exists public.is_minor(uuid);
drop table if exists public.parent_approvals;
drop table if exists public.user_birthdates;
drop function if exists public.age_on(date);
drop function if exists public.il_today();
drop function if exists public.min_age();

-- 5. search_path and table grants
alter function public.refund_pct(text, numeric) reset search_path;
alter function public.scout_level_of(int) reset search_path;
-- TRUNCATE / REFERENCES / TRIGGER stay revoked: nothing used them.

commit;
