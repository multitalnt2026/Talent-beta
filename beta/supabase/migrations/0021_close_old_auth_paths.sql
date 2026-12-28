-- 0021: closes the old paths. Apply ONLY after the new site (0020 flows) is live and checked.
--   check_invite: guests could test codes without limit and learn that a code is an admin's → replaced by check_invite_code.
--   complete_password_reset: wrote straight into the Auth tables → replaced by the password-reset server function.
--   delete_my_account: only hid the profile → replaced by the account-delete server function.
revoke execute on function public.check_invite(text) from public, anon, authenticated;
revoke execute on function public.complete_password_reset(uuid, text, text) from public, anon, authenticated;
revoke execute on function public.delete_my_account() from public, anon, authenticated;
-- Rollback (by hand): grant execute on function public.check_invite(text) to anon, authenticated;
--   grant execute on function public.complete_password_reset(uuid, text, text) to anon, authenticated;
--   grant execute on function public.delete_my_account() to authenticated;
