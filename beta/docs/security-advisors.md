# Supabase Security Advisor: status of each warning

Project: Talent beta-app. Advisor runs: 28.12.2026, before and after migration 0018.
"Fixed" means fixed in `supabase/migrations/0018_security_age_stage_a.sql` (stage A) or `0019_security_age_stage_b.sql` (stage B).

**Status:** stage A applied to the live database on 28.12.2026, after a backup in the private schema `backup_20261228`. Stage B is not applied yet.

| Level | Before 0018 | After 0018 | After 0019 (expected) |
|---|---|---|---|
| ERROR | 1 | **0** | 0 |
| Search path (WARN) | 3 | **0** | 0 |
| Public can execute SECURITY DEFINER (WARN) | 8 | 9 (+ `promoted_list`, intentional) | 9 |
| Signed-in can execute SECURITY DEFINER (WARN) | 45 | 52 (+ 7 new functions, each checks the caller) | 48 |
| Leaked password protection (WARN) | 1 | 1 (needs Pro) | 1 |
| RLS without policy (INFO) | 2 | 2 (intentional) | 2 |

## ERROR

| Warning | Object | Status |
|---|---|---|
| Security Definer View | `promoted_talents` | **Fixed (A).** The view is now `security_invoker`. It reads `promoted_list()`, a narrow function that returns only `talent_id, kind, until` for live `boost`/`week` promotions of talents shown in discover. A plain invoker view would hide promotions from scouts and guests, because `talent_features` lets each talent read only its own rows. Tested: guests and scouts still see the promotion. |

## WARN

| Warning | Object | Status |
|---|---|---|
| Function Search Path Mutable | `refund_pct`, `scout_level_of`, `age_range` | **Fixed (A).** `search_path = public`. |
| Leaked Password Protection Disabled | Auth | **Open, later.** Available on Supabase Pro only. Turn on when the project moves to Pro. |
| Public can execute SECURITY DEFINER | `check_invite` | **Intentional.** The sign-up screen checks the code before there is an account. It returns only the role of a valid code. Admin codes now expire within 7 days. |
| | `request_password_reset`, `reset_status`, `complete_password_reset` | **Intentional.** The forgot-password flow runs before sign-in. Each call needs the secret token of its own request; at most 3 requests per phone per day; an admin approves each reset. |
| | `is_admin`, `in_conversation`, `talent_visible` | **Intentional.** Used inside row rules (RLS) that guests also pass through when browsing. Each answers only about the caller (or whether a talent is public). Revoking them would break browsing as a guest. |
| | `scout_badges` | **Intentional.** Shows the scout level next to public reviews, also for guests. Returns only a level name per scout id. |
| | `promoted_list` (new) | **Intentional.** See the ERROR above; returns only what discover already shows. |
| Signed-in users can execute SECURITY DEFINER | 45 functions (52 after 0018) | **Reviewed, intentional.** Each one checks who is calling (see below). |

### The 45 signed-in functions

All were read on 28.12.2026. None runs for a guest.

- **Admins only** (`is_admin()`, which also needs two-step sign-in, aal2): `admin_close_report`, `admin_decide_reset`, `admin_people`, `admin_remove_post`, `admin_remove_review`, `admin_reports`, `admin_resets`, `admin_set_access`, `admin_set_talent_status`, `admin_stats`, `admin_talents`, `switch_view`; new in 0018: `admin_invites`, `admin_cancel_invite`, `admin_parent_ok`.
- **Public by design** (new in 0018): `promoted_list`.
- **Only the caller's own data** (`auth.uid()`): `accept_offer`, `close_offer`, `confirm_deal`, `mark_paid`, `mark_read`, `cancel_quote`, `cancel_deal` (through `cancel_quote`), `deal_receipt`, `delete_my_account`, `my_calendar`, `my_deals`, `my_profile`, `my_talent_stats`, `my_tokens`, `buy_feature`, `log_view`, `chat_folder_ok`, `can_act`, `is_admin_flag`, `admin_signed_in` (logs the caller's own sign-in), `scout_card` (only a scout who wrote to the caller).
- **Sign-up** (only while the caller has no profile): `register_scout`, `register_talent`, `redeem_invite`; and `save_scout_details` (own interests). 0018 added the birth-date versions of the first two and an interests-only `save_scout_details`.
  Stage B removes the old `register_scout` (age number), the old `register_talent` (no birth date) and the old `save_scout_details` (age editing), and closes direct calls to `redeem_invite`.
- **Not callable at all** (trigger and internal functions, execute revoked): `admin_log`, `award_deal_tokens`, `token_balance`, every trigger function, and new in 0018: `is_minor`, `check_birth`, `public_age_range`, `talent_location_guard`, `invite_expiry_guard`, `offer_pay_move`, `guard_minor_approval`.

## INFO

| Warning | Object | Status |
|---|---|---|
| RLS Enabled No Policy | `password_resets` | **Intentional.** No grants to guests or signed-in users; reached only through the reset functions. |
| | `talent_views` | **Intentional.** No grants; written by `log_view`, read by `my_talent_stats`. |

## Found during the review, not in the advisor

- **Payment details leaked before an offer was accepted.** Any scout who opened a chat could read the talent's Bit number and payment link. **Fixed (A):** a scout sees them only with an accepted, not cancelled, deal with that talent. Per-offer details moved to `offer_payment`, with the same rule; the talent always sees their own.
- **TRUNCATE, REFERENCES and TRIGGER** were granted to guests and signed-in users on every table (Supabase default). The API can't use them, but nothing needs them. **Fixed (A):** revoked.
- **New functions get EXECUTE for guests by default** (migration 0003 sets this). Every function in 0018 revokes it explicitly. Recommended later: change the default so new functions start closed.
- **`delete_my_account`** keeps the private birth date of a deleted account (the row goes when the auth user is deleted). Open: decide whether to delete it at account deletion.

## Run of 28.12.2026, evening (branch `auth-and-data-protection`)

**Update, 28.12.2026 night:** 0020 applied to the live database after a backup in `backup_20261229` (8 functions, 35 tables, 10 policies). Advisor after 0020: ERROR 0 · public 9 · signed-in 54 (48 + the 6 new, each checks the caller) · leaked passwords 1 · RLS without policy 4 (+ `rate_hits`, `deletion_requests`, intentional). 0021 not applied yet.

Before 0020 the live advisor was: ERROR 0 · public SECURITY DEFINER 9 · signed-in SECURITY DEFINER 48 · leaked passwords 1 · RLS without policy 2 (`password_resets`, `talent_views`).

What changes when 0020 and 0021 are applied (tested on the local stack only; the hosted advisor can't run on a local database):

| Warning | Change |
|---|---|
| Public can execute: `check_invite`, `complete_password_reset` | **Closed by 0021.** Replaced by `check_invite_code` (signed-in only, 5 wrong codes an hour, an admin code reads as "talent") and the `password-reset` server function (Auth API, sessions ended). 9 → 7. |
| Signed-in can execute: `delete_my_account`, `check_invite`, `complete_password_reset` | **Closed by 0021.** Replaced by the `account-delete` server function. |
| Signed-in can execute: new `check_invite_code`, `my_deletion_block`, `admin_rate_limits`, `admin_rate_release`, `admin_deletions`, `can_edit_self` | **Intentional.** Each checks the caller: `auth.uid()` or `is_admin()` (aal2). Net: 48 → 51. |
| New server-only functions: `rate_wait`, `rate_hit`, `reset_claim`, `revoke_user_sessions`, `account_purge`, `deletion_block`, `admin_log_as` | Not callable by guests or users (service role only), so not in the advisor. |
| RLS without policy (INFO): new `rate_hits`, `deletion_requests` | **Intentional.** No access at all from the app; read only through admin functions. 2 → 4. |
| Leaked password protection | **Open, needs Pro.** Instead: 8+ characters, letters and digits (Auth setting), no phone number in the password (app + manual reset path), Turnstile on every sign-in/sign-up/reset. |

Also in 0020 (not advisor findings): column-level update rights on `profiles` and `talents` (a deleted account with an old token could restore itself — fixed), guests lose all write permissions, a deleted account can't upload files, recovery e-mails never work for admins. Full table: `docs/permissions.md`.
