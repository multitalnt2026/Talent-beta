import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, catName, DEMO, toE164 } from '../src/lib/api.js'
import { captchaToken } from '../src/lib/captcha.js' // Supabase checks it on every sign-in (Turnstile)
import { G, hue, initials, catEmoji } from '../src/lib/ui.jsx'

const STATUS = { pending: 'ממתין לאישור', approved: 'מאושר', rejected: 'נדחה', suspended: 'מושהה' }
const RSTATUS = { open: 'פתוח', handled: 'טופל', dismissed: 'נדחה' }
const TARGET = { profile: 'כישרון', message: 'הודעה', media: 'רילס / סטורי', review: 'ביקורת', conversation: 'שיחה', invite: 'הזמנה' }
const ACTION = {
  talent_approved: 'אישר/ה כישרון', talent_rejected: 'דחה/תה כישרון', talent_suspended: 'השעה/תה כישרון', talent_pending: 'החזיר/ה כישרון להמתנה',
  report_handled: 'סימן/ה דיווח כטופל', report_dismissed: 'דחה/תה דיווח', report_open: 'פתח/ה דיווח מחדש', post_removed: 'הסיר/ה רילס / סטורי', review_removed: 'הסיר/ה ביקורת',
  admin_signed_in: 'נכנס/ה לממשק הניהול',
  user_approved: 'אישר/ה כניסת סקאוט', user_rejected: 'דחה/תה כניסת סקאוט', user_pending: 'החזיר/ה סקאוט להמתנה',
  reset_approved: 'אישר/ה איפוס סיסמה', reset_rejected: 'דחה/תה איפוס סיסמה',
  parent_ok: 'תיעד/ה אישור הורה', parent_revoked: 'ביטל/ה אישור הורה', minors_open: 'פתח/ה הרשמה לבני 16–17', minors_closed: 'סגר/ה הרשמה לבני 16–17', invite_cancelled: 'ביטל/ה הזמנה',
  rate_released: 'שחרר/ה חסימת ניסיונות', deletion_support: 'מחק/ה חשבון לבקשת תמיכה', deletion_retry: 'הריץ/ה שוב מחיקת חשבון'
}
const when = iso => iso ? new Date(iso).toLocaleString('he-IL', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''
const url = p => p ? api.mediaUrl(p) : null
const hasPhoto = t => (t.media || []).some(m => m.type === 'image')

function Av({ name, seed, src }) {
  const g = G[hue(seed ?? name)]
  return <div className="av" aria-hidden="true" style={{ background: `linear-gradient(145deg,${g[0]},${g[1]})` }}>{src ? <img src={api?.mediaUrl(src) || src} alt="" /> : initials(name)}</div>
}
function Media({ m }) {
  return m.type === 'video' || m.media_type === 'video'
    ? <video src={url(m.path || m.storage_path)} poster={m.cover || m.cover_path ? url(m.cover || m.cover_path) : undefined} muted playsInline controls preload={m.cover || m.cover_path ? 'none' : 'metadata'} />
    : <img src={url(m.path || m.storage_path)} alt="" loading="lazy" />
}

function useToast() {
  const [msg, setMsg] = useState('')
  const t = useRef(0)
  const show = useCallback(s => { setMsg(s); clearTimeout(t.current); t.current = setTimeout(() => setMsg(''), 2800) }, [])
  return [msg, show]
}

export default function AdminApp() {
  const [me, setMe] = useState(undefined)
  const [mfa, setMfa] = useState(null) // { level: 'aal1' | 'aal2', factor } for admins
  const refresh = useCallback(async () => {
    try {
      const m = await api.me()
      setMfa(m?.is_admin && !m.is_demo ? await api.mfaStatus() : null)
      setMe(m)
    } catch { setMe(null) }
  }, [])
  useEffect(() => { refresh(); const s = api.onAuth(refresh); return () => s?.unsubscribe?.() }, [refresh])
  if (me === undefined) return <div className="login"><p className="logo">Talent<i /></p></div>
  if (!me) return <Login onDone={refresh} />
  if (!me.is_admin || me.is_demo) return (
    <div className="login"><div className="card" style={{ maxWidth: 380, display: 'grid', gap: '.8rem' }}>
      <p className="logo">Talent<i /><small>ניהול</small></p>
      <h1 style={{ margin: 0, fontSize: '1.2rem' }}>אין לחשבון הזה הרשאת ניהול</h1>
      <p className="muted" style={{ margin: 0 }}>{me.is_demo ? 'חשבון הצל מיועד להדגמת האפליקציה ולא נכנס לממשק הניהול.' : me.role ? 'נכנסת עם מספר של משתמש רגיל.' : 'המספר הזה עוד לא נרשם לטאלנט.'} ממשק הניהול פתוח רק למנהלים.</p>
      <button className="btn ghost" onClick={() => api.signOut().then(refresh)}>התנתקות</button>
    </div></div>
  )
  const signOut = () => api.signOut().then(refresh)
  if (mfa?.level !== 'aal2') return <SecondStep factor={mfa?.factor} onDone={refresh} onSignOut={signOut} />
  return <Shell me={me} onSignOut={signOut} />
}

// Step 2 of 2: a code from an authenticator app. The first visit sets the app up (QR code).
let setupStarted = false
function SecondStep({ factor, onDone, onSignOut }) {
  const [setup, setSetup] = useState(null) // { id, qr, secret, uri } while setting up
  const [code, setCode] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (factor || setupStarted) return
    setupStarted = true
    api.mfaEnroll().then(setSetup).catch(x => setErr(x.message)).finally(() => { setupStarted = false })
  }, [factor])
  const id = factor?.id || setup?.id
  const verify = async e => {
    e.preventDefault(); if (!id || code.length !== 6) return
    setErr(''); setBusy(true)
    try { await api.mfaVerify(id, code); await api.adminSignedIn().catch(() => {}); await onDone() } catch (x) { setErr(x.message); setCode('') } finally { setBusy(false) }
  }
  const copy = () => navigator.clipboard?.writeText(setup.secret).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000) })
  const codeField = <>
    <label className="field">קוד מאפליקציית האימות<input inputMode="numeric" autoComplete="one-time-code" dir="ltr" maxLength={6} value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} autoFocus={!!factor} /></label>
    {err && <p className="err" role="alert">{err}</p>}
    <button className="btn" disabled={busy || !id || code.length !== 6}>{busy ? 'בודק…' : factor ? 'כניסה' : 'סיום והפעלה'}</button>
  </>
  return (
    <div className="login">
      <form onSubmit={verify} className={factor ? '' : 'wide'}>
        <p className="logo">Talent<i /><small>ניהול</small></p>
        <p className="step">שלב 2 מתוך 2</p>
        {factor ? <>
          <h1>קוד מאפליקציית האימות</h1>
          <p>פתחו את אפליקציית האימות בטלפון והקלידו את 6 הספרות שמופיעות ליד <b>Talent Admin</b>. הקוד מתחלף כל 30 שניות.</p>
          {codeField}
          <p className="muted small">איבדתם את הטלפון או מחקתם את האפליקציה? בקשו ממנהל אחר לאפס לכם את ההזדהות הדו־שלבית, ותגדירו אותה מחדש.</p>
        </> : <>
          <h1>הפעלת הזדהות דו־שלבית</h1>
          <p>ממשק הניהול דורש, חוץ מהקוד ב־SMS, גם קוד מאפליקציית אימות. מגדירים פעם אחת, וזה לוקח דקה.</p>
          <ol className="steps">
            <li><b>מתקינים אפליקציית אימות</b> בטלפון, למשל Google Authenticator או Microsoft Authenticator.</li>
            <li>
              <b>מוסיפים את Talent Admin לאפליקציה.</b> במחשב: סורקים את הקוד עם האפליקציה. בטלפון: לוחצים על הכפתור, או מעתיקים את המפתח ומדביקים באפליקציה.
              {!setup && !err && <p className="muted" aria-busy="true">מכין קוד…</p>}
              {setup && <div className="qr-box">
                <img src={setup.qr} alt="קוד QR להוספת Talent Admin לאפליקציית האימות" width="180" height="180" />
                <div className="qr-side">
                  <a className="btn ghost sm" style={{ textDecoration: "none" }} href={setup.uri}>פתיחה באפליקציית האימות</a>
                  <span className="muted small">או הקלדה ידנית של המפתח:</span>
                  <code dir="ltr" className="secret">{setup.secret.replace(/(.{4})/g, '$1 ').trim()}</code>
                  <button type="button" className="linkb" onClick={copy}>{copied ? 'הועתק ✓' : 'העתקת המפתח'}</button>
                </div>
              </div>}
            </li>
            <li><b>מקלידים כאן את הקוד</b> שהאפליקציה מציגה.</li>
          </ol>
          {codeField}
        </>}
        {DEMO && <p className="muted small">מצב דמו: הקוד הוא 123456.</p>}
        <button type="button" className="linkb" onClick={onSignOut}>התנתקות</button>
      </form>
    </div>
  )
}

// Step 1 of 2: the phone number and the 6-digit code chosen in the beta app (no SMS).
// Admins who signed up before codes existed can still get in once by SMS, then choose a code in the app.
function Login({ onDone }) {
  const [sms, setSms] = useState(false) // fallback: SMS code
  const [sent, setSent] = useState(false)
  const [phone, setPhone] = useState('')
  const [code, setCode] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const run = fn => async e => { e.preventDefault(); setErr(''); setBusy(true); try { await fn() } catch (x) { setErr(x.message); setCode('') } finally { setBusy(false) } }
  const e164 = () => { const p = toE164(phone); if (!p) throw new Error('מספר נייד ישראלי, למשל 050-1234567'); return p }
  const submit = run(async () => {
    const p = e164()
    if (DEMO) { // demo only: any number, code 123456, signs in as a sample admin
      await api.verifyOtp(p, code.trim()); const m = await api.me(); if (!m?.role) await api.redeem('ADMIN', { name: 'מנהלת לדוגמה', settlement: 'נהלל' })
    } else if (sms) {
      if (!sent) { await api.sendOtp(p, await captchaToken()); setSent(true); return }
      await api.verifyOtp(p, code.trim())
    } else await api.signInPhone(p, code, await captchaToken())
    onDone()
  })
  const toggle = () => { setSms(!sms); setSent(false); setCode(''); setErr('') }
  const needCode = !sms || sent
  return (
    <div className="login">
      <form onSubmit={submit}>
        <p className="logo">Talent<i /><small>ניהול</small></p>
        <p className="step">שלב 1 מתוך 2</p>
        <h1>כניסת מנהלים</h1>
        <p>{sms ? 'כניסה חד־פעמית עם קוד ב־SMS. אחריה בחרו קוד קבוע באפליקציית הבטא.' : 'אותו מספר טלפון וסיסמה שאיתם נכנסים לבטא (או הקוד בן 6 הספרות, אם עוד לא החלפתם).'}</p>
        <label className="field">מספר טלפון<input type="tel" inputMode="tel" dir="ltr" autoComplete="tel-national" placeholder="050-123-4567" value={phone} onChange={e => setPhone(e.target.value)} autoFocus disabled={sms && sent} /></label>
        {needCode && <label className="field">{sms ? 'הקוד מה־SMS' : 'סיסמה'}
          {sms || DEMO
            ? <input type="text" inputMode="numeric" autoComplete="one-time-code" dir="ltr" maxLength={6} value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} autoFocus={sms && sent} />
            : <input type="password" autoComplete="current-password" dir="ltr" value={code} onChange={e => setCode(e.target.value)} />}
        </label>}
        {err && <p className="err" role="alert">{err}</p>}
        <button className="btn" disabled={busy || !phone.trim() || (needCode && (sms || DEMO ? code.length !== 6 : code.length < 6))}>{sms && !sent ? 'שלחו לי קוד' : 'המשך'}</button>
        {!DEMO && <button type="button" className="linkb" onClick={toggle}>{sms ? 'חזרה לכניסה עם סיסמה' : 'נרשמתם לפני שהיה קוד קבוע? כניסה עם SMS'}</button>}
        {!DEMO && !sms && <p className="muted small">שכחתם את הסיסמה? פנו לצוות, והיא תאופס.</p>}
        {DEMO && <p className="muted small">מצב דמו: כל מספר, והקוד הוא 123456.</p>}
      </form>
    </div>
  )
}

// [key, icon, label, short label for the phone tab bar]
const TABS = [['pending', '⏳', 'ממתינים לאישור', 'ממתינים'], ['talents', '✨', 'כל הכישרונות', 'כישרונות'], ['reports', '🚩', 'דיווחים', 'דיווחים'], ['invites', '🎟️', 'הזמנות', 'הזמנות'], ['safety', '🛡️', 'חסימות ומחיקות', 'אבטחה'], ['pro', '⭐', 'טאלנט פרו', 'פרו'], ['cleanup', '🧹', 'ניקוי ועלויות', 'ניקוי'], ['stats', '📊', 'מספרים', 'מספרים'], ['log', '🗒️', 'יומן פעולות', 'יומן']]

function Shell({ me, onSignOut }) {
  const [tab, setTab] = useState(() => (location.hash.slice(1) in Object.fromEntries(TABS)) ? location.hash.slice(1) : 'pending')
  const [talents, setTalents] = useState(null)
  const [reports, setReports] = useState(null)
  const [stats, setStats] = useState(null)
  const [log, setLog] = useState(null)
  const [people, setPeople] = useState(null) // scouts waiting for entry approval
  const [resets, setResets] = useState(null) // forgot-password requests
  const [open, setOpen] = useState(null) // talent id in the drawer
  const [msg, toast] = useToast()
  const load = useCallback(() => Promise.all([
    api.adminTalents().then(setTalents), api.adminReports().then(setReports), api.adminStats().then(setStats), api.adminLog().then(setLog), api.adminPeople('pending').then(setPeople), api.adminResets().then(setResets)
  ]).catch(e => toast(e.message)), [toast])
  useEffect(() => { load() }, [load])
  useEffect(() => { location.hash = tab }, [tab])
  const pending = (talents || []).filter(t => t.status === 'pending')
  const openReports = (reports || []).filter(r => r.status === 'open')
  const act = async (fn, done) => { try { await fn(); toast(done); await load() } catch (x) { toast(x.message) } }
  const ctx = { me, talents, reports, stats, log, people, resets, act, toast, openTalent: setOpen }
  const badge = k => k === 'pending' ? pending.length + (people || []).length + (resets || []).filter(r => r.status === 'pending').length : k === 'reports' ? openReports.length : 0
  const go = k => { setTab(k); scrollTo(0, 0) }

  return <>
    <div className="shell">
      <aside className="side">
        <p className="logo">Talent<i /><small>ניהול</small></p>
        <nav aria-label="ממשק ניהול">
          {TABS.map(([k, ic, l]) => (
            <button key={k} aria-current={tab === k ? 'page' : undefined} onClick={() => setTab(k)}>
              {ic} {l}{badge(k) > 0 && <span className="n">{badge(k)}</span>}
            </button>
          ))}
        </nav>
        <div className="who"><span>מחובר/ת בתור</span><b>{me.display_name || 'מנהל/ת'}{me.is_demo ? ' (חשבון הצל)' : ''}</b><button className="linkb" style={{ justifySelf: 'start', padding: 0 }} onClick={onSignOut}>התנתקות</button></div>
      </aside>
      {/* phone: a top bar with sign-out, and a tab bar at the bottom like the app */}
      <header className="mtop">
        <p className="logo">Talent<i /><small>ניהול</small></p>
        <span className="who-m">{me.display_name || 'מנהל/ת'}</span>
        <button className="btn ghost sm" onClick={onSignOut}>התנתקות</button>
      </header>
      <main>
        {DEMO && <div className="demo-bar" role="status">מצב דמו · נתונים לדוגמה</div>}
        {tab === 'pending' && <Pending list={pending} loading={!talents} {...ctx} />}
        {tab === 'talents' && <Talents {...ctx} />}
        {tab === 'reports' && <Reports {...ctx} />}
        {tab === 'invites' && <Invites {...ctx} />}
        {tab === 'safety' && <Safety {...ctx} />}
        {tab === 'pro' && <Pro {...ctx} />}
        {tab === 'cleanup' && <Cleanup {...ctx} />}
        {tab === 'stats' && <Stats {...ctx} />}
        {tab === 'log' && <Log {...ctx} />}
      </main>
    </div>
    <nav className="mtabs" aria-label="ממשק ניהול">
      {TABS.map(([k, ic, , short]) => (
        <button key={k} aria-current={tab === k ? 'page' : undefined} onClick={() => go(k)}>
          <span className="ic" aria-hidden="true">{ic}{badge(k) > 0 && <span className="n">{badge(k)}</span>}</span>
          <span>{short}</span>
          {badge(k) > 0 && <span className="sr">{badge(k)} חדשים</span>}
        </button>
      ))}
    </nav>
    {open && <TalentDrawer id={open} t={(talents || []).find(t => t.id === open)} onClose={() => setOpen(null)} {...ctx} />}
    {msg && <div id="toast" role="status">{msg}</div>}
  </>
}

const telIL = d => { const s = String(d || '').replace(/\D/g, ''); return /^9725\d{8}$/.test(s) ? `0${s.slice(3, 5)}-${s.slice(5)}` : s }
const ROLE_HE = { scout: 'סקאוט', talent: 'כישרון', admin: 'מנהל/ת' }

function Resets({ resets, act }) {
  if (!resets?.length) return null
  return <>
    <div className="ph"><div><h2>בקשות לאיפוס סיסמה</h2><p>לפני אישור, התקשרו למספר וודאו שזה באמת בעל/ת החשבון. אחרי האישור, רק הטלפון ששלח את הבקשה יכול לקבוע סיסמה חדשה, תוך 24 שעות.</p></div></div>
    <div className="grid" id="resets">
      {resets.map(r => (
        <article key={r.id} className="card tc" data-reset={r.id}>
          <div className="top">
            <Av name={r.display_name || '?'} seed={r.user_id || r.id} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <b>{r.display_name || 'מספר לא רשום'}</b>
              <small>{[r.role && ROLE_HE[r.role], r.access === 'pending' && 'ממתין/ה לכניסה', `ביקש/ה ${when(r.created_at)}`].filter(Boolean).join(' · ')}</small>
            </div>
            {r.status === 'approved' && <span className="pill">✓ אושר, מחכה לסיסמה</span>}
          </div>
          <div><a href={`tel:+${String(r.phone).replace(/\D/g, '')}`} dir="ltr" style={{ fontWeight: 700, color: 'var(--brand-t, var(--brand))', textDecoration: 'none' }}>📞 {telIL(r.phone)}</a>
            {r.asks_24h > 1 && <span className="warn" style={{ display: 'block' }}>⚠️ {r.asks_24h} בקשות למספר הזה ביממה האחרונה</span>}</div>
          {!r.user_id && !r.display_name && <p className="warn">המספר לא רשום בטאלנט. אפשר רק לדחות.</p>}
          {r.status === 'pending' && <div className="row">
            {(r.user_id || r.display_name) && <button className="btn brand" onClick={() => confirm(`אישרתם בשיחה שזה באמת ${r.display_name}? אחרי האישור הטלפון שביקש יוכל לקבוע סיסמה חדשה.`) && act(() => api.adminDecideReset(r.id, true, 'אומת בשיחה'), 'האיפוס אושר')}>אומת בשיחה, לאשר</button>}
            <button className="btn ghost" onClick={() => confirm('לדחות את בקשת האיפוס?') && act(() => api.adminDecideReset(r.id, false), 'הבקשה נדחתה')}>דחייה</button>
          </div>}
        </article>
      ))}
    </div>
    <div style={{ height: '1.5rem' }} />
  </>
}

function Pending({ list, loading, act, openTalent, people, resets }) {
  return <>
    <Resets resets={resets} act={act} />
    <div className="ph"><div><h2>סקאוטים שממתינים לכניסה</h2><p>נרשמו בלי קוד הזמנה. עד האישור הם רק מציצים: בלי לייקים, מועדפים או צ׳אט (נאכף בשרת).</p></div></div>
    {!people && <p className="empty" aria-busy="true">טוען…</p>}
    {people && !people.length && <p className="empty">אין סקאוטים שממתינים. 🎉</p>}
    <div className="grid">
      {(people || []).map(p => (
        <article key={p.id} className="card tc" data-person={p.id}>
          <div className="top">
            <Av name={p.display_name} seed={p.id} src={p.avatar_url} />
            <div style={{ flex: 1, minWidth: 0 }}><b>{p.display_name || 'בלי שם'}</b><small>{[p.settlement, p.age_range && `גיל ${p.age_range}`, `נרשם/ה ${when(p.created_at)}`].filter(Boolean).join(' · ')}</small></div>
            <AgeTags p={p} />
          </div>
          {(p.interests || []).length > 0 && <div className="muted" style={{ fontSize: '.9rem' }}>מתעניין/ת ב: {p.interests.map(i => `${catEmoji(i)} ${catName(i)}`).join(' · ')}</div>}
          <div className="row">
            <button className="btn brand" onClick={() => act(() => api.adminSetAccess(p.id, 'approved'), `${p.display_name} אושר/ה`)}>אישור כניסה</button>
            <button className="btn ghost" onClick={() => confirm(`לדחות את ${p.display_name}?`) && act(() => api.adminSetAccess(p.id, 'rejected'), `${p.display_name} נדחה/תה`)}>דחייה</button>
          </div>
        </article>
      ))}
    </div>
    <div className="ph" style={{ marginTop: '1.5rem' }}><div><h2>כישרונות שממתינים לאישור</h2><p>כישרון מופיע בגילוי רק אחרי אישור, ורק אם יש לו לפחות תמונה אחת. בינתיים הוא משתמש באפליקציה כסקאוט.</p></div></div>
    {loading && <p className="empty" aria-busy="true">טוען…</p>}
    {!loading && !list.length && <p className="empty">אין כרגע כישרונות שממתינים. 🎉</p>}
    <div className="grid">
      {list.map(t => (
        <article key={t.id} className="card tc">
          <div className="top">
            <Av name={t.display_name} seed={t.id} />
            <div style={{ flex: 1, minWidth: 0 }}><b>{t.display_name || 'בלי שם'}</b><small>{t.settlement} · נרשם/ה {when(t.created_at)}</small></div>
            {t.is_admin && <span className="pill">{t.is_demo ? '🎭 חשבון הצל' : '🛡️ מנהל/ת'}</span>}
            <AgeTags p={t} talent />
          </div>
          {(t.media || []).length > 0
            ? <div className="thumbs">{t.media.map(m => <div key={m.path} className="th"><Media m={m} /></div>)}</div>
            : <p className="warn">📷 עוד לא העלה/תה תמונה. בלי תמונה הכישרון לא יופיע בגילוי גם אחרי אישור.</p>}
          <div><b>{t.headline || 'עוד בלי תיאור'}</b><div className="muted" style={{ fontSize: '.9rem' }}>{t.category_id ? `${catEmoji(t.category_id)} ${catName(t.category_id)}` : 'בלי קטגוריה'} · {t.items} פריטים בקטלוג</div></div>
          <ParentOk t={t} act={act} />
          <div className="row">
            <button className="btn brand" disabled={blockApprove(t)} aria-describedby={blockApprove(t) ? `po-${t.id}` : undefined} onClick={() => act(() => api.adminSetStatus(t.id, 'approved'), `${t.display_name} אושר/ה`)}>אישור</button>
            <button className="btn ghost" onClick={() => confirm(`לדחות את ${t.display_name}?`) && act(() => api.adminSetStatus(t.id, 'rejected'), `${t.display_name} נדחה/תה`)}>דחייה</button>
            <button className="linkb" onClick={() => openTalent(t.id)}>כל הפרטים</button>
          </div>
        </article>
      ))}
    </div>
  </>
}

// Minors: a tag, and for talents the parent approval (never the age or the date)
// approval needs a birth date, and under 18 an active parent approval by e-mail (the server checks the same)
const needsParent = t => !!t.minor && !t.parent_ok
const blockApprove = t => needsParent(t) || t.age_known === false
function AgeTags({ p, talent }) {
  if (p.minor) return <span className="row" style={{ gap: '.3rem' }}>
    <span className="pill minor">קטין/ה</span>
    {talent && (p.parent_ok ? <span className="pill approved">✓ אישור הורה</span> : <span className="pill pending">{p.parent_sent ? 'ממתין לאישור הורה' : 'חסר אישור הורה'}</span>)}
  </span>
  if (p.age_known === false) return <span className="pill muted-pill" title="נרשם/ה לפני שביקשנו תאריך לידה">בלי תאריך לידה</span>
  return null
}
// what the admin sees about the parent, and revoking with a reason (logged)
function ParentOk({ t, act }) {
  const [reason, setReason] = useState('')
  const pa = t.parent
  if (t.age_known === false) return <p className="warn" id={`po-${t.id}`} style={{ margin: 0 }}>אין תאריך לידה: אי אפשר לאשר. הכישרון מוסיף אותו בפרופיל שלו באפליקציה.</p>
  if (!t.minor) return null
  const revoke = e => { e.preventDefault(); if (reason.trim().length < 3) return; confirm('לבטל את אישור ההורה? הפרופיל ייעלם, ועסקאות פתוחות שלא שולמו יבוטלו.') && act(() => api.adminParentRevoke(t.id, reason.trim()), 'אישור ההורה בוטל') }
  return (
    <div className="parent-ok" id={`po-${t.id}`}>
      {t.parent_ok ? <>
        <p style={{ margin: 0 }}>✓ אישור הורה במייל: <b>{pa?.name}</b> · <bdi dir="ltr">{pa?.email}</bdi> · {when(pa?.at)} · נוסח {pa?.version}</p>
        <form onSubmit={revoke} className="row" style={{ alignItems: 'end' }}>
          <label className="field" style={{ flex: 1 }}>סיבת ביטול (חובה)<input value={reason} onChange={e => setReason(e.target.value)} required minLength={3} /></label>
          <button className="btn danger sm" disabled={reason.trim().length < 3}>ביטול אישור ההורה</button>
        </form>
      </> : <p className="warn" style={{ margin: 0 }}>
        מתחת לגיל 18: אי אפשר לאשר לפני שהורה מאשר במייל. {t.parent_sent ? 'נשלח מייל להורה, ממתינים.' : (t.parent?.revoked_at ? 'אפשר לשלוח בקשה חדשה מהפרופיל באפליקציה.' : 'הכישרון עוד לא שלח בקשה להורה (מהפרופיל שלו באפליקציה).')}
        {pa?.revoked_at && ` האישור הקודם בוטל ${when(pa.revoked_at)} על ידי ${pa.revoked_by === 'parent' ? 'ההורה' : 'מנהל/ת'}${pa.revoke_reason ? `: ${pa.revoke_reason}` : ''}.`}
      </p>}
    </div>
  )
}

const INV_STATUS = { open: 'פתוחה', used: 'נוצלה', expired: 'פגה' }
const INV_PILL = { open: 'approved', used: 'pending', expired: 'rejected' }
const day = iso => iso ? new Date(iso).toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric', year: '2-digit' }) : 'ללא'
function Invites({ act }) {
  const [list, setList] = useState(null)
  const load = useCallback(() => api.adminInvites().then(setList).catch(() => setList([])), [])
  useEffect(() => { load() }, [load])
  const cancel = i => confirm(`לבטל את ההזמנה ${i.code_hint}${i.note ? ` (${i.note})` : ''}? אי אפשר יהיה להירשם איתה.`) && act(() => api.adminCancelInvite(i.id), 'ההזמנה בוטלה').then(load)
  return <>
    <div className="ph"><div><h2>הזמנות</h2><p>הקודים מוצגים רק בסופם. הזמנת מנהל פגה תוך 7 ימים לכל היותר (נאכף בשרת). ביטול לא מוחק את ההזמנה, הוא רק סוגר אותה ונרשם ביומן.</p></div></div>
    {!list ? <p className="empty" aria-busy="true">טוען…</p> : !list.length ? <p className="empty">אין הזמנות.</p> : (
      <div className="tbl-wrap"><table className="cards inv">
        <thead><tr><th>קוד</th><th>סוג</th><th>הערה</th><th>שימושים</th><th>סטטוס</th><th>תפוגה</th><th><span className="sr">פעולה</span></th></tr></thead>
        <tbody>{list.map(i => <tr key={i.id} data-invite={i.id}>
          <td className="lead" dir="ltr" style={{ textAlign: 'right' }}>{i.code_hint}</td>
          <td data-l="סוג">{i.admin ? '🛡️ מנהל/ת' : ROLE_HE[i.role] || i.role}</td>
          <td data-l="הערה" className={`muted${i.note ? '' : ' m-empty'}`}>{i.note || ''}</td>
          <td data-l="שימושים" className="num">{i.uses} / {i.max_uses}</td>
          <td data-l="סטטוס"><span className={`pill ${INV_PILL[i.status]}`}>{INV_STATUS[i.status] || i.status}</span></td>
          <td data-l="תפוגה" className="num">{day(i.expires_at)}</td>
          <td>{i.status === 'open' && <button className="btn ghost sm" onClick={() => cancel(i)}>ביטול</button>}</td>
        </tr>)}</tbody>
      </table></div>
    )}
  </>
}

// טאלנט פרו (0027): marked by hand for now; the same tables take a payment provider later
const PRO_STATE = { paying: ['משלם/ת עכשיו', 'approved'], stopped: ['שילם/ה והפסיק/ה', 'suspended'], never: ['עוד לא שילם/ה', 'pending'] }
const METHODS = [['bit', 'ביט'], ['paybox', 'פייבוקס'], ['cash', 'מזומן'], ['transfer', 'העברה'], ['other', 'אחר']]
const monthStart = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01` }
function Pro({ talents, act }) {
  const [list, setList] = useState(null)
  const load = useCallback(() => api.adminProList().then(setList).catch(() => setList([])), [])
  useEffect(() => { load() }, [load])
  const [f, setF] = useState({ talent: '', until: '', note: '', amount: '40', month: monthStart(), method: 'bit' })
  const approved = (talents || []).filter(t => t.status === 'approved')
  const name = id => approved.find(t => t.id === id)?.display_name || (list || []).find(x => x.talent_id === id)?.name || ''
  const grant = e => { e.preventDefault(); if (!f.talent || !f.until) return; act(() => api.adminProGrant(f.talent, f.until, f.note), `טאלנט פרו סומן ל${name(f.talent)} עד ${new Date(f.until).toLocaleDateString('he-IL')}`).then(load) }
  const pay = e => { e.preventDefault(); if (!f.talent || !(+f.amount > 0)) return; act(() => api.adminProPayment(f.talent, f.amount, f.month, f.method, f.note), `נרשם תשלום של ₪${f.amount}`).then(load) }
  const end = x => confirm(`לסיים עכשיו את טאלנט פרו של ${x.name}? יש יום חסד אחד, ואחריו פריטים מעל 5 מוסתרים (לא נמחקים).`) && act(() => api.adminProEnd(x.talent_id, 'סיום ידני'), 'טאלנט פרו הסתיים').then(load)
  const paying = (list || []).filter(x => x.state === 'paying')
  return <>
    <div className="ph"><div><h2>טאלנט פרו</h2><p>סימון ידני ותיעוד תשלומים (למשל בביט). כל פעולה נכנסת ליומן. בלי פרו: עד 5 פריטים בקטלוג. עם פרו: קטלוג בלי הגבלה ועד 20 רילס שמורים.</p></div></div>
    <div className="stats" style={{ marginBottom: '1rem' }}>
      <div className="stat"><b>{paying.length}</b><span>משלמים עכשיו</span></div>
      <div className="stat"><b>₪{paying.reduce((s, x) => s + Number(x.total_nis || 0), 0)}</b><span>שולם בסך הכל (משלמים)</span></div>
      <div className="stat"><b>{(list || []).filter(x => x.state === 'stopped').length}</b><span>שילמו והפסיקו</span></div>
    </div>
    <form className="card" onSubmit={grant} style={{ marginBottom: '1rem' }} aria-label="סימון טאלנט פרו">
      <h3>סימון או חידוש</h3>
      <label className="field"><span>כישרון</span><select id="pro-t" value={f.talent} onChange={e => setF({ ...f, talent: e.target.value })} required>
        <option value="">בחירה…</option>{approved.map(t => <option key={t.id} value={t.id}>{t.display_name}</option>)}</select></label>
      <label className="field"><span>בתוקף עד (כולל)</span><input id="pro-until" type="date" value={f.until} onChange={e => setF({ ...f, until: e.target.value })} required /></label>
      <label className="field"><span>הערה (לא חובה)</span><input id="pro-note" value={f.note} onChange={e => setF({ ...f, note: e.target.value })} placeholder="למשל: שולם בביט לחודש ינואר" /></label>
      <button className="btn">סימון טאלנט פרו</button>
    </form>
    <form className="card" onSubmit={pay} style={{ marginBottom: '1rem' }} aria-label="תיעוד תשלום">
      <h3>תיעוד תשלום שהתקבל</h3>
      <p className="muted">לכישרון שנבחר למעלה. לא מחייב שום דבר, רק רושם.</p>
      <div className="row2">
        <label className="field"><span>סכום (₪)</span><input id="pro-amount" type="number" min="1" inputMode="decimal" value={f.amount} onChange={e => setF({ ...f, amount: e.target.value })} required /></label>
        <label className="field"><span>עבור חודש</span><input id="pro-month" type="month" value={f.month.slice(0, 7)} onChange={e => setF({ ...f, month: e.target.value + '-01' })} required /></label>
      </div>
      <label className="field"><span>איך שולם</span><select id="pro-method" value={f.method} onChange={e => setF({ ...f, method: e.target.value })}>{METHODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      <button className="btn ghost" disabled={!f.talent}>רישום התשלום</button>
    </form>
    {!list ? <p className="empty" aria-busy="true">טוען…</p> : !list.length ? <p className="empty">עוד אין מנויים או תשלומים.</p> : (
      <div className="tbl-wrap"><table className="cards">
        <thead><tr><th>כישרון</th><th>מצב</th><th>בתוקף עד</th><th className="num">חודשים ברצף</th><th className="num">שולם</th><th>חודש אחרון</th><th><span className="sr">פעולה</span></th></tr></thead>
        <tbody>{list.map(x => <tr key={x.talent_id}>
          <td className="lead"><b>{x.name}</b></td>
          <td data-l="מצב"><span className={`pill ${PRO_STATE[x.state]?.[1] || ''}`}>{PRO_STATE[x.state]?.[0] || x.state}</span></td>
          <td data-l="בתוקף עד" className="num">{x.ends_at ? day(x.ends_at) : x.last_end ? `הסתיים ${day(x.last_end)}` : '—'}</td>
          <td data-l="חודשים ברצף" className="num">{x.months_in_row}</td>
          <td data-l="שולם" className="num">₪{Number(x.total_nis)}</td>
          <td data-l="חודש אחרון" className="num">{x.last_month ? new Date(x.last_month).toLocaleDateString('he-IL', { month: 'long', year: 'numeric' }) : '—'}</td>
          <td>{x.pro && <button className="btn ghost sm" onClick={() => end(x)}>סיום</button>}</td>
        </tr>)}</tbody>
      </table></div>
    )}
  </>
}

// Cleanup (0027): when it ran, how much it deleted, space freed, failures; unused files; and the cost estimate
const mb = b => { const n = Number(b || 0); return n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(2)} GB` : `${(n / 1024 ** 2).toFixed(1)} MB` }
function Cleanup({ act, toast }) {
  const [st, setSt] = useState(null), [runs, setRuns] = useState(null), [cost, setCost] = useState(null)
  const [preview, setPreview] = useState(null), [orph, setOrph] = useState(null), [pick, setPick] = useState(new Set()), [busy, setBusy] = useState(false)
  const load = useCallback(() => Promise.all([api.adminCleanupStatus().then(setSt), api.adminCleanupRuns().then(setRuns), api.adminCosts().then(setCost)]).catch(e => toast(e.message)), [toast])
  useEffect(() => { load() }, [load])
  const go = async (fn, done) => { setBusy(true); try { const r = await fn(); if (done) toast(done(r)); await load(); return r } catch (x) { toast(x.message) } finally { setBusy(false) } }
  const dry = () => go(() => api.adminCleanup('dry')).then(r => r && setPreview(r))
  const run = () => confirm('למחוק עכשיו את כל מה שפג תוקפו? (זה מה שהריצה הלילית עושה)') && go(() => api.adminCleanup('run'), r => `נמחקו ${r.posts_deleted} פוסטים ו־${r.files_deleted} קבצים · ${mb(r.bytes_freed)}`).then(() => setPreview(null))
  const findOrph = () => go(() => api.adminCleanup('orphans')).then(r => { if (r) { setOrph(r.files || []); setPick(new Set()) } })
  const delOrph = () => { const files = (orph || []).filter(o => pick.has(o.bucket + '/' + o.path)).map(o => ({ bucket: o.bucket, path: o.path }))
    if (files.length && confirm(`למחוק ${files.length} קבצים? רק קבצים שעדיין לא בשימוש יימחקו.`)) go(() => api.adminCleanup('queue-orphans', files), r => `נמחקו ${r.files_deleted} קבצים · ${mb(r.bytes_freed)}`).then(() => setOrph(null)) }
  const REASON = { incoming: 'העלאה שלא הושלמה', unused: 'לא בשימוש באף מקום' }
  const pct = (v, q) => Math.min(100, Math.round(100 * Number(v || 0) / Number(q || 1)))
  return <>
    <div className="ph"><div><h2>ניקוי ועלויות</h2><p>כל לילה (02:40 בחורף, 03:40 בקיץ) נמחקים סטוריז אחרי 24 שעות ורילס אחרי 14 יום, עם הקבצים שלהם. פוסט עם דיווח פתוח לא נמחק עד שהדיווח מטופל. המספרים של כל פוסט נשמרים אצל הכישרון.</p></div></div>
    {st && <div className="stats" style={{ marginBottom: '1rem' }}>
      <div className="stat"><b>{st.due_posts}</b><span>ממתינים למחיקה עכשיו</span></div>
      <div className="stat"><b>{st.paused_by_report}</b><span>עצורים בגלל דיווח</span></div>
      <div className="stat"><b>{st.trash_files}</b><span>קבצים בתור למחיקה</span></div>
      <div className="stat"><b>{st.last_run ? new Date(st.last_run.started_at).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' }) : '—'}</b><span>ריצה אחרונה</span></div>
    </div>}
    {st && !st.schedule_ready && <p className="card" role="status" style={{ borderInlineStart: '4px solid var(--warn)' }}>הריצה הלילית עוד לא מחוברת לכתובת של הפרויקט. עד אז אפשר להריץ מכאן.</p>}
    <div className="srow" style={{ marginBottom: '1rem', flexWrap: 'wrap' }}>
      <button className="btn ghost" disabled={busy} onClick={dry}>מה יימחק? (בדיקה בלבד)</button>
      <button className="btn" disabled={busy} onClick={run}>מחיקה עכשיו</button>
      <button className="btn ghost" disabled={busy} onClick={findOrph}>קבצים שאינם בשימוש</button>
    </div>
    {preview && <div className="card" style={{ marginBottom: '1rem' }} aria-live="polite">
      <h3>בדיקה בלבד: שום דבר לא נמחק</h3>
      <p>{(preview.posts || []).length} פוסטים ו־{(preview.files || []).length} קבצים יימחקו בריצה הבאה.</p>
      {(preview.posts || []).length > 0 && <ul className="muted">{preview.posts.slice(0, 30).map(p => <li key={p.id}>{p.kind === 'story' ? 'סטורי' : 'רילס'} · פג {day(p.expired)} · {mb(p.size)}</li>)}</ul>}
    </div>}
    {orph && <div className="card" style={{ marginBottom: '1rem' }}>
      <h3>קבצים שאינם בשימוש ({orph.length})</h3>
      <p className="muted">נבדקו מול כל הטבלאות. שום דבר לא נמחק עד שתסמנו ותאשרו.</p>
      {!orph.length ? <p className="empty">אין.</p> : <div className="tbl-wrap"><table className="cards">
        <thead><tr><th><span className="sr">בחירה</span></th><th>קובץ</th><th className="num">גודל</th><th>תאריך</th><th>למה</th></tr></thead>
        <tbody>{orph.map(o => { const k = o.bucket + '/' + o.path; return <tr key={k}>
          <td><input type="checkbox" aria-label={`לבחור ${o.path}`} checked={pick.has(k)} onChange={() => setPick(s => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n })} /></td>
          <td className="lead" dir="ltr" style={{ textAlign: 'right', wordBreak: 'break-all' }}>{o.bucket}/{o.path.split('/').pop()}</td>
          <td data-l="גודל" className="num">{mb(o.size_bytes)}</td><td data-l="תאריך" className="num">{day(o.created_at)}</td><td data-l="למה">{REASON[o.reason] || o.reason}</td>
        </tr> })}</tbody></table></div>}
      {orph.length > 0 && <div className="srow"><button className="btn ghost sm" onClick={() => setPick(new Set(orph.map(o => o.bucket + '/' + o.path)))}>סימון הכל</button><button className="btn" disabled={!pick.size || busy} onClick={delOrph}>מחיקת {pick.size} המסומנים</button></div>}
    </div>}
    {cost && <div className="card" style={{ marginBottom: '1rem' }}>
      <h3>עלויות: האם משלמים מעבר ל־Supabase Pro (${Number(cost.plan_fee_usd)} לחודש)?</h3>
      <p><b>{Number(cost.extra_storage_usd) + Number(cost.extra_egress_usd) > 0 ? `כן: בערך $${(Number(cost.extra_storage_usd) + Number(cost.extra_egress_usd)).toFixed(2)} בחודש מעבר` : 'לא: הכל בתוך הכלול'}</b></p>
      {[['אחסון (מדויק)', cost.storage_gb, cost.quota_storage_gb, cost.extra_storage_usd, cost.warn_storage], ['תעבורה ב־30 יום (הערכה: צפיות × גודל הקובץ)', cost.egress_gb_30d_estimate, cost.quota_egress_gb, cost.extra_egress_usd, cost.warn_egress]].map(([l, v, q, x, w]) => (
        <div key={l} style={{ margin: '.6rem 0' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: '.5rem' }}><span>{l}</span><span className="num">{Number(v).toFixed(2)} מתוך {Number(q)} GB{Number(x) > 0 ? ` · $${Number(x).toFixed(2)}` : ''}</span></div>
          <div role="meter" aria-label={l} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct(v, q)} style={{ height: 10, borderRadius: 6, background: 'var(--line)', overflow: 'hidden' }}><div style={{ width: pct(v, q) + '%', height: '100%', background: w ? 'var(--warn)' : 'var(--brand)' }} /></div>
          {w && <p role="alert" style={{ color: 'var(--warn)', margin: '.3rem 0 0' }}>מתקרבים לכלול בחבילה</p>}
        </div>))}
      <p className="muted">לפי תיקייה: {Object.entries(cost.buckets || {}).map(([b, x]) => `${b} ${x.files} קבצים, ${mb(x.bytes)}`).join(' · ') || 'אין קבצים'}</p>
    </div>}
    <h3>ריצות אחרונות</h3>
    {!runs ? <p className="empty" aria-busy="true">טוען…</p> : !runs.length ? <p className="empty">עוד לא הייתה ריצה.</p> : (
      <div className="tbl-wrap"><table className="cards">
        <thead><tr><th>מתי</th><th>סוג</th><th className="num">פוסטים</th><th className="num">קבצים</th><th className="num">מקום שהתפנה</th><th>כשלים</th></tr></thead>
        <tbody>{runs.map(r => <tr key={r.id}>
          <td className="lead num">{new Date(r.started_at).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' })}</td>
          <td data-l="סוג">{r.dry_run ? 'בדיקה בלבד' : r.started_by === 'schedule' ? 'לילית' : 'ידנית'}{!r.finished_at ? ' · לא הסתיימה' : ''}</td>
          <td data-l="פוסטים" className="num">{r.posts_deleted}</td><td data-l="קבצים" className="num">{r.files_deleted}</td>
          <td data-l="מקום שהתפנה" className="num">{mb(r.bytes_freed)}</td>
          <td data-l="כשלים">{(r.failures || []).length ? <span style={{ color: 'var(--warn)' }}>{r.failures.length} (יינסו שוב)</span> : '—'}</td>
        </tr>)}</tbody>
      </table></div>
    )}
  </>
}

function Talents({ talents, openTalent }) {
  const [q, setQ] = useState('')
  const [st, setSt] = useState('all')
  const MINOR = { minor: t => t.minor, nobirth: t => t.age_known === false, parent: t => needsParent(t) }
  const list = useMemo(() => (talents || []).filter(t => (st === 'all' || (MINOR[st] ? MINOR[st](t) : t.status === st)) && (!q.trim() || [t.display_name, t.settlement, t.headline, catName(t.category_id)].some(v => v?.includes(q.trim())))), [talents, q, st])
  return <>
    <div className="ph"><div><h2>כל הכישרונות</h2><p>{talents ? `${talents.length} כישרונות בבטא` : ''}</p></div></div>
    <div className="tools">
      <input type="search" placeholder="חיפוש לפי שם, יישוב או שירות" value={q} onChange={e => setQ(e.target.value)} aria-label="חיפוש כישרון" />
      {[['all', 'הכל'], ...Object.entries(STATUS), ['minor', 'קטינים'], ['parent', 'ממתינים לאישור הורה'], ['nobirth', 'בלי תאריך לידה']].map(([k, l]) => <button key={k} className="chip" aria-pressed={st === k} onClick={() => setSt(k)}>{l}</button>)}
    </div>
    {!talents ? <p className="empty" aria-busy="true">טוען…</p> : (
      <div className="tbl-wrap"><table className="cards">
        <thead><tr><th>כישרון</th><th>יישוב</th><th>קטגוריה</th><th>סטטוס</th><th>תמונה</th><th className="num">קטלוג</th><th className="num">רילס/סטורי</th><th>אושר ע״י</th></tr></thead>
        <tbody>{list.map(t => (
          <tr key={t.id} className="click" tabIndex={0} onClick={() => openTalent(t.id)} onKeyDown={e => e.key === 'Enter' && openTalent(t.id)}>
            <td className="lead"><b>{t.display_name}</b> <AgeTags p={t} talent />{t.is_admin && <span className="pill" style={{ marginInlineStart: '.4rem' }}>{t.is_demo ? '🎭 צל' : '🛡️ מנהל/ת'}</span>}<div className="muted" style={{ fontSize: '.85rem' }}>{t.headline}</div></td>
            <td data-l="יישוב">{t.settlement}</td>
            <td data-l="קטגוריה">{t.category_id ? `${catEmoji(t.category_id)} ${catName(t.category_id)}` : '—'}</td>
            <td data-l="סטטוס"><span className={`pill ${t.status}`}>{STATUS[t.status]}</span></td>
            <td data-l="תמונה">{hasPhoto(t) ? '✓' : <span style={{ color: 'var(--warn)' }}>חסרה</span>}</td>
            <td data-l="קטלוג" className="num">{t.items}</td><td data-l="רילס/סטורי" className="num">{t.posts}</td>
            <td data-l="אושר ע״י" className="muted">{t.approved_by_name || '—'}</td>
          </tr>
        ))}</tbody>
      </table>{!list.length && <p className="empty">אין כישרונות שמתאימים לחיפוש.</p>}</div>
    )}
  </>
}

function Reports({ reports, act, openTalent }) {
  const [st, setSt] = useState('open')
  const list = (reports || []).filter(r => st === 'all' || r.status === st)
  return <>
    <div className="ph"><div><h2>דיווחים</h2><p>מה משתמשים דיווחו. כל טיפול נרשם ביומן הפעולות.</p></div></div>
    <div className="tools">{[['open', 'פתוחים'], ['handled', 'טופלו'], ['dismissed', 'נדחו'], ['all', 'הכל']].map(([k, l]) => <button key={k} className="chip" aria-pressed={st === k} onClick={() => setSt(k)}>{l}</button>)}</div>
    {!reports && <p className="empty" aria-busy="true">טוען…</p>}
    {reports && !list.length && <p className="empty">{st === 'open' ? 'אין דיווחים פתוחים. 🎉' : 'אין דיווחים כאן.'}</p>}
    <div className="grid">
      {list.map(r => (
        <article key={r.id} className="card tc">
          <div className="row" style={{ justifyContent: 'space-between' }}><b>{r.urgent && r.status === 'open' && <span className="pill rejected" style={{ marginInlineEnd: '.4rem' }}>⚠️ דחוף · מערב קטין/ה</span>}{r.reason}</b><span className={`pill ${r.status}`}>{RSTATUS[r.status]}</span></div>
          <dl className="kv">
            <dt>על מה</dt><dd>{TARGET[r.target_type] || r.target_type}{r.target_label ? `: ${r.target_label}` : ' (כבר נמחק)'}</dd>
            <dt>מי דיווח</dt><dd>{r.reporter}</dd>
            <dt>מתי</dt><dd>{when(r.created_at)}</dd>
            {r.details && <><dt>פרטים</dt><dd>{r.details}</dd></>}
          </dl>
          <div className="row">
            {r.status === 'open' ? <>
              <button className="btn brand sm" onClick={() => act(() => api.adminCloseReport(r.id, 'handled'), 'הדיווח סומן כטופל')}>טופל</button>
              <button className="btn ghost sm" onClick={() => act(() => api.adminCloseReport(r.id, 'dismissed'), 'הדיווח נדחה')}>אין בעיה, לדחות</button>
              {r.target_type === 'review' && r.target_label && <button className="btn danger sm" onClick={() => confirm('להסיר את הביקורת? אי אפשר לבטל.') && act(async () => { await api.adminRemoveReview(r.target_id, 'בעקבות דיווח'); await api.adminCloseReport(r.id, 'handled', 'הביקורת הוסרה') }, 'הביקורת הוסרה והדיווח טופל')}>הסרת הביקורת</button>}
              {r.target_type === 'media' && r.target_label && <button className="btn danger sm" onClick={() => confirm('להסיר את הרילס / הסטורי?') && act(async () => { await api.adminRemovePost(r.target_id, 'בעקבות דיווח'); await api.adminCloseReport(r.id, 'handled', 'הפוסט הוסר') }, 'הפוסט הוסר והדיווח טופל')}>הסרת הפוסט</button>}
            </> : <button className="btn ghost sm" onClick={() => act(() => api.adminCloseReport(r.id, 'open'), 'הדיווח נפתח מחדש')}>פתיחה מחדש</button>}
            {r.target_talent && <button className="linkb" onClick={() => openTalent(r.target_talent)}>לכישרון</button>}
          </div>
        </article>
      ))}
    </div>
  </>
}

// The 16–17 sign-up switch (built off = open; the owner decides when to close it, e.g. until a lawyer approves)
function MinorsSwitch({ act }) {
  const [open, setOpen] = useState(null)
  const [note, setNote] = useState('')
  useEffect(() => { api.adminMinorsOpen().then(setOpen).catch(() => {}) }, [])
  if (open === null) return null
  const flip = e => { e.preventDefault(); act(async () => { await api.adminMinorsSignup(!open, note.trim()); setOpen(!open); setNote('') }, open ? 'ההרשמה לבני 16–17 נסגרה' : 'ההרשמה לבני 16–17 נפתחה') }
  return (
    <form className="card tc" id="minors-switch" onSubmit={flip} style={{ marginTop: '1rem' }}>
      <b>הרשמה לבני 16–17: {open ? 'פתוחה' : 'סגורה'}</b>
      <p className="muted" style={{ margin: 0 }}>{open ? 'סגירה עוצרת הרשמה חדשה מתחת לגיל 18 (סקאוטים וכישרונות). מי שכבר רשום לא מושפע. גיל המינימום נשאר 16.' : 'כרגע רק בני 18 ומעלה נרשמים.'}</p>
      <label className="field">הערה ליומן (חובה)<input value={note} onChange={e => setNote(e.target.value)} required minLength={3} placeholder="למשל: עד אישור עורך הדין" /></label>
      <button className={`btn ${open ? 'danger' : 'brand'} sm`} disabled={note.trim().length < 3}>{open ? 'סגירת ההרשמה לבני 16–17' : 'פתיחת ההרשמה לבני 16–17'}</button>
    </form>
  )
}

function Stats({ stats, act }) {
  if (!stats) return <p className="empty" aria-busy="true">טוען…</p>
  const s = stats
  const fun = [['שיחות', s.conversations], ['הצעות מחיר', s.offers], ['עסקאות', s.deals], ['אישור קבלה', s.deals_done], ['ביקורות', s.reviews]]
  const max = Math.max(1, ...fun.map(f => f[1]))
  const C = ({ v, l, hot }) => <div className={`stat${hot && v ? ' hot' : ''}`}><b>{v}</b><span>{l}</span></div>
  return <>
    <div className="ph"><div><h2>מספרים</h2><p>מספרים בסיסיים בינתיים. את המדדים הקבועים נקבע יחד ונוסיף כאן.</p></div></div>
    <MinorsSwitch act={act} />
    <div className="stats">
      <C v={s.talents} l="כישרונות (בלי מנהלים)" /><C v={s.scouts} l="סקאוטים (בלי מנהלים)" /><C v={s.admins} l="מנהלים" /><C v={s.signups_7d} l="נרשמו ב־7 הימים האחרונים" />
      <C v={s.waiting_entry ?? 0} l="סקאוטים שממתינים לכניסה" hot /><C v={s.pending} l="כישרונות שממתינים לאישור" hot /><C v={s.approved} l="כישרונות מאושרים" /><C v={s.in_discover} l="מופיעים בגילוי (מאושר + תמונה)" /><C v={s.open_reports} l="דיווחים פתוחים" hot />
      <C v={s.live_reels} l="רילס באוויר" /><C v={s.live_stories} l="סטוריז באוויר" /><C v={s.invites_left} l="שימושים שנשארו בקודי הזמנה" />
    </div>
    <h3>משפך עסקאות</h3>
    <div className="card funnel">{fun.map(([l, v]) => <div key={l} className="fr"><span>{l}</span><div className="bar"><i style={{ width: `${(v / max) * 100}%` }} /></div><b className="num">{v}</b></div>)}</div>
  </>
}

const KIND_HE = { invite: 'קודי הזמנה שגויים', login: 'כניסה', signup: 'הרשמה', reset: 'איפוס סיסמה' }
const DEL_HE = { queued: 'בתור', running: 'בתהליך', done: '✓ נמחק', failed: 'נכשל', blocked: 'חסום' }
const REASON_HE = { 'open deal': 'יש עסקה פתוחה', 'last admin': 'המנהל/ת האחרון/ה' }
const waitHe = s => s >= 3600 ? `${Math.ceil(s / 3600)} שע׳` : s > 0 ? `${Math.ceil(s / 60)} דק׳` : 'אין'
const askNote = q => { const n = prompt(q); if (n === null) return null; if (n.trim().length < 3) { alert('כתבו סיבה קצרה (3 תווים לפחות)'); return null } return n.trim() }

// Unusual blocks (many wrong tries) and account deletions. Every release and deletion is written to the log.
function Safety({ act, toast }) {
  const [blocks, setBlocks] = useState(null)
  const [dels, setDels] = useState(null)
  const [people, setPeople] = useState(null)
  const [q, setQ] = useState('')
  const load = useCallback(() => Promise.all([api.adminRateLimits().then(setBlocks), api.adminDeletions().then(setDels)]).catch(e => toast(e.message)), [toast])
  useEffect(() => { load() }, [load])
  const run = (fn, done) => act(fn, done).then(load)
  const find = async e => { e.preventDefault(); try { setPeople((await api.adminPeople(null)).filter(p => (p.display_name || '').includes(q.trim())).slice(0, 20)) } catch (x) { toast(x.message) } }
  return <>
    <div className="ph"><div><h2>חסימות לא שגרתיות</h2><p>חשבונות שניסו יותר מדי פעמים ביממה האחרונה (למשל קודי הזמנה שגויים). שחרור מאפס את הספירה, ונרשם ביומן עם הסיבה.</p></div></div>
    {!blocks ? <p className="empty" aria-busy="true">טוען…</p> : !blocks.length ? <p className="empty">אין חסימות כרגע.</p> : (
      <div className="tbl-wrap"><table className="cards">
        <thead><tr><th>מי</th><th>מה</th><th>ניסיונות ביממה</th><th>עוד חסום</th><th>אחרון</th><th></th></tr></thead>
        <tbody>{blocks.map(b => <tr key={b.kind + b.key}>
          <td className="lead">{b.display_name || 'לא מזוהה'}</td><td data-l="מה">{KIND_HE[b.kind] || b.kind}</td>
          <td data-l="ניסיונות ביממה" className="num">{b.tries_24h}</td><td data-l="עוד חסום">{waitHe(b.wait_seconds)}</td><td data-l="אחרון" className="num when">{when(b.last_at)}</td>
          <td><button className="btn ghost sm" onClick={() => { const n = askNote('למה לשחרר? (נרשם ביומן)'); if (n) run(() => api.adminRateRelease(b.kind, b.key, n), 'החסימה שוחררה') }}>שחרור</button></td>
        </tr>)}</tbody>
      </table></div>
    )}
    <div style={{ height: '1.5rem' }} />
    <div className="ph"><div><h2>מחיקות חשבון</h2><p>מחיקה מלאה: הפרופיל, התמונות והסרטונים, תאריך הלידה, ההרשמות והטוקנים נמחקים. הודעות, עסקאות וביקורות נשארות בלי שם. מחיקה שנכשלה אפשר להריץ שוב.</p></div></div>
    {!dels ? <p className="empty" aria-busy="true">טוען…</p> : !dels.length ? <p className="empty">עוד אין מחיקות.</p> : (
      <div className="tbl-wrap"><table className="cards">
        <thead><tr><th>מתי</th><th>מקור</th><th>מצב</th><th>סיבה</th><th>ניסיונות</th><th></th></tr></thead>
        <tbody>{dels.map(d => <tr key={d.id}>
          <td className="num when lead">{when(d.created_at)}</td><td data-l="מקור">{d.source === 'support' ? 'בקשת תמיכה' : 'מהאפליקציה'}</td>
          <td data-l="מצב">{DEL_HE[d.status] || d.status}</td><td data-l="סיבה" className={`muted${d.reason ? '' : ' m-empty'}`}>{REASON_HE[d.reason] || (d.reason ? 'תקלה זמנית' : '')}</td>
          <td data-l="ניסיונות" className="num">{d.tries}</td>
          <td>{['failed', 'blocked'].includes(d.status) && <button className="btn ghost sm" onClick={() => { const n = askNote('למה להריץ שוב? (נרשם ביומן)'); if (n) run(() => api.adminRetryDeletion(d.id, n), 'המחיקה הורצה שוב') }}>להריץ שוב</button>}</td>
        </tr>)}</tbody>
      </table></div>
    )}
    <div style={{ height: '1rem' }} />
    <div className="card" style={{ padding: '1rem' }}>
      <h3 style={{ margin: '0 0 .3rem' }}>מחיקה לבקשת תמיכה</h3>
      <p className="muted" style={{ marginTop: 0 }}>רק אחרי שווידאתם בשיחה שזה בעל/ת החשבון. החסימות זהות: עסקה פתוחה או המנהל/ת האחרון/ה. את החשבון שלכם מוחקים מהאפליקציה.</p>
      <form onSubmit={find} className="row" style={{ gap: '.5rem' }}>
        <input className="inp" value={q} onChange={e => setQ(e.target.value)} placeholder="שם המשתמש/ת" aria-label="חיפוש לפי שם" style={{ flex: 1, minWidth: 0 }} />
        <button className="btn ghost" disabled={q.trim().length < 2}>חיפוש</button>
      </form>
      {people && (!people.length ? <p className="empty">לא נמצא.</p> : <ul style={{ listStyle: 'none', padding: 0, margin: '.6rem 0 0', display: 'grid', gap: '.4rem' }}>
        {people.map(p => <li key={p.id} className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <span><b>{p.display_name}</b> <small className="muted">{ROLE_HE[p.role] || ''}{p.settlement ? ` · ${p.settlement}` : ''}</small></span>
          <button className="btn ghost sm" onClick={() => {
            if (!confirm(`למחוק לצמיתות את החשבון של ${p.display_name}? אי אפשר לשחזר.`)) return
            const n = askNote('איך אומת שזה בעל/ת החשבון? (נרשם ביומן)'); if (n) run(async () => { await api.adminDeleteForSupport(p.id, n); setPeople(null); setQ('') }, 'החשבון נמחק')
          }}>מחיקה</button>
        </li>)}
      </ul>)}
    </div>
  </>
}

function Log({ log, talents }) {
  const names = new Map((talents || []).map(t => [t.id, t.display_name]))
  return <>
    <div className="ph"><div><h2>יומן פעולות</h2><p>מי עשה מה בממשק הניהול. 200 הפעולות האחרונות.</p></div></div>
    {!log ? <p className="empty" aria-busy="true">טוען…</p> : !log.length ? <p className="empty">עוד אין פעולות.</p> : (
      <div className="tbl-wrap"><table className="cards log">
        <thead><tr><th>מתי</th><th>מי</th><th>מה</th><th>על מי / מה</th><th>הערה</th></tr></thead>
        <tbody>{log.map(a => <tr key={a.id}><td className="num when">{when(a.at)}</td><td className="lead m-only">{a.admin_name} · {ACTION[a.action] || a.action}</td><td className="d-only">{a.admin_name}</td><td className="d-only">{ACTION[a.action] || a.action}</td><td data-l="על מי / מה">{a.target_type === 'talent' ? names.get(a.target_id) || '—' : a.target_type === 'admin' ? '—' : a.action?.startsWith('reset_') || a.action?.startsWith('deletion_') || a.action === 'rate_released' ? 'משתמש/ת' : a.action === 'parent_ok' ? names.get(a.target_id) || 'משתמש/ת' : a.target_type === 'user' ? 'סקאוט' : TARGET[a.target_type] || a.target_type}</td><td data-l="הערה" className={`muted${a.note ? '' : ' m-empty'}`}>{a.note || ''}</td></tr>)}</tbody>
      </table></div>
    )}
  </>
}

function TalentDrawer({ id, t, onClose, act }) {
  const ref = useRef(null)
  const [items, setItems] = useState(null)
  const [posts, setPosts] = useState(null)
  const [note, setNote] = useState('')
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal() }, [])
  useEffect(() => { api.adminCatalog(id).then(setItems).catch(() => setItems([])); api.adminPosts(id).then(setPosts).catch(() => setPosts([])) }, [id])
  if (!t) return null
  const set = (status, label) => () => act(() => api.adminSetStatus(t.id, status, note.trim()), `${t.display_name}: ${label}`).then(() => setNote(''))
  const live = (posts || []).filter(p => new Date(p.expires_at) > Date.now())
  return (
    <dialog ref={ref} className="drawer" aria-labelledby="dw-t" onCancel={e => { e.preventDefault(); onClose() }} onClick={e => e.target === ref.current && onClose()}>
      <div className="dw">
        <header>
          <Av name={t.display_name} seed={t.id} />
          <div><b id="dw-t" style={{ fontSize: '1.1rem' }}>{t.display_name}</b><div className="row"><span className={`pill ${t.status}`}>{STATUS[t.status]}</span>{t.is_admin && <span className="pill">{t.is_demo ? '🎭 חשבון הצל' : '🛡️ מנהל/ת'}</span>}<AgeTags p={t} talent /></div></div>
          <button className="x" aria-label="סגירה" onClick={onClose}>✕</button>
        </header>
        <div className="body">
          {(t.media || []).length ? <div className="gal">{t.media.map(m => <div key={m.path} className="g"><Media m={m} /></div>)}</div> : <p className="warn">📷 אין תמונה. בלי תמונה הכישרון לא יופיע בגילוי.</p>}
          <div><b style={{ fontSize: '1.05rem' }}>{t.headline || 'עוד בלי תיאור'}</b>{t.bio && <p style={{ whiteSpace: 'pre-line', margin: '.3rem 0 0' }}>{t.bio}</p>}</div>
          <dl className="kv">
            <dt>קטגוריה</dt><dd>{t.category_id ? `${catEmoji(t.category_id)} ${catName(t.category_id)}` : '—'}</dd>
            <dt>יישוב</dt><dd>{t.settlement || '—'}</dd>
            <dt>נרשם/ה</dt><dd>{when(t.created_at)}</dd>
            {t.approved_at && <><dt>אושר/ה</dt><dd>{when(t.approved_at)}{t.approved_by_name ? ` · ע״י ${t.approved_by_name}` : ''}</dd></>}
          </dl>
          <div><b>קטלוג</b>{!items ? <p className="muted">טוען…</p> : !items.length ? <p className="muted" style={{ margin: '.2rem 0 0' }}>אין פריטים.</p> : (
            <div className="items" style={{ marginTop: '.4rem' }}>{items.map(i => <div key={i.id} className="it"><div className="th">{i.photos?.[0] && <img src={url(i.photos[0])} alt="" />}</div><div><b>{i.title}</b><div className="muted" style={{ fontSize: '.88rem' }}>₪{i.price_nis}{i.unit ? ` ${i.unit}` : ''}</div></div></div>)}</div>
          )}</div>
          <div><b>רילס וסטוריז באוויר</b>{!posts ? <p className="muted">טוען…</p> : !live.length ? <p className="muted" style={{ margin: '.2rem 0 0' }}>אין כרגע.</p> : (
            <div className="items" style={{ marginTop: '.4rem' }}>{live.map(p => <div key={p.id} className="it"><div className="th">{p.storage_path && <Media m={p} />}</div><div style={{ flex: 1 }}><b>{p.kind === 'reel' ? '🎬 רילס' : '⏱️ סטורי'}</b><div className="muted" style={{ fontSize: '.88rem' }}>{p.caption || 'בלי כיתוב'}</div></div>
              <button className="btn danger sm" onClick={() => confirm('להסיר?') && act(() => api.adminRemovePost(p.id, note.trim()), 'הפוסט הוסר').then(() => api.adminPosts(id).then(setPosts))}>הסרה</button></div>)}</div>
          )}</div>
        </div>
        <footer>
          <ParentOk t={t} act={act} />
          <label className="field">הערה ליומן (לא חובה)<input value={note} onChange={e => setNote(e.target.value)} placeholder="למשל: דיברתי איתה בטלפון" /></label>
          <div className="row">
            {t.status !== 'approved' && <button className="btn brand" disabled={blockApprove(t)} aria-describedby={blockApprove(t) ? `po-${t.id}` : undefined} onClick={set('approved', 'אושר/ה')}>אישור</button>}
            {t.status === 'pending' && <button className="btn ghost" onClick={() => confirm('לדחות?') && set('rejected', 'נדחה/תה')()}>דחייה</button>}
            {t.status === 'approved' && <button className="btn danger" onClick={() => confirm('להשהות? הכישרון ייעלם מהגילוי.') && set('suspended', 'הושהה/תה')()}>השהיה</button>}
            {(t.status === 'rejected' || t.status === 'suspended') && <button className="btn ghost" onClick={set('pending', 'הוחזר/ה להמתנה')}>החזרה להמתנה</button>}
          </div>
        </footer>
      </div>
    </dialog>
  )
}
