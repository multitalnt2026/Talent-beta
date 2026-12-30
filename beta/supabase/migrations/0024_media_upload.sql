-- 0024 · Upload and playback (media-upload)
-- Every photo and video now goes: phone (compressed) → private folder "incoming" → server check (media-verify)
-- → the public "media" bucket, or the private "chat" bucket. The app can no longer write to "media" or "chat"
-- directly, so nothing reaches users without the server check. Existing files are not touched.
-- Rollback: supabase/rollback/0024_rollback.sql

-- ───────────── 1. The private "incoming" folder ─────────────
-- 25 MB a file (a compressed 60-second video is about 15 MB). MP4 and JPEG only: the phone converts everything.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('incoming', 'incoming', false, 26214400, array['video/mp4', 'image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
                               allowed_mime_types = excluded.allowed_mime_types;

-- 30 uploads an hour per user (owner's decision), counted on the server. Both the files waiting in "incoming"
-- and the checked uploads count, so many files without a check can't fill the folder either.
create table if not exists public.media_uploads (
  id         uuid primary key,                 -- chosen by the phone; the same id twice = the same upload (no doubles)
  user_id    uuid not null references auth.users(id) on delete cascade,
  purpose    text not null check (purpose in ('post', 'talent', 'avatar', 'catalog', 'chat')),
  status     text not null default 'checking' check (status in ('checking', 'done', 'rejected')),
  reason     text,
  result     jsonb,
  bytes      bigint,
  created_at timestamptz not null default now(),
  done_at    timestamptz
);
create index if not exists media_uploads_user_time on public.media_uploads (user_id, created_at desc);
alter table public.media_uploads enable row level security;   -- no grants: only the server function reads and writes

create or replace function public.upload_quota_ok(p_user uuid) returns boolean
language sql stable security definer set search_path = public, storage as $$
  select (select count(*) from public.media_uploads u where u.user_id = p_user and u.created_at > now() - interval '1 hour') < 30
     and (select count(*) from storage.objects o where o.bucket_id = 'incoming' and o.owner_id = p_user::text
                                                 and o.created_at > now() - interval '1 hour') < 60;
$$;
revoke execute on function public.upload_quota_ok(uuid) from public, anon, authenticated;

create or replace function public.my_upload_quota_ok() returns boolean
language sql stable security definer set search_path = public as $$ select public.upload_quota_ok(auth.uid()) $$;
revoke execute on function public.my_upload_quota_ok() from public, anon;
grant execute on function public.my_upload_quota_ok() to authenticated;

-- the phone writes only into its own folder: incoming/<user id>/<upload id>/main.mp4 | main.jpg | cover.jpg
drop policy if exists "incoming own insert" on storage.objects;
create policy "incoming own insert" on storage.objects for insert to authenticated with check (
  bucket_id = 'incoming' and (storage.foldername(name))[1] = auth.uid()::text
  and array_length(storage.foldername(name), 1) = 2
  and storage.filename(name) in ('main.mp4', 'main.jpg', 'cover.jpg')
  and public.can_edit_self() and public.my_upload_quota_ok());
-- resumable upload needs to read and continue its own unfinished file
drop policy if exists "incoming own read" on storage.objects;
create policy "incoming own read" on storage.objects for select to authenticated using (
  bucket_id = 'incoming' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "incoming own update" on storage.objects;
create policy "incoming own update" on storage.objects for update to authenticated using (
  bucket_id = 'incoming' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "incoming own delete" on storage.objects;
create policy "incoming own delete" on storage.objects for delete to authenticated using (
  bucket_id = 'incoming' and (storage.foldername(name))[1] = auth.uid()::text);

-- files nobody finished (closed the app, lost the network): the server function removes them after a day
create or replace function public.incoming_abandoned(p_limit int default 50) returns table (name text)
language sql stable security definer set search_path = public, storage as $$
  select o.name from storage.objects o
   where o.bucket_id = 'incoming' and o.created_at < now() - interval '24 hours'
   order by o.created_at limit greatest(1, least(p_limit, 200));
$$;
revoke execute on function public.incoming_abandoned(int) from public, anon, authenticated;
grant execute on function public.incoming_abandoned(int) to service_role;

-- ───────────── 2. Only the server check writes to "media" and "chat" ─────────────
drop policy if exists "media own insert" on storage.objects;
drop policy if exists "media own update" on storage.objects;
drop policy if exists "chat photos add" on storage.objects;
-- deleting your own files stays (removing a reel, a photo, the account)
update storage.buckets set file_size_limit = 26214400,
       allowed_mime_types = array['video/mp4', 'image/jpeg'] where id = 'media';   -- old files stay as they are
update storage.buckets set file_size_limit = 2097152, allowed_mime_types = array['image/jpeg'] where id = 'chat';

-- ───────────── 3. What each reel and story knows about its file ─────────────
alter table public.media_posts add column if not exists cover_path  text;      -- a still frame (video) or small copy (photo)
alter table public.media_posts add column if not exists duration_ms int;
alter table public.media_posts add column if not exists width       int;
alter table public.media_posts add column if not exists height      int;
alter table public.media_posts add column if not exists size_bytes  bigint;
alter table public.media_posts add column if not exists upload_id   uuid unique; -- the same upload never makes two posts

-- the feed gets the cover and the size; new columns at the end
create or replace view public.post_cards with (security_invoker = on) as
select m.id, m.talent_id, m.kind, m.storage_path, m.media_type, m.caption, m.created_at, m.expires_at,
       c.display_name, c.avatar_url, c.headline, c.category_id, c.settlement, c.is_demo,
       (select count(*) from post_likes l where l.post_id = m.id)::int as like_count,
       (select count(*) from post_comments k where k.post_id = m.id)::int as comment_count,
       exists (select 1 from post_likes l where l.post_id = m.id and l.user_id = auth.uid()) as liked,
       m.cover_path, m.duration_ms, m.width, m.height
  from media_posts m join talent_cards c on c.id = m.talent_id
 where m.expires_at > now();
grant select on public.post_cards to anon, authenticated;

-- ───────────── 4. Deletion ─────────────
-- deleting the account already empties the user's "media" folder (account-delete), which holds the covers too;
-- the upload log goes with the user (on delete cascade), and the function also empties "incoming".

-- ───────────── 5. A post points only at the poster's own files ─────────────
drop policy if exists "media write" on public.media_posts;
create policy "media write" on public.media_posts for all
  using (talent_id = auth.uid())
  with check (talent_id = auth.uid() and not public.me_minor_blocked()
              and split_part(storage_path, '/', 1) = auth.uid()::text
              and (cover_path is null or split_part(cover_path, '/', 1) = auth.uid()::text));
