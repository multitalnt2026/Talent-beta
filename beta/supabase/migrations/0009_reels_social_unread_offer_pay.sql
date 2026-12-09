-- Talent beta, 9.12.2026:
-- 1. Reels: likes with a count, comments with a count, likes on comments.
--    Anyone signed in can comment and like. Only the talent who posted the reel can reply to a comment
--    (one level of replies, public, under the comment).
-- 2. Chats: each side's "read up to" time, so unread chats stand out in the list.
-- 3. Offer cards carry the talent's payment details for that offer (filled from "how I get paid",
--    can be changed for one offer).

-- ───────────── 1. Reels: likes and comments ─────────────
create table if not exists public.post_likes (
  post_id uuid not null references public.media_posts(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  at      timestamptz not null default now(),
  primary key (post_id, user_id)
);
create table if not exists public.post_comments (
  id         uuid primary key default gen_random_uuid(),
  post_id    uuid not null references public.media_posts(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  parent_id  uuid references public.post_comments(id) on delete cascade,
  body       text not null check (length(btrim(body)) between 1 and 500),
  created_at timestamptz not null default now()
);
create index if not exists post_comments_post on public.post_comments(post_id, created_at);
create table if not exists public.comment_likes (
  comment_id uuid not null references public.post_comments(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  at         timestamptz not null default now(),
  primary key (comment_id, user_id)
);

-- A comment goes on a live reel; a reply only by the reel's talent, under a top-level comment of the same reel
create or replace function public.post_comment_check() returns trigger
language plpgsql security definer set search_path = public as $$
declare m media_posts; p post_comments;
begin
  new.created_at := now();
  select * into m from media_posts where id = new.post_id;
  if m.id is null or m.kind <> 'reel' or (m.expires_at is not null and m.expires_at <= now()) then
    raise exception 'reel not found';
  end if;
  if not exists (select 1 from profiles where id = new.user_id and deleted_at is null) then
    raise exception 'signed-up users only';
  end if;
  if new.parent_id is not null then
    if new.user_id <> m.talent_id then raise exception 'only the talent can reply'; end if;
    select * into p from post_comments where id = new.parent_id;
    if p.id is null or p.post_id <> new.post_id or p.parent_id is not null then raise exception 'bad reply'; end if;
  end if;
  return new;
end $$;
drop trigger if exists post_comments_check on public.post_comments;
create trigger post_comments_check before insert on public.post_comments
  for each row execute function public.post_comment_check();
revoke execute on function public.post_comment_check() from public, anon, authenticated;

alter table public.post_likes    enable row level security;
alter table public.post_comments enable row level security;
alter table public.comment_likes enable row level security;

-- Read: whoever can see the reel (media_posts' own read rule applies inside the subquery)
drop policy if exists "post likes read" on post_likes;
create policy "post likes read" on post_likes for select using (exists (select 1 from media_posts m where m.id = post_id));
drop policy if exists "post likes add" on post_likes;
create policy "post likes add" on post_likes for insert with check (
  user_id = auth.uid()
  and exists (select 1 from media_posts m where m.id = post_id and m.kind = 'reel')
  and exists (select 1 from profiles p where p.id = auth.uid() and p.deleted_at is null));
drop policy if exists "post likes remove" on post_likes;
create policy "post likes remove" on post_likes for delete using (user_id = auth.uid());

drop policy if exists "comments read" on post_comments;
create policy "comments read" on post_comments for select using (exists (select 1 from media_posts m where m.id = post_id));
drop policy if exists "comments add" on post_comments;
create policy "comments add" on post_comments for insert with check (
  user_id = auth.uid() and exists (select 1 from media_posts m where m.id = post_id));
-- Delete: your own comment, any comment on your own reel, or an admin
drop policy if exists "comments remove" on post_comments;
create policy "comments remove" on post_comments for delete using (
  user_id = auth.uid() or is_admin()
  or exists (select 1 from media_posts m where m.id = post_id and m.talent_id = auth.uid()));

drop policy if exists "comment likes read" on comment_likes;
create policy "comment likes read" on comment_likes for select using (exists (select 1 from post_comments c where c.id = comment_id));
drop policy if exists "comment likes add" on comment_likes;
create policy "comment likes add" on comment_likes for insert with check (
  user_id = auth.uid()
  and exists (select 1 from post_comments c where c.id = comment_id)
  and exists (select 1 from profiles p where p.id = auth.uid() and p.deleted_at is null));
drop policy if exists "comment likes remove" on comment_likes;
create policy "comment likes remove" on comment_likes for delete using (user_id = auth.uid());

grant select on public.post_likes, public.post_comments, public.comment_likes to anon, authenticated;
grant insert, delete on public.post_likes, public.post_comments, public.comment_likes to authenticated;

-- Comments with the writer's name and like counts, oldest first
create or replace view public.comment_cards with (security_invoker = on) as
select c.id, c.post_id, c.user_id, c.parent_id, c.body, c.created_at,
       p.display_name, p.avatar_url,
       (c.user_id = m.talent_id) as by_talent,
       (select count(*) from comment_likes l where l.comment_id = c.id)::int as like_count,
       exists (select 1 from comment_likes l where l.comment_id = c.id and l.user_id = auth.uid()) as liked
  from post_comments c
  join media_posts m on m.id = c.post_id
  join profiles p on p.id = c.user_id
 where p.deleted_at is null;
grant select on public.comment_cards to anon, authenticated;

-- Reels and stories with like and comment counts (new columns at the end)
create or replace view public.post_cards with (security_invoker = on) as
select m.id, m.talent_id, m.kind, m.storage_path, m.media_type, m.caption, m.created_at, m.expires_at,
       c.display_name, c.avatar_url, c.headline, c.category_id, c.settlement, c.is_demo,
       (select count(*) from post_likes l where l.post_id = m.id)::int as like_count,
       (select count(*) from post_comments k where k.post_id = m.id)::int as comment_count,
       exists (select 1 from post_likes l where l.post_id = m.id and l.user_id = auth.uid()) as liked
  from media_posts m join talent_cards c on c.id = m.talent_id
 where m.expires_at > now();
grant select on public.post_cards to anon, authenticated;

-- ───────────── 2. Unread chats ─────────────
alter table public.conversations add column if not exists talent_read_at timestamptz;
alter table public.conversations add column if not exists scout_read_at  timestamptz;
-- chats that exist now start as read
update public.conversations set talent_read_at = coalesce(talent_read_at, now()), scout_read_at = coalesce(scout_read_at, now());

create or replace function public.mark_read(p_conv uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update conversations set talent_read_at = now() where id = p_conv and talent_id = auth.uid();
  update conversations set scout_read_at  = now() where id = p_conv and scout_id  = auth.uid();
end $$;
revoke execute on function public.mark_read(uuid) from public, anon;
grant execute on function public.mark_read(uuid) to authenticated;

-- The list: unread = messages not mine that came after I last opened the chat
create or replace view public.my_conversations with (security_invoker = on) as
select c.id, c.talent_id, c.scout_id,
       tp.display_name as talent_name, sp.display_name as scout_name,
       m.body as last_body, m.kind as last_kind, m.created_at as last_at,
       (select count(*) from messages u
         where u.conversation_id = c.id and u.sender_id is distinct from auth.uid()
           and u.created_at > coalesce(case when c.talent_id = auth.uid() then c.talent_read_at else c.scout_read_at end, '-infinity'::timestamptz)
       )::int as unread
  from conversations c
  join profiles tp on tp.id = c.talent_id
  join profiles sp on sp.id = c.scout_id
  left join lateral (select body, kind, created_at from messages
                      where conversation_id = c.id order by created_at desc limit 1) m on true;

-- ───────────── 3. Payment details on the offer ─────────────
alter table public.offers add column if not exists pay_link  text;
alter table public.offers add column if not exists bit_phone text;
alter table public.offers drop constraint if exists offers_pay_link_check;
alter table public.offers add constraint offers_pay_link_check check (pay_link is null or pay_link ~* '^https://');
