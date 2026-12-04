import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { api, catName } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'
import { Icon } from '../components/Icon.jsx'
import { initials } from './Feed.jsx'

const WORK = { home: 'מקבל/ת אצלי', travel: 'מגיע/ה אליכם', both: 'אצלי או אצלכם' }
const REASONS = ['התנהגות לא נאותה', 'תוכן לא מתאים', 'הונאה או ניסיון הונאה', 'אחר']

export default function TalentPage() {
  const { id } = useParams()
  const { me } = useAuth()
  const nav = useNavigate()
  const [t, setT] = useState(undefined)
  const [reporting, setReporting] = useState(false)
  const [sent, setSent] = useState(false)
  useEffect(() => { api.talent(id).then(setT).catch(() => setT(null)) }, [id])

  if (t === undefined) return <p className="muted center" aria-busy="true">טוען…</p>
  if (!t) return <div className="page"><Back /><p className="muted center">הכישרון לא נמצא.</p></div>

  const contact = async () => {
    if (!me?.role) return nav('/join')
    nav(`/chat/${await api.openConversation(t.id)}`)
  }
  const report = async reason => {
    await api.report(me.id, 'profile', t.id, reason)
    setReporting(false); setSent(true)
  }

  return (
    <div className="page">
      <Back />
      <section className="hero">
        <div className="avatar xl" aria-hidden="true">{t.avatar_url ? <img src={t.avatar_url} alt="" /> : initials(t.display_name)}</div>
        <h1>{t.display_name}</h1>
        <p className="thead">{t.headline}</p>
        <div className="tmeta center">
          <span className="badge">{catName(t.category_id)}</span>
          <span><Icon name="pin" size={14} /> {t.settlement}</span>
          {t.rating && <span><Icon name="star" size={14} fill="currentColor" /> {t.rating} ({t.review_count})</span>}
        </div>
        {t.work_mode && <p className="muted">{WORK[t.work_mode]}{t.work_mode !== 'home' && t.travel_km ? ` · עד ${t.travel_km} ק״מ` : ''}</p>}
        {t.shabbat_keeper && <span className="badge soft">שומר/ת שבת</span>}
        {t.bio && <p>{t.bio}</p>}
      </section>

      <h2>קטלוג</h2>
      {t.items?.length ? (
        <ul className="list">
          {t.items.map(i => (
            <li key={i.id} className="row">
              <span>{i.title}</span>
              <span className="price">₪{i.price_nis}{i.unit ? <small> {i.unit}</small> : null}</span>
            </li>
          ))}
        </ul>
      ) : <p className="muted">עוד אין פריטים.</p>}

      <h2>ביקורות</h2>
      {t.reviews?.length ? (
        <ul className="list">
          {t.reviews.map((r, k) => (
            <li key={k} className="review">
              <span aria-label={`${r.rating} מתוך 5`}>{'★'.repeat(Math.round(r.rating))}</span>
              {r.body && <p>{r.body}</p>}
            </li>
          ))}
        </ul>
      ) : <p className="muted">ביקורות מופיעות רק אחרי עסקה שהסקאוט אישר/ה שקיבל/ה.</p>}

      {me && me.id !== t.id && (
        <div className="report">
          {sent ? <p className="muted" role="status">הדיווח נשלח. תודה.</p> :
            reporting ? (
              <div className="card">
                <p><strong>מה קרה?</strong></p>
                {REASONS.map(r => <button key={r} className="ghost" onClick={() => report(r)}>{r}</button>)}
                <button className="link" onClick={() => setReporting(false)}>ביטול</button>
              </div>
            ) : <button className="link" onClick={() => setReporting(true)}><Icon name="flag" size={16} /> דיווח</button>}
        </div>
      )}

      <div className="sticky">
        {me?.id !== t.id && <button className="cta wide" onClick={contact}>{me ? 'שליחת הודעה' : 'הצטרפות כדי לפנות'}</button>}
      </div>
    </div>
  )
}

function Back() {
  const nav = useNavigate()
  return <button className="back" onClick={() => nav(-1)} aria-label="חזרה"><Icon name="back" /></button>
}
