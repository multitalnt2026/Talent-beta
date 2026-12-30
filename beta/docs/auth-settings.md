# הגדרות Supabase Auth וסדר העלייה — auth-and-data-protection

כל שבעת השלבים בוצעו ב-Production (תאריכים בכל שלב). נשאר: להסיר את מספרי הבדיקה הקבועים אחרי ששלושת המנהלים בחרו סיסמה (בשלב 5). כל שלב דורש אישור נפרד של הבעלים.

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
   **אחר כך באותו ערב:** (1) Turnstile: ב-Cloudflare ה-hostname תוקן ל-`multitalnt2026.github.io` (היה כתוב עם e), ועד אז הכניסה נחסמה. (2) Site URL ב-Supabase הוגדר ל-`https://multitalnt2026.github.io/Talent-beta/`. (3) תבנית Change email הודבקה מחדש (היא נשארה באנגלית). (4) תיקוני אפליקציה: חשבון עם אפליקציית אימות נותן את הקוד לפני סיסמה חדשה ומייל (Supabase דורש aal2), והכניסה ב-SMS (החשבונות הראשונים, קוד קבוע) תמיד מובילה לבחירת סיסמה ונשארת במסך עד שהיא נשמרת. הבעלים עבר את כל המסלול: SMS, קוד אימות, סיסמה חדשה, מייל מאומת, וכניסה עם הסיסמה החדשה. שני השותפים עוד לא.
   **אחרי ששלושתם בחרו סיסמה:** להסיר את מספרי הבדיקה עם קוד קבוע (Authentication → Sign In / Providers → Phone → Test phone numbers), אחרת הקוד הקבוע ממשיך להכניס בלי סיסמה.
6. **Captcha:** להדליק Turnstile ב-Supabase רק אחרי שהאתר החדש (ששולח את הטוקן) עלה. בסדר ההפוך כל הכניסות ייכשלו.
   **בוצע 29.12.2026 בלילה:** הבעלים הדליק Captcha עם המפתח הסודי. נבדק: כניסה בלי טוקן נדחית (`captcha_failed`), והכניסה עם סיסמה באפליקציה עובדת. נמצא שכניסה ב-SMS באפליקציה ושתי הכניסות לאתר הניהול לא שלחו טוקן, ולכן נחסמו. התיקון (עם `captcha.cjs` ב-CI) פורסם ב-30.12.2026 (`1142937`), והבעלים נכנס לאתר הניהול בהצלחה כש-Captcha דלוק.
7. **סגירה:** להחיל `0021_close_old_auth_paths.sql` אחרי שבודקים שהאתר החדש עובד.
   **בוצע 30.12.2026 באישור הבעלים:** לפני כן נשמרו ההרשאות ב-`backup_20261229.acl_before_0021`. ביומנים לא נמצאה קריאה לשלוש הפונקציות ביממה שלפני. נבדק אחרי ההחלה: אורח מקבל `permission denied` על שלושתן, והאפליקציה ואתר הניהול עולים.

## חזרה אחורה

| שלב | איך מבטלים |
|---|---|
| אתר | revert למיזוג, או להחזיר את ה-commit הקודם של `gh-pages` |
| Captcha / Auth | לכבות בלוח של Supabase |
| פונקציות שרת | למחוק ב-Dashboard → Edge Functions |
| 0022 | להריץ מחדש את `register_scout` מ-0018 ואת `register_talent` מ-0020, ו-`drop function public.has_phone()` |
| מיילים פיקטיביים (29.12.2026) | 3 החשבונות הישנים החזיקו מייל `@talent-admin.invalid` (אחד מסומן כמאומת), שחסם את בקשת מייל השחזור ושלח קוד לכתובת שלא קיימת. המייל נמחק (טלפון, סיסמה ופרופיל לא השתנו) אחרי גיבוי ב-`backup_20261229.emails_before_invalid_fix`. להחזרה: `update auth.users u set email = b.email, email_confirmed_at = b.email_confirmed_at from backup_20261229.emails_before_invalid_fix b where u.id = b.id` |
| 0021 | `grant execute` לשלוש הפונקציות (הפקודות בהערה בסוף הקובץ). ההרשאות המדויקות מלפני: `backup_20261229.acl_before_0021` (ל-`check_invite` הייתה גם הרשאה ל-public) |
| 0020 + 0021 | `supabase/rollback/0020_rollback.sql`. נבדק מקומית: המצב חזר זהה לגמרי לגיבוי. חשבונות שכבר נמחקו לא חוזרים |
