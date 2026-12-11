-- Profiles: other people (and guests) may read only the public columns.
-- Until now anyone could read every column, including marketing consent, the admin flag and entry approval.
-- Public: id, role, name, photo, settlement, bio, Shabbat badge, joined date, deleted date, the "sample" (demo) badge.
-- Private (yours only, through my_profile()): marketing consent, admin flag, entry approval and its dates.
-- Row rules (RLS) stay as they are; this narrows the columns.

revoke select on public.profiles from anon, authenticated;
grant select (id, role, display_name, settlement, avatar_url, bio, shabbat_keeper, created_at, deleted_at, is_demo)
  on public.profiles to anon, authenticated;

-- Your own full profile
create or replace function public.my_profile() returns public.profiles
language sql stable security definer set search_path = public as $$
  select * from profiles where id = auth.uid();
$$;
revoke execute on function public.my_profile() from public, anon;
grant execute on function public.my_profile() to authenticated;
