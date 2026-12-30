-- 0026 (30.12.2026): the same problem as 0025, in three older server tables.
-- The live database gives the server role (service_role) no table rights by default (the local test stack does),
-- so these server functions could not read or write their own tables:
--   account-delete  -> deletion_requests        (account deletion from the app and by support failed)
--   password-reset  -> password_resets          (a reset the admin approved failed at "reset not approved")
--   parent-consent  -> parent_consent_requests  (the clean-up after a failed parent e-mail)
-- Only the rights each function uses, and only for the server role. Users get nothing; RLS stays on.
-- tests/security/grants.cjs checks every table and function the server functions use against the rights given here.
grant select, insert, update on public.deletion_requests to service_role;
grant select on public.password_resets to service_role;
grant select, delete on public.parent_consent_requests to service_role;
-- Rollback:
--   revoke select, insert, update on public.deletion_requests from service_role;
--   revoke select on public.password_resets from service_role;
--   revoke select, delete on public.parent_consent_requests from service_role;
