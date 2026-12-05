import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, catName } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'
import { loadTalents } from '../lib/talents.js'
import { Art, Av, Svg, catEmoji, mediaList, useToast } from '../lib/ui.jsx'

export default function Admin() {
  const { me } = useAuth()
  const nav = useNavigate()
  const toast = useToast()
  const [list, setList] = useState(null)
  const load = () => api.pending().then(setList).catch(e => { toast(e.message); setList([]) })
  useEffect(() => { if (me?.role === 'admin') load() }, [me])

  const act = async (p, status) => {
    try { await api.setStatus(p.id, status, me.id); toast(status === 'approved' ? `${p.display_name} אושר/ה ומופיע/ה בגילוי` : `${p.display_name} נדחה/תה`); load(); loadTalents(true) } catch (x) { toast(x.message) }
  }
  return (
    <section id="admin" className="view on" aria-label="ניהול הבטא">
      <div className="scroll hide-sb">
        <div className="chat-h" style={{ borderBottom: 0, background: 'none' }}>
          <button className="icon-btn" aria-label="חזרה" onClick={() => nav('/me')}><Svg name="back" /></button>
        </div>
        <header className="page-h" style={{ paddingTop: '.25rem' }}><h1>אישור כישרונות</h1><p>כישרון חדש מופיע בגילוי רק אחרי אישור.</p></header>
        {me?.role !== 'admin' ? <p className="empty">המסך הזה למנהלים בלבד.</p> : <>
          {!list && <p className="empty" aria-busy="true">טוען…</p>}
          {list?.length === 0 && <p className="empty">אין כרגע כישרונות שממתינים. 🎉</p>}
          {list?.map(p => (
            <div key={p.id} className="box">
              <div className="hrow" style={{ justifyContent: 'flex-start', gap: '.7rem' }}>
                <Av name={p.display_name} seed={p.id} />
                <div><b>{p.display_name}</b><small style={{ display: 'block', color: 'var(--muted)' }}>{p.settlement}</small></div>
              </div>
              {mediaList(p).length ? <div className="thumbs">{mediaList(p).map(m => <div key={m.path} className="thumb"><Art src={m.url} video={m.type === 'video'} /></div>)}</div>
                : <p className="hint" style={{ color: 'var(--cta)' }}>📷 עוד לא העלה/תה תמונה. בלי תמונה הכישרון לא יופיע בגילוי גם אחרי אישור.</p>}
              <p>{p.category_id ? `${catEmoji(p.category_id)} ${catName(p.category_id)}` : 'בלי קטגוריה'} · {p.headline || 'עוד בלי תיאור'}</p>
              <div className="srow"><button className="btn" onClick={() => act(p, 'approved')}>אישור</button><button className="btn ghost" onClick={() => act(p, 'rejected')}>דחייה</button></div>
            </div>
          ))}
        </>}
      </div>
    </section>
  )
}
