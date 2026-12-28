-- Talent beta, stage B of the urgent security and age fixes.
-- Apply ONLY after the new sign-up forms (birth date) are live and working.
-- Removes the old sign-up paths that skip the birth date.

-- scout sign-up with an age number instead of a birth date
drop function if exists public.register_scout(text, text, int, text[], boolean);
-- talent sign-up without a birth date
drop function if exists public.register_talent(text, text, text, boolean, int, boolean);
-- editing the age after sign-up
drop function if exists public.save_scout_details(int, text[]);

-- redeem_invite is called only from inside register_talent from now on
revoke execute on function public.redeem_invite(text, text, text, boolean) from public, anon, authenticated;
