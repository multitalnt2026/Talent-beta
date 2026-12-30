-- Rollback of 0024 (upload and playback). Puts back how uploads worked before: the app writes to "media" and "chat"
-- directly. Run it together with going back to the app version before media-upload (the new app needs 0024).
-- Nothing is deleted: reels and photos uploaded with 0024 stay and keep working (same buckets, same paths).
-- Kept on purpose: the new media_posts columns (cover, length, size), the upload log table and the "incoming"
-- folder (closed: no one but the server can reach it once its policies are gone; empty it by hand if wanted).
-- The old definitions are copied from migrations 0004, 0008, 0009, 0013, 0020 and 0023.
begin;

-- the app may write files again (0020 §8)
drop policy if exists "media own insert" on storage.objects;
create policy "media own insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text and public.can_edit_self());
drop policy if exists "media own update" on storage.objects;
create policy "media own update" on storage.objects for update to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text and public.can_edit_self());
drop policy if exists "chat photos add" on storage.objects;
create policy "chat photos add" on storage.objects for insert to authenticated
  with check (bucket_id = 'chat' and public.chat_folder_ok(name) and public.can_edit_self());

-- bucket limits as before (0004 + 0008, 0013)
update storage.buckets set file_size_limit = 52428800,
       allowed_mime_types = array['image/jpeg','image/png','image/webp','image/heic','image/heif','video/mp4','video/quicktime','video/webm']
 where id = 'media';
update storage.buckets set file_size_limit = 10485760, allowed_mime_types = array['image/jpeg','image/png','image/webp'] where id = 'chat';

-- the "incoming" folder: closed
drop policy if exists "incoming own insert" on storage.objects;
drop policy if exists "incoming own read" on storage.objects;
drop policy if exists "incoming own update" on storage.objects;
drop policy if exists "incoming own delete" on storage.objects;

-- a post as before (0023)
drop policy if exists "media write" on public.media_posts;
create policy "media write" on public.media_posts for all
  using (talent_id = auth.uid()) with check (talent_id = auth.uid() and not public.me_minor_blocked());

-- the feed as before (0009): a view can't lose columns in place, so it is made again
drop view if exists public.post_cards;
create view public.post_cards with (security_invoker = on) as
select m.id, m.talent_id, m.kind, m.storage_path, m.media_type, m.caption, m.created_at, m.expires_at,
       c.display_name, c.avatar_url, c.headline, c.category_id, c.settlement, c.is_demo,
       (select count(*) from post_likes l where l.post_id = m.id)::int as like_count,
       (select count(*) from post_comments k where k.post_id = m.id)::int as comment_count,
       exists (select 1 from post_likes l where l.post_id = m.id and l.user_id = auth.uid()) as liked
  from media_posts m join talent_cards c on c.id = m.talent_id
 where m.expires_at > now();
-- the same rights as before: read only (a new view gets more by default)
revoke insert, update, delete, truncate, references, trigger on public.post_cards from anon, authenticated;
grant select on public.post_cards to anon, authenticated;

-- the new functions
drop function if exists public.my_upload_quota_ok();
drop function if exists public.upload_quota_ok(uuid);
drop function if exists public.incoming_abandoned(int);

commit;
