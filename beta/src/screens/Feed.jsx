import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, CATEGORIES, catName } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'
import { Icon } from '../components/Icon.jsx'

export default function Feed() {
  const { me } = useAuth()
  const [cat, setCat] = useState(null)
  const [list, setList] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    setList(null); setErr('')
    api.talents(cat).then(setList).catch(e => setErr(e.message))
  }, [cat])

  return (
    <div className="page">
      <header className="top">
        <div className="logo">טאלנט</div>
        {!me && <Link className="cta small" to="/join">הצטרפות</Link>}
      </header>
      <p className="tagline">כישרונות מהקהילה, קרוב לבית</p>

      <div className="chips" role="tablist" aria-label="קטגוריות">
        <button role="tab" aria-selected={!cat} className="chip" onClick={() => setCat(null)}>הכל</button>
        {CATEGORIES.map(c => (
          <button key={c.id} role="tab" aria-selected={cat === c.id} className="chip" onClick={() => setCat(c.id)}>{c.name}</button>
        ))}
      </div>

      {err && <p className="err" role="alert">{err}</p>}
      {!list && !err && <p className="muted center" aria-busy="true">טוען…</p>}
      {list && list.length === 0 && <p className="muted center">אין עדיין כישרונות בקטגוריה הזו.</p>}

      <ul className="grid">
        {list?.map(t => (
          <li key={t.id}>
            <Link to={`/t/${t.id}`} className="tcard">
              <div className="avatar" aria-hidden="true">{t.avatar_url ? <img src={t.avatar_url} alt="" /> : initials(t.display_name)}</div>
              <div className="tbody">
                <div className="tname">{t.display_name}</div>
                <div className="thead">{t.headline}</div>
                <div className="tmeta">
                  <span className="badge">{catName(t.category_id)}</span>
                  <span><Icon name="pin" size={14} /> {t.settlement}</span>
                  {t.rating && <span><Icon name="star" size={14} fill="currentColor" /> {t.rating}</span>}
                </div>
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  )
}

export const initials = n => (n || '?').split(' ').map(w => w[0]).slice(0, 2).join('')
