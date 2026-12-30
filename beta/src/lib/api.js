// One data layer, two backends:
//  - Supabase, when VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY are set
//  - Demo (in-memory, fake data) otherwise, so the app can be clicked through before accounts exist
import { createClient } from '@supabase/supabase-js'
import { policyName, refundPct } from './cancel.js'
import { MIN_AGE, ageFrom } from './age.js'
import { MediaError, isImage, isVideo, newUploadId, prepareImage, prepareVideo, sendFile } from './media.js'
import { SUPABASE_URL as URL, SUPABASE_KEY as KEY, SUPABASE_LOCAL, FUNCTIONS_URL, UPLOAD_URL, MEDIA_BASE_URL, STAGING } from './config.js'

// Screens talk to the server only through this file (tests/security/layers.test.mjs checks it).
export const DEMO = !URL || !KEY
// the test site (separate Supabase project, fake data): a banner on every screen, see docs/staging.md
export { STAGING }
if (STAGING && typeof document !== 'undefined') document.title = 'בדיקות · ' + document.title

// A wrong key or URL would otherwise crash the app into a blank page.
// Instead we explain what to fix (values are never shown).
const LOCAL_OK = SUPABASE_LOCAL && /^http:\/\/127\.0\.0\.1:\d+$/.test(URL)
export const CONFIG_ERROR = DEMO || LOCAL_OK ? null
  : !/^https:\/\/[a-z0-9-]+\.supabase\.(co|in)$/i.test(URL)
    ? (/^(eyJ|sb_)/.test(URL) ? 'נראה שבמשתנה VITE_SUPABASE_URL הודבק מפתח במקום כתובת.' : 'הערך של VITE_SUPABASE_URL צריך להיות כתובת בצורה https://xxxx.supabase.co')
  : /^sb_secret_/.test(KEY) ? 'במשתנה VITE_SUPABASE_ANON_KEY הודבק מפתח סודי (secret). צריך את המפתח הציבורי (publishable / anon).'
  : !/^(eyJ|sb_publishable_)/.test(KEY) ? (/^https?:/.test(KEY) ? 'נראה שבמשתנה VITE_SUPABASE_ANON_KEY הודבקה כתובת במקום מפתח.' : 'הערך של VITE_SUPABASE_ANON_KEY לא נראה כמו מפתח anon / publishable של Supabase.')
  : null

export const CATEGORIES = [
  { id: 'crafts', name: 'עבודות יד ויצירה' },
  { id: 'beauty', name: 'קוסמטיקה' },
  { id: 'lessons', name: 'שיעורים פרטיים' },
  { id: 'sport', name: 'ספורט' },
  { id: 'activity', name: 'פעילויות' }
]
export const catName = id => CATEGORIES.find(c => c.id === id)?.name || ''

// Israeli mobile → E.164 (+9725XXXXXXXX)
export function toE164(raw) {
  const d = String(raw).replace(/\D/g, '')
  if (/^05\d{8}$/.test(d)) return '+972' + d.slice(1)
  if (/^9725\d{8}$/.test(d)) return '+' + d
  return null
}

// a random secret that stays on this phone (only its hash goes to the server)
function resetToken() { const b = new Uint8Array(24); crypto.getRandomValues(b); return Array.from(b, x => x.toString(16).padStart(2, '0')).join('') }

// ───────────── Supabase backend ─────────────
// Supabase sign-in errors, in Hebrew
function authMsg(e) {
  const m = e?.message || ''
  if (/invalid login credentials/i.test(m)) return 'המספר או הקוד לא נכונים. נסו שוב.'
  if (/already registered|already exists/i.test(m)) return 'לא הצלחנו ליצור חשבון עם המספר הזה. אם כבר נרשמתם, היכנסו ב"כבר יש לי חשבון", ואם שכחתם את הסיסמה אפשר לאפס אותה.'
  if (/captcha/i.test(m)) return 'לא הצלחנו לוודא שאתם לא רובוט. נסו שוב.'
  if (/email.*(invalid|valid)|unable to validate email/i.test(m)) return 'בדקו את כתובת המייל'
  if (/token has expired|otp.*(expired|invalid)|invalid.*otp|expired or is invalid/i.test(m)) return 'הקוד לא נכון או שפג תוקפו (10 דקות). אפשר לשלוח קוד חדש.'
  if (/email.*already|already.*email|email_exists/i.test(m)) return 'לא הצלחנו להוסיף את המייל הזה. נסו כתובת אחרת.'
  if (/password should contain|password.*(at least|characters)/i.test(m)) return 'סיסמה חזקה: לפחות 8 תווים, עם אותיות וגם ספרות, ובלי מספר הטלפון.'
  if (/rate limit|too many|over_.*limit/i.test(m) || e?.status === 429) return 'יותר מדי ניסיונות. חכו כמה דקות ונסו שוב.'
  if (/for security purposes.*after (\d+) seconds/i.test(m)) return `אפשר לשלוח קוד חדש בעוד ${m.match(/after (\d+) seconds/i)[1]} שניות.`
  if (/signups? not allowed|disabled/i.test(m)) return 'ההרשמה עם קוד קבוע עוד לא הופעלה. פנו לצוות הבטא.'
  if (/weak|pwned|compromised|easy to guess/i.test(m)) return 'הקוד קל מדי לניחוש. בחרו 6 ספרות אחרות.'
  if (/same.*password|different from the old/i.test(m)) return 'זה כבר הקוד שלכם.'
  if (/aal2/i.test(m)) return 'צריך קודם את הקוד מאפליקציית האימות. התחילו שוב את הכניסה.'
  return m || 'משהו השתבש. נסו שוב.'
}

function supabaseApi() {
  const sb = createClient(URL, KEY, { auth: { persistSession: true, autoRefreshToken: true } })
  // server messages the app can say in Hebrew
  const HE = [[/price_min|start_price/, 'המחיר המינימלי בטאלנט הוא ₪50'], [/not enough tokens/, 'אין מספיק טוקנים'], [/payment not confirmed/, 'הכישרון עוד לא אישר/ה את התשלום'],
    [/approved users write/, 'החשבון שלכם ממתין לאישור צוות הבטא. אחרי האישור אפשר לשמור, לעשות לייק ולכתוב לכישרונות.'],
    [/three interests/, 'בחרו לפחות 3 תחומי עניין'], [/under 16/, 'טאלנט פתוחה מגיל 16'], [/under 18/, 'טאלנט פתוחה מגיל 16'],
    [/bad birth date/, 'בדקו את תאריך הלידה'], [/parent approval needed/, 'מתחת לגיל 18 צריך קודם אישור הורה. שולחים אותו מהפרופיל שלי.'],
    [/minors closed/, 'ההרשמה לבני 16–17 עוד לא פתוחה. נשמח לראות אתכם כשתהיה.'], [/birth date needed/, 'לכישרון הזה עוד אין תאריך לידה. הוא מוסיף אותו מהפרופיל שלו.'],
    [/birth date fixed/, 'תאריך הלידה כבר נשמר ואי אפשר לשנות אותו. לתיקון פנו לצוות.'], [/minor phone/, 'מתחת לגיל 18 לא מציגים מספר טלפון. משתמשים בקישור תשלום או במזומן.'],
    [/talent unavailable/, 'הכישרון לא זמין כרגע לעסקאות חדשות'], [/already approved/, 'כבר יש אישור הורה'], [/bad email/, 'בדקו את כתובת המייל'],
    [/own email/, 'צריך את המייל של ההורה, לא את שלכם'], [/^too many$/, 'נשלחו כבר 3 בקשות היום. נסו שוב מחר.'], [/mail off|mail failed/, 'שליחת המייל לא הצליחה. נסו שוב בעוד כמה דקות.'], [/not on test list/, 'באתר הבדיקות נשלחים מיילים רק לכתובות שאושרו מראש.'],
    [/invalid link/, 'הקישור לא תקין'], [/link used/, 'הקישור כבר שימש לאישור'], [/link expired/, 'פג תוקף הקישור'], [/agree needed/, 'צריך לסמן את האישור'], [/not active/, 'אין אישור פעיל לביטול'],
    [/admins must be 18/, 'מנהלים בטאלנט צריכים להיות בני 18 ומעלה'], [/invite not open/, 'ההזמנה כבר לא פתוחה'], [/note needed/, 'כתבו הערה קצרה: מי אישר ואיך'], [/private only/, 'טאלנט מיועדת לאנשים פרטיים. עסק עם יותר משני עובדים לא יכול להירשם בבטא.'],
    [/declaration needed/, 'צריך לאשר את ההצהרה'], [/deal cancelled/, 'העסקה בוטלה'], [/cannot cancel/, 'אי אפשר לבטל עסקה שכבר בוצעה או בוטלה'], [/not your deal/, 'זו לא עסקה שלכם'],
    [/invalid invite/, 'קוד ההזמנה לא תקף, פג או שכבר נוצל'], [/name needed/, 'איך קוראים לכם?'], [/settlement needed/, 'באיזה יישוב אתם גרים?'],
    [/too many requests/, 'כבר נשלחו כמה בקשות למספר הזה היום. נסו שוב מחר, או פנו לצוות הבטא.'], [/reset not approved/, 'הבקשה עוד לא אושרה, או שפג תוקפה. אפשר לשלוח בקשה חדשה.'],
    [/weak password/, 'סיסמה חזקה: לפחות 8 תווים, עם אותיות וגם ספרות, ובלי מספר הטלפון.'], [/bad phone/, 'מספר נייד ישראלי, למשל 050-1234567'], [/phone needed/, 'ההרשמה לטאלנט היא עם מספר נייד. התנתקו ונרשמו עם הטלפון.'],
    [/number not registered/, 'המספר הזה לא רשום בטאלנט. אפשר רק לדחות את הבקשה.'], [/reset not pending/, 'הבקשה הזאת כבר טופלה'],
    [/too many attempts/, 'יותר מדי קודים שגויים. נסו שוב בעוד שעה, או פנו לצוות הבטא.'], [/reauth needed/, 'כדי למחוק את החשבון, הקלידו שוב את הסיסמה.'],
    [/open deal/, 'יש לכם עסקה פתוחה. סיימו או בטלו אותה, ואז אפשר למחוק את החשבון.'], [/last admin/, 'אתם המנהל/ת האחרון/ה. קודם צרפו מנהל/ת נוסף/ת.'],
    [/not yourself/, 'אי אפשר למחוק את החשבון שלכם מכאן. מוחקים אותו מהאפליקציה.'], [/admins only/, 'רק מנהלים אחרי אימות דו-שלבי'],
    [/catalog limit/, 'בלי טאלנט פרו אפשר עד 5 פריטים בקטלוג. כדי להוסיף, מחקו פריט או הסתירו אותו.'], [/keep limit/, 'אפשר לשמור עד 20 רילס. בטלו שמירה של רילס אחר קודם.'],
    [/pro only/, 'שמירת רילס לתמיד היא חלק מטאלנט פרו'], [/pick one of your reels/, 'בחרו אחד מהרילס שלכם'], [/hidden is fixed/, 'את זה משנים רק מהמסך המתאים'],
    [/end must be later/, 'תאריך הסיום צריך להיות אחרי הסיום הנוכחי'], [/talents only/, 'רק לכישרונות'],
    [/reset failed|failed|^database$|^storage|^auth$/, 'משהו השתבש. נסו שוב בעוד רגע.']]
  const he = m => (HE.find(([r]) => r.test(m)) || [])[1] || m
  const ok = ({ data, error }) => { if (error) throw new Error(he(error.message)); return data }
  // the server functions (deletion, manual password reset); answers carry a short code turned into Hebrew
  const fn = async (name, body, signedIn = false) => {
    const tok = signedIn ? (await sb.auth.getSession()).data.session?.access_token : null
    const r = await fetch(`${FUNCTIONS_URL}/${name}`, { method: 'POST', headers: { 'content-type': 'application/json', apikey: KEY, authorization: `Bearer ${tok || KEY}` }, body: JSON.stringify(body) })
    const j = await r.json().catch(() => ({}))
    if (!r.ok || j.error) throw new Error(he(j.error || j.reason || 'failed'))
    if (j.status === 'failed' || j.status === 'blocked') throw new Error(he(j.reason || 'failed'))
    return j
  }
  return {
    // signed in only (after phone + password); {ok, role} or {ok:false, wait: seconds}
    async checkInvite(code) { return ok(await sb.rpc('check_invite_code', { p_code: code })) },
    async sendOtp(phone, captchaToken) { ok(await sb.auth.signInWithOtp({ phone, options: { captchaToken } })) },
    // phone + a 6-digit code the user chose (a password): no SMS. pin_set only tells the app not to ask again.
    async signUpPhone(phone, pin, captchaToken) {
      const { data, error } = await sb.auth.signUp({ phone, password: pin, options: { data: { pin_set: true }, captchaToken } })
      if (error) throw new Error(authMsg(error))
      if (!data.session) throw new Error('ההרשמה עם קוד קבוע עוד לא הופעלה. פנו לצוות הבטא.')
    },
    async signInPhone(phone, pin, captchaToken) {
      const { error } = await sb.auth.signInWithPassword({ phone, password: pin, options: { captchaToken } })
      if (error) throw new Error(authMsg(error))
    },
    async setPin(pin) {
      const { error } = await sb.auth.updateUser({ password: pin, data: { pin_set: true } })
      if (error) throw new Error(authMsg(error))
    },
    // an account that still signs in with an old 6-digit code: ask for a new password on this visit
    async needNewPassword() { ok(await sb.auth.updateUser({ data: { pin_set: false } })) },
    // recovery e-mail: add (or change) it, then confirm with the 6-digit code that arrives
    async addEmail(email) { const { error } = await sb.auth.updateUser({ email: email.trim().toLowerCase() }); if (error) throw new Error(authMsg(error)) },
    async verifyEmail(email, code) { const { error } = await sb.auth.verifyOtp({ email: email.trim().toLowerCase(), token: code, type: 'email_change' }); if (error) throw new Error(authMsg(error)) },
    // forgot password by e-mail: the answer is the same whether or not the address is registered
    async forgotEmail(email, captchaToken) { const { error } = await sb.auth.resetPasswordForEmail(email.trim().toLowerCase(), { captchaToken }); if (error) throw new Error(authMsg(error)) },
    async verifyRecovery(email, code) { const { error } = await sb.auth.verifyOtp({ email: email.trim().toLowerCase(), token: code, type: 'recovery' }); if (error) throw new Error(authMsg(error)) },
    // the new password after a recovery code; every other device is signed out
    async verifyOtp(phone, token) { ok(await sb.auth.verifyOtp({ phone, token, type: 'sms' })) },
    async session() { return (await sb.auth.getSession()).data.session },
    onAuth(cb) { return sb.auth.onAuthStateChange(() => cb()).data.subscription },
    async me() {
      const s = await this.session(); if (!s) return null
      // the full own profile (other people's profiles expose only the public columns)
      const r = ok(await sb.rpc('my_profile')); const p = r?.id ? r : null
      if (p?.role === 'talent') p.talent = ok(await sb.from('talents').select('*').eq('id', s.user.id).single())
      if (p) { const d = ok(await sb.from('scout_details').select('interests').eq('id', s.user.id).maybeSingle()); p.interests = d?.interests || [] }
      const pin_set = !!s.user.user_metadata?.pin_set
      const mail = { email: s.user.email || '', email_ok: !!(s.user.email && s.user.email_confirmed_at), email_pending: s.user.new_email || '' }
      return p ? { ...p, pin_set, ...mail } : { id: s.user.id, role: null, pin_set, ...mail }
    },
    async redeem(code, f) {
      return ok(await sb.rpc('redeem_invite', { p_code: code, p_name: f.name, p_settlement: f.settlement, p_marketing: !!f.marketing }))
    },
    // scouts: no code, wait for approval. talents: a code, the employees answer and the declaration
    async registerScout(f) {
      return ok(await sb.rpc('register_scout', { p_name: f.name, p_settlement: f.settlement, p_birth_date: f.birth || null, p_interests: f.interests, p_marketing: !!f.marketing }))
    },
    async registerTalent(code, f) {
      const r = ok(await sb.rpc('register_talent', { p_code: code, p_name: f.name, p_settlement: f.settlement, p_marketing: !!f.marketing, p_employees: Number(f.employees), p_declared: !!f.declared, p_birth_date: f.birth || null }))
      if (!r) throw new Error(he('invalid invite')) // a wrong or expired code (counted by the server)
      return r
    },
    async saveScoutDetails(f) { ok(await sb.rpc('save_scout_details', { p_interests: f.interests || [] })) },
    async setAvatar(id, file) {
      const { path } = await this.upload('avatar', file)
      // the path only; the address is made when shown (mediaUrl), so files can move without a data change
      ok(await sb.from('profiles').update({ avatar_url: path }).eq('id', id))
    },
    async cancelQuote(deal) { return ok(await sb.rpc('cancel_quote', { p_deal: deal })) },
    async cancelDeal(deal) { return ok(await sb.rpc('cancel_deal', { p_deal: deal })) },
    // forgot password (no SMS): ask → an admin approves → this phone (it holds the token) sets a new password
    async requestReset(phone) { const token = resetToken(); const id = ok(await sb.rpc('request_password_reset', { p_phone: phone, p_token: token })); return { id, token } },
    async resetStatus(id, token) { return ok(await sb.rpc('reset_status', { p_id: id, p_token: token })) },
    async completeReset(id, token, password) { await fn('password-reset', { id, token, password }) },
    // admins switch between the scout view and the talent view
    async switchView(role) { return ok(await sb.rpc('switch_view', { p_role: role })) },
    async saveProfile(id, f) {
      ok(await sb.from('profiles').update({ display_name: f.name, settlement: f.settlement }).eq('id', id))
      if (f.interests) await this.saveScoutDetails(f)
    },
    // ── photos and videos (storage bucket "media", folder = user id)
    mediaUrl(path) { return !path || /^(blob:|https?:)/.test(path) ? path : MEDIA_BASE_URL ? `${MEDIA_BASE_URL}/${path.split('/').map(encodeURIComponent).join('/')}` : sb.storage.from('media').getPublicUrl(path).data.publicUrl },
    // Every photo and video: compressed on the phone → private folder → server check → published (src/lib/media.js).
    // purpose: post (with kind, caption) | talent | catalog | avatar | chat (with conv).
    // onStep(step, 0..1): 'prepare' → 'upload' → 'check'. Returns {path, type, cover, w, h, dur_ms, post?, before, after}.
    async upload(purpose, file, { kind, caption, conv, trim, coverAt, onStep, signal } = {}) {
      const video = isVideo(file)
      if (!video && !isImage(file)) throw new MediaError('not media')
      if (video && !['post', 'talent'].includes(purpose)) throw new MediaError('photos only')
      const s = (await sb.auth.getSession()).data.session
      if (!s) throw new Error(he('not signed in'))
      onStep?.('prepare', 0)
      const prep = video
        ? await prepareVideo(file, { start: trim?.start, end: trim?.end, coverAt, signal, onProgress: p => onStep?.('prepare', p) })
        : await prepareImage(file, { thumb: ['post', 'talent'].includes(purpose) })
      const id = newUploadId()
      const files = [[video ? 'main.mp4' : 'main.jpg', prep.main], ...(prep.cover && !['chat', 'avatar'].includes(purpose) ? [['cover.jpg', prep.cover]] : [])]
      const total = files.reduce((n, [, b]) => n + b.size, 0); let done = 0
      for (const [name, blob] of files) {
        await sendFile({ endpoint: UPLOAD_URL, key: KEY, token: s.access_token, path: `${s.user.id}/${id}/${name}`, blob, signal,
          onProgress: p => onStep?.('upload', (done + p * blob.size) / total) })
        done += blob.size
      }
      onStep?.('check', 0)
      // the same id may be asked again safely (a lost answer on a weak network): the server answers the same
      for (let i = 0; ; i++) {
        let r, j
        try {
          r = await fetch(`${FUNCTIONS_URL}/media-verify`, { method: 'POST', signal, headers: { 'content-type': 'application/json', apikey: KEY, authorization: `Bearer ${s.access_token}` },
            body: JSON.stringify({ id, purpose, kind, caption, conv }) })
          j = await r.json().catch(() => ({}))
        } catch {
          if (signal?.aborted) throw new MediaError('cancelled')
          // offline: wait for the connection (up to 10 minutes); the files are already up, only the check is left
          if (!navigator.onLine && i < 8) { await new Promise(res => { const t = setTimeout(res, 600000); addEventListener('online', () => { clearTimeout(t); res() }, { once: true }) }); continue }
          if (i < 4) { await new Promise(res => setTimeout(res, 1500 * (i + 1))); continue }
          throw new MediaError(navigator.onLine ? 'upload' : 'offline')
        }
        if (r.ok) return { ...j, before: file.size, after: total }
        if ((r.status === 409 && j.error === 'busy' || r.status >= 500) && i < 4) { await new Promise(res => setTimeout(res, 1500 * (i + 1))); continue }
        throw new MediaError(j.error || 'upload')
      }
    },
    async uploadMedia(uid, file, { purpose = 'talent', ...opts } = {}) { const r = await this.upload(purpose, file, opts); return { path: r.path, type: r.type, cover: r.cover, w: r.w, h: r.h, dur_ms: r.dur_ms } },
    async removeMedia(paths) { if (paths.length) await sb.storage.from('media').remove(paths) },
    async saveTalent(id, f) {
      ok(await sb.from('profiles').update({ display_name: f.name, settlement: f.settlement, bio: f.bio, shabbat_keeper: !!f.shabbat }).eq('id', id))
      ok(await sb.from('talents').update({ category_id: f.category, headline: f.headline, work_mode: f.workMode, travel_km: f.travelKm || null, availability: f.availability, media: f.media || [],
        frequency: f.frequency || null, start_price_nis: f.startPrice ? Number(f.startPrice) : null, price_note: f.priceNote?.trim() || null, cancel_policy: f.cancelPolicy || null }).eq('id', id))
    },
    async talents(cat) {
      let q = sb.from('talent_cards').select('*').order('display_name')
      if (cat) q = q.eq('category_id', cat)
      const list = ok(await q)
      if (!list.length) return list
      const items = ok(await sb.from('catalog_items').select('talent_id, price_nis, unit').in('talent_id', list.map(t => t.id)).eq('active', true))
      const promo = ok(await sb.from('promoted_talents').select('*'))
      return list.map(t => withPromo(withPrice(t, items.filter(i => i.talent_id === t.id)), promo))
    },
    // ── tokens: earned on finished deals and reviews (all on the server), spent in the feature store
    async myTokens() { return ok(await sb.rpc('my_tokens')) },
    async tokenFeatures() { return ok(await sb.from('token_features').select('*').eq('active', true).order('sort')) },
    async buyFeature(kind, postId) { return ok(await sb.rpc('buy_feature', { p_kind: kind, p_post: postId || null })) },
    async scoutBadges(ids) { if (!ids.length) return {}; return Object.fromEntries(ok(await sb.rpc('scout_badges', { p_ids: ids })).map(r => [r.scout_id, r.level])) },
    async talent(id) {
      const t = ok(await sb.from('talent_cards').select('*').eq('id', id).maybeSingle())
      if (!t) return null
      t.items = ok(await sb.from('catalog_items').select('*').eq('talent_id', id).eq('active', true).order('created_at'))
      t.reviews = ok(await sb.from('reviews').select('id, scout_id, rating, body, created_at, deal_done_at').eq('talent_id', id).order('created_at', { ascending: false }))
      return withPrice(t, t.items)
    },
    // likes + saves (both roles can mark a talent)
    async marks() {
      const s = await this.session(); if (!s) return { likes: new Set(), saves: new Set() }
      const [l, v] = await Promise.all([sb.from('likes').select('talent_id'), sb.from('saves').select('talent_id')])
      return { likes: new Set(ok(l).map(r => r.talent_id)), saves: new Set(ok(v).map(r => r.talent_id)) }
    },
    async setMark(kind, talentId, on) {
      const uid = (await this.session()).user.id
      if (on) ok(await sb.from(kind).upsert({ scout_id: uid, talent_id: talentId }, { ignoreDuplicates: true }))
      else ok(await sb.from(kind).delete().eq('scout_id', uid).eq('talent_id', talentId))
    },
    // ── reels (14 days) and stories (24 hours): the server sets how long they stay (content_rules)
    async posts() { return ok(await sb.from('post_cards').select('*').order('created_at', { ascending: false })) },
    // mine: live, kept (Pro) or hidden after Pro ended (only I see the hidden ones)
    async myPosts(uid) { return ok(await sb.from('media_posts').select('*').eq('talent_id', uid).or(`expires_at.gt.${new Date().toISOString()},kept_at.not.is.null`).order('created_at', { ascending: false })) },
    // the server check creates the reel or story itself (so a retry never makes two)
    async addPost(uid, { kind, file, caption, trim, coverAt, onStep, signal }) { return this.upload('post', file, { kind, caption, trim, coverAt, onStep, signal }) },
    // the server deletes the video and the cover (content-cleanup), and keeps the post's numbers
    async removePost(p) { ok(await sb.from('media_posts').delete().eq('id', p.id)) },
    // ── טאלנט פרו and the content rules (0027)
    async myPro() { return ok(await sb.rpc('my_pro')) },
    async keepReel(id, keep) { ok(await sb.rpc('keep_reel', { p_post: id, p_keep: !!keep })) },
    async chooseItems(ids) { ok(await sb.rpc('choose_catalog_items', { p_keep: ids })) },
    // ── admin site (every function checks "admin" on the server and writes the action log)
    async adminTalents() { return ok(await sb.rpc('admin_talents')) },
    async adminReports() { return ok(await sb.rpc('admin_reports')) },
    async adminStats() { return ok(await sb.rpc('admin_stats')) },
    async adminLog() { return ok(await sb.from('admin_actions').select('*, profiles(display_name)').order('at', { ascending: false }).limit(200)).map(a => ({ ...a, admin_name: a.profiles?.display_name })) },
    async adminPeople(access = 'pending') { return ok(await sb.rpc('admin_people', { p_access: access })) },
    async adminResets() { return ok(await sb.rpc('admin_resets')) },
    async adminDecideReset(id, approve, note) { ok(await sb.rpc('admin_decide_reset', { p_id: id, p_approve: !!approve, p_note: note || null })) },
    async adminSetAccess(id, access, note) { ok(await sb.rpc('admin_set_access', { p_user: id, p_access: access, p_note: note || null })) },
    async adminSetStatus(id, status, note) { ok(await sb.rpc('admin_set_talent_status', { p_talent: id, p_status: status, p_note: note || null })) },
    async adminParentRevoke(id, reason) { ok(await sb.rpc('admin_parent_revoke', { p_user: id, p_reason: reason })) },
    async adminMinorsSignup(open, note) { ok(await sb.rpc('admin_set_minors_signup', { p_open: open, p_note: note })) },
    async adminMinorsOpen() { return ok(await sb.rpc('admin_minors_signup')) },
    // ── under 18: own birth date (old accounts), the parent's approval by e-mail, and the parent's page
    async setBirthDate(d) { ok(await sb.rpc('set_my_birth_date', { p_birth: d })) },
    async parentStatus() { return ok(await sb.rpc('my_parent_status')) },
    async askParent(email) { await fn('parent-consent', { email: email.trim() }, true) },
    async parentInfo(token) { return ok(await sb.rpc('parent_consent_info', { p_token: token })) },
    async parentConfirm(token, name, agree, version) { ok(await sb.rpc('parent_consent_confirm', { p_token: token, p_name: name, p_agree: agree, p_version: version })) },
    async parentRevoke(token, reason) { ok(await sb.rpc('parent_consent_revoke', { p_token: token, p_reason: reason || null })) },
    async adminInvites() { return ok(await sb.rpc('admin_invites')) },
    async adminCancelInvite(id, note) { ok(await sb.rpc('admin_cancel_invite', { p_id: id, p_note: note || null })) },
    async adminRateLimits() { return ok(await sb.rpc('admin_rate_limits')) },
    async adminRateRelease(kind, key, note) { ok(await sb.rpc('admin_rate_release', { p_kind: kind, p_key: key, p_note: note })) },
    async adminDeletions() { return ok(await sb.rpc('admin_deletions')) },
    async adminDeleteForSupport(userId, note) { return fn('account-delete', { action: 'support', user_id: userId, note }, true) },
    async adminRetryDeletion(id, note) { return fn('account-delete', { action: 'retry', request_id: id, note }, true) },
    async adminCloseReport(id, status, note) { ok(await sb.rpc('admin_close_report', { p_report: id, p_status: status, p_note: note || null })) },
    async adminRemoveReview(id, note) { ok(await sb.rpc('admin_remove_review', { p_review: id, p_note: note || null })) },
    // the files go through the server's cleanup (0027), not from the browser
    async adminRemovePost(id, note) { ok(await sb.rpc('admin_remove_post', { p_post: id, p_note: note || null })) },
    async adminProList() { return ok(await sb.rpc('admin_pro_list')) },
    async adminProGrant(id, until, note) { return ok(await sb.rpc('admin_pro_grant', { p_talent: id, p_until: until, p_note: note || null })) },
    async adminProEnd(id, note) { ok(await sb.rpc('admin_pro_end', { p_talent: id, p_note: note || null })) },
    async adminProPayment(id, amount, month, method, note) { return ok(await sb.rpc('admin_pro_payment', { p_talent: id, p_amount: +amount, p_month: month, p_method: method, p_note: note || null })) },
    async adminCleanupRuns() { return ok(await sb.rpc('admin_cleanup_runs')) },
    async adminCleanupStatus() { return ok(await sb.rpc('admin_cleanup_status')) },
    async adminCosts() { return ok(await sb.rpc('admin_costs')) },
    // mode: 'dry' (list only), 'run' (delete now), 'orphans' (unused files), 'queue-orphans' (delete the chosen unused files)
    async adminCleanup(mode, files) { return fn('content-cleanup', { mode, files }, true) },
    async adminCatalog(id) { return ok(await sb.from('catalog_items').select('*').eq('talent_id', id).order('created_at')) },
    async adminPosts(id) { return ok(await sb.from('media_posts').select('*').eq('talent_id', id).order('created_at', { ascending: false })) },
    // ── two-step sign-in for admins: SMS code, then a code from an authenticator app (Supabase MFA).
    // The database gives admin powers only to a session that passed both steps ("aal2").
    async mfaStatus() {
      const a = ok(await sb.auth.mfa.getAuthenticatorAssuranceLevel())
      const f = ok(await sb.auth.mfa.listFactors())
      return { level: a.currentLevel, factor: (f.totp || []).find(x => x.status === 'verified') || null }
    },
    async mfaEnroll() {
      // a half-finished setup from an earlier visit is replaced by a new one
      const f = ok(await sb.auth.mfa.listFactors())
      for (const x of (f.all || []).filter(x => x.factor_type === 'totp' && x.status !== 'verified')) await sb.auth.mfa.unenroll({ factorId: x.id })
      const e = ok(await sb.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Talent Admin', issuer: 'Talent Admin' }))
      return { id: e.id, qr: e.totp.qr_code, secret: e.totp.secret, uri: e.totp.uri }
    },
    async mfaVerify(factorId, code) {
      const { error } = await sb.auth.mfa.challengeAndVerify({ factorId, code })
      if (error) throw new Error(/invalid|expired/i.test(error.message) ? 'הקוד לא נכון או שעבר הזמן שלו. הקלידו את הקוד שמופיע עכשיו באפליקציה.' : error.message)
    },
    async adminSignedIn() { ok(await sb.rpc('admin_signed_in')) },
    async report(reporterId, targetType, targetId, reason, details) {
      ok(await sb.from('reports').insert({ reporter_id: reporterId, target_type: targetType, target_id: targetId, reason, details }))
    },
    // why the account can't be deleted now (open deal, last admin), or null
    async deletionBlock() { return ok(await sb.rpc('my_deletion_block')) },
    // deletion: the password again (a fresh sign-in), then the server function deletes everything
    async deleteAccount(password, captchaToken) {
      const u = (await sb.auth.getSession()).data.session?.user
      if (!u?.phone) throw new Error('משהו השתבש. התנתקו, היכנסו שוב ונסו שוב.')
      const { error } = await sb.auth.signInWithPassword({ phone: '+' + u.phone.replace(/^\+/, ''), password, options: { captchaToken } })
      if (error) throw new Error(authMsg(error))
      await fn('account-delete', { action: 'self' }, true)
      await sb.auth.signOut({ scope: 'local' }).catch(() => {}); clearLocal()
    },
    // 'local' = this device, 'global' = every device, 'others' = every other device (after a new password).
    // Leaving this device leaves nothing private in this browser.
    async signOut(scope = 'local') {
      if (scope === 'others') { const { error } = await sb.auth.signOut({ scope: 'others' }); if (error) throw new Error(authMsg(error)); return }
      await sb.auth.signOut({ scope: scope === 'global' ? 'global' : 'local' }).catch(() => sb.auth.signOut({ scope: 'local' }))
      clearLocal()
    },

    // ── catalog (talent's own)
    async myItems(id) { return ok(await sb.from('catalog_items').select('*').eq('talent_id', id).order('created_at')) },
    async addItem(id, i) { ok(await sb.from('catalog_items').insert({ talent_id: id, title: i.title, price_nis: +i.price, unit: i.unit || null, description: i.description?.trim() || null, kind: i.kind || 'service', photos: i.photos || [] })) },
    async removeItem(itemId) { ok(await sb.from('catalog_items').delete().eq('id', itemId)) },
    async payment(id) { return ok(await sb.from('talent_payment').select('*').eq('talent_id', id).maybeSingle()) },
    async savePayment(id, p) { ok(await sb.from('talent_payment').upsert({ talent_id: id, pay_link: p.pay_link || null, bit_phone: p.bit_phone || null, show_phone: !!p.show_phone, updated_at: new Date().toISOString() })) },

    // ── reels: likes and comments. Only the reel's talent can reply (checked on the server).
    async likePost(postId, on) {
      const uid = (await this.session()).user.id
      if (on) ok(await sb.from('post_likes').upsert({ post_id: postId, user_id: uid }, { ignoreDuplicates: true }))
      else ok(await sb.from('post_likes').delete().eq('post_id', postId).eq('user_id', uid))
    },
    async comments(postId) { return ok(await sb.from('comment_cards').select('*').eq('post_id', postId).order('created_at')) },
    async addComment(postId, body, parentId) { const uid = (await this.session()).user.id; ok(await sb.from('post_comments').insert({ post_id: postId, user_id: uid, body, parent_id: parentId || null })) },
    async removeComment(id) { ok(await sb.from('post_comments').delete().eq('id', id)) },
    async likeComment(id, on) {
      const uid = (await this.session()).user.id
      if (on) ok(await sb.from('comment_likes').upsert({ comment_id: id, user_id: uid }, { ignoreDuplicates: true }))
      else ok(await sb.from('comment_likes').delete().eq('comment_id', id).eq('user_id', uid))
    },
    // ── chat
    async openConversation(talentId) {
      const uid = (await this.session()).user.id
      let c = ok(await sb.from('conversations').select('id').eq('talent_id', talentId).eq('scout_id', uid).maybeSingle())
      if (!c) c = ok(await sb.from('conversations').insert({ talent_id: talentId, scout_id: uid }).select('id').single())
      return c.id
    },
    async conversations() { return ok(await sb.from('my_conversations').select('*').order('last_at', { ascending: false, nullsFirst: false })) },
    async thread(id) {
      const conv = ok(await sb.from('my_conversations').select('*').eq('id', id).maybeSingle())
      if (!conv) return null
      const messages = ok(await sb.from('messages').select('*').eq('conversation_id', id).order('created_at'))
      const offers = ok(await sb.from('offers').select('*').eq('conversation_id', id))
      const ids = offers.map(o => o.id)
      const deals = ids.length ? ok(await sb.from('deals').select('*').in('offer_id', ids)) : []
      const opay = ids.length ? byKey(ok(await sb.from('offer_payment').select('*').in('offer_id', ids)), 'offer_id') : {}
      offers.forEach(o => { const x = opay[o.id]; if (x) Object.assign(o, { pay_link: x.pay_link, bit_phone: x.bit_phone }) })
      const dids = deals.map(d => d.id)
      const reviews = dids.length ? ok(await sb.from('reviews').select('deal_id').in('deal_id', dids)) : []
      const pay = ok(await sb.from('talent_payment').select('*').eq('talent_id', conv.talent_id).maybeSingle())
      const iids = [...new Set(messages.filter(m => m.item_id).map(m => m.item_id))]
      const items = iids.length ? byKey(ok(await sb.from('catalog_items').select('id, title, price_nis, unit, photos').in('id', iids)), 'id') : {}
      return { conv, messages, items, offers: byKey(offers, 'id'), deals: byKey(deals, 'offer_id'), reviewed: new Set(reviews.map(r => r.deal_id)), pay }
    },
    async markRead(id) { ok(await sb.rpc('mark_read', { p_conv: id })) },
    async unreadTotal() { return ok(await sb.from('my_conversations').select('unread')).reduce((a, r) => a + (r.unread || 0), 0) },
    // any new message in my chats (RLS only lets my own conversations through)
    subscribeAll(cb) {
      const ch = sb.channel('inbox-' + Math.random().toString(36).slice(2))
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, () => cb())
        .subscribe()
      return () => sb.removeChannel(ch)
    },
    subscribe(id, cb) {
      const ch = sb.channel('conv-' + id)
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: `conversation_id=eq.${id}` }, () => cb())
        .subscribe()
      return () => sb.removeChannel(ch)
    },
    async sendText(conv, body) { const uid = (await this.session()).user.id; ok(await sb.from('messages').insert({ conversation_id: conv, sender_id: uid, body })) },
    // photos in the chat: a private bucket, opened with links that work for an hour
    async sendImage(conv, file, opts) { await this.upload('chat', file, { ...opts, conv }) },
    // short links (5 minutes): a copied link stops working soon; the screen asks again when one runs out
    async chatImage(path) { return ok(await sb.storage.from('chat').createSignedUrl(path, 300)).signedUrl },
    async sendItem(conv, itemId) { const uid = (await this.session()).user.id; ok(await sb.from('messages').insert({ conversation_id: conv, sender_id: uid, kind: 'item', item_id: itemId })) },
    async dealReceipt(dealId) { return ok(await sb.rpc('deal_receipt', { p_deal: dealId })) },
    // ── my talent: views, numbers, inquiries; my deals, reviews and calendar
    async logView(talentId, postId) { const s = await this.session(); if (s) await sb.rpc('log_view', { p_talent: talentId, p_post: postId || null }) },
    async talentStats() { return ok(await sb.rpc('my_talent_stats')) },
    async scoutCard(id) { return ok(await sb.rpc('scout_card', { p_scout: id })) },
    async myDeals() { return ok(await sb.rpc('my_deals')) },
    async myCalendar(from, to) { return ok(await sb.rpc('my_calendar', { p_from: from.toISOString(), p_to: to.toISOString() })) },
    async myReviews(asTalent) {
      const uid = (await this.session()).user.id
      const l = ok(await sb.from('reviews').select('id, talent_id, scout_id, rating, body, created_at, deal_done_at').eq(asTalent ? 'talent_id' : 'scout_id', uid).order('created_at', { ascending: false }))
      if (asTalent || !l.length) return l
      const names = byKey(ok(await sb.from('talent_cards').select('id, display_name').in('id', [...new Set(l.map(r => r.talent_id))])), 'id')
      return l.map(r => ({ ...r, talent_name: names[r.talent_id]?.display_name }))
    },
    async sendOffer(conv, o) { ok(await sb.from('offers').insert({ conversation_id: conv, title: o.title, price_nis: +o.price, item_id: o.item_id || null, scheduled_for: o.when || null, pay_link: o.pay_link || null, bit_phone: o.bit_phone || null })) },
    async acceptOffer(id) { ok(await sb.rpc('accept_offer', { p_offer: id })) },
    async closeOffer(id) { ok(await sb.rpc('close_offer', { p_offer: id })) },
    async markPaid(dealId) { ok(await sb.rpc('mark_paid', { p_deal: dealId })) },
    async confirmDeal(dealId) { ok(await sb.rpc('confirm_deal', { p_deal: dealId })) },
    async review(d, rating, body) { ok(await sb.from('reviews').insert({ deal_id: d.id, talent_id: d.talent_id, scout_id: d.scout_id, rating, body: body || null })) }
  }
}
// On sign-out: nothing private stays in this browser (only the theme choice). Pages already open are
// replaced by the sign-in screen; the app keeps no offline copy of private data.
export function clearLocal() {
  try { Object.keys(localStorage).filter(k => k !== 'talent-theme').forEach(k => localStorage.removeItem(k)) } catch { /* ignore */ }
  try { sessionStorage.clear() } catch { /* ignore */ }
  try { globalThis.caches?.keys().then(ks => ks.filter(k => !k.startsWith('workbox-precache')).forEach(k => caches.delete(k))) } catch { /* ignore */ }
}

const byKey = (arr, k) => Object.fromEntries(arr.map(x => [x[k], x]))
// "החל מ־₪X": the cheapest active catalog item
// boost (24 hours) and "talents of the week", bought with tokens
function withPromo(t, promo) {
  const p = k => promo.find(x => x.talent_id === t.id && x.kind === k)?.until || null
  return { ...t, boost_until: p('boost'), week_until: p('week') }
}
function withPrice(t, items) {
  // the lowest of the catalog prices and the starting price the talent set
  const m = [...(items || []), ...(t.start_price_nis ? [{ price_nis: t.start_price_nis, unit: t.price_note }] : [])]
    .filter(i => i.price_nis != null).sort((a, b) => a.price_nis - b.price_nis)[0]
  return { ...t, min_price: m ? m.price_nis : null, min_unit: m?.unit || null }
}

// ───────────── Demo backend ─────────────
const DEMO_FEATURES = [
  { kind: 'boost', title: '🚀 בוסט ל־24 שעות', details: 'הכישרון שלכם בראש הגילוי, לסקאוטים מהקטגוריה ומהאזור שלכם', cost: 20 },
  { kind: 'reel', title: '🎬 שמירת רילס', details: 'רילס אחד שלא נמחק אחרי 7 ימים, ונשאר חודשיים', cost: 15 },
  { kind: 'week', title: '🏆 „כישרונות השבוע”', details: 'מקום בשורת כישרונות השבוע בגילוי, לשבוע', cost: 60 }
]
// demo only: a QR-like picture (not scannable) for the two-step setup screen
function demoQr() {
  const n = 25, c = []
  const finder = (x, y) => c.push(`<rect x="${x}" y="${y}" width="7" height="7"/><rect x="${x + 1}" y="${y + 1}" width="5" height="5" fill="#fff"/><rect x="${x + 2}" y="${y + 2}" width="3" height="3"/>`)
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const inFinder = (x < 8 && y < 8) || (x > n - 9 && y < 8) || (x < 8 && y > n - 9)
    if (!inFinder && ((x * 7 + y * 13 + x * y) % 5 < 2)) c.push(`<rect x="${x}" y="${y}" width="1" height="1"/>`)
  }
  finder(0, 0); finder(n - 7, 0); finder(0, n - 7)
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="-2 -2 ${n + 4} ${n + 4}" shape-rendering="crispEdges"><rect x="-2" y="-2" width="${n + 4}" height="${n + 4}" fill="#fff"/>${c.join('')}</svg>`)
}

function demoApi() {
  // ADMIN = an admin who starts as a scout; SHADOW = the admin demo account, starts as a talent
  const invites = { DEMO: { role: 'scout' }, TALENT: { role: 'talent' }, ADMIN: { role: 'scout', admin: true }, SHADOW: { role: 'talent', admin: true, demo: true } }
  const inv = code => invites[String(code).trim().toUpperCase()]
  // the same rules as the server (demo): a real date, 16 and up, by Israel's date
  const demoBirth = b => { const a = ageFrom(b); if (a === null || a > 120) throw new Error('בדקו את תאריך הלידה'); if (a < MIN_AGE) throw new Error('טאלנט פתוחה מגיל 16'); return a }
  const T = (id, name, settlement, category, headline, items, rating) =>
    ({ id, display_name: name, settlement, category_id: category, headline, status: 'approved', work_mode: 'both', travel_km: 10, items, cancel_policy: ['flexible', 'moderate', 'strict'][id.charCodeAt(1) % 3], frequency: 'flexible', reviews: rating ? [{ id: 'rv-' + id, scout_id: 'u8', rating, body: 'היה מעולה, ממליצה!', created_at: '2026-11-20', deal_done_at: '2026-11-18' }] : [], rating, review_count: rating ? 1 : 0 })
  const db = {
    talents: [
      T('t1', 'נועה כהן', 'מושב בית שערים', 'beauty', 'איפור לאירועים ולכלות', [{ id: 'i1', title: 'איפור ערב', price_nis: 250, unit: 'לאירוע' }, { id: 'i2', title: 'איפור כלה', price_nis: 650, unit: 'לאירוע' }], 5),
      T('t2', 'יואב לוי', 'מושב נהלל', 'lessons', 'מתמטיקה לבגרות, 4–5 יח"ל', [{ id: 'i3', title: 'שיעור פרטי', price_nis: 140, unit: 'לשעה' }], 4.8),
      T('t3', 'מיכל אברהם', 'מושב בלפוריה', 'crafts', 'קרמיקה בעבודת יד', [{ id: 'i4', title: 'קערת הגשה', price_nis: 180, unit: 'למוצר' }], null),
      T('t4', 'עומר דהן', 'מושב כפר יהושע', 'sport', 'אימון כושר אישי בטבע', [{ id: 'i5', title: 'אימון אישי', price_nis: 160, unit: 'לאימון' }], 4.9),
      T('t5', 'שירה פרץ', 'מושב נהלל', 'activity', 'הפעלות ימי הולדת לילדים', [{ id: 'i6', title: 'הפעלה של שעתיים', price_nis: 700, unit: 'לאירוע' }], null)
    ],
    pending: [{ id: 'p1', display_name: 'אורי מזרחי', settlement: 'מושב בית שערים', category_id: 'lessons', headline: 'גיטרה למתחילים', created_at: '2026-12-03', minor: false, age_known: true, parent_ok: false },
      { id: 'p2', display_name: 'יואב כהן', settlement: 'מושב נהלל', category_id: 'crafts', headline: 'עיצוב עוגות', created_at: '2026-12-12', minor: true, age_known: true, parent_ok: false }],
    invites: [{ id: 'iv1', code_hint: '••K2', role: 'talent', admin: false, note: 'כישרונות מהעמק', uses: 3, max_uses: 10, expires_at: null, created_at: '2026-12-01T10:00:00Z', status: 'open' },
      { id: 'iv2', code_hint: '••7Q', role: 'scout', admin: true, note: 'מנהלת חדשה', uses: 0, max_uses: 1, expires_at: '2026-12-31T10:00:00Z', created_at: '2026-12-24T10:00:00Z', status: 'open' },
      { id: 'iv3', code_hint: '••A9', role: 'scout', admin: true, note: 'הזמנת מנהל ישנה', uses: 0, max_uses: 1, expires_at: '2026-12-20T10:00:00Z', created_at: '2026-12-02T10:00:00Z', status: 'expired' },
      { id: 'iv4', code_hint: '••M4', role: 'talent', admin: false, note: 'נועה', uses: 1, max_uses: 1, expires_at: null, created_at: '2026-11-30T10:00:00Z', status: 'used' }],
    people: [{ id: 'u21', display_name: 'שירה אברהם', settlement: 'מושב נהלל', role: 'scout', access: 'pending', age_range: '25–34', interests: ['crafts', 'beauty', 'activity'], created_at: '2026-12-10T09:00:00Z' },
      { id: 'u22', display_name: 'דניאל פרץ', settlement: 'קריית טבעון', role: 'scout', access: 'pending', age_range: '35–44', interests: ['sport', 'lessons', 'activity'], created_at: '2026-12-11T07:30:00Z' }],
    resets: [{ id: 'rs1', token: '-', phone: '+972524445566', user_id: 'u5', display_name: 'נועה לוי', role: 'talent', access: 'approved', status: 'pending', created_at: '2026-12-11T08:10:00Z' }],
    me: null, phone: null, likes: new Set(), saves: new Set(),
    // sample reels and stories (no file: the app draws the category art instead)
    posts: [
      ['r1', 't4', 'reel', 'ככה נראה אימון בוקר בעמק 🌄', 'עומר דהן', 'אימון כושר אישי בטבע', 'sport', 'מושב כפר יהושע'],
      ['r2', 't1', 'reel', 'לפני ואחרי: איפור כלה טבעי', 'נועה כהן', 'איפור לאירועים ולכלות', 'beauty', 'מושב בית שערים'],
      ['r3', 't3', 'reel', 'מהאובניים לתנור 🏺', 'מיכל אברהם', 'קרמיקה בעבודת יד', 'crafts', 'מושב בלפוריה'],
      ['s1', 't2', 'story', 'נשאר מקום אחד לחמישי!', 'יואב לוי', 'מתמטיקה לבגרות, 4–5 יח"ל', 'lessons', 'מושב נהלל'],
      ['s2', 't5', 'story', 'מבצע ימי הולדת לחנוכה 🎉', 'שירה פרץ', 'הפעלות ימי הולדת לילדים', 'activity', 'מושב נהלל']
    ].map(([id, talent_id, kind, caption, display_name, headline, category_id, settlement], k) => ({ id, talent_id, kind, caption, like_count: [12, 7, 3, 0, 0][k], liked: false, comment_count: { r1: 2, r2: 1 }[id] || 0, display_name, headline, category_id, settlement, storage_path: '', media_type: 'image', created_at: new Date(Date.now() - (k + 1) * 36e5).toISOString(), expires_at: new Date(Date.now() + 20 * 36e5).toISOString() })),
    reports: [
      { id: 'rp1', status: 'open', reason: 'תוכן לא מתאים', details: 'הכיתוב פוגעני', created_at: '2026-12-04T18:20:00Z', target_type: 'media', target_id: 'r3', reporter: 'דנה', target_label: 'מהאובניים לתנור 🏺', target_talent: 't3' },
      { id: 'rp2', status: 'open', reason: 'ספאם', details: null, created_at: '2026-12-03T09:00:00Z', target_type: 'profile', target_id: 't4', reporter: 'אבי', target_label: 'עומר דהן', target_talent: 't4' },
      { id: 'rp4', status: 'open', reason: 'ביקורת כוזבת', details: null, created_at: '2026-12-05T08:00:00Z', target_type: 'review', target_id: 'rv-t2', reporter: 'יואב לוי', target_label: '★ · היה מעולה, ממליצה!', target_talent: 't2' },
      { id: 'rp3', status: 'handled', reason: 'התחזות', details: null, created_at: '2026-11-30T12:00:00Z', target_type: 'conversation', target_id: 'c9', reporter: 'רון', target_label: 'נועה כהן ↔ רון', target_talent: 't1' }
    ],
    log: [{ id: 1, action: 'talent_approved', target_type: 'talent', target_id: 't5', note: null, at: '2026-12-02T10:00:00Z', admin_name: 'מנהלת' }],
    comments: [
      { id: 'cm1', post_id: 'r1', user_id: 'u7', display_name: 'דנה', parent_id: null, body: 'איזה נוף! באיזה שעה האימון?', created_at: new Date(Date.now() - 3e6).toISOString(), like_count: 2, liked: false },
      { id: 'cm2', post_id: 'r1', user_id: 't4', display_name: 'עומר דהן', parent_id: 'cm1', body: 'ב-6:30 בבוקר, מוזמנת 🙂', created_at: new Date(Date.now() - 2e6).toISOString(), like_count: 1, liked: false },
      { id: 'cm3', post_id: 'r2', user_id: 'u8', display_name: 'רון', parent_id: null, body: 'מהמם 😍', created_at: new Date(Date.now() - 1e6).toISOString(), like_count: 0, liked: false }
    ],
    // tokens: the demo talent starts with a few, so the store can be tried
    tokens: [
      { user_id: 'me', delta: 5, kind: 'talent_deal', reason: 'עסקה', with: 'רון לוי', at: '2026-11-20T10:00:00Z', expires_at: '2027-05-20T10:00:00Z' },
      { user_id: 'me', delta: 10, kind: 'talent_deal', reason: 'לקוח חוזר, כפול', with: 'רון לוי', at: '2026-12-01T10:00:00Z', expires_at: '2027-06-01T10:00:00Z' },
      { user_id: 'me', delta: 25, kind: 'talent_deal', reason: 'עסקה', with: 'דנה', at: '2026-12-05T10:00:00Z', expires_at: '2027-06-05T10:00:00Z' },
      { user_id: 'me', delta: 2, kind: 'scout_deal', reason: 'לקוח חוזר, כפול', with: 'נועה כהן', at: '2026-12-02T10:00:00Z' },
      { user_id: 'me', delta: 1, kind: 'scout_review', reason: 'ביקורת', with: 'נועה כהן', at: '2026-12-02T12:00:00Z' },
      { user_id: 'me', delta: 4, kind: 'scout_deal', reason: 'עסקה', with: 'יואב לוי', at: '2026-12-04T10:00:00Z' }
    ],
    feats: [], promo: [{ talent_id: 't5', kind: 'week', until: '2099-01-01' }, { talent_id: 't3', kind: 'boost', until: '2099-01-01' }],
    badges: { u7: 'pro', u8: 'leading', s1: 'pro' },
    convs: [], myItems: [{ id: 'my1', title: 'שירות לדוגמה', price_nis: 150, unit: 'לשעה' }], myPay: null
  }
  const subs = {}
  let inbox = []
  const wait = (v, ms = 250) => new Promise(r => setTimeout(() => r(v), ms))
  let listeners = []
  const fire = () => listeners.forEach(f => f())
  try { db.me = JSON.parse(sessionStorage.getItem('demo-me')) } catch { /* ignore */ }
  const persist = () => { try { sessionStorage.setItem('demo-me', JSON.stringify(db.me)); if (db.phone && db.me?.role) sessionStorage.setItem('demo-acct-' + db.phone, JSON.stringify(db.me)) } catch { /* ignore */ } }
  const pins = v => { try { if (v) sessionStorage.setItem('demo-pins', JSON.stringify(v)); return JSON.parse(sessionStorage.getItem('demo-pins')) || {} } catch { return v || {} } }
  return {
    async checkInvite(code) { const i = inv(code); return wait(i ? { ok: true, role: i.admin ? 'talent' : i.role } : { ok: false, wait: 0 }) },
    async sendOtp(phone) { db.phone = phone; return wait() },
    async verifyOtp(phone, token) { if (token !== '123456') throw new Error('קוד שגוי. בדמו הקוד הוא 123456'); try { db.me = JSON.parse(sessionStorage.getItem('demo-acct-' + phone)) || { id: 'me', role: null } } catch { db.me = { id: 'me', role: null } }; db.phone = phone; persist(); fire(); return wait() },
    // phone + chosen code (demo keeps the codes for this tab only)
    async signUpPhone(phone, pin) { db.phone = phone; const p = pins(); if (p[phone]) throw new Error('המספר הזה כבר רשום. חזרו אחורה והיכנסו ב"כבר יש לי חשבון".'); p[phone] = pin; pins(p); db.me = { id: 'me', role: null, pin_set: true, email_ok: false }; persist(); fire(); return wait() },
    async signInPhone(phone, pin) {
      db.phone = phone; const p = pins(); if (p[phone] !== pin) throw new Error('המספר או הקוד לא נכונים. נסו שוב.')
      try { db.me = JSON.parse(sessionStorage.getItem('demo-acct-' + phone)) || { id: 'me', role: null, pin_set: true } } catch { db.me = { id: 'me', role: null, pin_set: true } }
      persist(); fire(); return wait()
    },
    async setPin(pin) { if (db.me) { db.me.pin_set = true; if (db.phone) { const p = pins(); p[db.phone] = pin; pins(p) } persist(); fire() } return wait() },
    async session() { return db.me ? { user: { id: db.me.id } } : null },
    onAuth(cb) { listeners.push(cb); return { unsubscribe: () => { listeners = listeners.filter(f => f !== cb) } } },
    async me() { return wait(db.me && { ...db.me }, 50) },
    async registerScout(f) {
      if ((f.interests || []).length < 3) throw new Error('בחרו לפחות 3 תחומי עניין')
      demoBirth(f.birth)
      db.me = { id: 'me', role: 'scout', access: 'pending', display_name: f.name, settlement: f.settlement, interests: f.interests, marketing_consent: !!f.marketing, pin_set: !!db.me?.pin_set }
      persist(); return wait('scout')
    },
    async registerTalent(code, f) {
      const i = inv(code); if (!i) throw new Error('קוד ההזמנה לא תקף, פג או שכבר נוצל')
      const a = demoBirth(f.birth); if (i.admin && a < 18) throw new Error('מנהלים בטאלנט צריכים להיות בני 18 ומעלה')
      if (i?.role === 'talent' && !i.admin && !(+f.employees <= 2)) throw new Error('טאלנט מיועדת לאנשים פרטיים. עסק עם יותר משני עובדים לא יכול להירשם בבטא.')
      const r = await this.redeem(code, f); if (db.me.talent) db.me.talent.employees = +f.employees; persist(); return r
    },
    async saveScoutDetails(f) { Object.assign(db.me, { interests: f.interests || [] }); persist(); return wait() },
    async setAvatar(id, file) { db.me.avatar_url = globalThis.URL.createObjectURL(file); persist(); return wait() },
    // demo only: the admin approves the pending scout
    async requestReset(phone) {
      const r = { id: 'rs' + Date.now(), token: resetToken(), phone, status: 'pending', created_at: new Date().toISOString(), display_name: pins()[phone] ? 'אתם (דמו)' : null }
      db.resets.push(r); return wait({ id: r.id, token: r.token })
    },
    async resetStatus(id, token) { const r = db.resets.find(r => r.id === id && r.token === token); return wait(r ? r.status : 'unknown') },
    async demoApproveReset(id) { const r = db.resets.find(r => r.id === id); if (r) r.status = 'approved'; return wait() },
    async completeReset(id, token, password) {
      const r = db.resets.find(r => r.id === id && r.token === token)
      if (!r || r.status !== 'approved') throw new Error('הבקשה עוד לא אושרה, או שפג תוקפה. אפשר לשלוח בקשה חדשה.')
      const p = pins(); p[r.phone] = password; pins(p); r.status = 'used'; return wait()
    },
    async demoApprove() { if (db.me) { db.me.access = 'approved'; persist(); fire() } return wait() },
    async cancelQuote(dealId) {
      const c = byDeal(dealId); const d = Object.values(c.deals).find(d => d.id === dealId); const o = c.offers[d.offer_id]
      const side = c.talent_id === 'me' ? 'talent' : 'scout'
      const pct = side === 'talent' ? 100 : refundPct(o.cancel_policy, o.scheduled_for ? (new Date(o.scheduled_for) - Date.now()) / 36e5 : null)
      const paid = !!(d.scout_paid_at || d.talent_paid_at)
      return wait({ side, policy: o.cancel_policy, pct, paid, refund_nis: paid ? Math.round(d.price_nis * pct / 100) : 0, price_nis: d.price_nis, scheduled_for: o.scheduled_for, can_cancel: !d.cancelled_at && !d.talent_done_at && !d.scout_received_at }, 80)
    },
    async cancelDeal(dealId) {
      const q = await this.cancelQuote(dealId); if (!q.can_cancel) throw new Error('אי אפשר לבטל עסקה שכבר בוצעה או בוטלה')
      const c = byDeal(dealId); const d = Object.values(c.deals).find(d => d.id === dealId)
      Object.assign(d, { cancelled_at: now(), cancelled_by: q.side, refund_nis: q.refund_nis })
      sys(c, `❌ עסקה #${d.number} בוטלה על ידי ${q.side === 'talent' ? 'הכישרון' : 'הסקאוט/ית'}. ` + (!q.paid ? 'לא סומן תשלום, אין מה להחזיר.'
        : `לפי ${q.policy ? 'מדיניות ביטול ' + policyName(q.policy) : 'התנאים'}: החזר של ₪${q.refund_nis} (${q.pct}%). ההחזר עובר ישירות בין הצדדים.`))
      return q
    },
    async adminPeople(access = 'pending') { return wait(db.people.filter(p => !access || p.access === access)) },
    async adminRateLimits() { return wait([{ kind: 'invite', key: 'demo-user', user_id: 'u1', display_name: 'סקאוט לדוגמה', tries_24h: 6, wait_seconds: 1800, last_at: new Date().toISOString() }]) },
    async adminRateRelease() { return wait() },
    async adminDeletions() { return wait([{ id: 'd1', user_id: 'u9', display_name: 'משתמש/ת שנמחק/ה', source: 'app', status: 'done', reason: null, tries: 1, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), done_at: new Date().toISOString() }]) },
    async adminDeleteForSupport() { return wait({ status: 'done' }) },
    async adminRetryDeletion() { return wait({ status: 'done' }) },
    async adminResets() { return wait(db.resets.filter(r => ['pending', 'approved'].includes(r.status)).map(r => ({ ...r, phone: String(r.phone).replace(/\D/g, ''), asks_24h: 1 }))) },
    async adminDecideReset(id, approve, note) {
      const r = db.resets.find(r => r.id === id); if (!r || r.status !== 'pending') throw new Error('הבקשה הזאת כבר טופלה')
      if (approve && !r.user_id && !r.display_name) throw new Error('המספר הזה לא רשום בטאלנט. אפשר רק לדחות את הבקשה.')
      r.status = approve ? 'approved' : 'rejected'
      db.log.unshift({ id: Date.now(), action: approve ? 'reset_approved' : 'reset_rejected', target_type: 'user', target_id: r.user_id || null, note, at: new Date().toISOString(), admin_name: db.me?.display_name }); return wait()
    },
    async adminSetAccess(id, access, note) {
      const p = db.people.find(p => p.id === id); if (p) p.access = access
      db.log.unshift({ id: Date.now(), action: 'user_' + access, target_type: 'user', target_id: id, note, at: new Date().toISOString(), admin_name: db.me?.display_name }); return wait()
    },
    async redeem(code, f) {
      const i = inv(code)
      if (!i) throw new Error('קוד הזמנה לא תקף')
      const role = i.role
      db.me = { id: 'me', role, display_name: f.name, settlement: f.settlement, marketing_consent: !!f.marketing, is_admin: !!i.admin, is_demo: !!i.demo, pin_set: !!db.me?.pin_set }
      if (role === 'talent' || i.admin) db.me.talent = { status: 'pending' }
      if (role === 'talent') {
        const c = newConv('me', 's1', f.name, 'רון לוי')
        c.messages.push({ id: 'm0', sender_id: 's1', kind: 'text', body: 'היי, אפשר לקבוע לשבוע הבא?', created_at: new Date().toISOString() })
      }
      persist(); return wait(role)
    },
    async switchView(role) { if (!db.me?.is_admin) throw new Error('admins only'); db.me.role = role; db.me.talent ||= { status: 'pending' }; persist(); fire(); return wait(role) },
    async saveProfile(id, f) { Object.assign(db.me, { display_name: f.name, settlement: f.settlement }); if (f.interests) Object.assign(db.me, { interests: f.interests }); persist(); return wait() },
    mediaUrl(path) { return path },
    async uploadMedia(uid, file) { return wait({ path: globalThis.URL.createObjectURL(file), type: file.type.startsWith('video/') ? 'video' : 'image' }, 300) },
    async upload(purpose, file) { const m = await this.uploadMedia('me', file); if (purpose === 'avatar') db.me.avatar_url = m.path; return { ...m, before: file.size, after: file.size } },
    async removeMedia() { return wait() },
    async saveTalent(id, f) { Object.assign(db.me, { display_name: f.name, settlement: f.settlement, bio: f.bio, shabbat_keeper: f.shabbat }); if (f.startPrice && +f.startPrice < 50) throw new Error('המחיר המינימלי בטאלנט הוא ₪50'); Object.assign(db.me.talent, { category_id: f.category, headline: f.headline, work_mode: f.workMode, travel_km: f.travelKm, availability: f.availability, media: f.media || [], frequency: f.frequency || null, start_price_nis: f.startPrice ? +f.startPrice : null, price_note: f.priceNote || null, cancel_policy: f.cancelPolicy || null }); persist(); return wait() },
    async talents(cat) { return wait(db.talents.filter(t => !cat || t.category_id === cat).map(t => withPromo(withPrice(t, t.items), db.promo))) },
    async myTokens() {
      const mine = db.tokens.filter(l => l.user_id === 'me')
      const earned = mine.filter(l => l.kind === 'talent_deal').reduce((a, l) => a + l.delta, 0), spent = mine.filter(l => l.kind === 'spend').reduce((a, l) => a + l.delta, 0)
      const scout = mine.filter(l => l.kind.startsWith('scout')).reduce((a, l) => a + l.delta, 0)
      return wait({ balance: Math.max(0, earned + spent), next_expiry: mine.find(l => l.expires_at)?.expires_at || null, scout_tokens: scout, scout_rank: scout ? 3 : null, scouts_ranked: 12,
        scout_level: scout >= 30 ? 'leading' : scout >= 10 ? 'pro' : null, history: [...mine].reverse(), features: db.feats.filter(f => new Date(f.until) > new Date()) }, 120)
    },
    async tokenFeatures() { return wait(DEMO_FEATURES) },
    async buyFeature(kind, postId) {
      const f = DEMO_FEATURES.find(x => x.kind === kind); const bal = (await this.myTokens()).balance
      if (bal < f.cost) throw new Error('not enough tokens')
      if (kind === 'reel' && !postId) throw new Error('pick one of your live reels')
      const until = new Date(Date.now() + { boost: 864e5, reel: 61 * 864e5, week: 7 * 864e5 }[kind]).toISOString()
      db.feats.push({ kind, until, post_id: postId }); db.tokens.push({ user_id: 'me', delta: -f.cost, kind: 'spend', reason: f.title, at: new Date().toISOString() })
      if (kind !== 'reel') db.promo.push({ talent_id: 'me', kind, until })
      return wait('f' + Date.now())
    },
    async scoutBadges(ids) { return wait(Object.fromEntries(ids.filter(i => db.badges[i]).map(i => [i, db.badges[i]])), 50) },
    async talent(id) { const t = db.talents.find(t => t.id === id); return wait(t ? withPrice(t, t.items) : null) },
    async marks() { return wait({ likes: new Set(db.likes), saves: new Set(db.saves) }, 50) },
    async setMark(kind, talentId, on) { const s = db[kind]; on ? s.add(talentId) : s.delete(talentId); return wait(null, 50) },
    async posts() { const mine = db.me?.talent?.headline ? db.posts.filter(p => p.talent_id === 'me').map(p => ({ ...p, display_name: db.me.display_name, headline: db.me.talent.headline, category_id: db.me.talent.category_id, settlement: db.me.settlement })) : []; return wait([...mine, ...db.posts.filter(p => p.talent_id !== 'me')]) },
    async myPosts() { return wait(db.posts.filter(p => p.talent_id === 'me')) },
    async addPost(uid, { kind, file, caption }) { const m = await this.uploadMedia(uid, file); db.posts.unshift({ id: 'post' + Date.now(), talent_id: 'me', kind, like_count: 0, liked: false, comment_count: 0, storage_path: m.path, media_type: m.type, caption, created_at: new Date().toISOString(), expires_at: new Date(Date.now() + (kind === 'story' ? 864e5 : 7 * 864e5)).toISOString() }); return wait() },
    async removePost(p) { db.posts = db.posts.filter(x => x.id !== p.id); return wait() },
    async myPro() { return wait({ pro: false, notice: null, catalog_used: db.myItems.length, catalog_limit: 5, catalog_free_limit: 5, catalog_hidden: 0, kept_reels: 0, keep_limit: 20, reels_hidden: 0, reel_days: 14, story_hours: 24 }) },
    async keepReel() { throw new Error('שמירת רילס לתמיד היא חלק מטאלנט פרו') },
    async chooseItems() { return wait() },
    async likePost(postId, on) { const p = db.posts.find(p => p.id === postId); if (p && !!p.liked !== on) { p.liked = on; p.like_count = (p.like_count || 0) + (on ? 1 : -1) } return wait(null, 50) },
    async comments(postId) {
      const p = db.posts.find(p => p.id === postId)
      return wait(db.comments.filter(c => c.post_id === postId).map(c => ({ ...c, by_talent: c.user_id === p?.talent_id, display_name: c.user_id === 'me' ? db.me?.display_name : c.display_name })), 120)
    },
    async addComment(postId, body, parentId) {
      const p = db.posts.find(p => p.id === postId)
      if (parentId && p?.talent_id !== 'me') throw new Error('only the talent can reply')
      db.comments.push({ id: 'cm' + Date.now(), post_id: postId, user_id: 'me', parent_id: parentId || null, body, created_at: new Date().toISOString(), like_count: 0, liked: false })
      if (p) p.comment_count = (p.comment_count || 0) + 1
      return wait()
    },
    async removeComment(id) {
      const gone = db.comments.filter(c => c.id === id || c.parent_id === id); db.comments = db.comments.filter(c => !gone.includes(c))
      const p = db.posts.find(p => p.id === gone[0]?.post_id); if (p) p.comment_count -= gone.length
      return wait()
    },
    async likeComment(id, on) { const c = db.comments.find(c => c.id === id); if (c && c.liked !== on) { c.liked = on; c.like_count += on ? 1 : -1 } return wait(null, 50) },
    // ── admin site (demo)
    async adminTalents() {
      return wait([
        ...db.pending.map(p => ({ ...p, status: 'pending', media: [], items: 0, posts: 0, is_admin: false, is_demo: false })),
        ...db.talents.map(t => ({ id: t.id, display_name: t.display_name, settlement: t.settlement, category_id: t.category_id, headline: t.headline, bio: '', status: t.status, media: [], created_at: '2026-11-28', approved_at: '2026-11-29', approved_by_name: 'מנהלת', items: t.items.length, posts: db.posts.filter(p => p.talent_id === t.id).length, is_admin: false, is_demo: false }))
      ])
    },
    async adminReports() { return wait(db.reports) },
    async adminStats() { return wait({ scouts: 31, talents: 18, admins: 4, signups_7d: 9, pending: db.pending.length, approved: db.talents.filter(t => t.status === 'approved').length, in_discover: db.talents.length, conversations: 22, offers: 11, deals: 7, deals_done: 4, reviews: 3, open_reports: db.reports.filter(r => r.status === 'open').length, live_reels: 3, live_stories: 2, invites_left: 40 }) },
    async adminLog() { return wait(db.log) },
    async adminParentRevoke(id, reason) {
      if (!reason || reason.trim().length < 3) throw new Error('כתבו סיבה קצרה')
      const p = db.pending.find(p => p.id === id); if (p) p.parent_ok = false
      db.log.unshift({ id: Date.now(), action: 'parent_revoked', target_type: 'user', target_id: id, note: reason, at: new Date().toISOString(), admin_name: db.me?.display_name }); return wait()
    },
    async adminMinorsSignup() { return wait() },
    async adminMinorsOpen() { return wait(true) },
    async setBirthDate() { return wait() },
    async parentStatus() { return wait({ has_birth: true, minor: false, state: 'missing' }) },
    async askParent() { return wait() },
    async parentInfo() { return wait({ state: 'invalid' }) },
    async parentConfirm() { return wait() },
    async parentRevoke() { return wait() },
    async adminInvites() { return wait(db.invites.map(i => ({ ...i }))) },
    async adminCancelInvite(id, note) {
      const i = db.invites.find(i => i.id === id); if (!i || i.status !== 'open') throw new Error('ההזמנה כבר לא פתוחה')
      Object.assign(i, { status: 'expired', expires_at: new Date().toISOString() })
      db.log.unshift({ id: Date.now(), action: 'invite_cancelled', target_type: 'invite', target_id: id, note, at: new Date().toISOString(), admin_name: db.me?.display_name }); return wait()
    },
    async adminSetStatus(id, status, note) {
      const pp = db.pending.find(p => p.id === id); if (status === 'approved' && pp?.minor && !pp.parent_ok) throw new Error('כישרון מתחת לגיל 18 צריך אישור הורה מתועד לפני אישור הפרופיל')
      const t = db.talents.find(t => t.id === id); if (t) t.status = status
      const p = db.pending.find(p => p.id === id); if (p && status !== 'pending') { db.pending = db.pending.filter(x => x.id !== id); if (status === 'approved') db.talents.push({ ...p, status, items: [], reviews: [], work_mode: 'both' }) }
      db.log.unshift({ id: Date.now(), action: 'talent_' + status, target_type: 'talent', target_id: id, note, at: new Date().toISOString(), admin_name: db.me?.display_name }); return wait()
    },
    async adminCloseReport(id, status, note) { const r = db.reports.find(r => r.id === id); if (r) r.status = status; db.log.unshift({ id: Date.now(), action: 'report_' + status, target_type: 'report', target_id: id, note, at: new Date().toISOString(), admin_name: db.me?.display_name }); return wait() },
    async adminRemoveReview(id, note) { db.reports.forEach(r => { if (r.target_type === 'review' && r.target_id === id) r.target_label = null }); db.log.unshift({ id: Date.now(), action: 'review_removed', target_type: 'review', target_id: id, note, at: new Date().toISOString(), admin_name: db.me?.display_name }); return wait() },
    async adminRemovePost(id, note) { db.posts = db.posts.filter(p => p.id !== id); db.log.unshift({ id: Date.now(), action: 'post_removed', target_type: 'media', target_id: id, note, at: new Date().toISOString(), admin_name: db.me?.display_name }); return wait() },
    async adminProList() { return wait([]) },
    async adminProGrant() { throw new Error('בדמו אין טאלנט פרו') },
    async adminProEnd() { return wait() },
    async adminProPayment() { throw new Error('בדמו אין טאלנט פרו') },
    async adminCleanupRuns() { return wait([]) },
    async adminCleanupStatus() { return wait({ due_posts: 0, paused_by_report: 0, trash_files: 0, trash_stuck: 0, scheduled: true, schedule_ready: false, last_run: null }) },
    async adminCosts() { return wait({ buckets: {}, storage_gb: 0, egress_gb_30d_estimate: 0, quota_storage_gb: 100, quota_egress_gb: 250, plan_fee_usd: 25, extra_storage_usd: 0, extra_egress_usd: 0, warn_storage: false, warn_egress: false }) },
    async adminCleanup(mode) { return wait(mode === 'orphans' ? { files: [] } : { posts_deleted: 0, files_deleted: 0, bytes_freed: 0, failures: [], posts: [], files: [] }) },
    async adminCatalog(id) { return wait(db.talents.find(t => t.id === id)?.items || []) },
    async adminPosts(id) { return wait(db.posts.filter(p => p.talent_id === id)) },
    // two-step sign-in (demo): the authenticator code is 123456
    async mfaStatus() { return wait({ level: db.me?.mfa?.level || 'aal1', factor: db.me?.mfa?.factor || null }) },
    async mfaEnroll() {
      const secret = 'JBSWY3DPEHPK3PXP'
      return wait({ id: 'demo-factor', qr: demoQr(), secret, uri: `otpauth://totp/Talent%20Admin:demo?secret=${secret}&issuer=Talent%20Admin` })
    },
    async mfaVerify(factorId, code) {
      if (code !== '123456') throw new Error('הקוד לא נכון. בדמו הקוד הוא 123456')
      db.me.mfa = { level: 'aal2', factor: { id: factorId } }; persist(); fire(); return wait()
    },
    async adminSignedIn() { db.log.unshift({ id: Date.now(), action: 'admin_signed_in', target_type: 'admin', target_id: null, note: null, at: new Date().toISOString(), admin_name: db.me?.display_name }); return wait() },
    async report() { return wait() },
    async deletionBlock() { return wait(null) },
    async deleteAccount(password) {
      if (pins()[db.phone] && pins()[db.phone] !== password) throw new Error('המספר או הסיסמה לא נכונים. נסו שוב.')
      const p = pins(); delete p[db.phone]; pins(p); try { sessionStorage.removeItem('demo-acct-' + db.phone) } catch { /* ignore */ }
      db.me = null; persist(); fire()
    },
    async signOut(scope) { if (scope === 'others') return wait(); db.me = null; persist(); fire() },
    async needNewPassword() { if (db.me) { db.me.pin_set = false; persist(); fire() } return wait() },
    async addEmail(email) { if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) throw new Error('בדקו את כתובת המייל'); if (db.me) { db.me.email_pending = email.trim(); persist() } return wait() },
    async verifyEmail(email, code) { if (code !== '123456') throw new Error('הקוד לא נכון או שפג תוקפו (10 דקות). בדמו הקוד הוא 123456'); Object.assign(db.me, { email: email.trim(), email_ok: true, email_pending: '' }); persist(); fire(); return wait() },
    async forgotEmail() { return wait() },
    async verifyRecovery(email, code) {
      if (code !== '123456') throw new Error('הקוד לא נכון או שפג תוקפו (10 דקות). בדמו הקוד הוא 123456')
      const ph = Object.keys(sessionStorage).find(k => { try { return k.startsWith('demo-acct-') && JSON.parse(sessionStorage.getItem(k))?.email === email.trim() } catch { return false } })
      if (!ph) throw new Error('הקוד לא נכון או שפג תוקפו (10 דקות). בדמו הקוד הוא 123456')
      db.phone = ph.slice(10); db.me = { ...JSON.parse(sessionStorage.getItem(ph)), pin_set: false }; persist(); fire(); return wait()
    },

    // ── catalog + payment (talent's own)
    async myItems() { return wait(db.myItems) },
    async addItem(id, i) { if (+i.price < 50) throw new Error('המחיר המינימלי בטאלנט הוא ₪50'); db.myItems.push({ id: 'my' + Date.now(), title: i.title, price_nis: +i.price, unit: i.unit, description: i.description || null, kind: i.kind || 'service', photos: i.photos || [] }); return wait() },
    async removeItem(itemId) { db.myItems = db.myItems.filter(i => i.id !== itemId); return wait() },
    async payment() { return wait(db.myPay) },
    async savePayment(id, p) { db.myPay = { ...p }; return wait() },

    // ── chat (the other side is simulated so the flow can be clicked through)
    async openConversation(talentId) {
      let c = db.convs.find(c => c.talent_id === talentId && c.scout_id === 'me')
      if (!c) { const t = db.talents.find(t => t.id === talentId); c = newConv(talentId, 'me', t.display_name, db.me.display_name) }
      return wait(c.id)
    },
    async conversations() {
      return wait(db.convs.filter(c => c.scout_id === 'me' || c.talent_id === 'me').map(c => {
        const m = c.messages[c.messages.length - 1]
        return { ...c, last_body: m?.body, last_kind: m?.kind, last_at: m?.created_at, unread: unread(c) }
      }))
    },
    async markRead(id) { const c = get(id); if (c) { c.read_at = now(); fire2() } return wait(null, 30) },
    async unreadTotal() { return wait(db.convs.filter(c => c.scout_id === 'me' || c.talent_id === 'me').reduce((a, c) => a + unread(c), 0), 30) },
    subscribeAll(cb) { inbox.push(cb); return () => { inbox = inbox.filter(f => f !== cb) } },
    async thread(id) {
      const c = db.convs.find(c => c.id === id); if (!c) return wait(null)
      const items = Object.fromEntries(db.talents.flatMap(t => t.items || []).concat(db.myItems).map(i => [i.id, i]))
      return wait({ conv: c, messages: [...c.messages], items, offers: { ...c.offers }, deals: { ...c.deals }, reviewed: new Set(c.reviewed),
        pay: c.talent_id === 'me' ? db.myPay : { pay_link: 'https://example.com/pay', bit_phone: '050-1234567' } }, 120)
    },
    subscribe(id, cb) { (subs[id] ||= []).push(cb); return () => { subs[id] = subs[id].filter(f => f !== cb) } },
    async sendText(conv, body) {
      const c = get(conv); say(c, 'me', 'text', body)
      // simulated talent answers the first message with an offer
      if (c.scout_id === 'me' && !Object.keys(c.offers).length) later(() => {
        say(c, c.talent_id, 'text', 'היי! בשמחה. שולחת הצעה:')
        const t = db.talents.find(t => t.id === c.talent_id); const it = t?.items?.[0] || { title: 'שירות', price_nis: 200 }
        offer(c, it.title, it.price_nis)
      })
    },
    async logView() { return wait(null, 10) },
    async talentStats() { return wait({ page_views: 128, page_views_30: 41, reel_views: 310, reel_views_30: 96, likes: 23, saves: 11, post_likes: 57, comments: 9, inquiries: db.convs.filter(c => c.talent_id === 'me').length + 4, deals_done: 6 }, 120) },
    async scoutCard(id) { const c = db.convs.find(c => c.scout_id === id && c.talent_id === 'me'); return wait(c ? { id, name: (c.scout_name || 'סקאוט').split(' ')[0], settlement: c.scout_settlement || 'נהלל', since: '2026-11-20T10:00:00Z', age_range: '25–34', interests: ['crafts', 'lessons', 'activity'], level: db.badges[id] || null, deals_with_me: Object.keys(c.deals).length, first_contact: c.messages[0]?.created_at || now() } : null, 100) },
    async myDeals() {
      return wait(db.convs.flatMap(c => Object.values(c.deals).map(d => { const o = c.offers[d.offer_id]; const t = c.talent_id === 'me'
        return { ...d, conversation_id: c.id, title: o.title, scheduled_for: o.scheduled_for, created_at: o.created_at, i_am: t ? 'talent' : 'scout', other_name: t ? c.scout_name : c.talent_name, reviewed: new Set(c.reviewed).has(d.id) } })).reverse(), 120)
    },
    async myCalendar(from, to) {
      const soon = (d, h) => { const x = new Date(); x.setDate(x.getDate() + d); x.setHours(h, 0, 0, 0); return x.toISOString() }
      const demo = [{ offer_id: 'k1', title: 'שיעור תופים', price_nis: 150, scheduled_for: soon(2, 17), status: 'accepted', other_name: 'רון לוי' }, { offer_id: 'k2', title: 'סדנת קרמיקה', price_nis: 220, scheduled_for: soon(6, 10), status: 'sent', other_name: 'מאיה' }]
      const mine = db.convs.flatMap(c => Object.values(c.offers).filter(o => o.scheduled_for && ['sent', 'accepted'].includes(o.status)).map(o => ({ offer_id: o.id, conversation_id: c.id, title: o.title, price_nis: o.price_nis, scheduled_for: o.scheduled_for, status: o.status, other_name: c.talent_id === 'me' ? c.scout_name : c.talent_name })))
      return wait([...demo, ...mine].filter(e => new Date(e.scheduled_for) >= from && new Date(e.scheduled_for) < to), 120)
    },
    async myReviews(asTalent) { return wait(asTalent ? (db.talents[0]?.reviews || []) : [{ id: 'rv1', talent_id: 't1', talent_name: 'נועה כהן', rating: 5, body: 'מקצועית ונעימה!', created_at: '2026-12-01T10:00:00Z', deal_done_at: '2026-11-30T10:00:00Z' }], 120) },
    async sendImage(conv, file) { const c = get(conv); c.messages.push({ id: 'm' + Math.random(), sender_id: 'me', kind: 'image', media_path: globalThis.URL.createObjectURL(file), created_at: now() }); emit(c); later(() => { c.other_read_at = now(); emit(c) }); return wait(null, 300) },
    async chatImage(path) { return path },
    async sendItem(conv, itemId) { const c = get(conv); c.messages.push({ id: 'm' + Math.random(), sender_id: 'me', kind: 'item', item_id: itemId, created_at: now() }); emit(c); return wait() },
    async dealReceipt(dealId) {
      const c = byDeal(dealId); const d = Object.values(c.deals).find(d => d.id === dealId); const o = c.offers[d.offer_id]
      if (!d.talent_paid_at) throw new Error('הכישרון עוד לא אישר/ה את התשלום')
      const mine = c.talent_id === 'me'
      return wait({ number: d.number, title: o.title, price: d.price_nis, paid_at: d.talent_paid_at, talent: mine ? db.me?.display_name : c.talent_name, scout: mine ? c.scout_name : db.me?.display_name,
        phone: mine ? (db.myPay?.show_phone ? '+972501234567' : null) : '+972501234567' }, 120)
    },
    async sendOffer(conv, o) {
      if (+o.price < 50) throw new Error('המחיר המינימלי בטאלנט הוא ₪50')
      const c = get(conv); const of = offer(c, o.title, +o.price, o.when, o)
      if (c.scout_id !== 'me') later(() => accept(c, of.id))       // simulated scout accepts
    },
    async acceptOffer(id) { const c = db.convs.find(c => c.offers[id]); accept(c, id) },
    async closeOffer(id) { const c = db.convs.find(c => c.offers[id]); const mine = c.scout_id === 'me'; c.offers[id].status = mine ? 'declined' : 'cancelled'; sys(c, mine ? 'ההצעה נדחתה' : 'ההצעה בוטלה') },
    async markPaid(dealId) {
      const c = byDeal(dealId); const d = Object.values(c.deals).find(d => d.id === dealId)
      if (c.scout_id === 'me') { d.scout_paid_at = now(); sys(c, '💳 הסקאוט/ית סימן/ה ששילם/ה'); later(() => { d.talent_paid_at = now(); sys(c, '✅ הכישרון אישר/ה שהתשלום התקבל') }); later(() => { d.talent_done_at = now(); sys(c, '✅ הכישרון אישר/ה ביצוע') }, 2400) }
      else { d.talent_paid_at = now(); sys(c, '✅ הכישרון אישר/ה שהתשלום התקבל') }
    },
    async confirmDeal(dealId) {
      const c = byDeal(dealId); const d = Object.values(c.deals).find(d => d.id === dealId)
      if (c.scout_id === 'me') { d.scout_received_at = now(); sys(c, '✅ הסקאוט/ית אישר/ה קבלה') }
      else { d.talent_done_at = now(); sys(c, '✅ הכישרון אישר/ה ביצוע'); later(() => { d.scout_received_at = now(); sys(c, '✅ הסקאוט/ית אישר/ה קבלה') }) }
    },
    async review(d) { byDeal(d.id).reviewed.push(d.id); return wait() }
  }

  function newConv(talent_id, scout_id, talent_name, scout_name) {
    const c = { id: 'c' + Math.random().toString(36).slice(2, 8), talent_id, scout_id, talent_name, scout_name, messages: [], offers: {}, deals: {}, reviewed: [] }
    db.convs.push(c); return c
  }
  function get(id) { return db.convs.find(c => c.id === id) }
  function byDeal(id) { return db.convs.find(c => Object.values(c.deals).some(d => d.id === id)) }
  function now() { return new Date().toISOString() }
  function emit(c) { (subs[c.id] || []).forEach(f => f()); fire2() }
  function fire2() { inbox.forEach(f => f()) }
  function unread(c) { return c.messages.filter(m => m.sender_id && m.sender_id !== 'me' && (!c.read_at || m.created_at > c.read_at)).length }
  function say(c, sender, kind, body, offer_id) { if (sender && sender !== 'me') c.other_read_at = now(); c.messages.push({ id: 'm' + Math.random(), sender_id: sender, kind, body, offer_id, created_at: now() }); emit(c) }
  function sys(c, body) { say(c, null, 'system', body) }
  function offer(c, title, price, when, pay) { const pol = c.talent_id === 'me' ? db.me?.talent?.cancel_policy : db.talents.find(t => t.id === c.talent_id)?.cancel_policy
    const o = { id: 'o' + Math.random().toString(36).slice(2, 8), created_at: now(), title, price_nis: price, scheduled_for: when || null, status: 'sent', pay_link: pay?.pay_link || null, bit_phone: pay?.bit_phone || null, cancel_policy: pol || null }; c.offers[o.id] = o; say(c, c.talent_id, 'offer', null, o.id); return o }
  function accept(c, id) {
    const o = c.offers[id]; o.status = 'accepted'
    c.deals[id] = { id: 'd' + id, number: 1000 + (db.dealNo = (db.dealNo || 0) + 1), offer_id: id, talent_id: c.talent_id, scout_id: c.scout_id, price_nis: o.price_nis }
    sys(c, 'ההצעה אושרה. נוצר אישור עסקה. התשלום בבטא נעשה מחוץ לאפליקציה.')
    if (c.scout_id !== 'me') later(() => { c.deals[id].scout_paid_at = now(); sys(c, '💳 הסקאוט/ית סימן/ה ששילם/ה') })
  }
  function later(fn, ms = 1200) { setTimeout(fn, ms) }
}

export const api = DEMO ? demoApi() : CONFIG_ERROR ? null : supabaseApi()
