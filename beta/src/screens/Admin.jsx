import { useEffect, useState } from 'react'
import { api, catName } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'

export default function Admin() {
  const { me } = useAuth()
  const [list, setList] = useState(null)
  const load = () => api.pending().then(setList)
  useEffect(() => { if (me?.role === 'admin') load() }, [me])
  if (me?.role !== 'admin') return <div className="page center"><p className="muted">המסך הזה למנהלים בלבד.</p></div>

  const act = async (id, status) => { await api.setStatus(id, status, me.id); load() }
  return (
    <div className="page">
      <h1>כישרונות שממתינים לאישור</h1>
      {!list && <p className="muted" aria-busy="true">טוען…</p>}
      {list?.length === 0 && <p className="muted">אין כרגע בקשות.</p>}
      <ul className="list">
        {list?.map(p => (
          <li key={p.id} className="card">
            <strong>{p.display_name}</strong> · {p.settlement}
            <p className="muted">{catName(p.category_id) || 'בלי קטגוריה'} · {p.headline || 'בלי תיאור'}</p>
            <div className="actions">
              <button className="cta small" onClick={() => act(p.id, 'approved')}>אישור</button>
              <button className="ghost" onClick={() => act(p.id, 'rejected')}>דחייה</button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}
