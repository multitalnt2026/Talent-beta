-- 0014 (11.12.2026): "my talent" performance, inquiries with a scout card, deal and review lists.

-- ── Views of a talent page or a reel. One count per signed-in person per day (guests are not counted).
create table if not exists public.talent_views (
  talent_id uuid not null references public.talents(id) on delete cascade,
  viewer_id uuid not null references public.profiles(id) on delete cascade,
  post_id   uuid references public.media_posts(id) on delete cascade,
  day       date not null default (now() at time zone 'Asia/Jerusalem')::date
);
create unique index if not exists talent_views_once on public.talent_views(talent_id, viewer_id, coalesce(post_id, '00000000-0000-0000-0000-000000000000'::uuid), day);
create index if not exists talent_views_talent on public.talent_views(talent_id, day);
alter table public.talent_views enable row level security;
-- nobody reads or writes the rows directly: log_view() writes, my_talent_stats() counts
revoke all on public.talent_views from anon, authenticated;

create or replace function public.log_view(p_talent uuid, p_post uuid default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or auth.uid() = p_talent then return; end if;
  if p_post is not null and not exists (select 1 from media_posts where id = p_post and talent_id = p_talent) then return; end if;
  if not exists (select 1 from talents where id = p_talent and status = 'approved') then return; end if;
  insert into talent_views(talent_id, viewer_id, post_id) values (p_talent, auth.uid(), p_post) on conflict do nothing;
end $$;
revoke execute on function public.log_view(uuid, uuid) from public, anon;
grant execute on function public.log_view(uuid, uuid) to authenticated;

-- The talent's own numbers: all time and the last 30 days
create or replace function public.my_talent_stats() returns jsonb
language sql stable security definer set search_path = public as $$
  with me as (select auth.uid() as id), since as (select (now() at time zone 'Asia/Jerusalem')::date - 30 as d)
  select jsonb_build_object(
    'page_views',  (select count(*) from talent_views v, me where v.talent_id = me.id and v.post_id is null),
    'page_views_30', (select count(*) from talent_views v, me, since where v.talent_id = me.id and v.post_id is null and v.day > since.d),
    'reel_views',  (select count(*) from talent_views v, me where v.talent_id = me.id and v.post_id is not null),
    'reel_views_30', (select count(*) from talent_views v, me, since where v.talent_id = me.id and v.post_id is not null and v.day > since.d),
    'likes',       (select count(*) from likes l, me where l.talent_id = me.id),
    'saves',       (select count(*) from saves s, me where s.talent_id = me.id),
    'post_likes',  (select count(*) from post_likes pl join media_posts p on p.id = pl.post_id, me where p.talent_id = me.id),
    'comments',    (select count(*) from post_comments c join media_posts p on p.id = c.post_id, me where p.talent_id = me.id and c.user_id <> me.id),
    'inquiries',   (select count(*) from conversations c, me where c.talent_id = me.id),
    'deals_done',  (select count(*) from deals d, me where d.talent_id = me.id and d.talent_done_at is not null and d.scout_received_at is not null))
  from me where me.id is not null;
$$;
revoke execute on function public.my_talent_stats() from public, anon;
grant execute on function public.my_talent_stats() to authenticated;

-- ── A scout's card, for a talent the scout wrote to (only what the scout's profile says talents see)
create or replace function public.scout_card(p_scout uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', p.id, 'name', split_part(p.display_name, ' ', 1), 'avatar_url', p.avatar_url, 'settlement', p.settlement,
    'since', p.created_at,
    'level', (select public.scout_level_of(coalesce(sum(delta), 0)::int) from token_ledger where user_id = p.id and kind in ('scout_deal','scout_review')),
    'deals_with_me', (select count(*) from deals d where d.scout_id = p.id and d.talent_id = auth.uid()),
    'first_contact', (select min(c.created_at) from conversations c where c.scout_id = p.id and c.talent_id = auth.uid()))
  from profiles p
  where p.id = p_scout and p.deleted_at is null
    and exists (select 1 from conversations c where c.scout_id = p_scout and c.talent_id = auth.uid());
$$;
revoke execute on function public.scout_card(uuid) from public, anon;
grant execute on function public.scout_card(uuid) to authenticated;

-- ── My deals (either side), newest first, with what and with whom
create or replace function public.my_deals() returns table (
  id uuid, number bigint, conversation_id uuid, title text, price_nis int, scheduled_for timestamptz, created_at timestamptz,
  i_am text, other_name text, scout_paid_at timestamptz, talent_paid_at timestamptz, talent_done_at timestamptz, scout_received_at timestamptz, reviewed boolean)
language sql stable security definer set search_path = public as $$
  select d.id, d.number, o.conversation_id, o.title, d.price_nis, o.scheduled_for, d.created_at,
         case when d.talent_id = auth.uid() then 'talent' else 'scout' end,
         case when d.talent_id = auth.uid() then sp.display_name else tp.display_name end,
         d.scout_paid_at, d.talent_paid_at, d.talent_done_at, d.scout_received_at,
         exists (select 1 from reviews r where r.deal_id = d.id)
    from deals d join offers o on o.id = d.offer_id
    join profiles tp on tp.id = d.talent_id join profiles sp on sp.id = d.scout_id
   where auth.uid() in (d.talent_id, d.scout_id)
   order by d.created_at desc;
$$;
revoke execute on function public.my_deals() from public, anon;
grant execute on function public.my_deals() to authenticated;

-- ── The calendar: my offers that have a date (sent or accepted), either side
create or replace function public.my_calendar(p_from timestamptz, p_to timestamptz) returns table (
  offer_id uuid, conversation_id uuid, title text, price_nis int, scheduled_for timestamptz, status text, i_am text, other_name text)
language sql stable security definer set search_path = public as $$
  select o.id, o.conversation_id, o.title, o.price_nis, o.scheduled_for, o.status,
         case when c.talent_id = auth.uid() then 'talent' else 'scout' end,
         case when c.talent_id = auth.uid() then sp.display_name else tp.display_name end
    from offers o join conversations c on c.id = o.conversation_id
    join profiles tp on tp.id = c.talent_id join profiles sp on sp.id = c.scout_id
   where auth.uid() in (c.talent_id, c.scout_id) and o.status in ('sent','accepted')
     and o.scheduled_for >= p_from and o.scheduled_for < p_to
   order by o.scheduled_for;
$$;
revoke execute on function public.my_calendar(timestamptz, timestamptz) from public, anon;
grant execute on function public.my_calendar(timestamptz, timestamptz) to authenticated;
