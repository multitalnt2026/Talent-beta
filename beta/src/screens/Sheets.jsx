import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CATEGORIES, catName } from '../lib/api.js'
import { Art, Sheet, Svg, catEmoji, cover, nis } from '../lib/ui.jsx'
import { useMarks } from '../lib/marks.jsx'
import { useTalents } from '../lib/talents.js'

// One search / favourites / map result row (prototype ".res")
function Res({ t, onOpen }) {
  return (
    <button className="res" onClick={() => onOpen(t)}>
      <div className="th">{(() => { const c = cover(t); return <Art cat={t.category_id} src={c?.url} video={c?.type === 'video'} /> })()}</div>
      <div className="tx">
        <b>{t.headline || t.display_name}</b>
        <small style={{ display: 'block' }}>{t.display_name} · {t.settlement}{t.rating ? ` · ★ ${Number(t.rating).toFixed(1)}` : ''}</small>
      </div>
      {t.min_price != null && <span className="p">{nis(t.min_price)}</span>}
    </button>
  )
}

function useOpen(onClose) {
  const nav = useNavigate()
  return t => { onClose(); nav(`/t/${t.id}`) }
}

export function SearchSheet({ onClose }) {
  const { list } = useTalents()
  const open = useOpen(onClose)
  const [q, setQ] = useState('')
  const res = useMemo(() => {
    const s = q.trim()
    if (!list || !s) return []
    return list.filter(t => [t.headline, t.display_name, t.settlement, catName(t.category_id), t.bio].some(v => v && v.includes(s)))
  }, [list, q])
  return (
    <Sheet cls="full" label="חיפוש" onClose={onClose}>
      <div className="sbar">
        <button className="icon-btn" aria-label="סגירה" style={{ background: 'var(--card)' }} onClick={onClose}><Svg name="x" /></button>
        <label className="sfield"><Svg name="search" /><span className="sr">חיפוש</span>
          <input type="search" autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="שירות, שם או יישוב" autoComplete="off" />
        </label>
      </div>
      <div className="sbody">
        {!q.trim() && <>
          <h3>קטגוריות</h3>
          <div className="ints">{CATEGORIES.map(c => <button key={c.id} className="chip" onClick={() => setQ(c.name)}>{catEmoji(c.id)} {c.name}</button>)}</div>
        </>}
        {q.trim() && !res.length && <p className="empty">לא מצאנו. נסו מילה אחרת, או שם של יישוב.</p>}
        {res.map(t => <Res key={t.id} t={t} onOpen={open} />)}
      </div>
    </Sheet>
  )
}

export function FavSheet({ onClose }) {
  const { list } = useTalents()
  const { saves } = useMarks()
  const open = useOpen(onClose)
  const mine = (list || []).filter(t => saves.has(t.id))
  return (
    <Sheet onClose={onClose} labelledBy="fv-t">
      <div className="grab" aria-hidden="true" />
      <div className="shead">
        <div className="tx"><b id="fv-t">המועדפים שלי</b><small style={{ display: 'block' }}>{mine.length ? `${mine.length} כישרונות שמורים` : 'עוד לא שמרתם כישרונות'}</small></div>
        <button className="icon-btn" aria-label="סגירה" onClick={onClose}><Svg name="x" /></button>
      </div>
      <div className="sbody">
        {!mine.length && <p className="empty">לחצו על סימן השמירה בכרטיס של כישרון, והוא יופיע כאן.</p>}
        {mine.map(t => <Res key={t.id} t={t} onOpen={open} />)}
        <p className="note">אוספים (תיקיות למועדפים) יגיעו בהמשך.</p>
      </div>
    </Sheet>
  )
}
