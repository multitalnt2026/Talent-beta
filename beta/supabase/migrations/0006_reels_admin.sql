-- Talent beta: admins' talents go through approval, reels and stories, admin site support.
-- 1. An admin's talent is a real talent: it waits for approval, then appears in discover.
-- 2. Reels stay 7 days, stories 24 hours (the server sets the expiry, not the app).
-- 3. Admin actions go through functions that check "admin" and write a log of who did what.

-- ───────────── 1. Admins' talents need approval ─────────────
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
  -- admins get a talent too (pending, like everyone), so they can switch to the talent view
  if i.role = 'talent' or i.admin then
    insert into talents(id) values (auth.uid());
  end if;
  return i.role;
end $$;
grant execute on function public.redeem_invite(text,text,text,boolean) to authenticated;

create or replace function public.switch_view(p_role text) returns text
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  if p_role not in ('talent','scout') then raise exception 'bad role'; end if;
  update profiles set role = p_role where id = auth.uid();
  insert into talents(id) values (auth.uid()) on conflict (id) do nothing;
  return p_role;
end $$;

-- Admins' talents that were approved automatically go back to waiting for approval
alter table public.talents disable trigger talents_status_guard;
update public.talents t set status = 'pending', approved_at = null, approved_by = null
  from public.profiles p
 where p.id = t.id and p.is_admin and t.status = 'approved' and t.approved_by = t.id;
alter table public.talents enable trigger talents_status_guard;

-- ───────────── 2. Reels and stories ─────────────
alter table public.media_posts add column if not exists media_type text not null default 'video';
alter table public.media_posts drop constraint if exists media_posts_media_type_check;
alter table public.media_posts add constraint media_posts_media_type_check check (media_type in ('image','video'));

-- The server sets how long a post stays: reel 7 days, story 24 hours
create or replace function public.media_post_expiry() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.created_at := now();
  new.expires_at := now() + case when new.kind = 'story' then interval '24 hours' else interval '7 days' end;
  return new;
end $$;
drop trigger if exists media_posts_expiry on public.media_posts;
create trigger media_posts_expiry before insert on public.media_posts
  for each row execute function public.media_post_expiry();

-- Editing a post (the caption) can't change its type or make it live longer
create or replace function public.media_post_keep() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.kind := old.kind; new.created_at := old.created_at; new.expires_at := old.expires_at;
  new.talent_id := old.talent_id;
  return new;
end $$;
drop trigger if exists media_posts_keep on public.media_posts;
create trigger media_posts_keep before update on public.media_posts
  for each row execute function public.media_post_keep();

-- Reels and stories that are live now, from talents that appear in discover
create or replace view public.post_cards with (security_invoker = on) as
select m.id, m.talent_id, m.kind, m.storage_path, m.media_type, m.caption, m.created_at, m.expires_at,
       c.display_name, c.avatar_url, c.headline, c.category_id, c.settlement, c.is_demo
  from media_posts m join talent_cards c on c.id = m.talent_id
 where m.expires_at > now();
grant select on public.post_cards to anon, authenticated;

-- ───────────── 3. Admin site ─────────────
create table if not exists public.admin_actions (
  id          bigserial primary key,
  admin_id    uuid not null references public.profiles(id),
  action      text not null,
  target_type text not null,
  target_id   uuid,
  note        text,
  at          timestamptz not null default now()
);
alter table public.admin_actions enable row level security;
drop policy if exists "admin log read" on public.admin_actions;
create policy "admin log read" on public.admin_actions for select using (public.is_admin());
grant select on public.admin_actions to authenticated;

create or replace function public.admin_log(p_action text, p_type text, p_id uuid, p_note text)
returns void language sql security definer set search_path = public as $$
  insert into admin_actions(admin_id, action, target_type, target_id, note) values (auth.uid(), p_action, p_type, p_id, p_note);
$$;
revoke execute on function public.admin_log(text,text,uuid,text) from public, anon, authenticated;

-- Approve / reject / suspend / bring back a talent
create or replace function public.admin_set_talent_status(p_talent uuid, p_status text, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  if p_status not in ('pending','approved','rejected','suspended') then raise exception 'bad status'; end if;
  update talents set status = p_status,
         approved_at = case when p_status = 'approved' then now() end,
         approved_by = case when p_status = 'approved' then auth.uid() end
   where id = p_talent;
  perform public.admin_log('talent_' || p_status, 'talent', p_talent, p_note);
end $$;

-- Close a report: handled (action taken) or dismissed
create or replace function public.admin_close_report(p_report uuid, p_status text, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  if p_status not in ('open','handled','dismissed') then raise exception 'bad status'; end if;
  update reports set status = p_status where id = p_report;
  perform public.admin_log('report_' || p_status, 'report', p_report, p_note);
end $$;

-- Admins may delete files of posts they take down
drop policy if exists "media admin delete" on storage.objects;
create policy "media admin delete" on storage.objects for delete to authenticated
  using (bucket_id = 'media' and public.is_admin());

-- Take down a reel or story
create or replace function public.admin_remove_post(p_post uuid, p_note text default null)
returns text language plpgsql security definer set search_path = public as $$
declare path text;
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  delete from media_posts where id = p_post returning storage_path into path;
  perform public.admin_log('post_removed', 'media', p_post, p_note);
  return path;
end $$;

-- Reports with who reported and what was reported, in words
create or replace function public.admin_reports()
returns table (id uuid, status text, reason text, details text, created_at timestamptz,
               target_type text, target_id uuid, reporter text, target_label text, target_talent uuid)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  return query
  select r.id, r.status, r.reason, r.details, r.created_at, r.target_type, r.target_id,
         rp.display_name,
         case r.target_type
           when 'profile' then (select p.display_name from profiles p where p.id = r.target_id)
           when 'message' then (select left(m.body, 140) from messages m where m.id = r.target_id)
           when 'media' then (select coalesce(mp.caption, mp.kind) from media_posts mp where mp.id = r.target_id)
           when 'review' then (select left(v.body, 140) from reviews v where v.id = r.target_id)
           when 'conversation' then (select tp.display_name || ' ↔ ' || sp.display_name
                                       from conversations c join profiles tp on tp.id = c.talent_id
                                       join profiles sp on sp.id = c.scout_id where c.id = r.target_id)
         end,
         case r.target_type
           when 'profile' then r.target_id
           when 'media' then (select mp.talent_id from media_posts mp where mp.id = r.target_id)
           when 'conversation' then (select c.talent_id from conversations c where c.id = r.target_id)
         end
    from reports r join profiles rp on rp.id = r.reporter_id
   order by (r.status = 'open') desc, r.created_at desc;
end $$;

-- Every talent with its status, for the admin site
create or replace function public.admin_talents()
returns table (id uuid, display_name text, settlement text, category_id text, headline text, bio text,
               status text, media jsonb, created_at timestamptz, approved_at timestamptz,
               approved_by_name text, is_admin boolean, is_demo boolean, items int, posts int)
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

-- Basic numbers (the metrics list will be agreed and added)
create or replace function public.admin_stats() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  return jsonb_build_object(
    'scouts',          (select count(*) from profiles where deleted_at is null and role = 'scout' and not is_admin),
    'talents',         (select count(*) from profiles where deleted_at is null and role = 'talent' and not is_admin),
    'admins',          (select count(*) from profiles where deleted_at is null and is_admin),
    'signups_7d',      (select count(*) from profiles where created_at > now() - interval '7 days'),
    'pending',         (select count(*) from talents where status = 'pending'),
    'approved',        (select count(*) from talents where status = 'approved'),
    'in_discover',     (select count(*) from talent_cards),
    'conversations',   (select count(*) from conversations),
    'offers',          (select count(*) from offers),
    'deals',           (select count(*) from deals),
    'deals_done',      (select count(*) from deals where scout_received_at is not null),
    'reviews',         (select count(*) from reviews),
    'open_reports',    (select count(*) from reports where status = 'open'),
    'live_reels',      (select count(*) from media_posts where kind = 'reel' and expires_at > now()),
    'live_stories',    (select count(*) from media_posts where kind = 'story' and expires_at > now()),
    'invites_left',    (select coalesce(sum(max_uses - uses), 0) from invites where expires_at is null or expires_at > now())
  );
end $$;

-- Only signed-in users may call the admin functions (each one checks "admin" itself)
revoke execute on function public.admin_set_talent_status(uuid,text,text) from public, anon;
revoke execute on function public.admin_close_report(uuid,text,text) from public, anon;
revoke execute on function public.admin_remove_post(uuid,text) from public, anon;
revoke execute on function public.admin_reports() from public, anon;
revoke execute on function public.admin_talents() from public, anon;
revoke execute on function public.admin_stats() from public, anon;
grant execute on function public.admin_set_talent_status(uuid,text,text) to authenticated;
grant execute on function public.admin_close_report(uuid,text,text) to authenticated;
grant execute on function public.admin_remove_post(uuid,text) to authenticated;
grant execute on function public.admin_reports() to authenticated;
grant execute on function public.admin_talents() to authenticated;
grant execute on function public.admin_stats() to authenticated;

-- Discover: every approved talent with a photo, admins' too. The shadow's is marked "is_demo".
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
   and exists (select 1 from jsonb_array_elements(t.media) e where e->>'type' = 'image');
grant select on public.talent_cards to anon, authenticated;
