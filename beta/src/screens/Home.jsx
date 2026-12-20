import { StoryRow } from '../components/Stories.jsx'
import { useEffect, useMemo, useState } from 'react'
import { CATEGORIES } from '../lib/api.js'
import { catEmoji } from '../lib/ui.jsx'
import { useAuth } from '../lib/auth.jsx'
import { useMarks } from '../lib/marks.jsx'
import { useTalents } from '../lib/talents.js'
import TalentCard from '../components/TalentCard.jsx'
import { findPlace } from '../lib/places.js'
import { splashReady } from '../lib/splash.js'

const BOOST_KM = 30
const live = d => d && new Date(d) > new Date()
const where = (lat, lng, name) => lat && lng ? [lat, lng] : (p => p ? [p[1], p[2]] : null)(findPlace(name))
const km = (a, b) => { const r = Math.PI / 180, x = (b[1] - a[1]) * r * Math.cos((a[0] + b[0]) / 2 * r), y = (b[0] - a[0]) * r; return Math.hypot(x, y) * 6371 }

const R = [1.3, 1.25, 1.35, 1.2, 1.3, 1.4]

function greeting() {
  const h = new Date().getHours()
  return h < 5 ? 'לילה טוב' : h < 12 ? 'בוקר טוב' : h < 17 ? 'צהריים טובים' : h < 21 ? 'ערב טוב' : 'לילה טוב'
}

export default function Home({ onNeedJoin, onCreate }) {
  const { me } = useAuth()
  const marks = useMarks()
  const { list, err } = useTalents()
  useEffect(() => { if (list || err) splashReady() }, [list, err])
  const [cat, setCat] = useState(null) // null = all, 'near' = my settlement
  const first = me?.display_name?.split(' ')[0]

  const shown = useMemo(() => {
    if (!list) return null
    let l = list
    if (cat === 'near') l = l.filter(t => t.settlement && t.settlement === me?.settlement)
    else if (cat) l = l.filter(t => t.category_id === cat)
    // A boost (bought with tokens) puts the talent first for people in its category (the chip) and area (30 km);
    // then talents in categories you liked
    // then the interests chosen at sign-up, then categories you liked
    const likedCats = new Set(list.filter(t => marks.likes.has(t.id)).map(t => t.category_id))
    const wants = new Set(me?.interests || [])
    const mine = where(null, null, me?.settlement)
    const boosted = t => live(t.boost_until) && (!mine || !(p => p && km(mine, p) > BOOST_KM)(where(t.lat, t.lng, t.settlement)))
    return [...l].map(t => ({ ...t, boosted: boosted(t) }))
      .sort((a, b) => (b.boosted - a.boosted) || (wants.has(b.category_id) - wants.has(a.category_id)) || (likedCats.has(b.category_id) - likedCats.has(a.category_id)))
  }, [list, cat, me?.settlement, me?.interests, marks.likes])
  const week = useMemo(() => (list || []).filter(t => live(t.week_until)), [list])
  const top = useMemo(() => (list || []).filter(t => t.rating).sort((a, b) => b.rating - a.rating || b.review_count - a.review_count).slice(0, 8), [list])

  return (
    <section id="home" className="view on" aria-label="גילוי">
      <div className="scroll hide-sb">
        <header className="hero">
          <div className="r1"><h1 className="logo">Talent<i /></h1></div>
          <p className="tagline">בטאלנט לא מחפשים עסקים, מחפשים אנשים מוכשרים.</p>
          <div className="r2"><p className="hello" id="hello">{greeting()}{first ? `, ${first}` : ''} 👋</p><p className="h1">מה בא לכם לגלות היום?</p></div>
        </header>

        <StoryRow onCreate={onCreate} />

        <div className="chips hide-sb" id="chips" role="group" aria-label="סינון לפי קטגוריה">
          {me?.settlement && <button className="chip" aria-pressed={cat === 'near'} onClick={() => setCat('near')}>📍 ב{me.settlement}</button>}
          <button className="chip" aria-pressed={!cat} onClick={() => setCat(null)}>הכל</button>
          {CATEGORIES.map(c => <button key={c.id} className="chip" aria-pressed={cat === c.id} onClick={() => setCat(c.id)}>{catEmoji(c.id)} {c.name}</button>)}
        </div>

        {err && <p className="empty" role="alert">לא הצלחנו לטעון כישרונות. {err}</p>}
        {!list && !err && <p className="empty" aria-busy="true">טוען כישרונות…</p>}

        {!cat && week.length > 0 && <>
          <div className="sec"><h2>🏆 כישרונות השבוע</h2><span>מקודם</span></div>
          <div className="rail hide-sb" id="week">{week.map(t => <TalentCard key={t.id} t={t} kind="card" onNeedJoin={onNeedJoin} />)}</div>
        </>}
        {!cat && top.length > 0 && <>
          <div className="sec"><h2>נבחרים השבוע</h2><span>הדירוג הכי גבוה</span></div>
          <div className="rail hide-sb" id="rail">{top.map(t => <TalentCard key={t.id} t={t} kind="card" onNeedJoin={onNeedJoin} />)}</div>
        </>}

        {shown && <>
          <div className="sec"><h2>בשבילכם</h2><span id="fcount">{marks.likes.size ? `מותאם ל־${marks.likes.size} לייקים שלכם` : `${shown.length} כישרונות`}</span></div>
          {shown.length === 0
            ? <p className="empty">{cat === 'near' ? 'עוד אין כישרונות ביישוב שלכם. הבטא רק מתחילה.' : 'עוד אין כישרונות בקטגוריה הזו. הבטא רק מתחילה.'}</p>
            : <div className="feed" id="feed">{[0, 1].map(c => ( // two real columns: Safari on iPhone draws CSS columns wrong (cards cut or empty)
              <div key={c} className="fcol">{shown.map((t, i) => i % 2 === c && <TalentCard key={t.id} t={t} r={R[i % R.length]} onNeedJoin={onNeedJoin} />)}</div>
            ))}</div>}
        </>}
      </div>
    </section>
  )
}
