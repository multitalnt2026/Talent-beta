import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, CATEGORIES } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'

const STATUS = {
  pending: { t: 'הפרופיל ממתין לאישור', d: 'נבדוק ונאשר בקרוב. עד אז הפרופיל לא מופיע לסקאוטים.' },
  approved: { t: 'הפרופיל מאושר ומופיע בגילוי', d: '' },
  rejected: { t: 'הפרופיל לא אושר', d: 'נשמח לדבר. כתבו לנו בקבוצת הבטא.' },
  suspended: { t: 'הפרופיל מושהה', d: '' }
}
const SOON = ['תוכניות בתשלום', 'בוט AI', 'ניהול מסים', 'תשלום באפליקציה']

export default function Me() {
  const { me, refresh } = useAuth()
  const nav = useNavigate()
  const [confirmDel, setConfirmDel] = useState(false)
  if (!me) return (
    <div className="page center">
      <h1>אני</h1>
      <p className="muted">צריך להצטרף כדי לראות פרופיל.</p>
      <Link className="cta" to="/join">הצטרפות</Link>
    </div>
  )
  const st = me.talent && STATUS[me.talent.status]

  return (
    <div className="page">
      <h1>שלום {me.display_name}</h1>
      <p className="muted">{me.role === 'talent' ? 'כישרון' : me.role === 'admin' ? 'מנהל/ת' : 'סקאוט'} · {me.settlement}</p>

      {st && <div className={`card status ${me.talent.status}`} role="status"><strong>{st.t}</strong>{st.d && <p>{st.d}</p>}</div>}
      {me.role === 'talent' && <>
        <TalentForm me={me} onSaved={refresh} />
        <Catalog me={me} />
        <Payment me={me} />
      </>}
      {me.role === 'admin' && <Link className="cta" to="/admin">אישור כישרונות ודיווחים</Link>}

      <h2>בקרוב</h2>
      <ul className="list">
        {SOON.map(s => <li key={s} className="row"><span>{s}</span><span className="badge soft">בקרוב</span></li>)}
      </ul>

      <h2>חשבון</h2>
      <button className="ghost" onClick={() => api.signOut().then(() => nav('/'))}>יציאה</button>
      {confirmDel ? (
        <div className="card">
          <p>למחוק את החשבון? הפרופיל יוסתר ולא ניתן יהיה לשחזר.</p>
          <button className="danger" onClick={() => api.deleteAccount().then(() => nav('/'))}>כן, למחוק</button>
          <button className="link" onClick={() => setConfirmDel(false)}>ביטול</button>
        </div>
      ) : <button className="link danger-text" onClick={() => setConfirmDel(true)}>מחיקת חשבון</button>}
    </div>
  )
}

function TalentForm({ me, onSaved }) {
  const t = me.talent || {}
  const [f, setF] = useState({
    name: me.display_name || '', settlement: me.settlement || '', bio: me.bio || '', shabbat: !!me.shabbat_keeper,
    category: t.category_id || '', headline: t.headline || '', workMode: t.work_mode || 'home',
    travelKm: t.travel_km || 10, availability: t.availability || ''
  })
  const [msg, setMsg] = useState('')
  const set = k => e => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  const save = async e => {
    e.preventDefault(); setMsg('')
    try { await api.saveTalent(me.id, f); await onSaved(); setMsg('נשמר') } catch (x) { setMsg(x.message) }
  }
  return (
    <form className="card form" onSubmit={save}>
      <h2>הפרופיל שלי</h2>
      <label>קטגוריה
        <select value={f.category} onChange={set('category')} required>
          <option value="" disabled>בחרו</option>
          {CATEGORIES.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </label>
      <label>במשפט אחד, מה אתם עושים?
        <input value={f.headline} onChange={set('headline')} maxLength={80} required />
      </label>
      <label>קצת עליכם
        <textarea value={f.bio} onChange={set('bio')} rows={3} />
      </label>
      <fieldset>
        <legend>איפה אתם פועלים?</legend>
        {[['home', 'בבית שלי'], ['travel', 'מגיע/ה לסקאוט'], ['both', 'גם וגם']].map(([v, l]) => (
          <label key={v} className="check"><input type="radio" name="wm" value={v} checked={f.workMode === v} onChange={set('workMode')} /><span>{l}</span></label>
        ))}
        {f.workMode !== 'home' && (
          <label>עד כמה ק״מ?
            <input type="number" min={1} max={100} value={f.travelKm} onChange={set('travelKm')} inputMode="numeric" />
          </label>
        )}
      </fieldset>
      <label>זמינות
        <input value={f.availability} onChange={set('availability')} placeholder="למשל: ערבים וימי שישי" />
      </label>
      <label className="check"><input type="checkbox" checked={f.shabbat} onChange={set('shabbat')} /><span>שומר/ת שבת</span></label>
      {msg && <p className="muted" role="status">{msg}</p>}
      <button className="cta">שמירה</button>
    </form>
  )
}

function Catalog({ me }) {
  const [items, setItems] = useState([])
  const [f, setF] = useState({ title: '', price: '', unit: '' })
  const load = () => api.myItems(me.id).then(setItems)
  useEffect(() => { load() }, [])
  const add = async e => { e.preventDefault(); await api.addItem(me.id, f); setF({ title: '', price: '', unit: '' }); load() }
  return (
    <div className="card form">
      <h2>הקטלוג שלי</h2>
      {items.length === 0 && <p className="muted">עוד אין פריטים.</p>}
      <ul className="list">
        {items.map(i => (
          <li key={i.id} className="row">
            <span>{i.title} · ₪{i.price_nis}{i.unit ? ` ${i.unit}` : ''}</span>
            <button className="link danger-text" onClick={() => api.removeItem(i.id).then(load)} aria-label={`מחיקת ${i.title}`}>מחיקה</button>
          </li>
        ))}
      </ul>
      <form className="form" onSubmit={add}>
        <label>שם הפריט<input value={f.title} onChange={e => setF({ ...f, title: e.target.value })} required /></label>
        <div className="two">
          <label>מחיר (₪)<input type="number" min={0} inputMode="numeric" value={f.price} onChange={e => setF({ ...f, price: e.target.value })} required /></label>
          <label>יחידה<input value={f.unit} onChange={e => setF({ ...f, unit: e.target.value })} placeholder="לשעה, למוצר…" /></label>
        </div>
        <button className="ghost">הוספה לקטלוג</button>
      </form>
    </div>
  )
}

function Payment({ me }) {
  const [p, setP] = useState({ pay_link: '', bit_phone: '' })
  const [msg, setMsg] = useState('')
  useEffect(() => { api.payment(me.id).then(x => x && setP({ pay_link: x.pay_link || '', bit_phone: x.bit_phone || '' })) }, [])
  const save = async e => {
    e.preventDefault(); setMsg('')
    if (p.pay_link && !/^https:\/\//i.test(p.pay_link)) return setMsg('הקישור צריך להתחיל ב־https://')
    try { await api.savePayment(me.id, p); setMsg('נשמר') } catch (x) { setMsg(x.message) }
  }
  return (
    <form className="card form" onSubmit={save}>
      <h2>איך משלמים לי</h2>
      <p className="muted">בבטא התשלום עובר ישירות אליכם. הפרטים מופיעים רק לסקאוטים שכבר בשיחה איתכם, בכרטיס ההצעה.</p>
      <label>קישור תשלום (ביט, PayBox או PayPal)
        <input value={p.pay_link} onChange={e => setP({ ...p, pay_link: e.target.value })} dir="ltr" inputMode="url" placeholder="https://" />
      </label>
      <label>או מספר נייד לביט
        <input value={p.bit_phone} onChange={e => setP({ ...p, bit_phone: e.target.value })} dir="ltr" inputMode="tel" placeholder="050-1234567" />
      </label>
      {msg && <p className="muted" role="status">{msg}</p>}
      <button className="cta">שמירת פרטי התשלום</button>
    </form>
  )
}
