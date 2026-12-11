import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'
import { Av, Svg } from '../lib/ui.jsx'

const when = d => {
  if (!d) return ''
  const t = new Date(d), now = new Date()
  return t.toDateString() === now.toDateString()
    ? t.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })
    : t.toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric' })
}

export default function ChatList() {
  const { me } = useAuth()
  const nav = useNavigate()
  const [list, setList] = useState(null)
  const [q, setQ] = useState('')
  // the list refreshes on every new message, so unread marks stay current
  useEffect(() => {
    if (!me?.role) return
    const load = () => api.conversations().then(setList).catch(() => setList(l => l || []))
    load()
    return api.subscribeAll(() => setTimeout(load, 300))
  }, [me])
  const shown = useMemo(() => (list || []).filter(c => {
    const other = c.talent_id === me?.id ? c.scout_name : c.talent_name
    return !q.trim() || (other || '').includes(q.trim()) || (c.last_body || '').includes(q.trim())
  }), [list, q, me?.id])

  return (
    <section id="chats" className="view on" aria-label="צ׳אטים">
      <div className="scroll hide-sb">
        <header className="page-h"><h1>צ׳אטים</h1><p id="chats-sub">{me?.role === 'talent' ? 'פניות מסקאוטים, הצעות ועסקאות.' : 'השיחות שלכם עם כישרונות.'}</p></header>
        {!me?.role ? (
          <div className="empty"><p>כאן יופיעו השיחות שלכם עם כישרונות. כדי לפנות לכישרון, נרשמים עם קוד הזמנה.</p>
            <button className="btn" onClick={() => nav('/join')}>הרשמה</button></div>
        ) : <>
          <label className="sfield csearch"><Svg name="search" /><span className="sr">חיפוש בצ׳אטים</span>
            <input type="search" placeholder="חיפוש שיחה" autoComplete="off" value={q} onChange={e => setQ(e.target.value)} />
          </label>
          {!list && <p className="empty" aria-busy="true">טוען…</p>}
          {list?.length === 0 && <p className="empty">{me.role === 'talent' ? 'כשסקאוט יפנה אליכם, השיחה תופיע כאן.' : 'עוד אין שיחות. פתחו כישרון בגילוי ולחצו „שלחו הודעה”.'}</p>}
          {list?.length > 0 && !shown.length && <p className="empty">לא נמצאה שיחה.</p>}
          <div id="clist" className="clist">
            {shown.map(c => {
              const iAmTalent = c.talent_id === me.id
              const other = iAmTalent ? c.scout_name : c.talent_name
              return (
                <button key={c.id} className={`ci${c.unread ? ' unread' : ''}`} aria-label={c.unread ? `${other}, ${c.unread} הודעות שלא נקראו` : undefined} onClick={() => nav(`/chat/${c.id}`)}>
                  <Av name={other} seed={iAmTalent ? c.scout_id : c.talent_id} />
                  <div className="tx">
                    <div className="top"><b>{other}{c.last_kind === 'offer' && <span className="dealp">הצעה</span>}</b><time className={c.unread ? 'new' : undefined}>{when(c.last_at)}</time></div>
                    <div className="about">{iAmTalent ? 'סקאוט/ית' : 'כישרון'}</div>
                    <div className="last"><span>{c.last_kind === 'offer' ? '📄 הצעת מחיר' : c.last_kind === 'item' ? '🛍️ פנייה על פריט מהקטלוג' : c.last_kind === 'system' ? c.last_body : c.last_body || 'שיחה חדשה'}</span>{c.unread > 0 && <i className="un" aria-hidden="true">{c.unread > 99 ? '99+' : c.unread}</i>}</div>
                  </div>
                </button>
              )
            })}
          </div>
        </>}
      </div>
    </section>
  )
}
