import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { api, toE164, DEMO } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'
import { Art, Svg } from '../lib/ui.jsx'
import { findPlace } from '../lib/places.js'

// Landing + sign-up, in the prototype's gate screens.
// Sign-up:  invite code → phone → choose a 6-digit code (twice) → terms → details
// Log in:   phone → the 6-digit code (→ invite code → terms → details, if the profile was never finished)
// No SMS: the phone number and the code the user chose are the sign-in details from then on.
// Accounts made before this (SMS sign-in) sign in once by SMS and then choose a code ('setpin').
const KEY = 'talent-invite'
const remember = c => { try { localStorage.setItem(KEY, c) } catch { /* ignore */ } }
const recall = () => { try { return localStorage.getItem(KEY) || '' } catch { return '' } }
const PROG = { code: 15, phone: 30, pin: 45, pin2: 60, otp: 45, terms: 80, profile: 100 }
// Codes anyone would guess first
const weak = v => /^(\d)\1{5}$/.test(v) || '0123456789012'.includes(v) || '9876543210987'.includes(v) || /^(\d\d)\1\1$/.test(v) || /^(\d{3})\1$/.test(v)

const TERMS = [
  ['בטא סגורה', 'האפליקציה בשלב ניסיון. ייתכנו תקלות ושינויים, ונשמח לשמוע מכם על כל דבר.'],
  ['תשלום ישיר לכישרון', 'בבטא משלמים לכישרון ישירות, בקישור תשלום או בביט. טאלנט לא מעבירה ולא מחזיקה את הכסף. תשלום באפליקציה יגיע בהמשך.'],
  ['אישורים בצ׳אט', 'כל עסקה נסגרת בכרטיס הצעה בצ׳אט: שילמתי, קיבלתי את התשלום, אישור ביצוע ואישור קבלה.'],
  ['ביקורות אמיתיות', 'ביקורת אפשר לכתוב רק אחרי שהסקאוט אישר/ה שקיבל/ה את השירות.'],
  ['פרטיות', 'מספר הטלפון שנרשמתם איתו לא מוצג לאף אחד. כישרונות מופיעים לפי יישוב, בלי כתובת מדויקת.'],
  ['דיווחים', 'אפשר לדווח על כישרון או על שיחה. צוות הבטא בודק כל דיווח.'],
  ['מחיקת חשבון', 'אפשר למחוק את החשבון בכל רגע, מהפרופיל.']
]

const FC = [['crafts', 'עבודות יד ויצירה'], ['lessons', 'שיעורים פרטיים'], ['sport', 'אימון בטבע'], ['activity', 'הפעלות לילדים']]

export default function Gate({ onPeek }) {
  const { me, refresh } = useAuth()
  const nav = useNavigate()
  const loc = useLocation()
  const half = !!me && !me.role // signed in, profile not finished
  const noPin = !!me?.role && !me.pin_set // signed up before codes: choose one now
  const [mode, setMode] = useState(noPin ? 'setpin' : 'signup')
  const [step, setStep] = useState(noPin ? 'pin' : half ? (recall() ? 'terms' : 'code') : loc.pathname.startsWith('/join') ? 'code' : 'land')
  const [code, setCode] = useState(recall())
  const [role, setRole] = useState(null)
  const [phone, setPhone] = useState('')
  const [otp, setOtp] = useState('')
  const [pin, setPin] = useState('')
  const [pin2, setPin2] = useState('')
  const [totp, setTotp] = useState('')
  const [factor, setFactor] = useState(null)
  const [agree, setAgree] = useState({ terms: false, age: false, marketing: false })
  const [f, setF] = useState({ name: '', settlement: '' })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const top = useRef(null)
  useEffect(() => { top.current?.scrollTo?.(0, 0); setErr('') }, [step])

  const run = fn => async (e, ...a) => {
    e?.preventDefault?.(); setErr(''); setBusy(true)
    try { await fn(...a) } catch (x) { setErr(x.message || 'משהו השתבש. נסו שוב.') } finally { setBusy(false) }
  }
  const back = () => {
    const order = mode === 'login' ? ['land', 'phone', 'pin', 'code', 'terms', 'profile']
      : mode === 'sms' ? ['land', 'phone', 'otp'] : ['land', 'code', 'phone', 'pin', 'pin2', 'terms', 'profile']
    const i = order.indexOf(step)
    if (noPin) return step === 'pin2' ? (setPin2(''), setStep('pin')) : api.signOut().then(() => { setMode('signup'); setStep('land') })
    if (half && ['code', 'terms'].includes(step)) return api.signOut().then(() => setStep('land'))
    if (step === 'pin2') { setPin2(''); return setStep('pin') }
    if (step === 'otp') return setStep('phone')
    if (step === 'totp') { setPin2(''); return setStep('pin2') }
    if (step === 'land' || i <= 0) return onPeek()
    // Came here from a heart / message button: back means back to browsing
    if (step === order[1] && loc.pathname.startsWith('/join')) return onPeek()
    if (step === 'terms' || step === 'profile') return setStep(['pin', 'pin2'].includes(order[i - 1]) ? 'code' : order[i - 1])
    setStep(order[i - 1])
  }

  const submitCode = run(async () => {
    // forgiving: Hebrew keyboard letters, spaces, a missing "TL-", the letter O for zero
    const typed = code.trim().toUpperCase()
    const core = typed.replace(/[^0-9A-Z]/g, '').replace(/^TL/, '').replace(/O/g, '0')
    let c = typed, r = await api.checkInvite(typed)
    if (!r && /^[0-9A-F]{6}$/.test(core)) { c = 'TL-' + core; r = await api.checkInvite(c) }
    if (!r) throw new Error('הקוד לא תקף או שכבר נוצל. בדקו שהוא מוקלד בדיוק כמו שקיבלתם (למשל TL-1A2B3C), או בקשו קוד חדש.')
    setCode(c); remember(c); setRole(r)
    setStep(half ? 'terms' : 'phone')
  })
  const submitPhone = run(async () => {
    const e164 = toE164(phone)
    if (!e164) throw new Error('מספר נייד ישראלי, למשל 050-1234567')
    if (mode === 'sms') { await api.sendOtp(e164); setOtp(''); return setStep('otp') }
    setPin(''); setPin2(''); setStep('pin')
  })
  // after signing in: home, or finish the profile if it was never finished
  const afterSignIn = async () => {
    const m = await api.me()
    if (m?.role && !m.pin_set) { await refresh(); setPin(''); setPin2(''); setMode('setpin'); setStep('pin') } // signed in by SMS: choose a code now
    else if (m?.role) { await refresh(); nav('/') }
    else { await refresh(); setStep(code ? 'terms' : 'code') }
  }
  const submitOtp = run(async (val = otp) => { await api.verifyOtp(toE164(phone), val.trim()); await afterSignIn() })
  // log in: phone + code
  const submitLogin = run(async (val = pin) => {
    try { await api.signInPhone(toE164(phone), val) } catch (x) { setPin(''); throw x }
    await afterSignIn()
  })
  // sign-up / set a code: first choose, then type again
  const choosePin = run(async (val = pin) => {
    if (val.length !== 6) return
    if (weak(val)) { setPin(''); throw new Error('קוד קל מדי לניחוש. בחרו 6 ספרות אחרות, לא רצף ולא אותה ספרה.') }
    setPin2(''); setStep('pin2')
  })
  const confirmPin = run(async (val = pin2) => {
    if (val !== pin) { setPin2(''); throw new Error('הקודים לא זהים. הקלידו שוב את הקוד שבחרתם.') }
    if (noPin) {
      // accounts with an authenticator app (admins): Supabase asks for its code before a new code can be saved
      const st = await api.mfaStatus()
      if (st.factor && st.level !== 'aal2') { setFactor(st.factor.id); setTotp(''); return setStep('totp') }
      await api.setPin(pin); await refresh(); nav('/'); return
    }
    await api.signUpPhone(toE164(phone), pin)
    await refresh(); setStep('terms')
  })
  const submitTotp = run(async (val = totp) => {
    try { await api.mfaVerify(factor, val) } catch (x) { setTotp(''); throw x }
    await api.setPin(pin); await refresh(); nav('/')
  })
  const submitProfile = run(async () => {
    if (!f.name.trim()) throw new Error('איך קוראים לכם?')
    if (!f.settlement.trim()) throw new Error('באיזה יישוב אתם גרים?')
    if (!findPlace(f.settlement)) throw new Error('בחרו את היישוב מהרשימה שנפתחת כשמקלידים')
    const r = await api.redeem(code || recall(), { ...f, marketing: agree.marketing })
    await refresh()
    nav(r === 'talent' ? '/me' : '/', r === 'talent' ? { state: { edit: Date.now() } } : undefined)
  })

  const Top = ({ prog = true }) => (
    <div className="gtop">
      <button className="icon-btn gback" aria-label="חזרה" onClick={back}><Svg name="back" /></button>
      {prog && <div className="prog"><i style={{ width: PROG[step] + '%' }} /></div>}
    </div>
  )
  const Err = () => <p className="err" role="alert">{err}</p>
  const roleName = role === 'talent' ? 'ככישרון' : role === 'admin' ? 'כמנהל/ת' : role ? 'כסקאוט' : ''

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
            <div className="feat"><span>🎟️ בטא בהזמנה</span><span>✓ ביקורות מאומתות</span><span>💬 צ׳אט ישיר</span><span>📍 לפי יישוב</span></div>
            <div className="gfoot" style={{ paddingTop: 0 }}>
              <button className="btn big" id="l-start" onClick={() => { setMode('signup'); setStep('code') }}>בואו נתחיל</button>
              <button className="btn ghost big" id="l-login" onClick={() => { setMode('login'); setPhone(''); setStep('phone') }}>כבר יש לי חשבון</button>
              <button className="linkb" id="l-guest" style={{ minHeight: 44 }} onClick={onPeek}>להציץ בלי הרשמה ›</button>
            </div>
          </div>
        </section>
      )}

      {step === 'code' && (
        <section className="gs on" id="g-code" aria-labelledby="gc-h">
          <Top />
          <h1 id="gc-h">יש לכם קוד הזמנה?</h1>
          <p className="lede">הבטא סגורה. הקוד מגיע ממי שהזמין אתכם, והוא קובע אם נרשמים ככישרון או כסקאוט.</p>
          <form onSubmit={submitCode} noValidate style={{ display: 'contents' }}>
            <label className="field"><span>קוד הזמנה</span>
              <input value={code} onChange={e => setCode(e.target.value)} autoCapitalize="characters" autoComplete="off" autoCorrect="off" spellCheck={false} dir="ltr" placeholder="TL-1A2B3C" style={{ letterSpacing: '.08em', textAlign: 'center', fontWeight: 700 }} />
            </label>
            <Err />
            {DEMO && <p className="note">בדמו: DEMO (סקאוט) · TALENT (כישרון) · ADMIN</p>}
            <div className="gfoot"><button className="btn big" disabled={busy || !code.trim()}>המשך</button></div>
          </form>
        </section>
      )}

      {step === 'phone' && (
        <section className="gs on" id="g-phone" aria-labelledby="gp-h">
          <Top prog={mode === 'signup'} />
          <h1 id="gp-h">{mode === 'signup' ? 'מה מספר הטלפון שלכם?' : 'טוב לראות אתכם שוב'}</h1>
          <p className="lede">{mode === 'login' ? 'המספר שנרשמתם איתו. אחר כך הקוד בן 6 הספרות שבחרתם.' : mode === 'sms' ? 'נשלח קוד ב־SMS. אחרי הכניסה תבחרו קוד קבוע.' : `נרשמים ${roleName}. מיד תבחרו קוד בן 6 ספרות: הטלפון והקוד הם פרטי הכניסה שלכם. הטלפון לא מוצג לאף אחד.`}</p>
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

      {step === 'otp' && (
        <section className="gs on" id="g-otp" aria-labelledby="go-h">
          <Top prog={mode === 'signup'} />
          <h1 id="go-h">הזינו את הקוד</h1>
          <p className="lede">שלחנו קוד בן 6 ספרות ל־<span dir="ltr">{phone}</span>.</p>
          <Otp value={otp} onChange={setOtp} onDone={v => submitOtp(null, v)} disabled={busy} />
          <p className="err" role="alert" style={{ textAlign: 'center' }}>{err}</p>
          <div className="demo"><span>לא הגיע?</span><button className="linkb" onClick={() => setStep('phone')}>לשנות מספר או לשלוח שוב</button></div>
          {DEMO && <p className="note">בדמו הקוד הוא 123456.</p>}
          <div className="gfoot"><button className="btn big" disabled={busy || otp.length < 6} onClick={() => submitOtp(null, otp)}>אישור</button></div>
        </section>
      )}

      {step === 'pin' && (
        <section className="gs on" id="g-pin" aria-labelledby="gpin-h">
          <Top prog={mode === 'signup'} />
          {mode === 'login' ? <>
            <h1 id="gpin-h">הקוד שלכם</h1>
            <p className="lede">6 הספרות שבחרתם כשנרשמתם, למספר <span dir="ltr" style={{ whiteSpace: 'nowrap' }}>{phone}</span>.</p>
            <Otp secret value={pin} onChange={setPin} onDone={v => submitLogin(null, v)} disabled={busy} label="הקוד בן 6 הספרות" />
            <p className="err" role="alert" style={{ textAlign: 'center' }}>{err}</p>
            <div className="demo"><span>שכחתם את הקוד?</span><span>פנו לצוות הבטא, ונאפס לכם אותו.</span></div>
            {DEMO && <p className="note">בדמו: נרשמים עם כל קוד, ונכנסים עם הקוד שבחרתם.</p>}
            <div className="gfoot"><button className="btn big" disabled={busy || pin.length < 6} onClick={() => submitLogin(null, pin)}>כניסה</button></div>
          </> : <>
            <h1 id="gpin-h">{noPin ? 'בחרו קוד כניסה' : 'בחרו קוד בן 6 ספרות'}</h1>
            <p className="lede">{noPin ? 'מעכשיו נכנסים בלי SMS: מספר הטלפון וקוד בן 6 ספרות שתבחרו. ' : ''}זה הקוד שלכם לכניסה לטאלנט, יחד עם מספר הטלפון. בחרו משהו שתזכרו ושאחרים לא ינחשו.</p>
            <Otp secret value={pin} onChange={setPin} onDone={v => choosePin(null, v)} disabled={busy} label="קוד חדש בן 6 ספרות" />
            <p className="err" role="alert" style={{ textAlign: 'center' }}>{err}</p>
            <p className="note" style={{ textAlign: 'center' }}>לא רצף (123456) ולא אותה ספרה (111111).</p>
            <div className="gfoot"><button className="btn big" disabled={busy || pin.length < 6} onClick={() => choosePin(null, pin)}>המשך</button></div>
          </>}
        </section>
      )}

      {step === 'pin2' && (
        <section className="gs on" id="g-pin2" aria-labelledby="gpin2-h">
          <Top prog={mode === 'signup'} />
          <h1 id="gpin2-h">הקלידו שוב את הקוד</h1>
          <p className="lede">רק כדי לוודא שאין טעות הקלדה.</p>
          <Otp secret value={pin2} onChange={setPin2} onDone={v => confirmPin(null, v)} disabled={busy} label="אותו קוד שוב" />
          <p className="err" role="alert" style={{ textAlign: 'center' }}>{err}</p>
          <div className="gfoot"><button className="btn big" disabled={busy || pin2.length < 6} onClick={() => confirmPin(null, pin2)}>{noPin ? 'שמירת הקוד' : 'המשך'}</button></div>
        </section>
      )}

      {step === 'totp' && (
        <section className="gs on" id="g-totp" aria-labelledby="gtotp-h">
          <Top prog={false} />
          <h1 id="gtotp-h">קוד מאפליקציית האימות</h1>
          <p className="lede">לחשבון שלכם מחוברת אפליקציית אימות (של אתר הניהול). כדי לשמור את הקוד החדש, הקלידו את הקוד שמופיע בה עכשיו.</p>
          <Otp value={totp} onChange={setTotp} onDone={v => submitTotp(null, v)} disabled={busy} label="הקוד מאפליקציית האימות" />
          <p className="err" role="alert" style={{ textAlign: 'center' }}>{err}</p>
          <div className="gfoot"><button className="btn big" disabled={busy || totp.length < 6} onClick={() => submitTotp(null, totp)}>שמירת הקוד</button></div>
        </section>
      )}

      {step === 'terms' && (
        <section className="gs on" id="g-terms" aria-labelledby="gt-h">
          <Top />
          <h1 id="gt-h">תנאי הבטא</h1>
          <p className="lede">השורה התחתונה, בקצרה.</p>
          <div className="terms" tabIndex={0}>{TERMS.map(([h, p]) => <div key={h}><h3>{h}</h3><p>{p}</p></div>)}</div>
          <label className="check"><input type="checkbox" checked={agree.terms} onChange={e => setAgree({ ...agree, terms: e.target.checked })} /><span>קראתי ואני מסכים/ה לתנאי הבטא</span></label>
          <label className="check"><input type="checkbox" checked={agree.age} onChange={e => setAgree({ ...agree, age: e.target.checked })} /><span>אני בן/בת 18 ומעלה</span></label>
          <label className="check"><input type="checkbox" checked={agree.marketing} onChange={e => setAgree({ ...agree, marketing: e.target.checked })} /><span>אפשר לשלוח לי עדכונים על הבטא (לא חובה)</span></label>
          <div className="gfoot"><button className="btn big" disabled={!agree.terms || !agree.age} onClick={() => setStep('profile')}>מאשר/ת וממשיכים</button></div>
        </section>
      )}

      {step === 'profile' && (
        <section className="gs on" id="g-sprof" aria-labelledby="gs-h">
          <Top />
          <h1 id="gs-h">הפרופיל שלכם</h1>
          <p className="lede">{role === 'talent' ? 'עוד רגע מקימים את הכישרון שלכם. קודם, מי אתם?' : 'רק מה שכישרון צריך לדעת כשאתם פונים אליו.'}</p>
          <form onSubmit={submitProfile} noValidate style={{ display: 'contents' }}>
            <label className="field"><span>{role === 'talent' ? 'השם שיופיע בכישרון' : 'שם פרטי'}</span>
              <input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} autoComplete={role === 'talent' ? 'name' : 'given-name'} placeholder={role === 'talent' ? 'למשל: נועה כהן' : 'למשל: נועם'} />
            </label>
            <label className="field"><span>איפה אתם גרים?</span>
              <input value={f.settlement} onChange={e => setF({ ...f, settlement: e.target.value })} placeholder="למשל: נהלל" list="places" autoComplete="off" />
              <small>מופיע לפי יישוב בלבד, בלי כתובת.</small>
            </label>
            <Err />
            <div className="gfoot"><button className="btn big" disabled={busy}>{role === 'talent' ? 'המשך להקמת הכישרון' : 'כניסה לטאלנט'}</button></div>
          </form>
        </section>
      )}
    </div>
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
