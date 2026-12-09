import { useNavigate } from 'react-router-dom'
import { Art, Svg, cover, nis, useToast } from '../lib/ui.jsx'
import { useMarks } from '../lib/marks.jsx'
import { useAuth } from '../lib/auth.jsx'

// The prototype's discover card: "card" in the rail, "pin" in the feed
export default function TalentCard({ t, kind = 'pin', r = 1.3, onNeedJoin }) {
  const nav = useNavigate()
  const { me } = useAuth()
  const marks = useMarks()
  const toast = useToast()
  const title = t.headline || t.display_name
  const price = t.min_price != null ? `החל מ־${nis(t.min_price)}` : null
  const open = () => nav(`/t/${t.id}`)
  const mark = kind2 => async e => {
    e.stopPropagation()
    if (!me?.role) return onNeedJoin(kind2 === 'likes' ? 'כדי לעשות לייק, נרשמים עם קוד הזמנה' : 'כדי לשמור למועדפים, נרשמים עם קוד הזמנה')
    try {
      const on = await marks.toggle(kind2, t.id)
      if (kind2 === 'saves') toast(on ? 'נשמר למועדפים' : 'הוסר מהמועדפים')
    } catch (x) { toast(x.message) }
  }
  return (
    <article className={kind}>
      <div className="ph" style={kind === 'pin' ? { '--r': r } : undefined}>
        <button className="tile" aria-label={[title, t.display_name, price].filter(Boolean).join(', ')} onClick={open}>
          {(() => { const c = cover(t); return <Art cat={t.category_id} src={c?.url} video={c?.type === 'video'} /> })()}
        </button>
        <button className="heart" aria-pressed={marks.likes.has(t.id)} aria-label={`אהבתי: ${title}`} onClick={mark('likes')}><Svg name="heart" /></button>
        <button className="heart bm" aria-pressed={marks.saves.has(t.id)} aria-label={`שמירה למועדפים: ${title}`} onClick={mark('saves')}><Svg name="book" /></button>
        {price && <span className="price">{price}</span>}
      </div>
      <div className="meta">
        <b>{title}</b>
        <div className="sub">{t.display_name}</div>
        <div className="sub">
          {t.rating ? <><span className="rate">{Number(t.rating).toFixed(1)}</span><span>({t.review_count})</span></> : <span>חדש בטאלנט</span>}
          {t.settlement && <span>· {t.settlement}</span>}
        </div>
        {t.boosted && <span className="tag promo">🚀 מקודם</span>}
        {t.shabbat_keeper && <span className="tag shb">🕯️ שומר שבת ומועדים</span>}
        {t.is_demo && <span className="tag demo-tag">🎭 כישרון לדוגמה</span>}
      </div>
    </article>
  )
}
