-- 0025 (30.12.2026): the server check (media-verify) runs two database checks with the server key.
-- In the live database new functions give the server role no rights by default (unlike the local test stack),
-- so every upload stopped at "server" (500). Grants for the server role only; users get nothing new.
grant execute on function public.upload_quota_ok(uuid) to service_role;
grant execute on function public.minor_blocked(uuid) to service_role;
-- Rollback: revoke execute on function public.upload_quota_ok(uuid), public.minor_blocked(uuid) from service_role;

-- 0025b (same day): the upload log table had the same problem (the check could not write its row, so it answered
-- "still checking" forever). The server role gets the rights; users get none (they never touch this table).
grant select, insert, update, delete on public.media_uploads to service_role;
revoke all on public.media_uploads from anon, authenticated;
-- Rollback: revoke all on public.media_uploads from service_role;
