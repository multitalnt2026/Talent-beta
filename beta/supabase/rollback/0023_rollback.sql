-- Rollback of 0023_minors_protection.sql. Run ONLY with the owner's approval, after a backup.
-- Puts back the exact functions, policies and triggers from before 0023 (taken from a database at 0022),
-- and removes what 0023 added. What it keeps on purpose (removing it would lose data):
--   * the new columns of parent_approvals (name, e-mail, version, revoke details) stay, unused;
--   * deals cancelled by the system keep cancelled_by = 'system', so the wider check on deals stays.
-- What changes for users: minors' talents need an admin's approval again (the old admin_parent_ok path),
-- and a talent whose parent revoked is NOT shown again: the revoked approvals are deleted first.
begin;

-- 1. a revoked approval must not count as approved under the old rules
delete from public.parent_approvals where revoked_at is not null;

-- 2. the functions, policies and triggers as they were before 0023
-- accept_offer(uuid)
CREATE OR REPLACE FUNCTION public.accept_offer(p_offer uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare o offers; c conversations; d uuid;
begin
  select * into o from offers where id = p_offer for update;
  select * into c from conversations where id = o.conversation_id;
  if c.scout_id <> auth.uid() then raise exception 'not your offer'; end if;
  if o.status <> 'sent' then raise exception 'offer is %', o.status; end if;
  update offers set status = 'accepted' where id = p_offer;
  insert into deals(offer_id, talent_id, scout_id, price_nis)
       values (p_offer, c.talent_id, c.scout_id, o.price_nis) returning id into d;
  insert into messages(conversation_id, kind, body)
       values (c.id, 'system', 'ההצעה אושרה. נוצר אישור עסקה. התשלום בבטא נעשה מחוץ לאפליקציה.');
  return d;
end $function$;
revoke all on function accept_offer(uuid) from public, anon, authenticated, service_role;
grant execute on function accept_offer(uuid) to authenticated;
grant execute on function accept_offer(uuid) to service_role;

-- admin_people(text)
drop function if exists public.admin_people(p_access text);
CREATE OR REPLACE FUNCTION public.admin_people(p_access text DEFAULT 'pending'::text)
 RETURNS TABLE(id uuid, display_name text, avatar_url text, settlement text, role text, access text, age_range text, interests text[], created_at timestamp with time zone, access_at timestamp with time zone, minor boolean, age_known boolean, parent_ok boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$;
revoke all on function admin_people(text) from public, anon, authenticated, service_role;
grant execute on function admin_people(text) to authenticated;
grant execute on function admin_people(text) to service_role;

-- admin_reports()
drop function if exists public.admin_reports();
CREATE OR REPLACE FUNCTION public.admin_reports()
 RETURNS TABLE(id uuid, status text, reason text, details text, created_at timestamp with time zone, target_type text, target_id uuid, reporter text, target_label text, target_talent uuid)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  return query
  select r.id, r.status, r.reason, r.details, r.created_at, r.target_type, r.target_id,
         rp.display_name,
         case r.target_type
           when 'profile' then (select p.display_name from profiles p where p.id = r.target_id)
           when 'message' then (select left(m.body, 140) from messages m where m.id = r.target_id)
           when 'media' then (select coalesce(mp.caption, mp.kind) from media_posts mp where mp.id = r.target_id)
           when 'review' then (select repeat('★', v.rating) || ' · ' || coalesce(left(v.body, 140), 'בלי טקסט') from reviews v where v.id = r.target_id)
           when 'conversation' then (select tp.display_name || ' ↔ ' || sp.display_name
                                       from conversations c join profiles tp on tp.id = c.talent_id
                                       join profiles sp on sp.id = c.scout_id where c.id = r.target_id)
         end,
         case r.target_type
           when 'profile' then r.target_id
           when 'media' then (select mp.talent_id from media_posts mp where mp.id = r.target_id)
           when 'review' then (select v.talent_id from reviews v where v.id = r.target_id)
           when 'conversation' then (select c.talent_id from conversations c where c.id = r.target_id)
         end
    from reports r join profiles rp on rp.id = r.reporter_id
   order by (r.status = 'open') desc, r.created_at desc;
end $function$;
revoke all on function admin_reports() from public, anon, authenticated, service_role;
grant execute on function admin_reports() to authenticated;
grant execute on function admin_reports() to service_role;

-- admin_talents()
drop function if exists public.admin_talents();
CREATE OR REPLACE FUNCTION public.admin_talents()
 RETURNS TABLE(id uuid, display_name text, settlement text, category_id text, headline text, bio text, status text, media jsonb, created_at timestamp with time zone, approved_at timestamp with time zone, approved_by_name text, is_admin boolean, is_demo boolean, items integer, posts integer, minor boolean, age_known boolean, parent_ok boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$;
revoke all on function admin_talents() from public, anon, authenticated, service_role;
grant execute on function admin_talents() to authenticated;
grant execute on function admin_talents() to service_role;

-- check_birth(date)
CREATE OR REPLACE FUNCTION public.check_birth(p_birth date)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
declare a int;
begin
  if p_birth is null or p_birth < date '1900-01-01' or p_birth > public.il_today() then
    raise exception 'bad birth date';
  end if;
  a := public.age_on(p_birth);
  if a > 120 then raise exception 'bad birth date'; end if;
  if a < public.min_age() then raise exception 'under 16'; end if;
  return a;
end $function$;
revoke all on function check_birth(date) from public, anon, authenticated, service_role;
grant execute on function check_birth(date) to service_role;

-- guard_minor_approval()
CREATE OR REPLACE FUNCTION public.guard_minor_approval()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if new.status = 'approved' and old.status is distinct from 'approved'
     and public.is_minor(new.id)
     and not exists (select 1 from parent_approvals where user_id = new.id) then
    raise exception 'parent approval needed';
  end if;
  return new;
end $function$;
revoke all on function guard_minor_approval() from public, anon, authenticated, service_role;
grant execute on function guard_minor_approval() to service_role;

-- scout_card(uuid)
CREATE OR REPLACE FUNCTION public.scout_card(p_scout uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$;
revoke all on function scout_card(uuid) from public, anon, authenticated, service_role;
grant execute on function scout_card(uuid) to authenticated;
grant execute on function scout_card(uuid) to service_role;

-- talent_visible(uuid)
CREATE OR REPLACE FUNCTION public.talent_visible(t uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (select 1 from talents where id = t
                  and (status = 'approved' or id = auth.uid() or public.is_admin()));
$function$;
revoke all on function talent_visible(uuid) from public, anon, authenticated, service_role;
grant execute on function talent_visible(uuid) to public;
grant execute on function talent_visible(uuid) to anon;
grant execute on function talent_visible(uuid) to authenticated;
grant execute on function talent_visible(uuid) to service_role;

-- admin_parent_ok(uuid,text)
CREATE OR REPLACE FUNCTION public.admin_parent_ok(p_user uuid, p_note text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  if length(trim(coalesce(p_note, ''))) < 3 then raise exception 'note needed'; end if;
  if not exists (select 1 from profiles where id = p_user and deleted_at is null) then raise exception 'no such user'; end if;
  insert into parent_approvals(user_id, approved_by, note) values (p_user, auth.uid(), trim(p_note))
  on conflict (user_id) do update set approved_by = excluded.approved_by, note = excluded.note, at = now();
  perform public.admin_log('parent_ok', 'user', p_user, trim(p_note));
end $function$;
revoke all on function admin_parent_ok(uuid,text) from public, anon, authenticated, service_role;
grant execute on function admin_parent_ok(uuid,text) to authenticated;
grant execute on function admin_parent_ok(uuid,text) to service_role;

-- is_minor(uuid)
CREATE OR REPLACE FUNCTION public.is_minor(p_user uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce((select public.age_on(b.birth_date) < 18 from user_birthdates b where b.user_id = p_user), false)
$function$;
revoke all on function is_minor(uuid) from public, anon, authenticated, service_role;
grant execute on function is_minor(uuid) to service_role;

-- age_on(date)
CREATE OR REPLACE FUNCTION public.age_on(p_birth date)
 RETURNS integer
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select case when p_birth is null then null else extract(year from age(public.il_today(), p_birth))::int end
$function$;
revoke all on function age_on(date) from public, anon, authenticated, service_role;
grant execute on function age_on(date) to public;
grant execute on function age_on(date) to anon;
grant execute on function age_on(date) to authenticated;
grant execute on function age_on(date) to service_role;

drop policy if exists "talents read" on public.talents;
create policy "talents read" on public.talents for select using (((status = 'approved'::text) OR (id = auth.uid()) OR is_admin()));
drop policy if exists "media write" on public.media_posts;
create policy "media write" on public.media_posts for all using ((talent_id = auth.uid())) with check ((talent_id = auth.uid()));
drop policy if exists "catalog write" on public.catalog_items;
create policy "catalog write" on public.catalog_items for all using ((talent_id = auth.uid())) with check ((talent_id = auth.uid()));
drop policy if exists "offer send" on public.offers;
create policy "offer send" on public.offers for insert with check ((EXISTS ( SELECT 1
   FROM conversations c
  WHERE ((c.id = offers.conversation_id) AND (c.talent_id = auth.uid())))));
drop trigger if exists talent_payment_guard on public.talent_payment;
drop trigger if exists offer_payment_guard on public.offer_payment;
drop trigger if exists profiles_purge_parent on public.profiles;
-- deals_cancelled_by_check before 0023 was: CHECK (((cancelled_by IS NULL) OR (cancelled_by = ANY (ARRAY['talent'::text, 'scout'::text]))))

-- 3. what 0023 added
drop function if exists public.admin_minors_signup();
drop function if exists public.admin_parent_info(uuid);
drop function if exists public.admin_parent_revoke(uuid,text);
drop function if exists public.admin_set_minors_signup(boolean,text);
drop function if exists public.my_parent_status();
drop function if exists public.parent_consent_confirm(text,text,boolean,text);
drop function if exists public.parent_consent_create(uuid,text);
drop function if exists public.parent_consent_info(text);
drop function if exists public.parent_consent_revoke(text,text);
drop function if exists public.parent_revoke_effects(uuid,text);
drop function if exists public.report_has_minor(text,uuid,uuid);
drop function if exists public.set_my_birth_date(date);
drop function if exists public.talent_payment_guard();
drop function if exists public.offer_payment_guard();
drop function if exists public.purge_parent_requests();
drop function if exists public.me_minor_blocked();
drop function if exists public.minor_blocked(uuid);
drop function if exists public.talent_listed(uuid);
drop function if exists public.parent_ok(uuid);
drop function if exists public.minors_signup_open();
drop table if exists public.parent_consent_requests;
drop table if exists public.app_settings;

commit;
