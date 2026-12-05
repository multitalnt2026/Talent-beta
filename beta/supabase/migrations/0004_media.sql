-- Talent beta: photos and videos.
-- 1. Each talent has 1–5 photos/videos, at least one photo. A talent without a photo
--    does not appear in discover (the view below filters it out).
-- 2. Every new catalog item needs a photo.
-- 3. Files live in the public storage bucket "media", in a folder named after the user.

-- Talent media: [{ "path": "<user id>/<file>", "type": "image" | "video" }]
alter table public.talents add column if not exists media jsonb not null default '[]'::jsonb;
alter table public.talents drop constraint if exists talents_media_max5;
alter table public.talents add constraint talents_media_max5
  check (jsonb_typeof(media) = 'array' and jsonb_array_length(media) <= 5);

-- New catalog items must have a photo (existing rows are left as they are)
alter table public.catalog_items drop constraint if exists catalog_items_photo_required;
alter table public.catalog_items add constraint catalog_items_photo_required
  check (cardinality(photos) between 1 and 5) not valid;

-- Discover shows only approved talents with at least one photo. "media" is added at the end.
create or replace view public.talent_cards with (security_invoker = on) as
select t.id, p.display_name, p.avatar_url, p.settlement, p.shabbat_keeper, p.bio,
       t.category_id, t.headline, t.work_mode, t.travel_km, t.availability,
       t.lat, t.lng, t.share_exact,
       (select round(avg(r.rating)::numeric, 1) from reviews r where r.talent_id = t.id) as rating,
       (select count(*) from reviews r where r.talent_id = t.id) as review_count,
       t.media
  from talents t join profiles p on p.id = t.id
 where t.status = 'approved' and p.deleted_at is null
   and exists (select 1 from jsonb_array_elements(t.media) e where e->>'type' = 'image');

-- Storage bucket: public read, 25 MB per file, photos and short videos only
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media', 'media', true, 26214400,
        array['image/jpeg','image/png','image/webp','image/heic','image/heif','video/mp4','video/quicktime','video/webm'])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit,
                               allowed_mime_types = excluded.allowed_mime_types;

-- Each user writes only inside their own folder: media/<user id>/...
drop policy if exists "media own insert" on storage.objects;
drop policy if exists "media own update" on storage.objects;
drop policy if exists "media own delete" on storage.objects;
create policy "media own insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "media own update" on storage.objects for update to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "media own delete" on storage.objects for delete to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text);

grant select on public.talent_cards to anon, authenticated;
