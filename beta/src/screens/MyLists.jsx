import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'
import { Svg, nis } from '../lib/ui.jsx'
import { ScoutBadge } from '../components/Tokens.jsx'

const fdate = d => d ? new Date(d).toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric', year: '2-digit' }) : ''
const ftime = d => new Date(d).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })

// A full screen with a back button (back to "my profile")
function Page({ id, title, sub, children }) {
  const nav = useNavigate()
  return (
    <section id={id} className="view on mylist" aria-label={title}>
      <div className="chat-h">
        <button className="icon-btn" aria-label="חזרה" onClick={() => nav('/me')}><Svg name="back" /></button>
        <div className="tx"><strong>{title}</strong>{sub && <small>{sub}</small>}</div>
      </div>
      <div className="scroll hide-sb"><div className="mlb">{children}</div></div>
    </section>
  )
}

const dealState = d => d.cancelled_at ? ['cxl', '❌ בוטלה' + (d.refund_nis ? ` · החזר ₪${d.refund_nis}` : '')]
  : d.talent_done_at && d.scout_received_at ? ['done', '✓ הושלמה']
  : d.talent_paid_at ? ['paid', '💳 שולמה, בביצוע'] : d.scout_paid_at ? ['wait', '⏳ ממתין לאישור תשלום'] : ['new', '📄 אושרה, ממתין לתשלום']

export function Deals() {
  const nav = useNavigate()
  const [l, setL] = useState(null)
  const [f, setF] = useState('all')
  useEffect(() => { api.myDeals().then(setL).catch(() => setL([])) }, [])
  const closed = d => d.cancelled_at || (d.talent_done_at && d.scout_received_at)
  const shown = (l || []).filter(d => f === 'all' || (f === 'open') === !closed(d))
  return (
    <Page id="deals" title="העסקאות שלי" sub={l ? `${l.length} עסקאות` : ''}>
      <div className="seg2 seg3" role="group" aria-label="סינון">
        {[['all', 'הכול'], ['open', 'פתוחות'], ['done', 'נסגרו']].map(([k, t]) => <button key={k} aria-pressed={f === k} onClick={() => setF(k)}>{t}</button>)}
      </div>
      {!l ? <p className="empty" aria-busy="true">טוען…</p> : !shown.length ? <p className="empty">אין עסקאות כאן עדיין. עסקה נוצרת כשסקאוט מאשר הצעת מחיר בצ׳אט.</p> :
        shown.map(d => { const [k, s] = dealState(d); return (
          <button key={d.id} className="dl" onClick={() => nav(`/chat/${d.conversation_id}`)}>
            <div className="r1"><b>{d.title}</b><span className="pr">{nis(d.price_nis)}</span></div>
            <div className="r2"><span>{d.i_am === 'talent' ? 'עם' : 'אצל'} {d.other_name}{d.number ? ` · מס׳ ${d.number}` : ''}</span><span className={`st ${k}`}>{s}</span></div>
            <div className="r3">{fdate(d.created_at)}{d.scheduled_for ? ` · מועד: ${fdate(d.scheduled_for)} ${ftime(d.scheduled_for)}` : ''}{d.i_am === 'scout' && k === 'done' && !d.reviewed ? ' · ⭐ אפשר לכתוב ביקורת' : ''}</div>
          </button>) })}
    </Page>
  )
}

export function Reviews() {
  const { me } = useAuth()
  const asTalent = me.role === 'talent'
  const [l, setL] = useState(null)
  const [badges, setBadges] = useState({})
  useEffect(() => { api.myReviews(asTalent).then(setL).catch(() => setL([])) }, [asTalent])
  useEffect(() => { const ids = [...new Set((l || []).map(r => r.scout_id).filter(Boolean))]; if (asTalent && ids.length) api.scoutBadges(ids).then(setBadges).catch(() => {}) }, [l, asTalent])
  const avg = l?.length ? (l.reduce((a, r) => a + r.rating, 0) / l.length).toFixed(1) : null
  return (
    <Page id="reviews" title={asTalent ? 'ביקורות עליי' : 'הביקורות שכתבתי'} sub={avg ? `★ ${avg} · ${l.length} ביקורות` : ''}>
      {!l ? <p className="empty" aria-busy="true">טוען…</p> : !l.length ? <p className="empty">{asTalent ? 'עוד אין ביקורות. ביקורת נפתחת לסקאוט אחרי שהעסקה הושלמה.' : 'עוד לא כתבתם ביקורות.'}</p> :
        l.map(r => (
          <div key={r.id} className="rv">
            <div className="rt"><b>{asTalent ? <>סקאוט/ית <ScoutBadge level={badges[r.scout_id]} small /></> : r.talent_name}</b><small aria-label={`${r.rating} מתוך 5`}>{'★'.repeat(Math.round(r.rating))}</small></div>
            {r.body && <p>{r.body}</p>}
            <div className="rvf"><span className="rvv">✓ ביקורת מאומתת{r.deal_done_at ? ` · עסקה מ־${fdate(r.deal_done_at)}` : ''}</span></div>
          </div>))}
      {asTalent && l?.length > 0 && <p className="hint">ביקורת שפורסמה אי אפשר למחוק. אם ביקורת לא נכונה, דווחו עליה מהעמוד שלכם.</p>}
    </Page>
  )
}

const DAYS = ['א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ש']
export function Calendar() {
  const nav = useNavigate()
  const [m, setM] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1) })
  const [ev, setEv] = useState(null)
  const [day, setDay] = useState(() => new Date().getDate())
  useEffect(() => { setEv(null); api.myCalendar(m, new Date(m.getFullYear(), m.getMonth() + 1, 1)).then(setEv).catch(() => setEv([])) }, [m])
  const byDay = useMemo(() => (ev || []).reduce((a, e) => { const d = new Date(e.scheduled_for).getDate(); (a[d] ||= []).push(e); return a }, {}), [ev])
  const first = m.getDay(), n = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate()
  const today = new Date(), isNow = today.getFullYear() === m.getFullYear() && today.getMonth() === m.getMonth()
  const go = k => { setM(new Date(m.getFullYear(), m.getMonth() + k, 1)); setDay(1) }
  return (
    <Page id="calendar" title="יומן" sub="הצעות ועסקאות עם מועד">
      <div className="calh">
        <button className="icon-btn" aria-label="החודש הקודם" onClick={() => go(-1)}><Svg name="back" /></button>
        <b>{m.toLocaleDateString('he-IL', { month: 'long', year: 'numeric' })}</b>
        <button className="icon-btn nx" aria-label="החודש הבא" onClick={() => go(1)}><Svg name="back" /></button>
      </div>
      <div className="calg" role="grid" aria-label="ימי החודש">
        {DAYS.map(d => <span key={d} className="dh">{d}</span>)}
        {Array.from({ length: first }, (_, i) => <span key={'x' + i} />)}
        {Array.from({ length: n }, (_, i) => i + 1).map(d => (
          <button key={d} className={`cd${byDay[d] ? ' has' : ''}${isNow && d === today.getDate() ? ' now' : ''}`} aria-pressed={day === d}
            aria-label={`${d}${byDay[d] ? `, ${byDay[d].length} אירועים` : ''}`} onClick={() => setDay(d)}>{d}{byDay[d] && <i />}</button>))}
      </div>
      <h3 className="cdt">{new Date(m.getFullYear(), m.getMonth(), day).toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'long' })}</h3>
      {!ev ? <p className="hint" aria-busy="true">טוען…</p> : !(byDay[day] || []).length ? <p className="hint">אין כלום ביום הזה.</p> :
        byDay[day].map(e => (
          <button key={e.offer_id} className="dl" onClick={() => e.conversation_id && nav(`/chat/${e.conversation_id}`)}>
            <div className="r1"><b>{ftime(e.scheduled_for)} · {e.title}</b><span className="pr">{nis(e.price_nis)}</span></div>
            <div className="r2"><span>{e.other_name}</span><span className={`st ${e.status === 'accepted' ? 'paid' : 'wait'}`}>{e.status === 'accepted' ? '✓ נסגר' : '⏳ הצעה ממתינה'}</span></div>
          </button>))}
      <p className="hint soonc">📅 בקרוב: חיבור ליומן Google וליומן Apple, ותצוגת שבוע ויום.</p>
    </Page>
  )
}
