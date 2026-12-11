import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, catName } from '../lib/api.js'
import { Av, Sheet, Svg, catEmoji, useToast } from '../lib/ui.jsx'
import { ScoutBadge } from './Tokens.jsx'

const fdate = d => d ? new Date(d).toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric', year: '2-digit' }) : ''

// "My talent": how the talent is doing (views are counted once a day per signed-in person)
export function Performance() {
  const [s, setS] = useState(null)
  useEffect(() => { api.talentStats().then(setS).catch(() => setS({})) }, [])
  const n = v => v ?? '–'
  return (
    <div className="box perf">
      <div className="hrow"><h3>📊 ביצועים</h3><span className="more2">30 יום אחרונים בסוגריים</span></div>
      {!s ? <p className="hint" aria-busy="true">טוען…</p> : <div className="pgrid">
        <div><b>{n(s.page_views)}</b><small>({n(s.page_views_30)})</small><span>צפיות בעמוד</span></div>
        <div><b>{n(s.reel_views)}</b><small>({n(s.reel_views_30)})</small><span>צפיות ברילס</span></div>
        <div><b>{n(s.likes)}</b><span>לייקים לכישרון</span></div>
        <div><b>{n(s.saves)}</b><span>שמירות</span></div>
        <div><b>{n(s.post_likes)}</b><span>לייקים לרילס</span></div>
        <div><b>{n(s.comments)}</b><span>תגובות</span></div>
        <div><b>{n(s.inquiries)}</b><span>פניות</span></div>
        <div><b>{n(s.deals_done)}</b><span>עסקאות שהושלמו</span></div>
      </div>}
    </div>
  )
}

// Inquiries: the latest chats scouts opened with me, each with a scout card
export function Inquiries({ me }) {
  const nav = useNavigate()
  const [list, setList] = useState(null)
  const [card, setCard] = useState(null)
  const [all, setAll] = useState(false)
  useEffect(() => { api.conversations().then(l => setList(l.filter(c => c.talent_id === me.id))).catch(() => setList([])) }, [me.id])
  return (
    <div className="box inq">
      <div className="hrow"><h3>📨 פניות מסקאוטים</h3>{list?.length > 0 && <span className="more2">{list.length}</span>}</div>
      {!list ? <p className="hint" aria-busy="true">טוען…</p> : !list.length ? <p className="hint">עוד אין פניות. כשסקאוט יכתוב לכם, הפנייה תופיע כאן.</p> :
        list.slice(0, all ? 50 : 4).map(c => (
          <button key={c.id} className="iq" onClick={() => setCard(c)}>
            <Av name={c.scout_name} cls="sm" seed={c.scout_id} />
            <span className="tx"><b>{c.scout_name}</b><small>{c.last_kind === 'item' ? '🛍️ פנייה על פריט' : c.last_kind === 'offer' ? '📄 הצעת מחיר' : (c.last_body || 'שיחה חדשה')}</small></span>
            {c.unread > 0 && <i className="un" aria-label={`${c.unread} חדשות`}>{c.unread}</i>}
          </button>))}
      {list?.length > 4 && <button className="btn soft" style={{ width: '100%', marginTop: '.4rem' }} onClick={() => setAll(!all)}>{all ? 'פחות' : `כל הפניות (${list.length})`}</button>}
      {card && <ScoutCard conv={card} onClose={() => setCard(null)} onChat={() => nav(`/chat/${card.id}`)} />}
    </div>
  )
}

function ScoutCard({ conv, onClose, onChat }) {
  const [s, setS] = useState(undefined)
  useEffect(() => { api.scoutCard(conv.scout_id).then(setS).catch(() => setS(null)) }, [conv.scout_id])
  return (
    <Sheet onClose={onClose} labelledBy="sc-t">
      <div className="grab" aria-hidden="true" />
      <div className="shead"><div className="tx"><b id="sc-t">כרטיס סקאוט</b></div><button className="icon-btn" aria-label="סגירה" onClick={onClose}><Svg name="x" /></button></div>
      <div className="sbody">
        {s === undefined ? <p className="hint" aria-busy="true">טוען…</p> : !s ? <p className="hint">הסקאוט כבר לא בטאלנט.</p> : <>
          <div className="scard">
            <Av name={s.name} url={s.avatar_url} cls="lg" seed={s.id} />
            <div><h2>{s.name} <ScoutBadge level={s.level} small /></h2><p>{[s.settlement, s.age_range && `גיל ${s.age_range}`].filter(Boolean).join(' · ')}</p></div>
          </div>
          {s.interests?.length > 0 && <div className="seen-list" aria-label="תחומי עניין">{s.interests.map(i => <span key={i}>{catEmoji(i)} {catName(i)}</span>)}</div>}
          <div className="osum">
            <div className="kv"><span>בטאלנט מאז</span><b>{fdate(s.since)}</b></div>
            <div className="kv"><span>פנה/תה אליכם לראשונה</span><b>{fdate(s.first_contact)}</b></div>
            <div className="kv"><span>עסקאות איתכם</span><b>{s.deals_with_me}</b></div>
          </div>
          <p className="hint">אתם רואים רק את מה שהסקאוט רואה בפרופיל שלו תחת „מה כישרונות רואים עליכם”.</p>
          <button className="btn big" style={{ width: '100%' }} onClick={onChat}>לצ׳אט עם {s.name}</button>
        </>}
      </div>
    </Sheet>
  )
}

// Links to the dedicated screens
export function MyLinks({ talent }) {
  const nav = useNavigate()
  return (
    <div className="set mylinks">
      <button onClick={() => nav('/me/deals')}><span>🤝 העסקאות שלי</span><span className="v">›</span></button>
      <button onClick={() => nav('/me/calendar')}><span>📅 יומן</span><span className="v">›</span></button>
      <button onClick={() => nav('/me/reviews')}><span>⭐ {talent ? 'ביקורות עליי' : 'הביקורות שכתבתי'}</span><span className="v">›</span></button>
    </div>
  )
}
