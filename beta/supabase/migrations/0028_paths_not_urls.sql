-- 0028: the database keeps file paths only, never a full address (item 11, provider-ready).
-- Profile photos were saved as a full Supabase Storage address; from now on the app saves the path
-- (e.g. <user>/<id>.jpg) and makes the address when it shows the photo (src/lib/config.js, MEDIA_BASE_URL).
-- Here the existing addresses become paths. Same file, so no file is queued for deletion (media_path_of is equal).
-- Addresses that aren't ours (none expected) are left as they are and listed by the check below.

update public.profiles
   set avatar_url = public.media_path_of(avatar_url)
 where avatar_url ~ '^https?://'
   and public.media_path_of(avatar_url) is not null;

-- for the check after applying: how many full addresses are left (expected 0)
create or replace function public.paths_check() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'avatar_urls_left', (select count(*) from profiles where avatar_url ~ '^https?://'),
    'catalog_urls_left', (select count(*) from catalog_items c, unnest(c.photos) ph where ph ~ '^https?://'),
    'talent_media_urls_left', (select count(*) from talents t, jsonb_array_elements(coalesce(t.media, '[]'::jsonb)) m where coalesce(m->>'path', m->>'url', '') ~ '^https?://'),
    'post_urls_left', (select count(*) from media_posts where storage_path ~ '^https?://' or cover_path ~ '^https?://'));
$$;
revoke all on function public.paths_check() from public, anon, authenticated;
grant execute on function public.paths_check() to service_role;

-- A profile photo must be a file in the user's own folder (<user id>/<file>).
-- Before this, any address could be saved there, including an outside link that tracks who looks at it.
-- Checked only when the photo changes, so nothing already stored is blocked.
create or replace function public.avatar_path_check() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.avatar_url is distinct from old.avatar_url and new.avatar_url is not null
     and new.avatar_url !~ ('^' || new.id::text || '/[A-Za-z0-9._-]+$') then
    raise exception 'avatar must be your own file' using errcode = '22023';
  end if;
  return new;
end $$;
revoke all on function public.avatar_path_check() from public, anon, authenticated;

drop trigger if exists avatar_path_check on public.profiles;
create trigger avatar_path_check before update of avatar_url on public.profiles
  for each row execute function public.avatar_path_check();
