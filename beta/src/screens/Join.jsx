import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, toE164, DEMO } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'

// Sign-up: invite code → phone → SMS code → name + settlement → done
const KEY = 'talent-invite'
const remember = c => { try { localStorage.setItem(KEY, c) } catch { /* ignore */ } }
const recall = () => { try { return localStorage.getItem(KEY) || '' } catch { return '' } }

export default function Join() {
  const { me, refresh } = useAuth()
  const nav = useNavigate()
  const signedIn = !!me && !me.role
  const [step, setStep] = useState(signedIn ? 'profile' : 'code')
  const [code, setCode] = useState(recall())
  const [role, setRole] = useState(null)
  const [phone, setPhone] = useState('')
  const [otp, setOtp] = useState('')
  const [f, setF] = useState({ name: '', settlement: '', marketing: false, terms: false })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const run = fn => async e => {
    e.preventDefault(); setErr(''); setBusy(true)
    try { await fn() } catch (x) { setErr(x.message || 'משהו השתבש. נסו שוב.') } finally { setBusy(false) }
  }

  const submitCode = run(async () => {
    const r = await api.checkInvite(code)
    if (!r) throw new Error('הקוד לא תקף או שכבר נוצל. בקשו קוד חדש ממי שהזמין אתכם.')
    remember(code.trim().toUpperCase()); setRole(r); setStep('phone')
  })
  const submitPhone = run(async () => {
    const e164 = toE164(phone)
    if (!e164) throw new Error('מספר נייד ישראלי, למשל 050-1234567')
    await api.sendOtp(e164); setStep('otp')
  })
  const submitOtp = run(async () => {
    await api.verifyOtp(toE164(phone), otp.trim())
    const m = await api.me()
    if (m?.role) { await refresh(); nav('/') } else setStep('profile')
  })
  const submitProfile = run(async () => {
    if (!f.name.trim() || !f.settlement.trim()) throw new Error('צריך שם ויישוב')
    if (!f.terms) throw new Error('צריך לאשר את תנאי השימוש של הבטא')
    const r = await api.redeem(code || recall(), f)
    await refresh()
    nav(r === 'talent' ? '/me' : '/')
  })

  return (
    <div className="join">
      <div className="logo big">טאלנט</div>
      <p className="tagline">כישרונות מהקהילה, קרוב לבית</p>

      {step === 'code' && (
        <form className="card form" onSubmit={submitCode}>
          <h1>הצטרפות לבטא</h1>
          <p className="muted">הבטא סגורה. הכניסה עם קוד הזמנה.</p>
          <label>קוד הזמנה
            <input value={code} onChange={e => setCode(e.target.value)} autoCapitalize="characters" autoComplete="off" required />
          </label>
          {DEMO && <p className="hint">בדמו: DEMO (סקאוט) · TALENT (כישרון) · ADMIN</p>}
          <Err msg={err} />
          <button className="cta" disabled={busy}>המשך</button>
          <button type="button" className="link" onClick={() => nav('/')}>להציץ בלי להירשם</button>
        </form>
      )}

      {step === 'phone' && (
        <form className="card form" onSubmit={submitPhone}>
          <h1>{role === 'talent' ? 'נרשמים ככישרון' : 'נרשמים כסקאוט'}</h1>
          <label>מספר נייד
            <input value={phone} onChange={e => setPhone(e.target.value)} inputMode="tel" autoComplete="tel" dir="ltr" placeholder="050-1234567" required />
          </label>
          <p className="muted">נשלח אליכם קוד ב־SMS.</p>
          <Err msg={err} />
          <button className="cta" disabled={busy}>שלחו לי קוד</button>
        </form>
      )}

      {step === 'otp' && (
        <form className="card form" onSubmit={submitOtp}>
          <h1>הקוד שקיבלתם</h1>
          <label>קוד מה־SMS
            <input value={otp} onChange={e => setOtp(e.target.value)} inputMode="numeric" autoComplete="one-time-code" dir="ltr" maxLength={6} required />
          </label>
          {DEMO && <p className="hint">בדמו: 123456</p>}
          <Err msg={err} />
          <button className="cta" disabled={busy}>אישור</button>
          <button type="button" className="link" onClick={() => setStep('phone')}>לשנות מספר</button>
        </form>
      )}

      {step === 'profile' && (
        <form className="card form" onSubmit={submitProfile}>
          <h1>כמה פרטים</h1>
          <label>שם
            <input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} autoComplete="name" required />
          </label>
          <label>יישוב
            <input value={f.settlement} onChange={e => setF({ ...f, settlement: e.target.value })} placeholder="למשל מושב נהלל" required />
          </label>
          <label className="check">
            <input type="checkbox" checked={f.terms} onChange={e => setF({ ...f, terms: e.target.checked })} />
            <span>קראתי ואני מסכים/ה לתנאי השימוש של הבטא</span>
          </label>
          <label className="check">
            <input type="checkbox" checked={f.marketing} onChange={e => setF({ ...f, marketing: e.target.checked })} />
            <span>אפשר לשלוח לי עדכונים (לא חובה)</span>
          </label>
          <Err msg={err} />
          <button className="cta" disabled={busy}>סיום</button>
        </form>
      )}
    </div>
  )
}

const Err = ({ msg }) => msg ? <p className="err" role="alert">{msg}</p> : null
