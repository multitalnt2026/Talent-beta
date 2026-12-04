// One data layer, two backends:
//  - Supabase, when VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY are set
//  - Demo (in-memory, fake data) otherwise, so the app can be clicked through before accounts exist
import { createClient } from '@supabase/supabase-js'

const URL = import.meta.env.VITE_SUPABASE_URL
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY
export const DEMO = !URL || !KEY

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

// ───────────── Supabase backend ─────────────
function supabaseApi() {
  const sb = createClient(URL, KEY, { auth: { persistSession: true, autoRefreshToken: true } })
  const ok = ({ data, error }) => { if (error) throw new Error(error.message); return data }
  return {
    async checkInvite(code) { return ok(await sb.rpc('check_invite', { p_code: code })) },
    async sendOtp(phone) { ok(await sb.auth.signInWithOtp({ phone })) },
    async verifyOtp(phone, token) { ok(await sb.auth.verifyOtp({ phone, token, type: 'sms' })) },
    async session() { return (await sb.auth.getSession()).data.session },
    onAuth(cb) { return sb.auth.onAuthStateChange(() => cb()).data.subscription },
    async me() {
      const s = await this.session(); if (!s) return null
      const p = ok(await sb.from('profiles').select('*').eq('id', s.user.id).maybeSingle())
      if (p?.role === 'talent') p.talent = ok(await sb.from('talents').select('*').eq('id', s.user.id).single())
      return p || { id: s.user.id, role: null }
    },
    async redeem(code, f) {
      return ok(await sb.rpc('redeem_invite', { p_code: code, p_name: f.name, p_settlement: f.settlement, p_marketing: !!f.marketing }))
    },
    async saveTalent(id, f) {
      ok(await sb.from('profiles').update({ display_name: f.name, settlement: f.settlement, bio: f.bio, shabbat_keeper: !!f.shabbat }).eq('id', id))
      ok(await sb.from('talents').update({ category_id: f.category, headline: f.headline, work_mode: f.workMode, travel_km: f.travelKm || null, availability: f.availability }).eq('id', id))
    },
    async talents(cat) {
      let q = sb.from('talent_cards').select('*').order('display_name')
      if (cat) q = q.eq('category_id', cat)
      return ok(await q)
    },
    async talent(id) {
      const t = ok(await sb.from('talent_cards').select('*').eq('id', id).maybeSingle())
      if (!t) return null
      t.items = ok(await sb.from('catalog_items').select('*').eq('talent_id', id).eq('active', true).order('created_at'))
      t.reviews = ok(await sb.from('reviews').select('rating, body, created_at').eq('talent_id', id).order('created_at', { ascending: false }))
      return t
    },
    async pending() {
      return ok(await sb.from('talents').select('id, category_id, headline, created_at, profiles(display_name, settlement)').eq('status', 'pending').order('created_at'))
        .map(t => ({ ...t, display_name: t.profiles?.display_name, settlement: t.profiles?.settlement }))
    },
    async setStatus(id, status, adminId) {
      ok(await sb.from('talents').update({ status, approved_at: status === 'approved' ? new Date().toISOString() : null, approved_by: adminId }).eq('id', id))
    },
    async report(reporterId, targetType, targetId, reason, details) {
      ok(await sb.from('reports').insert({ reporter_id: reporterId, target_type: targetType, target_id: targetId, reason, details }))
    },
    async deleteAccount() { ok(await sb.rpc('delete_my_account')); await sb.auth.signOut() },
    async signOut() { await sb.auth.signOut() }
  }
}

// ───────────── Demo backend ─────────────
function demoApi() {
  const invites = { DEMO: 'scout', TALENT: 'talent', ADMIN: 'admin' }
  const T = (id, name, settlement, category, headline, items, rating) =>
    ({ id, display_name: name, settlement, category_id: category, headline, status: 'approved', work_mode: 'both', travel_km: 10, items, reviews: rating ? [{ rating, body: 'היה מעולה, ממליצה!', created_at: '2026-11-20' }] : [], rating, review_count: rating ? 1 : 0 })
  const db = {
    talents: [
      T('t1', 'נועה כהן', 'מושב בית שערים', 'beauty', 'איפור לאירועים ולכלות', [{ id: 'i1', title: 'איפור ערב', price_nis: 250, unit: 'לאירוע' }, { id: 'i2', title: 'איפור כלה', price_nis: 650, unit: 'לאירוע' }], 5),
      T('t2', 'יואב לוי', 'מושב נהלל', 'lessons', 'מתמטיקה לבגרות, 4–5 יח"ל', [{ id: 'i3', title: 'שיעור פרטי', price_nis: 140, unit: 'לשעה' }], 4.8),
      T('t3', 'מיכל אברהם', 'מושב בלפוריה', 'crafts', 'קרמיקה בעבודת יד', [{ id: 'i4', title: 'קערת הגשה', price_nis: 180, unit: 'למוצר' }], null),
      T('t4', 'עומר דהן', 'מושב כפר יהושע', 'sport', 'אימון כושר אישי בטבע', [{ id: 'i5', title: 'אימון אישי', price_nis: 160, unit: 'לאימון' }], 4.9),
      T('t5', 'שירה פרץ', 'מושב נהלל', 'activity', 'הפעלות ימי הולדת לילדים', [{ id: 'i6', title: 'הפעלה של שעתיים', price_nis: 700, unit: 'לאירוע' }], null)
    ],
    pending: [{ id: 'p1', display_name: 'אורי מזרחי', settlement: 'מושב בית שערים', category_id: 'lessons', headline: 'גיטרה למתחילים', created_at: '2026-12-03' }],
    me: null, phone: null
  }
  const wait = (v, ms = 250) => new Promise(r => setTimeout(() => r(v), ms))
  let listeners = []
  const fire = () => listeners.forEach(f => f())
  try { db.me = JSON.parse(sessionStorage.getItem('demo-me')) } catch { /* ignore */ }
  const persist = () => { try { sessionStorage.setItem('demo-me', JSON.stringify(db.me)) } catch { /* ignore */ } }
  return {
    async checkInvite(code) { return wait(invites[String(code).trim().toUpperCase()] || null) },
    async sendOtp(phone) { db.phone = phone; return wait() },
    async verifyOtp(phone, token) { if (token !== '123456') throw new Error('קוד שגוי. בדמו הקוד הוא 123456'); db.me = { id: 'me', role: null }; persist(); fire(); return wait() },
    async session() { return db.me ? { user: { id: db.me.id } } : null },
    onAuth(cb) { listeners.push(cb); return { unsubscribe: () => { listeners = listeners.filter(f => f !== cb) } } },
    async me() { return wait(db.me, 50) },
    async redeem(code, f) {
      const role = invites[String(code).trim().toUpperCase()]
      if (!role) throw new Error('קוד הזמנה לא תקף')
      db.me = { id: 'me', role, display_name: f.name, settlement: f.settlement, marketing_consent: !!f.marketing }
      if (role === 'talent') db.me.talent = { status: 'pending' }
      persist(); return wait(role)
    },
    async saveTalent(id, f) { Object.assign(db.me, { display_name: f.name, settlement: f.settlement, bio: f.bio, shabbat_keeper: f.shabbat }); Object.assign(db.me.talent, { category_id: f.category, headline: f.headline, work_mode: f.workMode, travel_km: f.travelKm, availability: f.availability }); persist(); return wait() },
    async talents(cat) { return wait(db.talents.filter(t => !cat || t.category_id === cat)) },
    async talent(id) { return wait(db.talents.find(t => t.id === id) || null) },
    async pending() { return wait(db.pending) },
    async setStatus(id) { db.pending = db.pending.filter(p => p.id !== id); return wait() },
    async report() { return wait() },
    async deleteAccount() { db.me = null; persist(); fire() },
    async signOut() { db.me = null; persist(); fire() }
  }
}

export const api = DEMO ? demoApi() : supabaseApi()
