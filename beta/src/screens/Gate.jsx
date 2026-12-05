import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { api, toE164, DEMO } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'
import { Art, Svg } from '../lib/ui.jsx'
import { findPlace } from '../lib/places.js'

// Landing + sign-up, in the prototype's gate screens.
// Sign-up:  code → phone → SMS code → terms → details
// Log in:   phone → SMS code (→ code → terms → details, if the profile was never finished)
const KEY = 'talent-invite'
const remember = c => { try { localStorage.setItem(KEY, c) } catch { /* ignore */ } }
const recall = () => { try { return localStorage.getItem(KEY) || '' } catch { return '' } }
const PROG = { code: 20, phone: 40, otp: 60, terms: 80, profile: 100 }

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
  const [mode, setMode] = useState('signup')
  const [step, setStep] = useState(half ? (recall() ? 'terms' : 'code') : loc.pathname.startsWith('/join') ? 'code' : 'land')
  const [code, setCode] = useState(recall())
  const [role, setRole] = useState(null)
  const [phone, setPhone] = useState('')
  const [otp, setOtp] = useState('')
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
    const order = mode === 'login' ? ['land', 'phone', 'otp', 'code', 'terms', 'profile'] : ['land', 'code', 'phone', 'otp', 'terms', 'profile']
    const i = order.indexOf(step)
    if (half && ['code', 'terms'].includes(step)) return api.signOut().then(() => setStep('land'))
    if (step === 'land' || i <= 0) return onPeek()
    // Came here from a heart / message button: back means back to browsing
    if (step === order[1] && loc.pathname.startsWith('/join')) return onPeek()
    if (step === 'terms' || step === 'profile') return setStep(order[i - 1] === 'otp' ? 'code' : order[i - 1])
    setStep(order[i - 1])
  }

  const submitCode = run(async () => {
    const r = await api.checkInvite(code)
    if (!r) throw new Error('הקוד לא תקף או שכבר נוצל. בקשו קוד חדש ממי שהזמין אתכם.')
    const c = code.trim().toUpperCase(); setCode(c); remember(c); setRole(r)
    setStep(half ? 'terms' : 'phone')
  })
  const submitPhone = run(async () => {
    const e164 = toE164(phone)
    if (!e164) throw new Error('מספר נייד ישראלי, למשל 050-1234567')
    await api.sendOtp(e164); setOtp(''); setStep('otp')
  })
  const submitOtp = run(async (val = otp) => {
    await api.verifyOtp(toE164(phone), val.trim())
    const m = await api.me()
    if (m?.role) { await refresh(); nav('/') }
    else setStep(code ? 'terms' : 'code')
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
              <button className="btn ghost big" id="l-login" onClick={() => { setMode('login'); setStep('phone') }}>כבר יש לי חשבון</button>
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
              <input value={code} onChange={e => setCode(e.target.value)} autoCapitalize="characters" autoComplete="off" dir="ltr" placeholder="ABC-123" style={{ letterSpacing: '.08em', textAlign: 'center', fontWeight: 700 }} />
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
          <h1 id="gp-h">{mode === 'login' ? 'טוב לראות אתכם שוב' : 'מה מספר הטלפון שלכם?'}</h1>
          <p className="lede">{mode === 'login' ? 'נשלח קוד ב־SMS למספר שנרשמתם איתו.' : `נרשמים ${roleName}. נשלח קוד אימות ב־SMS. הטלפון לא מוצג לאף אחד.`}</p>
          <form onSubmit={submitPhone} noValidate style={{ display: 'contents' }}>
            <div className="field"><span>טלפון נייד</span>
              <div className="phone"><span className="cc">🇮🇱 ‎+972</span>
                <input id="gp-n" type="tel" inputMode="tel" autoComplete="tel-national" placeholder="050-123-4567" aria-label="מספר טלפון" value={phone} onChange={e => setPhone(e.target.value)} />
              </div>
            </div>
            <Err />
            <div className="gfoot"><button className="btn big" disabled={busy || !phone.trim()}>שלחו לי קוד</button></div>
          </form>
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
function Otp({ value, onChange, onDone, disabled }) {
  const refs = useRef([])
  useEffect(() => { refs.current[0]?.focus() }, [])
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
    <div className="otp" role="group" aria-label="קוד אימות בן 6 ספרות">
      {[0, 1, 2, 3, 4, 5].map(i => (
        <input key={i} ref={el => (refs.current[i] = el)} inputMode="numeric" autoComplete={i === 0 ? 'one-time-code' : 'off'}
          aria-label={`ספרה ${i + 1}`} value={value[i] || ''} disabled={disabled}
          onChange={e => set(i, e.target.value.slice(-6))}
          onKeyDown={e => { if (e.key === 'Backspace' && !value[i] && i > 0) refs.current[i - 1]?.focus() }} />
      ))}
    </div>
  )
}
