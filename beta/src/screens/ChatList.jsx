import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'
import { initials } from './Feed.jsx'

export default function ChatList() {
  const { me } = useAuth()
  const [list, setList] = useState(null)
  useEffect(() => { if (me?.role) api.conversations().then(setList).catch(() => setList([])) }, [me])

  if (!me?.role) return (
    <div className="page center">
      <h1>צ׳אט</h1>
      <p className="muted">צריך להצטרף כדי לשלוח הודעות.</p>
      <Link className="cta" to="/join">הצטרפות</Link>
    </div>
  )
  return (
    <div className="page">
      <h1>צ׳אט</h1>
      {!list && <p className="muted" aria-busy="true">טוען…</p>}
      {list?.length === 0 && <p className="muted">{me.role === 'talent' ? 'כשסקאוט יפנה אליכם, השיחה תופיע כאן.' : 'עוד אין שיחות. פנו לכישרון מהעמוד שלו.'}</p>}
      <ul className="grid">
        {list?.map(c => {
          const other = c.talent_id === me.id ? c.scout_name : c.talent_name
          return (
            <li key={c.id}>
              <Link className="tcard" to={`/chat/${c.id}`}>
                <div className="avatar" aria-hidden="true">{initials(other)}</div>
                <div className="tbody">
                  <div className="tname">{other}</div>
                  <div className="thead ellipsis">{c.last_kind === 'offer' ? 'הצעת מחיר' : c.last_body || 'שיחה חדשה'}</div>
                </div>
              </Link>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
