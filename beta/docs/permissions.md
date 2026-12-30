# טבלת הרשאות — Talent beta

נוצרה מהמסד המקומי אחרי כל ה-migrations (כולל 0020). כל שורה כאן נבדקת אוטומטית ב-`beta/tests/security/perm.cjs` לפני כל פרסום.

**מקרא:** אורח = `anon` (בלי כניסה). משתמש = `authenticated` (כל מי שנכנס; מה שמותר לו בפועל נקבע ב-RLS). מנהל = `is_admin()`: is_admin וגם אימות דו-שלבי (aal2) באותה כניסה. `me` = המשתמש המחובר.

## דמויות הבדיקה

| דמות | מה נבדק |
|---|---|
| אורח | רואה פיד, מפה וכרטיסי כישרון מאושרים בלבד. לא קורא טבלאות פרטיות, לא כותב כלום, לא מריץ פונקציות ניהול |
| סקאוט ממתין / נדחה (מושהה) | נכנס ומציץ, לא כותב הודעות, הצעות, לייקים או שמירות |
| סקאוט מאושר | צ׳אט, הצעות, תשלום, לייקים, שמירות. לא רואה מידע של אחרים |
| כישרון ממתין / מאושר | עורך את הכישרון שלו, לא משנה סטטוס, קידום, טוקנים או אישור הורה |
| קטין (16–17) | מיקום מעוגל, לא מופיע בגילוי בלי אישור הורה, לא מאשר את עצמו |
| נמחק (טוקן ישן) | לא כותב, לא מעלה קבצים, לא משחזר את הפרופיל, לא קורא את השיחות שלו |
| מנהל בלי 2FA (aal1) | כמו משתמש רגיל: כל פונקציות הניהול נדחות |
| מנהל מאומת (aal2) | פונקציות הניהול עובדות ונרשמות ביומן |

**שדות שאף משתמש לא משנה אצל עצמו** (נבדק לכל דמות): `is_admin`, `is_demo`, `access`, `access_at`, `terms_at`, `deleted_at`, `role` (חוץ ממנהל שמחליף תצוגה), סטטוס כישרון ו-`approved_by/at`, אישור הורה, יתרת טוקנים, קידום ותכונות בתשלום. עמודות `profiles` ו-`talents` פתוחות לעדכון רק ברשימה סגורה (למטה).

## טבלאות ותצוגות

| טבלה | RLS | אורח | משתמש | עמודות שמשתמש מעדכן | מדיניות (RLS) |
|---|---|---|---|---|---|
| `admin_actions` | ✓ | SELECT | SELECT | — | SELECT:public:is_admin() |
| `catalog_items` | ✓ | SELECT | DELETE,INSERT,SELECT,UPDATE | — | ALL:public:(talent_id = me) CHECK (talent_id = me) ;; INSERT:authenticated: CHECK can_act() ;; SELECT:public:(talent_visible(talent_id) AND (active OR (talent_id = me))) |
| `categories` | ✓ | SELECT | DELETE,INSERT,SELECT,UPDATE | — | SELECT:public:true |
| `comment_likes` | ✓ | SELECT | DELETE,INSERT,SELECT,UPDATE | — | DELETE:public:(user_id = me) ;; INSERT:public: CHECK ((user_id = me) AND (EXISTS ( SELECT 1 FROM post_comments c WHERE (c.id = comment_likes.comment_id))) AND (EXISTS ( SELECT 1 FROM profiles … ;; INSERT:authenticated: CHECK can_act() ;; SELECT:public:(EXISTS ( SELECT 1 FROM post_comments c WHERE (c.id = comment_likes.comment_id))) |
| `conversations` | ✓ | SELECT | DELETE,INSERT,SELECT,UPDATE | — | INSERT:public: CHECK ((scout_id = me) AND talent_visible(talent_id)) ;; INSERT:authenticated: CHECK can_act() ;; SELECT:public:((talent_id = me) OR (scout_id = me) OR is_admin()) |
| `deals` | ✓ | SELECT | DELETE,INSERT,SELECT,UPDATE | — | SELECT:public:((talent_id = me) OR (scout_id = me) OR is_admin()) |
| `deletion_requests` | ✓ | — | — | — | — |
| `invite_redemptions` | ✓ | SELECT | DELETE,INSERT,SELECT,UPDATE | — | SELECT:public:is_admin() |
| `invites` | ✓ | SELECT | DELETE,INSERT,SELECT,UPDATE | — | ALL:public:is_admin() CHECK is_admin() |
| `likes` | ✓ | SELECT | DELETE,INSERT,SELECT,UPDATE | — | ALL:public:(scout_id = me) CHECK (scout_id = me) ;; INSERT:authenticated: CHECK can_act() |
| `media_posts` | ✓ | SELECT | DELETE,INSERT,SELECT,UPDATE | — | ALL:public:(talent_id = me) CHECK (talent_id = me) ;; INSERT:authenticated: CHECK can_act() ;; SELECT:public:(talent_visible(talent_id) AND ((expires_at IS NULL) OR (expires_at > now()) OR (talent_id = me))) |
| `messages` | ✓ | SELECT | DELETE,INSERT,SELECT,UPDATE | — | INSERT:public: CHECK ((sender_id = me) AND in_conversation(conversation_id) AND (((kind = 'text') AND (item_id IS NULL) AND (media_path IS NULL)) OR ((kind = 'i… ;; INSERT:authenticated: CHECK can_act() ;; SELECT:public:(in_conversation(conversation_id) OR is_admin()) |
| `offer_payment` | ✓ | — | SELECT | — | SELECT:public:(is_admin() OR (EXISTS ( SELECT 1 FROM (offers o JOIN conversations c ON ((c.id = o.conversation_id))) WHERE ((o.id = offer_payment.offer_id) AND … |
| `offers` | ✓ | SELECT | DELETE,INSERT,SELECT,UPDATE | — | INSERT:public: CHECK (EXISTS ( SELECT 1 FROM conversations c WHERE ((c.id = offers.conversation_id) AND (c.talent_id = me)))) ;; INSERT:authenticated: CHECK can_act() ;; SELECT:public:(in_conversation(conversation_id) OR is_admin()) |
| `parent_approvals` | ✓ | — | SELECT | — | SELECT:public:is_admin() |
| `password_resets` | ✓ | — | — | — | — |
| `post_comments` | ✓ | SELECT | DELETE,INSERT,SELECT,UPDATE | — | DELETE:public:((user_id = me) OR is_admin() OR (EXISTS ( SELECT 1 FROM media_posts m WHERE ((m.id = post_comments.post_id) AND (m.talent_id = me))))) ;; INSERT:public: CHECK ((user_id = me) AND (EXISTS ( SELECT 1 FROM media_posts m WHERE (m.id = post_comments.post_id)))) ;; INSERT:authenticated: CHECK can_act() ;; SELECT:public:(EXISTS ( SELECT 1 FROM media_posts m WHERE (m.id = post_comments.post_id))) |
| `post_likes` | ✓ | SELECT | DELETE,INSERT,SELECT,UPDATE | — | DELETE:public:(user_id = me) ;; INSERT:public: CHECK ((user_id = me) AND (EXISTS ( SELECT 1 FROM media_posts m WHERE ((m.id = post_likes.post_id) AND (m.kind = 'reel')))) AND (EXISTS ( SELECT … ;; INSERT:authenticated: CHECK can_act() ;; SELECT:public:(EXISTS ( SELECT 1 FROM media_posts m WHERE (m.id = post_likes.post_id))) |
| `profiles` | ✓ | — | DELETE | (avatar_url) (bio) (display_name) (marketing_consent) (settlement) (shabbat_keeper) | SELECT:public:((deleted_at IS NULL) OR (id = me) OR is_admin()) ;; UPDATE:public:(((id = me) AND (deleted_at IS NULL)) OR is_admin()) CHECK (((id = me) AND (deleted_at IS NULL)) OR is_admin()) |
| `push_subscriptions` | ✓ | SELECT | DELETE,INSERT,SELECT,UPDATE | — | ALL:public:(user_id = me) CHECK (user_id = me) |
| `rate_hits` | ✓ | — | — | — | — |
| `reports` | ✓ | SELECT | DELETE,INSERT,SELECT,UPDATE | — | INSERT:public: CHECK (reporter_id = me) ;; SELECT:public:((reporter_id = me) OR is_admin()) ;; UPDATE:public:is_admin() |
| `reviews` | ✓ | SELECT | INSERT,SELECT | — | INSERT:public: CHECK ((scout_id = me) AND (EXISTS ( SELECT 1 FROM deals d WHERE ((d.id = reviews.deal_id) AND (d.scout_id = me) AND (d.talent_id = reviews.talen… ;; INSERT:authenticated: CHECK can_act() ;; SELECT:public:true |
| `saves` | ✓ | SELECT | DELETE,INSERT,SELECT,UPDATE | — | ALL:public:(scout_id = me) CHECK (scout_id = me) ;; INSERT:authenticated: CHECK can_act() |
| `scout_details` | ✓ | — | SELECT,UPDATE | — | SELECT:public:((id = me) OR is_admin()) ;; UPDATE:public:(id = me) CHECK (id = me) |
| `talent_features` | ✓ | SELECT | SELECT | — | SELECT:public:((talent_id = me) OR is_admin()) |
| `talent_payment` | ✓ | SELECT | DELETE,INSERT,SELECT,UPDATE | — | ALL:public:(talent_id = me) CHECK (talent_id = me) ;; SELECT:public:(is_admin() OR (EXISTS ( SELECT 1 FROM deals d WHERE ((d.talent_id = talent_payment.talent_id) AND (d.scout_id = me) AND (d.cancelled_at IS NULL))… |
| `talent_views` | ✓ | — | — | — | — |
| `talents` | ✓ | SELECT | DELETE,SELECT | (availability) (cancel_policy) (category_id) (frequency) (headline) (lat) (lng) (media) (price_note) (share_exact) (start_price_nis) (travel_km) (work_mode) | SELECT:public:((status = 'approved') OR (id = me) OR is_admin()) ;; UPDATE:public:(((id = me) AND can_edit_self()) OR is_admin()) CHECK (((id = me) AND can_edit_self()) OR is_admin()) |
| `token_features` | ✓ | SELECT | DELETE,INSERT,SELECT,UPDATE | — | SELECT:public:true |
| `token_ledger` | ✓ | SELECT | SELECT | — | SELECT:public:((user_id = me) OR is_admin()) |
| `user_birthdates` | ✓ | — | SELECT | — | SELECT:public:((user_id = me) OR is_admin()) |
| `comment_cards` (view) | — | SELECT | SELECT | — | לפי התצוגה |
| `my_conversations` (view) | — | SELECT | SELECT | — | לפי התצוגה |
| `post_cards` (view) | — | SELECT | SELECT | — | לפי התצוגה |
| `promoted_talents` (view) | — | SELECT | SELECT | — | לפי התצוגה |
| `talent_cards` (view) | — | SELECT | SELECT | — | לפי התצוגה |

## פונקציות

`definer` = רצה בהרשאות בעל הפונקציה, ולכן בודקת בעצמה מי קורא (`is_admin()`, `me`, `can_act()`). ✓ = מותר להריץ.

| פונקציה | definer | אורח | משתמש | שרת (service_role) |
|---|---|---|---|---|
| `accept_offer(p_offer uuid)` | ✓ | — | ✓ | ✓ |
| `account_purge(p_user uuid)` | ✓ | — | — | ✓ |
| `admin_actions_locked()` |  | — | — | ✓ |
| `admin_cancel_invite(p_id uuid, p_note text)` | ✓ | — | ✓ | ✓ |
| `admin_close_report(p_report uuid, p_status text, p_note text)` | ✓ | — | ✓ | ✓ |
| `admin_decide_reset(p_id uuid, p_approve boolean, p_note text)` | ✓ | — | ✓ | ✓ |
| `admin_deletions()` | ✓ | — | ✓ | ✓ |
| `admin_invites()` | ✓ | — | ✓ | ✓ |
| `admin_log(p_action text, p_type text, p_id uuid, p_note text)` | ✓ | — | — | ✓ |
| `admin_log_as(p_admin uuid, p_action text, p_type text, p_id uuid, p_note text)` | ✓ | — | — | ✓ |
| `admin_parent_ok(p_user uuid, p_note text)` | ✓ | — | ✓ | ✓ |
| `admin_people(p_access text)` | ✓ | — | ✓ | ✓ |
| `admin_rate_limits()` | ✓ | — | ✓ | ✓ |
| `admin_rate_release(p_kind text, p_key text, p_note text)` | ✓ | — | ✓ | ✓ |
| `admin_remove_post(p_post uuid, p_note text)` | ✓ | — | ✓ | ✓ |
| `admin_remove_review(p_review uuid, p_note text)` | ✓ | — | ✓ | ✓ |
| `admin_reports()` | ✓ | — | ✓ | ✓ |
| `admin_resets()` | ✓ | — | ✓ | ✓ |
| `admin_set_access(p_user uuid, p_access text, p_note text)` | ✓ | — | ✓ | ✓ |
| `admin_set_talent_status(p_talent uuid, p_status text, p_note text)` | ✓ | — | ✓ | ✓ |
| `admin_signed_in()` | ✓ | — | ✓ | ✓ |
| `admin_stats()` | ✓ | — | ✓ | ✓ |
| `admin_talents()` | ✓ | — | ✓ | ✓ |
| `age_bucket(a integer)` |  | ✓ | ✓ | ✓ |
| `age_on(p_birth date)` |  | ✓ | ✓ | ✓ |
| `age_range(p_birth_year integer)` |  | ✓ | ✓ | ✓ |
| `award_deal_tokens(p_deal uuid)` | ✓ | — | — | ✓ |
| `buy_feature(p_kind text, p_post uuid)` | ✓ | — | ✓ | ✓ |
| `can_act()` | ✓ | — | ✓ | ✓ |
| `can_edit_self()` | ✓ | — | ✓ | ✓ |
| `cancel_deal(p_deal uuid)` | ✓ | — | ✓ | ✓ |
| `cancel_quote(p_deal uuid)` | ✓ | — | ✓ | ✓ |
| `chat_folder_ok(p_name text)` | ✓ | — | ✓ | ✓ |
| `check_birth(p_birth date)` |  | — | — | ✓ |
| `check_invite(p_code text)` | ✓ | — | — | ✓ |
| `check_invite_code(p_code text)` | ✓ | — | ✓ | ✓ |
| `check_scout_details()` | ✓ | — | — | ✓ |
| `close_offer(p_offer uuid)` | ✓ | — | ✓ | ✓ |
| `complete_password_reset(p_id uuid, p_token text, p_password text)` | ✓ | — | — | ✓ |
| `confirm_deal(p_deal uuid)` | ✓ | — | ✓ | ✓ |
| `deal_cancel_lock()` | ✓ | — | — | ✓ |
| `deal_receipt(p_deal uuid)` | ✓ | — | ✓ | ✓ |
| `deal_tokens_trigger()` | ✓ | — | — | ✓ |
| `delete_my_account()` | ✓ | — | — | ✓ |
| `deletion_block(p_user uuid)` | ✓ | — | — | ✓ |
| `guard_admin_recovery()` | ✓ | — | — | ✓ |
| `guard_admin_recovery_ott()` | ✓ | — | — | ✓ |
| `guard_minor_approval()` | ✓ | — | — | ✓ |
| `guard_profile_role()` | ✓ | — | — | ✓ |
| `guard_talent_declared()` | ✓ | — | — | ✓ |
| `guard_talent_status()` | ✓ | — | — | ✓ |
| `il_today()` |  | ✓ | ✓ | ✓ |
| `in_conversation(c uuid)` | ✓ | ✓ | ✓ | ✓ |
| `invite_expiry_guard()` | ✓ | — | — | ✓ |
| `is_admin()` | ✓ | ✓ | ✓ | ✓ |
| `is_admin_flag()` | ✓ | — | ✓ | ✓ |
| `is_minor(p_user uuid)` | ✓ | — | — | ✓ |
| `log_view(p_talent uuid, p_post uuid)` | ✓ | — | ✓ | ✓ |
| `mark_paid(p_deal uuid)` | ✓ | — | ✓ | ✓ |
| `mark_read(p_conv uuid)` | ✓ | — | ✓ | ✓ |
| `media_post_expiry()` | ✓ | — | — | ✓ |
| `media_post_keep()` | ✓ | — | — | ✓ |
| `min_age()` |  | ✓ | ✓ | ✓ |
| `my_calendar(p_from timestamp with time zone, p_to timestamp with time zone)` | ✓ | — | ✓ | ✓ |
| `my_deals()` | ✓ | — | ✓ | ✓ |
| `my_deletion_block()` | ✓ | — | ✓ | ✓ |
| `my_profile()` | ✓ | — | ✓ | ✓ |
| `my_talent_stats()` | ✓ | — | ✓ | ✓ |
| `my_tokens()` | ✓ | — | ✓ | ✓ |
| `offer_pay_move()` | ✓ | — | — | ✓ |
| `offer_policy()` | ✓ | — | — | ✓ |
| `offer_to_chat()` | ✓ | — | — | ✓ |
| `post_comment_check()` | ✓ | — | — | ✓ |
| `promoted_list()` | ✓ | ✓ | ✓ | ✓ |
| `public_age_range(p_user uuid)` | ✓ | — | — | ✓ |
| `rate_hit(p_kind text, p_key text, p_user uuid)` | ✓ | — | — | ✓ |
| `rate_wait(p_kind text, p_key text, p_max integer, p_window interval)` | ✓ | — | — | ✓ |
| `redeem_invite(p_code text, p_name text, p_settlement text, p_marketing boolean)` | ✓ | — | — | ✓ |
| `refund_pct(p_policy text, p_hours numeric)` |  | ✓ | ✓ | ✓ |
| `register_scout(p_name text, p_settlement text, p_birth_date date, p_interests text[],)` | ✓ | — | ✓ | ✓ |
| `register_talent(p_code text, p_name text, p_settlement text, p_marketing boolean, p_em)` | ✓ | — | ✓ | ✓ |
| `request_password_reset(p_phone text, p_token text)` | ✓ | ✓ | ✓ | ✓ |
| `reset_claim(p_id uuid, p_token text)` | ✓ | — | — | ✓ |
| `reset_hash(p_token text)` |  | — | — | ✓ |
| `reset_status(p_id uuid, p_token text)` | ✓ | ✓ | ✓ | ✓ |
| `review_fill()` | ✓ | — | — | ✓ |
| `review_tokens_trigger()` | ✓ | — | — | ✓ |
| `revoke_user_sessions(p_user uuid)` | ✓ | — | — | ✓ |
| `save_scout_details(p_interests text[])` | ✓ | — | ✓ | ✓ |
| `scout_badges(p_ids uuid[])` | ✓ | ✓ | ✓ | ✓ |
| `scout_card(p_scout uuid)` | ✓ | — | ✓ | ✓ |
| `scout_level_of(p_tokens integer)` |  | ✓ | ✓ | ✓ |
| `switch_view(p_role text)` | ✓ | — | ✓ | ✓ |
| `talent_location_guard()` | ✓ | — | — | ✓ |
| `talent_visible(t uuid)` | ✓ | ✓ | ✓ | ✓ |
| `token_balance(p_user uuid)` | ✓ | — | — | ✓ |

## אחסון קבצים

| תיקייה | ציבורית | |
|---|---|---|
| `chat` | לא: תמונות צ׳אט, רק שני הצדדים ומנהל מאומת, קישור ל-5 דקות | |
| `media` | כן: תמונות וסרטונים של פרופילים, כישרונות ורילס (אחרי ניקוי מידע נסתר) | |

| מדיניות | פעולה | למי | תנאי |
|---|---|---|---|
| chat photos add | INSERT | authenticated |  CHECK ((bucket_id = 'chat') AND chat_folder_ok(name) AND can_edit_self()) |
| chat photos read | SELECT | authenticated | ((bucket_id = 'chat') AND (chat_folder_ok(name) OR is_admin())) |
| media admin delete | DELETE | authenticated | ((bucket_id = 'media') AND is_admin()) |
| media own delete | DELETE | authenticated | ((bucket_id = 'media') AND ((storage.foldername(name))[1] = me)) |
| media own insert | INSERT | authenticated |  CHECK ((bucket_id = 'media') AND ((storage.foldername(name))[1] = me) AND can_edit_self()) |
| media own update | UPDATE | authenticated | ((bucket_id = 'media') AND ((storage.foldername(name))[1] = me) AND can_edit_self()) |

## איך מריצים

```
cd beta && supabase start && eval "$(supabase status -o env)"
cd tests/security && npm ci && node perm.cjs   # התוצאות: out/perm.txt
```

## הרשאות השרת (service_role)

במסד האמיתי, טבלה או פונקציה חדשה לא נותנת לשרת שום הרשאה. במסד המקומי השרת מקבל הכל.
לכן כל פעולה שפונקציית שרת עושה עם מפתח השרת (`db.from(...)` או `db.rpc(...)`) צריכה `grant ... to service_role` מפורש ב-migration.

הבדיקה `tests/security/grants.cjs` עושה את זה בטרנזקציה שמבוטלת בסוף:
1. לוקחת מהשרת את כל ההרשאות, כמו במסד האמיתי.
2. מריצה מחדש את כל ה-grant ל-service_role מה-migrations.
3. בודקת שלכל טבלה ופונקציה שהשרת משתמש בהן יש את ההרשאה הנדרשת.

היא נכשלה על 12 הרשאות חסרות שהיו במסד האמיתי לפני 0025 ו-0026, ועוברת אחריהם.
