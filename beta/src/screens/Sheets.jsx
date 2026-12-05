import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CATEGORIES, catName } from '../lib/api.js'
import { Art, Sheet, Svg, catEmoji, nis } from '../lib/ui.jsx'
import { useMarks } from '../lib/marks.jsx'
import { useTalents } from '../lib/talents.js'

// One search / favourites / map result row (prototype ".res")
function Res({ t, onOpen }) {
  return (
    <button className="res" onClick={() => onOpen(t)}>
      <div className="th"><Art cat={t.category_id} /></div>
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

// Beta map: talents grouped by settlement (no exact addresses)
export function MapSheet({ onClose }) {
  const { list } = useTalents()
  const open = useOpen(onClose)
  const [cat, setCat] = useState(null)
  const groups = useMemo(() => {
    const g = {}
    ;(list || []).filter(t => !cat || t.category_id === cat).forEach(t => { (g[t.settlement || 'בלי יישוב'] ||= []).push(t) })
    return Object.entries(g).sort((a, b) => b[1].length - a[1].length)
  }, [list, cat])
  return (
    <Sheet cls="full" label="מפה לפי יישוב" onClose={onClose}>
      <div className="mtop">
        <div className="r"><h2>מה קורה סביבכם</h2><button className="icon-btn" aria-label="סגירה" style={{ background: 'var(--card)' }} onClick={onClose}><Svg name="x" /></button></div>
        <div className="chips hide-sb" role="group" aria-label="סינון לפי קטגוריה">
          <button className="chip" aria-pressed={!cat} onClick={() => setCat(null)}>הכל</button>
          {CATEGORIES.map(c => <button key={c.id} className="chip" aria-pressed={cat === c.id} onClick={() => setCat(c.id)}>{catEmoji(c.id)} {c.name}</button>)}
        </div>
      </div>
      <div className="sbody">
        <p className="hint" style={{ marginTop: 0 }}>בבטא הכישרונות מופיעים לפי יישוב בלבד, בלי כתובת מדויקת. המפה הגרפית מגיעה בשלב הבא.</p>
        {!groups.length && <p className="empty">אין כאן כישרונות עדיין.</p>}
        {groups.map(([s, ts]) => (
          <div key={s} className="box flat">
            <div className="hrow"><h3>📍 {s}</h3><span className="more2">{ts.length} {ts.length === 1 ? 'כישרון' : 'כישרונות'}</span></div>
            {ts.map(t => <Res key={t.id} t={t} onOpen={open} />)}
          </div>
        ))}
      </div>
    </Sheet>
  )
}
