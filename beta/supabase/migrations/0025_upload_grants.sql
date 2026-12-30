-- 0025 (30.12.2026): the server check (media-verify) runs two database checks with the server key.
-- In the live database new functions give the server role no rights by default (unlike the local test stack),
-- so every upload stopped at "server" (500). Grants for the server role only; users get nothing new.
grant execute on function public.upload_quota_ok(uuid) to service_role;
grant execute on function public.minor_blocked(uuid) to service_role;
-- Rollback: revoke execute on function public.upload_quota_ok(uuid), public.minor_blocked(uuid) from service_role;
