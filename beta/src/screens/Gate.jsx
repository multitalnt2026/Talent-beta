import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { api, toE164, DEMO, CATEGORIES } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'
import { Art, Svg, catEmoji } from '../lib/ui.jsx'
import { findPlace } from '../lib/places.js'
import { TERMS } from '../lib/terms.js'
import { MIN_AGE, ageFrom, ilToday } from '../lib/age.js'
import { captchaToken } from '../lib/captcha.js'
import { EMAIL_RECOVERY } from '../lib/config.js'

// Landing + sign-up.
// First: "I'm a scout" or "I'm a talent".
//   Scout:  phone → password (twice) → recovery e-mail + its code → terms → short profile (photo optional, first name,
//           birth date, settlement, 3+ interests) → waits for the beta team to approve entry (browsing like a guest meanwhile)
//   Talent: phone → password (twice) → recovery e-mail + its code → invite code (checked by the server only for a signed-in
//           account, with a limit on wrong tries) → employees (more than 2 = not a private person: stop)
//           → terms + declaration → name, photo, settlement, one sentence → enters right away; the talent waits for approval
//   An interrupted sign-up continues where it stopped (the account exists: no phone or password again).
// Log in: phone → password. An old 6-digit code still signs in once, then a new password is required.
// Accounts without a confirmed e-mail add one after signing in.
// Forgot password: a code to the recovery e-mail (never for admins), or the manual request below.
// Accounts made before codes existed (SMS) sign in once by SMS and then choose a password ('setpin').
// Forgot password (round 6, no SMS): ask → the beta team calls and approves in the admin site → only this phone
// (it keeps the request's secret token) chooses a new password, then signs in with it.
const KEY = 'talent-invite', KIND = 'talent-kind', RESET = 'talent-reset', RECOVER = 'talent-recovering'
// the recovery e-mail flows are on once the e-mail service is set up (VITE_EMAIL_RECOVERY=1), and always in the demo
export const EMAIL = DEMO || EMAIL_RECOVERY
export const recovering = () => { try { return sessionStorage.getItem(RECOVER) === '1' } catch { return false } }
const setRecovering = on => { try { on ? sessionStorage.setItem(RECOVER, '1') : sessionStorage.removeItem(RECOVER) } catch { /* ignore */ } }
const store = (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k) } catch { /* ignore */ } }
const recall = k => { try { return localStorage.getItem(k) || '' } catch { return '' } }
const savedReset = () => { try { return JSON.parse(recall(RESET)) || null } catch { return null } }
// a strong password: 8+ characters, letters and digits (the server checks the same)
export const strong = v => v.length >= 8 && v.length <= 72 && /\p{L}/u.test(v) && /\d/.test(v)
const noMail = s => EMAIL ? s : s.filter(x => x !== 'email' && x !== 'ecode')
const ORDER = {
  scout: noMail(['land', 'phone', 'pass', 'pass2', 'email', 'ecode', 'terms', 'sprofile']),
  talent: noMail(['land', 'phone', 'pass', 'pass2', 'email', 'ecode', 'code', 'emp', 'terms', 'tprofile']),
  login: ['land', 'phone', 'pass'],
  reset: ['land', 'rreq', 'rwait', 'pass', 'pass2'],
  remail: ['land', 'remail', 'rcode'],
  addmail: ['email', 'ecode'],
  sms: ['land', 'phone', 'otp']
}
const waitText = s => s >= 3600 ? 'בעוד שעה' : s >= 120 ? `בעוד ${Math.ceil(s / 60)} דקות` : 'בעוד דקה'

const FC = [['crafts', 'עבודות יד ויצירה'], ['lessons', 'שיעורים פרטיים'], ['sport', 'אימון בטבע'], ['activity', 'הפעלות לילדים']]

export default function Gate({ onPeek }) {
  const { me, refresh } = useAuth()
  const nav = useNavigate()
  const loc = useLocation()
  const half = !!me && !me.role // signed in, profile not finished
  const noPin = !!me?.role && (!me.pin_set || recovering()) // an old code, or a recovery code: choose a password now
  const needMail = EMAIL && !!me?.role && !me.email_ok // signed in, no confirmed recovery e-mail yet
  // where an interrupted sign-up continues (the account already exists)
  const resume = k => EMAIL && !me?.email_ok ? 'email' : k === 'scout' ? 'terms' : k === 'talent' ? 'code' : 'land'
  const [kind, setKind] = useState(() => recall(KIND) || null) // scout | talent
  const [reset, setReset] = useState(() => me ? null : savedReset()) // { id, token, phone } of a waiting request
  const [rst, setRst] = useState('') // its status
  const [mode, setMode] = useState(noPin ? 'setpin' : needMail ? 'addmail' : reset ? 'reset' : 'signup')
  const [step, setStep] = useState(() => noPin ? 'pass' : needMail ? 'email' : reset ? 'rwait' : half && recall(KIND) ? resume(recall(KIND)) : 'land')
  const [email, setEmail] = useState(me?.email_pending || '')
  const [ecode, setEcode] = useState('')
  const [code, setCode] = useState(recall(KEY))
  const [role, setRole] = useState(null) // what the code makes: talent | scout | admin
  const [emp, setEmp] = useState(null)
  const [phone, setPhone] = useState(() => (!me && savedReset()?.local) || '')
  const [otp, setOtp] = useState('')
  const [pin, setPin] = useState('')
  const [pin2, setPin2] = useState('')
  const [totp, setTotp] = useState('')
  const [factor, setFactor] = useState(null)
  const [totpFor, setTotpFor] = useState('pin') // why the authenticator code is asked: pin | signin | email
  const afterTotp = useRef(null) // what continues once the code is accepted
  const [agree, setAgree] = useState({ terms: false, age: false, marketing: false, declare: false })
  const [f, setF] = useState({ name: '', settlement: '', birth: '', interests: [], bio: '' })
  const [photo, setPhoto] = useState(null) // { file, url }
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const top = useRef(null)
  useEffect(() => { top.current?.scrollTo?.(0, 0); setErr('') }, [step])
  useEffect(() => () => photo && URL.revokeObjectURL(photo.url), [photo])

  const flow = mode === 'signup' ? ORDER[kind || 'scout'] : ORDER[mode] || []
  const prog = Math.round(100 * Math.max(1, flow.indexOf(step)) / Math.max(1, flow.length - 1))
  const talentCode = role === 'talent'

  const run = fn => async (e, ...a) => {
    e?.preventDefault?.(); setErr(''); setBusy(true)
    try { await fn(...a) } catch (x) { setErr(x.message || 'משהו השתבש. נסו שוב.') } finally { setBusy(false) }
  }
  const pick = k => () => {
    setKind(k); store(KIND, k); setMode('signup')
    if (half) return setStep(resume(k))
    setStep('phone')
  }
  const back = () => {
    if (noPin) return step === 'pass2' ? (setPin2(''), setStep('pass')) : step === 'totp' ? (setPin2(''), setStep('pass2')) : api.signOut().then(() => { setRecovering(false); setMode('signup'); setStep('land') })
    if (mode === 'addmail') return ['ecode', 'totp'].includes(step) ? setStep('email') : api.signOut().then(() => { setMode('signup'); setStep('land') })
    if (step === 'land') return onPeek()
    if (step === 'totp') return api.signOut().then(() => { setMode('login'); setPin(''); setStep('pass') }) // signed in half-way: start the sign-in again
    if (step === 'remail') { setMode('login'); return setStep('pass') }
    if (step === 'rcode') return setStep('remail')
    if (step === 'rreq') { setMode('login'); return setStep('phone') }
    if (step === 'rwait') { setMode('signup'); return setStep('land') }
    if (step === 'nope') return setStep('emp')
    if (step === 'pass2') { setPin2(''); return setStep('pass') }
    if (step === 'otp') return setStep('phone')
    const i = flow.indexOf(step)
    if (i <= 0) return setStep('land')
    let prev = flow[i - 1]
    if (prev === 'emp' && !talentCode) prev = 'code'
    if (['ecode', 'email'].includes(prev) && me?.email_ok) prev = 'land' // the e-mail is confirmed: nothing to redo
    if (['phone', 'pass', 'pass2'].includes(prev) && me) prev = 'land' // the account exists: don't ask for the password again
    setStep(prev)
  }

  const submitCode = run(async () => {
    // forgiving: Hebrew keyboard letters, spaces, a missing "TL-", the letter O for zero
    const typed = code.trim().toUpperCase()
    const core = typed.replace(/[^0-9A-Z]/g, '').replace(/^TL/, '').replace(/O/g, '0')
    // the usual form first (TL- and 6 characters), so a typo costs one try, not two
    let c = /^[0-9A-F]{6}$/.test(core) ? 'TL-' + core : typed, r = await api.checkInvite(c)
    if (!r?.ok && !r?.wait && c !== typed) { c = typed; r = await api.checkInvite(c) }
    if (r?.wait) throw new Error(`יותר מדי קודים שגויים. אפשר לנסות שוב ${waitText(r.wait)}, או לבקש מהצוות קוד חדש.`)
    if (!r?.ok) throw new Error('הקוד לא תקף או שכבר נוצל. בדקו שהוא מוקלד בדיוק כמו שקיבלתם (למשל TL-1A2B3C), או בקשו קוד חדש.')
    setCode(c); store(KEY, c); setRole(r.role)
    if (r.role === 'talent') return setStep('emp')
    setStep('terms')
  })
  const submitEmp = n => () => { setEmp(n); if (n > 2) return setStep('nope'); setStep('terms') }
  const submitPhone = run(async () => {
    const e164 = toE164(phone)
    if (!e164) throw new Error('מספר נייד ישראלי, למשל 050-1234567')
    if (mode === 'sms') { await api.sendOtp(e164, await captchaToken()); setOtp(''); return setStep('otp') }
    setPin(''); setPin2(''); setStep('pass')
  })
  // accounts with an authenticator app (admins): Supabase changes the password or the e-mail only after its code (aal2)
  const askTotp = async (why, next) => {
    const st = await api.mfaStatus()
    if (!st.factor || st.level === 'aal2') return false
    afterTotp.current = next; setTotpFor(why); setFactor(st.factor.id); setTotp(''); setStep('totp')
    return true
  }
  // after signing in: the authenticator code if the account has one, a new password if needed, then the recovery e-mail, then home; or finish an unfinished profile
  const afterSignIn = async (weak = false) => {
    if (weak) await api.needNewPassword() // an old 6-digit code or the SMS way: a new password now (kept on the account, so closing the app doesn't skip it)
    if (await askTotp('signin', () => afterSignIn(false))) return
    const m = await api.me()
    if (m?.role && !m.pin_set) { await refresh(); setPin(''); setPin2(''); setMode('setpin'); setStep('pass') } // an old code: choose a password now
    else if (m?.role && EMAIL && !m.email_ok) { await refresh(); setEmail(m.email_pending || ''); setMode('addmail'); setStep('email') }
    else if (m?.role) { await refresh(); nav('/') }
    else {
      await refresh(); setMode('signup')
      const k = kind || recall(KIND)
      setStep(EMAIL && !m?.email_ok ? 'email' : k === 'talent' ? (code ? 'terms' : 'code') : k === 'scout' ? 'terms' : 'land')
    }
  }
  // after a new password (old code or recovery): every other device is signed out
  const afterNewPin = async () => {
    await api.signOut('others').catch(() => {})
    setRecovering(false); await refresh()
    const m = await api.me()
    if (EMAIL && !m?.email_ok) { setEmail(m?.email_pending || ''); setMode('addmail'); return setStep('email') }
    nav('/')
  }
  // the SMS way is for accounts from before passwords: always choose a password now.
  // The flag keeps this screen open: signing in alone would otherwise send an account that looks complete straight home.
  const submitOtp = run(async (val = otp) => {
    setRecovering(true)
    try { await api.verifyOtp(toE164(phone), val.trim()) } catch (x) { setRecovering(false); throw x }
    await afterSignIn(true)
  })
  const submitLogin = run(async () => {
    const weak = !strong(pin)
    if (weak) setRecovering(true) // keeps this screen open until the new password is saved (see submitOtp)
    try { await api.signInPhone(toE164(phone), pin, await captchaToken()) } catch (x) { setRecovering(false); setPin(''); throw x }
    await afterSignIn(weak)
  })
  // sign-up / new password: first choose, then type again
  const choosePin = run(async () => {
    if (!strong(pin)) throw new Error('סיסמה חזקה: לפחות 8 תווים, עם אותיות וגם ספרות.')
    if (phone && pin.replace(/\D/g, '').includes(phone.replace(/\D/g, '').slice(-7))) throw new Error('בלי מספר הטלפון בתוך הסיסמה')
    setPin2(''); setStep('pass2')
  })
  const confirmPin = run(async () => {
    if (pin2 !== pin) { setPin2(''); throw new Error('הסיסמאות לא זהות. הקלידו שוב את הסיסמה שבחרתם.') }
    if (mode === 'reset') {
      await api.completeReset(reset.id, reset.token, pin) // the server ends every session of the account
      store(RESET, null); setReset(null)
      await api.signInPhone(reset.phone, pin, await captchaToken())
      await afterSignIn(); return
    }
    if (noPin) {
      // accounts with an authenticator app (admins): Supabase asks for its code before a new password can be saved
      if (await askTotp('pin', null)) return
      await api.setPin(pin); await afterNewPin(); return
    }
    await api.signUpPhone(toE164(phone), pin, await captchaToken())
    await refresh(); setStep(EMAIL ? 'email' : kind === 'talent' ? 'code' : 'terms')
  })
  // the recovery e-mail: a 6-digit code confirms it is yours
  const submitEmail = run(async () => {
    const v = email.trim()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)) throw new Error('בדקו את כתובת המייל, למשל name@gmail.com')
    const send = async () => { await api.addEmail(v); setEcode(''); setStep('ecode') }
    if (await askTotp('email', send)) return
    await send()
  })
  const submitEcode = run(async (val = ecode) => {
    try { await api.verifyEmail(email, val.trim()) } catch (x) { setEcode(''); throw x }
    await refresh()
    if (mode === 'addmail') return nav('/')
    setStep(kind === 'talent' || recall(KIND) === 'talent' ? 'code' : 'terms')
  })
  // forgot password by e-mail: the same answer whether or not the address is registered
  const askRecovery = run(async () => {
    const v = email.trim()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)) throw new Error('בדקו את כתובת המייל, למשל name@gmail.com')
    await api.forgotEmail(v, await captchaToken()); setEcode(''); setStep('rcode')
  })
  const submitRecovery = run(async (val = ecode) => {
    setRecovering(true) // keeps this screen open once the code signs in, until a new password is saved
    try { await api.verifyRecovery(email, val.trim()) } catch (x) { setRecovering(false); setEcode(''); throw x }
    await api.needNewPassword() // if this tab closes now, the next sign-in still asks for a new password
    await refresh(); setPin(''); setPin2(''); setMode('setpin'); setStep('pass')
  })
  // forgot password
  const askReset = run(async () => {
    const e164 = toE164(phone)
    if (!e164) throw new Error('מספר נייד ישראלי, למשל 050-1234567')
    const r = { ...(await api.requestReset(e164)), phone: e164, local: phone }
    store(RESET, JSON.stringify(r)); setReset(r); setRst('pending'); setStep('rwait')
  })
  const checkReset = run(async () => {
    const st = await api.resetStatus(reset.id, reset.token); setRst(st)
    if (st === 'approved') { setPin(''); setPin2(''); setStep('pass') }
  })
  const dropReset = () => { store(RESET, null); setReset(null); setRst(''); setStep('rreq') }
  useEffect(() => { if (step === 'rwait' && reset) checkReset() }, [step]) // eslint-disable-line react-hooks/exhaustive-deps
  const submitTotp = run(async (val = totp) => {
    try { await api.mfaVerify(factor, val) } catch (x) { setTotp(''); throw x }
    const next = afterTotp.current; afterTotp.current = null
    if (next) return next()
    await api.setPin(pin); await afterNewPin()
  })
  const toggleInterest = id => setF(x => ({ ...x, interests: x.interests.includes(id) ? x.interests.filter(i => i !== id) : [...x.interests, id] }))
  const choosePhoto = e => {
    const file = e.target.files?.[0]; e.target.value = ''
    if (!file) return
    if (!file.type.startsWith('image/')) return setErr('רק תמונה')
    // the photo is redrawn before upload (no hidden location data); one that can't be read is refused now, not later
    createImageBitmap(file).then(bmp => { bmp.close?.(); setErr(''); setPhoto({ file, url: URL.createObjectURL(file) }) })
      .catch(() => setErr('לא הצלחנו לעבד את התמונה. נסו תמונה אחרת (JPG או PNG).'))
  }
  // the server checks the same (16+, Israel's date); this only saves a round trip
  const checkBirth = () => {
    if (!f.birth) throw new Error('מה תאריך הלידה שלכם?')
    const a = ageFrom(f.birth)
    if (a === null || a > 120) throw new Error('בדקו את תאריך הלידה')
    if (a < MIN_AGE) throw new Error('טאלנט פתוחה מגיל 16')
    return a
  }
  const checkPlace = () => {
    if (!f.settlement.trim()) throw new Error('באיזה יישוב אתם גרים?')
    if (!findPlace(f.settlement)) throw new Error('בחרו את היישוב מהרשימה שנפתחת כשמקלידים')
  }
  const submitScout = run(async () => {
    if (f.name.trim().length < 2) throw new Error('מה השם הפרטי שלכם?')
    checkBirth()
    checkPlace()
    if (f.interests.length < 3) throw new Error('בחרו לפחות 3 תחומי עניין')
    await api.registerScout({ ...f, name: f.name.trim(), marketing: agree.marketing })
    const m = await api.me()
    if (photo && m?.id) await api.setAvatar(m.id, photo.file).catch(() => {})
    store(KIND, null)
    await refresh(); nav('/')
  })
  const submitTalent = run(async () => {
    const a = checkBirth()
    if (role === 'admin' && a < 18) throw new Error('מנהלים בטאלנט צריכים להיות בני 18 ומעלה')
    if (f.name.trim().split(/\s+/).length < 2 && talentCode) throw new Error('שם מלא: שם פרטי ושם משפחה')
    if (f.name.trim().length < 2) throw new Error('איך קוראים לכם?')
    checkPlace()
    if (talentCode && !photo) throw new Error('הוסיפו תמונה שלכם. סקאוטים אוהבים לראות עם מי הם מדברים.')
    if (talentCode && f.bio.trim().length < 5) throw new Error('משפט אחד עליכם')
    const r = await api.registerTalent(code || recall(KEY), { ...f, name: f.name.trim(), bio: f.bio.trim(), marketing: agree.marketing, employees: emp ?? 0, declared: agree.declare })
    const m = await api.me()
    if (photo && m?.id) await api.setAvatar(m.id, photo.file).catch(() => {}) // the account exists now; a photo can be added later
    store(KIND, null)
    await refresh()
    nav(r === 'talent' ? '/me' : '/', r === 'talent' ? { state: { edit: Date.now() } } : undefined)
  })

  const Top = ({ prog: show = true }) => (
    <div className="gtop">
      <button className="icon-btn gback" aria-label="חזרה" onClick={back}><Svg name="back" /></button>
      {show && <div className="prog"><i style={{ width: prog + '%' }} /></div>}
    </div>
  )
  const Err = () => <p className="err" role="alert">{err}</p>
  const PhotoPick = ({ required }) => (
    <div className="field avpick">
      <span>{required ? 'תמונה שלכם' : 'תמונת פרופיל (לא חובה)'}</span>
      <label className="avp">
        {photo ? <img src={photo.url} alt="התמונה שבחרתם" /> : <span className="ph" aria-hidden="true"><Svg name="user" /></span>}
        <span className="btn soft mini">{photo ? 'החלפה' : 'בחירת תמונה'}</span>
        <input type="file" accept="image/*" onChange={choosePhoto} className="sr" />
      </label>
    </div>
  )
  const isNewPass = mode !== 'login'

  return (
    <div className="gate" id="gate" ref={top}>
      {step === 'land' && (
        <section className="gs on" id="g-land" aria-label="ברוכים הבאים" style={{ padding: 0 }}>
          <div className="lhero" aria-hidden="true">
            {FC.map(([c, t], i) => <div key={c} className={`fc fc${i + 1}`}><Art cat={c} /><b>{t}</b><small>מהקהילה שלכם</small></div>)}
            <span className="chipf c1">🏡 קרוב לבית</span><span className="chipf c2">✓ ביקורת מאומתת</span>
          </div>
          <div className="lbody">
            <p className="logo">Talent<i /></p>
            <h1>כישרונות אמיתיים.<br />קרוב אליכם.</h1>
            <p className="lede">שיעורים, פעילויות, עבודות יד ויצירה מאנשים מוכשרים. גוללים, מתאהבים, וסוגרים בצ׳אט.</p>
            <div className="kinds" role="group" aria-label="איך נרשמים?">
              <button className="kind" id="l-scout" onClick={pick('scout')}><span aria-hidden="true">🔎</span><b>אני סקאוט</b><small>מחפשים כישרונות קרוב לבית</small></button>
              <button className="kind" id="l-talent" onClick={pick('talent')}><span aria-hidden="true">✨</span><b>אני כישרון</b><small>מציעים שירות או יצירה (קוד הזמנה מבקשים אחרי הסיסמה)</small></button>
            </div>
            <div className="gfoot" style={{ paddingTop: '.4rem' }}>
              {!half && <button className="btn ghost big" id="l-login" onClick={() => { setMode('login'); setPhone(''); setPin(''); setStep('phone') }}>כבר יש לי חשבון</button>}
              {half && <button className="btn ghost big" onClick={() => api.signOut()}>התנתקות</button>}
              {!half && reset && <button className="linkb" id="l-reset" style={{ minHeight: 44 }} onClick={() => { setMode('reset'); setStep('rwait') }}>בקשת איפוס הסיסמה שלכם ›</button>}
              <button className="linkb" id="l-guest" style={{ minHeight: 44 }} onClick={onPeek}>להציץ בלי הרשמה ›</button>
            </div>
          </div>
        </section>
      )}

      {step === 'code' && (
        <section className="gs on" id="g-code" aria-labelledby="gc-h">
          <Top />
          <h1 id="gc-h">קוד ההזמנה שלכם</h1>
          <p className="lede">כישרונות מצטרפים לבטא עם קוד הזמנה מהצוות. החשבון שלכם כבר נוצר: עם הקוד ממשיכים, והכישרון מופיע בגילוי אחרי אישור.</p>
          <form onSubmit={submitCode} noValidate style={{ display: 'contents' }}>
            <label className="field"><span>קוד הזמנה</span>
              <input value={code} onChange={e => setCode(e.target.value)} autoCapitalize="characters" autoComplete="off" autoCorrect="off" spellCheck={false} dir="ltr" placeholder="TL-1A2B3C" style={{ letterSpacing: '.08em', textAlign: 'center', fontWeight: 700 }} />
            </label>
            <Err />
            {DEMO && <p className="note">בדמו: TALENT (כישרון) · ADMIN · DEMO (סקאוט עם קוד)</p>}
            <div className="gfoot"><button className="btn big" disabled={busy || !code.trim()}>המשך</button></div>
          </form>
          <p className="note" style={{ textAlign: 'center' }}>אין לכם קוד? <button className="linkb" onClick={pick('scout')}>המשיכו כסקאוט</button>, ובקשו קוד מהצוות.</p>
        </section>
      )}

      {step === 'emp' && (
        <section className="gs on" id="g-emp" aria-labelledby="ge-h">
          <Top />
          <h1 id="ge-h">כמה עובדים יש לכם?</h1>
          <p className="lede">טאלנט מיועדת לאנשים פרטיים עם כישרון, לא לעסקים. לא כולל אתכם.</p>
          <div className="opts" role="group" aria-labelledby="ge-h">
            <button className="opt" onClick={submitEmp(0)}><b>אין, רק אני</b></button>
            <button className="opt" onClick={submitEmp(1)}><b>עובד/ת אחד/ת</b></button>
            <button className="opt" onClick={submitEmp(2)}><b>שני עובדים</b></button>
            <button className="opt" onClick={submitEmp(3)}><b>3 ומעלה</b></button>
          </div>
        </section>
      )}

      {step === 'nope' && (
        <section className="gs on" id="g-nope" aria-labelledby="gn-h">
          <Top prog={false} />
          <h1 id="gn-h">טאלנט מיועדת לאנשים פרטיים</h1>
          <p className="lede">עסק עם יותר משני עובדים לא יכול להציע שירותים בבטא. אפשר עדיין להצטרף כסקאוט ולגלות כישרונות.</p>
          <div className="gfoot">
            <button className="btn big" onClick={pick('scout')}>הצטרפות כסקאוט</button>
            <button className="btn ghost big" onClick={() => setStep('emp')}>טעיתי, חזרה</button>
          </div>
        </section>
      )}

      {step === 'phone' && (
        <section className="gs on" id="g-phone" aria-labelledby="gp-h">
          <Top prog={mode === 'signup'} />
          <h1 id="gp-h">{mode === 'signup' ? 'מה מספר הטלפון שלכם?' : 'טוב לראות אתכם שוב'}</h1>
          <p className="lede">{mode === 'login' ? 'המספר שנרשמתם איתו. אחר כך הסיסמה.' : mode === 'sms' ? 'נשלח קוד ב־SMS. אחרי הכניסה תבחרו סיסמה.' : 'מיד תבחרו סיסמה: הטלפון והסיסמה הם פרטי הכניסה שלכם. הטלפון לא מוצג לאף אחד.'}</p>
          <form onSubmit={submitPhone} noValidate style={{ display: 'contents' }}>
            <div className="field"><span>טלפון נייד</span>
              <div className="phone"><span className="cc">🇮🇱 ‎+972</span>
                <input id="gp-n" type="tel" inputMode="tel" autoComplete="tel-national" placeholder="050-123-4567" aria-label="מספר טלפון" value={phone} onChange={e => setPhone(e.target.value)} />
              </div>
            </div>
            <Err />
            <div className="gfoot"><button className="btn big" disabled={busy || !phone.trim()}>{mode === 'sms' ? 'שלחו לי קוד' : 'המשך'}</button></div>
          </form>
          {mode === 'login' && <p className="note" style={{ textAlign: 'center' }}>נרשמתם לפני שהיה קוד קבוע? <button className="linkb" onClick={() => setMode('sms')}>כניסה עם SMS</button></p>}
        </section>
      )}

      {step === 'rreq' && (
        <section className="gs on" id="g-rreq" aria-labelledby="grr-h">
          <Top prog={false} />
          <h1 id="grr-h">שכחתם את הסיסמה?</h1>
          <p className="lede">שלחו בקשה לצוות הבטא. נתקשר אליכם למספר הזה כדי לוודא שזה אתם, ואחרי האישור תקבעו סיסמה חדשה, רק מהטלפון הזה.</p>
          <form onSubmit={askReset} noValidate style={{ display: 'contents' }}>
            <div className="field"><span>טלפון נייד</span>
              <div className="phone"><span className="cc">🇮🇱 ‎+972</span>
                <input id="grr-n" type="tel" inputMode="tel" autoComplete="tel-national" placeholder="050-123-4567" aria-label="מספר טלפון" value={phone} onChange={e => setPhone(e.target.value)} />
              </div>
            </div>
            <Err />
            <div className="gfoot"><button className="btn big" disabled={busy || !phone.trim()}>שליחת בקשה</button></div>
          </form>
        </section>
      )}

      {step === 'rwait' && reset && (
        <section className="gs on" id="g-rwait" aria-labelledby="grw-h">
          <Top prog={false} />
          {['rejected', 'expired', 'unknown', 'used'].includes(rst) ? <>
            <h1 id="grw-h">{rst === 'rejected' ? 'הבקשה לא אושרה' : rst === 'used' ? 'הסיסמה כבר הוחלפה' : 'פג תוקף הבקשה'}</h1>
            <p className="lede">{rst === 'rejected' ? 'צוות הבטא לא אישר את האיפוס. אם זו טעות, אפשר לשלוח בקשה חדשה או לפנות לצוות.'
              : rst === 'used' ? 'כבר קבעתם סיסמה חדשה עם הבקשה הזאת. היכנסו איתה.' : 'אישור נשמר 24 שעות, ובקשה ממתינה 7 ימים. אפשר לשלוח בקשה חדשה.'}</p>
            <Err />
            <div className="gfoot">
              {rst === 'used' ? <button className="btn big" onClick={() => { store(RESET, null); setReset(null); setMode('login'); setPin(''); setStep('pass') }}>לכניסה</button>
                : <button className="btn big" onClick={dropReset}>בקשה חדשה</button>}
            </div>
          </> : <>
            <h1 id="grw-h">הבקשה נשלחה</h1>
            <p className="lede">צוות הבטא יתקשר אליכם ל־<span dir="ltr" style={{ whiteSpace: 'nowrap' }}>{reset.local || reset.phone}</span> כדי לוודא שזה אתם. אחרי האישור, חזרו למסך הזה מהטלפון הזה ובחרו סיסמה חדשה.</p>
            <p className="note">אם המספר לא רשום בטאלנט, לא תתקבל שיחה.</p>
            <Err />
            {DEMO && <button className="linkb" id="grw-demo" onClick={run(async () => { await api.demoApproveReset(reset.id); await checkReset() })}>בדמו: לאשר את הבקשה</button>}
            <div className="gfoot">
              <button className="btn big" id="grw-check" disabled={busy} onClick={checkReset}>בדיקה אם אושר</button>
              <button className="btn ghost big" onClick={() => { store(RESET, null); setReset(null); setMode('login'); setStep('phone') }}>ביטול הבקשה</button>
            </div>
          </>}
        </section>
      )}

      {step === 'email' && (
        <section className="gs on" id="g-email" aria-labelledby="gem-h">
          <Top prog={mode === 'signup'} />
          <h1 id="gem-h">מייל לשחזור הסיסמה</h1>
          <p className="lede">אם תשכחו את הסיסמה, נשלח לכאן קוד חד־פעמי. המייל לא מוצג לאף אחד, ולא נשלח אליו פרסום.</p>
          <form onSubmit={submitEmail} noValidate style={{ display: 'contents' }}>
            <label className="field"><span>כתובת מייל</span>
              <input id="gem-n" type="email" inputMode="email" dir="ltr" autoComplete="email" autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder="name@gmail.com" value={email} onChange={e => setEmail(e.target.value)} />
            </label>
            <Err />
            <div className="gfoot"><button className="btn big" disabled={busy || !email.trim()}>שליחת קוד</button></div>
          </form>
          {mode === 'addmail' && <p className="note">החל מעכשיו כל חשבון צריך מייל לשחזור. זה לוקח דקה.</p>}
        </section>
      )}

      {step === 'ecode' && (
        <section className="gs on" id="g-ecode" aria-labelledby="gec-h">
          <Top prog={mode === 'signup'} />
          <h1 id="gec-h">הקוד שקיבלתם במייל</h1>
          <p className="lede">שלחנו קוד בן 6 ספרות ל־<span dir="ltr" style={{ overflowWrap: 'anywhere' }}>{email.trim()}</span>. הקוד תקף ל־10 דקות.</p>
          <Otp value={ecode} onChange={setEcode} onDone={v => submitEcode(null, v)} disabled={busy} label="הקוד מהמייל" />
          <p className="err" role="alert" style={{ textAlign: 'center' }}>{err}</p>
          <div className="demo"><span>לא הגיע? בדקו גם בספאם.</span><button className="linkb" onClick={() => setStep('email')}>לשנות מייל או לשלוח שוב</button></div>
          {DEMO && <p className="note">בדמו הקוד הוא 123456.</p>}
          <div className="gfoot"><button className="btn big" disabled={busy || ecode.length < 6} onClick={() => submitEcode(null, ecode)}>אישור</button></div>
        </section>
      )}

      {step === 'remail' && (
        <section className="gs on" id="g-remail" aria-labelledby="grm-h">
          <Top prog={false} />
          <h1 id="grm-h">שכחתם את הסיסמה?</h1>
          <p className="lede">הקלידו את המייל ששמרתם לשחזור. אם הוא רשום אצלנו, יגיע אליו קוד חד־פעמי, תקף ל־10 דקות.</p>
          <form onSubmit={askRecovery} noValidate style={{ display: 'contents' }}>
            <label className="field"><span>כתובת מייל</span>
              <input id="grm-n" type="email" inputMode="email" dir="ltr" autoComplete="email" autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder="name@gmail.com" value={email} onChange={e => setEmail(e.target.value)} />
            </label>
            <Err />
            <div className="gfoot"><button className="btn big" disabled={busy || !email.trim()}>שליחת קוד</button></div>
          </form>
          <p className="note" style={{ textAlign: 'center' }}>אין לכם גישה למייל, או שאתם מנהלים? <button className="linkb" onClick={() => { setMode('reset'); setStep(reset ? 'rwait' : 'rreq') }}>בקשה מצוות הבטא</button></p>
        </section>
      )}

      {step === 'rcode' && (
        <section className="gs on" id="g-rcode" aria-labelledby="grc-h">
          <Top prog={false} />
          <h1 id="grc-h">הקוד מהמייל</h1>
          <p className="lede">אם המייל <span dir="ltr" style={{ overflowWrap: 'anywhere' }}>{email.trim()}</span> רשום בטאלנט, שלחנו אליו קוד בן 6 ספרות. הקוד תקף ל־10 דקות ולשימוש אחד.</p>
          <Otp value={ecode} onChange={setEcode} onDone={v => submitRecovery(null, v)} disabled={busy} label="הקוד מהמייל" />
          <p className="err" role="alert" style={{ textAlign: 'center' }}>{err}</p>
          <div className="demo"><span>לא הגיע? בדקו גם בספאם.</span><button className="linkb" onClick={() => setStep('remail')}>לשלוח שוב</button></div>
          {DEMO && <p className="note">בדמו הקוד הוא 123456.</p>}
          <div className="gfoot"><button className="btn big" disabled={busy || ecode.length < 6} onClick={() => submitRecovery(null, ecode)}>אישור</button></div>
        </section>
      )}

      {step === 'otp' && (
        <section className="gs on" id="g-otp" aria-labelledby="go-h">
          <Top prog={false} />
          <h1 id="go-h">הזינו את הקוד</h1>
          <p className="lede">שלחנו קוד בן 6 ספרות ל־<span dir="ltr">{phone}</span>.</p>
          <Otp value={otp} onChange={setOtp} onDone={v => submitOtp(null, v)} disabled={busy} />
          <p className="err" role="alert" style={{ textAlign: 'center' }}>{err}</p>
          <div className="demo"><span>לא הגיע?</span><button className="linkb" onClick={() => setStep('phone')}>לשנות מספר או לשלוח שוב</button></div>
          {DEMO && <p className="note">בדמו הקוד הוא 123456.</p>}
          <div className="gfoot"><button className="btn big" disabled={busy || otp.length < 6} onClick={() => submitOtp(null, otp)}>אישור</button></div>
        </section>
      )}

      {step === 'pass' && (
        <section className="gs on" id="g-pin" aria-labelledby="gpin-h">
          <Top prog={mode === 'signup'} />
          {!isNewPass ? <>
            <h1 id="gpin-h">הסיסמה שלכם</h1>
            <p className="lede">הסיסמה שבחרתם כשנרשמתם (או הקוד בן 6 הספרות, אם נרשמתם לפני שהיו סיסמאות: אחרי הכניסה תבחרו סיסמה חדשה), למספר <span dir="ltr" style={{ whiteSpace: 'nowrap' }}>{phone}</span>.</p>
            <form onSubmit={submitLogin} noValidate style={{ display: 'contents' }}>
              <Pass value={pin} onChange={setPin} label="סיסמה" auto="current-password" />
              <Err />
              <div className="demo"><span>שכחתם?</span><button type="button" className="linkb" id="g-forgot" onClick={() => { if (EMAIL && !reset) { setMode('remail'); setEcode(''); return setStep('remail') } setMode('reset'); setStep(reset ? 'rwait' : 'rreq') }}>שכחתי סיסמה</button></div>
              {DEMO && <p className="note">בדמו: נרשמים עם כל סיסמה חזקה, ונכנסים איתה.</p>}
              <div className="gfoot"><button className="btn big" disabled={busy || pin.length < 6}>כניסה</button></div>
            </form>
          </> : <>
            <h1 id="gpin-h">בחרו סיסמה</h1>
            <p className="lede">{mode === 'reset' ? 'הבקשה אושרה. בחרו סיסמה חדשה: אחרי השמירה תיכנסו מיד, וכל מכשיר אחר שמחובר לחשבון יתנתק.'
              : noPin ? 'בחרו סיסמה חדשה. אחרי השמירה, כל מכשיר אחר שמחובר לחשבון יתנתק.'
                : 'יחד עם מספר הטלפון, זו הכניסה שלכם לטאלנט.'}</p>
            <form onSubmit={choosePin} noValidate style={{ display: 'contents' }}>
              <Pass value={pin} onChange={setPin} label="סיסמה חדשה" auto="new-password" />
              <ul className="rules" aria-label="דרישות הסיסמה">
                <li className={pin.length >= 8 ? 'ok' : ''}>לפחות 8 תווים</li>
                <li className={/\p{L}/u.test(pin) ? 'ok' : ''}>אותיות</li>
                <li className={/\d/.test(pin) ? 'ok' : ''}>ספרות</li>
                {phone.replace(/\D/g, '').length >= 9 && <li className={pin && !pin.replace(/\D/g, '').includes(phone.replace(/\D/g, '').slice(-7)) ? 'ok' : ''}>בלי מספר הטלפון</li>}
              </ul>
              <Err />
              <div className="gfoot"><button className="btn big" disabled={busy || !strong(pin)}>המשך</button></div>
            </form>
          </>}
        </section>
      )}

      {step === 'pass2' && (
        <section className="gs on" id="g-pin2" aria-labelledby="gpin2-h">
          <Top prog={mode === 'signup'} />
          <h1 id="gpin2-h">הקלידו שוב את הסיסמה</h1>
          <p className="lede">רק כדי לוודא שאין טעות הקלדה.</p>
          <form onSubmit={confirmPin} noValidate style={{ display: 'contents' }}>
            <Pass value={pin2} onChange={setPin2} label="אותה סיסמה שוב" auto="new-password" />
            <Err />
            <div className="gfoot"><button className="btn big" disabled={busy || !pin2}>{noPin ? 'שמירת הסיסמה' : 'המשך'}</button></div>
          </form>
        </section>
      )}

      {step === 'totp' && (
        <section className="gs on" id="g-totp" aria-labelledby="gtotp-h">
          <Top prog={false} />
          <h1 id="gtotp-h">קוד מאפליקציית האימות</h1>
          <p className="lede">לחשבון שלכם מחוברת אפליקציית אימות (של אתר הניהול). {totpFor === 'pin' ? 'כדי לשמור את הסיסמה החדשה' : totpFor === 'email' ? 'כדי לשמור את מייל השחזור' : 'כדי להשלים את הכניסה'}, הקלידו את הקוד שמופיע בה עכשיו.</p>
          <Otp value={totp} onChange={setTotp} onDone={v => submitTotp(null, v)} disabled={busy} label="הקוד מאפליקציית האימות" />
          <p className="err" role="alert" style={{ textAlign: 'center' }}>{err}</p>
          <div className="gfoot"><button className="btn big" disabled={busy || totp.length < 6} onClick={() => submitTotp(null, totp)}>{totpFor === 'pin' ? 'שמירת הסיסמה' : 'המשך'}</button></div>
        </section>
      )}

      {step === 'terms' && (
        <section className="gs on" id="g-terms" aria-labelledby="gt-h">
          <Top />
          <h1 id="gt-h">תנאי הבטא</h1>
          <p className="lede">השורה התחתונה, בקצרה.</p>
          <div className="terms" tabIndex={0}>{TERMS.map(([h, p, l]) => <div key={h}><h3>{h}</h3><p>{p}{l && <> <a href={l.href} target="_blank" rel="noopener noreferrer">{l.label}</a></>}</p></div>)}</div>
          <label className="check"><input type="checkbox" checked={agree.terms} onChange={e => setAgree({ ...agree, terms: e.target.checked })} /><span>קראתי ואני מסכים/ה לתנאי הבטא</span></label>
          <label className="check"><input type="checkbox" checked={agree.age} onChange={e => setAgree({ ...agree, age: e.target.checked })} /><span>אני בן/בת 16 ומעלה</span></label>
          {kind === 'talent' && talentCode && <label className="check"><input type="checkbox" checked={agree.declare} onChange={e => setAgree({ ...agree, declare: e.target.checked })} /><span>אני מצהיר/ה שהפרטים שאמסור נכונים, שאני אדם פרטי (עד שני עובדים), ושאכבד כל הזמנה שאאשר</span></label>}
          <label className="check"><input type="checkbox" checked={agree.marketing} onChange={e => setAgree({ ...agree, marketing: e.target.checked })} /><span>אפשר לשלוח לי עדכונים על הבטא (לא חובה)</span></label>
          <div className="gfoot"><button className="btn big" disabled={!agree.terms || !agree.age || (kind === 'talent' && talentCode && !agree.declare)} onClick={() => setStep(kind === 'talent' ? 'tprofile' : 'sprofile')}>מאשר/ת וממשיכים</button></div>
        </section>
      )}

      {step === 'sprofile' && (
        <section className="gs on" id="g-sprof" aria-labelledby="gs-h">
          <Top />
          <h1 id="gs-h">קצת עליכם</h1>
          <p className="lede">כדי שנראה לכם כישרונות שמתאימים לכם.</p>
          <form onSubmit={submitScout} noValidate style={{ display: 'contents' }}>
            <PhotoPick />
            <div className="row2">
              <label className="field"><span>שם פרטי</span>
                <input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} autoComplete="given-name" placeholder="למשל: נועם" maxLength={40} />
              </label>
            </div>
            <Birth f={f} setF={setF} />
            <label className="field"><span>איפה אתם גרים?</span>
              <input value={f.settlement} onChange={e => setF({ ...f, settlement: e.target.value })} placeholder="למשל: נהלל" list="places" autoComplete="off" />
              <small>לפי יישוב בלבד, בלי כתובת.</small>
            </label>
            <div className="field"><span id="gi-h">מה מעניין אתכם? (לפחות 3)</span>
              <div className="ints" role="group" aria-labelledby="gi-h">
                {CATEGORIES.map(c => <button type="button" key={c.id} className="chip" aria-pressed={f.interests.includes(c.id)} onClick={() => toggleInterest(c.id)}>{catEmoji(c.id)} {c.name}</button>)}
              </div>
            </div>
            <Privacy />
            <Err />
            <div className="gfoot"><button className="btn big" disabled={busy}>שליחה לאישור</button></div>
          </form>
        </section>
      )}

      {step === 'tprofile' && (
        <section className="gs on" id="g-tprof" aria-labelledby="gtp-h">
          <Top />
          <h1 id="gtp-h">{talentCode ? 'מי אתם?' : 'הפרופיל שלכם'}</h1>
          <p className="lede">{talentCode ? 'עוד רגע מעלים את הכישרון. קודם, הפרטים שלכם.' : 'רק מה שכישרון צריך לדעת כשאתם פונים אליו.'}</p>
          <form onSubmit={submitTalent} noValidate style={{ display: 'contents' }}>
            <PhotoPick required={talentCode} />
            <label className="field"><span>{talentCode ? 'שם מלא' : 'שם'}</span>
              <input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} autoComplete="name" placeholder="למשל: נועה כהן" maxLength={40} />
            </label>
            <Birth f={f} setF={setF} talent={talentCode} />
            <label className="field"><span>איפה אתם גרים?</span>
              <input value={f.settlement} onChange={e => setF({ ...f, settlement: e.target.value })} placeholder="למשל: נהלל" list="places" autoComplete="off" />
              <small>מופיע לפי יישוב בלבד, בלי כתובת.</small>
            </label>
            {talentCode && <label className="field"><span>משפט אחד עליכם</span>
              <input value={f.bio} onChange={e => setF({ ...f, bio: e.target.value })} maxLength={120} placeholder="למשל: מורה לגיטרה כבר 10 שנים, אוהבת מתחילים" />
            </label>}
            <Err />
            <div className="gfoot"><button className="btn big" disabled={busy}>{talentCode ? 'המשך להעלאת הכישרון' : 'כניסה לטאלנט'}</button></div>
          </form>
        </section>
      )}
    </div>
  )
}

// Birth date at sign-up: why we ask, and the parent approval for talents aged 16–17
function Birth({ f, setF, talent }) {
  const a = ageFrom(f.birth)
  return (
    <label className="field"><span>תאריך לידה</span>
      <input type="date" value={f.birth} onChange={e => setF({ ...f, birth: e.target.value })} max={ilToday()} min="1900-01-01" autoComplete="bday" aria-describedby="birth-why" />
      <small id="birth-why">טאלנט פתוחה מגיל 16. תאריך הלידה נשמר באופן פרטי: רק אתם וצוות הבטא רואים אותו, ואי אפשר לשנות אותו אחרי ההרשמה.</small>
      {talent && a !== null && a >= MIN_AGE && a < 18 && <small className="minor-note" role="note">מתחת לגיל 18: לפני שהפרופיל יאושר, צוות הבטא יבקש אישור של הורה ויתעד אותו.</small>}
    </label>
  )
}

// 9ב: what a talent sees about a scout
export function Privacy() {
  return (
    <div className="box privacy" role="note">
      <h3>🔒 מה כישרונות רואים עליכם</h3>
      <p>רק כשאתם פונים לכישרון, והוא רואה רק:</p>
      <div className="seen-list"><span>✓ שם פרטי</span><span>✓ תמונה</span><span>✓ טווח גיל, רק מגיל 18 (לא הגיל המדויק)</span><span>✓ יישוב</span><span>✓ תחומי עניין</span><span className="off">טלפון</span><span className="off">כתובת</span></div>
    </div>
  )
}

// A password field with a show / hide button
function Pass({ value, onChange, label, auto }) {
  const [show, setShow] = useState(false)
  const ref = useRef(null)
  useEffect(() => { ref.current?.focus() }, [])
  return (
    <label className="field pass"><span>{label}</span>
      <span className="pw">
        <input ref={ref} type={show ? 'text' : 'password'} dir="ltr" value={value} onChange={e => onChange(e.target.value)} autoComplete={auto} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
        <button type="button" className="linkb" aria-pressed={show} onClick={() => setShow(!show)}>{show ? 'הסתרה' : 'הצגה'}</button>
      </span>
    </label>
  )
}

// Six boxes, like the prototype. Typing or pasting moves along by itself.
function Otp({ value, onChange, onDone, disabled, secret, label = 'קוד אימות בן 6 ספרות' }) {
  const refs = useRef([])
  useEffect(() => { refs.current[0]?.focus() }, [])
  useEffect(() => { if (!value) refs.current[0]?.focus() }, [value])
  const set = (i, raw) => {
    const digits = raw.replace(/\D/g, '')
    if (digits.length > 1) { // paste or SMS autofill
      const v = digits.slice(0, 6); onChange(v); refs.current[Math.min(v.length, 5)]?.focus()
      if (v.length === 6) onDone(v)
      return
    }
    const arr = Array.from({ length: 6 }, (_, k) => value[k] || '')
    arr[i] = digits
    const v = arr.join('')
    onChange(v)
    if (digits && i < 5) refs.current[i + 1]?.focus()
    if (digits && v.length === 6) onDone(v)
  }
  return (
    <div className="otp" role="group" aria-label={label}>
      {[0, 1, 2, 3, 4, 5].map(i => (
        <input key={i} ref={el => (refs.current[i] = el)} inputMode="numeric" type={secret ? 'password' : 'text'} autoComplete={secret ? 'off' : i === 0 ? 'one-time-code' : 'off'}
          aria-label={`ספרה ${i + 1}`} value={value[i] || ''} disabled={disabled}
          onChange={e => set(i, e.target.value.slice(-6))}
          onKeyDown={e => { if (e.key === 'Backspace' && !value[i] && i > 0) refs.current[i - 1]?.focus() }} />
      ))}
    </div>
  )
}
