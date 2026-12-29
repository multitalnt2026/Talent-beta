# הגדרות Supabase Auth וסדר העלייה — auth-and-data-protection

שלבים 1–5 בוצעו ב-Production (תאריכים בכל שלב). שלבים 6–7 עוד לא. כל שלב דורש אישור נפרד של הבעלים.

## מה הבעלים פותח/ת (לא Claude)

| מה | למה | איפה |
|---|---|---|
| חשבון **Resend** + אימות דומיין שליחה | מיילים של קוד שחזור ואימות מייל. המייל המובנה של Supabase מגיע רק לחברי הצוות, כ-2 בשעה | resend.com |
| **Cloudflare Turnstile**: אתר חדש, מצב Invisible | בדיקת "לא רובוט" שקופה בכניסה, הרשמה ואיפוס | dash.cloudflare.com → Turnstile |

המפתח הציבורי של Turnstile (site key) נכנס ל-GitHub כמשתנה `VITE_TURNSTILE_SITE_KEY`. המפתחות הסודיים (Resend, Turnstile secret) נכנסים **רק** בלוח של Supabase, לא בצ׳אט ולא בקוד.

## הגדרות Auth ב-Production (Dashboard → Authentication)

| הגדרה | ערך | הערה |
|---|---|---|
| Minimum password length | 8 | |
| Password requirements | Letters and digits | |
| Email provider | מופעל, Confirm email מופעל | המייל משמש רק לשחזור; כניסה נשארת בטלפון וסיסמה |
| Email OTP expiry | 600 שניות (10 דקות) | |
| Email OTP length | 6 | |
| Secure email change | מופעל | |
| Email templates: Change email, Reset password, Reauthentication | מ-`supabase/templates/*.html` | עברית, RTL, קוד בלבד, בלי קישורים |
| SMTP | Resend (`smtp.resend.com`, פורט 465, משתמש `resend`) | שולח: `Talent <no-reply@mail.talentmarketplaceapp.com>`. הדומיין נקנה ב-GoDaddy, אזור Resend: אירלנד (eu-west-1). רשומות DNS: TXT `resend._domainkey.mail`, CNAME `rsend.mail`, CNAME `send.mail`, TXT `_dmarc` |
| Rate limit: emails per hour | 30 | אחרי חיבור SMTP |
| Captcha protection | Turnstile + secret key | נאכף על signUp, signInWithPassword, resetPasswordForEmail |
| MFA TOTP | enroll + verify מופעלים | כבר מופעל |
| Leaked password protection | — | דורש Pro |

## סדר העלייה (כל שלב באישור נפרד)

1. **גיבוי:** להריץ `supabase/rollback/0020_backup.sql` במסד האמיתי. בנוסף, Supabase שומר גיבוי יומי.
2. **מסד:** להחיל `0020_auth_data_protection.sql`. האתר הנוכחי ממשיך לעבוד: 0020 לא סוגר את הנתיבים הישנים.
3. **פונקציות שרת:** לפרוס `password-reset` ו-`account-delete` (verify_jwt כבוי; הן בודקות את המשתמש בעצמן).
4. **הגדרות Auth (לפני האתר):** SMTP דרך Resend בלבד. בוצע 29.12.2026. שאר ההגדרות מחכות לשלב 5, כי האתר הנוכחי עדיין נרשם עם קוד של 6 ספרות ולא משתמש במייל.
4א. **0022 במסד:** הרשמה כסקאוט או כישרון רק לחשבון עם טלפון. חובה לפני שמדליקים מייל, אחרת אפשר לפתוח חשבון עם מייל בלבד.
5. **האתר + הגדרות Auth:** מיד אחרי שהאתר החדש עולה מדליקים: Minimum password length 8, Letters and digits, Email provider עם Confirm email, OTP 600 שניות ואורך 6, Secure email change, התבניות ו-30 מיילים בשעה. מיזוג ל-`talentbeta-app`. הבדיקות האוטומטיות רצות קודם, והפרסום ל-Pages נעצר אם משהו נכשל. בהתחלה `VITE_EMAIL_RECOVERY` כבוי, ואחרי שמייל בדיקה מגיע מדליקים אותו.
   **בוצע 29.12.2026:** האתר פורסם (הבדיקות עברו). בלוח הוגדרו: סיסמה 8 עם אותיות וספרות, Confirm email, Secure email change, OTP 600 שניות ואורך 6, שלוש התבניות בעברית, 30 מיילים בשעה. מייל בדיקה (הזמנה מהלוח) הגיע דרך Resend, ומשתמש הבדיקה נמחק (נשארו 3 משתמשים, לכולם טלפון). משתנה GitHub `EMAIL_RECOVERY=1` נוסף, והפרסום הזה מדליק את המייל באפליקציה. "Prevent use of leaked passwords" נשאר כבוי עד השדרוג ל-Pro.
6. **Captcha:** להדליק Turnstile ב-Supabase רק אחרי שהאתר החדש (ששולח את הטוקן) עלה. בסדר ההפוך כל הכניסות ייכשלו.
7. **סגירה:** להחיל `0021_close_old_auth_paths.sql` אחרי שבודקים שהאתר החדש עובד.

## חזרה אחורה

| שלב | איך מבטלים |
|---|---|
| אתר | revert למיזוג, או להחזיר את ה-commit הקודם של `gh-pages` |
| Captcha / Auth | לכבות בלוח של Supabase |
| פונקציות שרת | למחוק ב-Dashboard → Edge Functions |
| 0022 | להריץ מחדש את `register_scout` מ-0018 ואת `register_talent` מ-0020, ו-`drop function public.has_phone()` |
| מיילים פיקטיביים (29.12.2026) | 3 החשבונות הישנים החזיקו מייל `@talent-admin.invalid` (אחד מסומן כמאומת), שחסם את בקשת מייל השחזור ושלח קוד לכתובת שלא קיימת. המייל נמחק (טלפון, סיסמה ופרופיל לא השתנו) אחרי גיבוי ב-`backup_20261229.emails_before_invalid_fix`. להחזרה: `update auth.users u set email = b.email, email_confirmed_at = b.email_confirmed_at from backup_20261229.emails_before_invalid_fix b where u.id = b.id` |
| 0021 | `grant execute` לשלוש הפונקציות (הפקודות בהערה בראש הקובץ) |
| 0020 + 0021 | `supabase/rollback/0020_rollback.sql`. נבדק מקומית: המצב חזר זהה לגמרי לגיבוי. חשבונות שכבר נמחקו לא חוזרים |
