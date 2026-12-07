import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'
import { useMarks } from '../lib/marks.jsx'
import { loadPosts, usePosts, timeLeft } from '../lib/posts.js'
import { useTalents } from '../lib/talents.js'
import { Av, G, CAT, SoundBtn, Svg, catEmoji, nis, playVideo, stopVideo, useToast } from '../lib/ui.jsx'
import ReportSheet from '../components/ReportSheet.jsx'

// Reels tab, like the prototype: full-screen vertical feed, "for you" / "favourites"
export default function Reels({ onNeedJoin }) {
  const { list } = usePosts()
  const { list: talents } = useTalents()
  const { saves } = useMarks()
  const [mode, setMode] = useState('all')
  const feed = useRef(null)
  const reels = useMemo(() => (list || []).filter(p => p.kind === 'reel' && (mode === 'all' || saves.has(p.talent_id))), [list, mode, saves])
  const byId = useMemo(() => new Map((talents || []).map(t => [t.id, t])), [talents])

  // only the reel on screen plays
  useEffect(() => {
    const f = feed.current; if (!f) return
    const io = new IntersectionObserver(es => es.forEach(e => {
      e.target.classList.toggle('play', e.isIntersecting)
      const v = e.target.querySelector('video')
      if (v) { if (e.isIntersecting) playVideo(v); else stopVideo(v) }
    }), { root: f, threshold: 0.6 })
    f.querySelectorAll('.reel').forEach(r => io.observe(r))
    return () => io.disconnect()
  }, [reels])

  // swipe right: favourites; swipe left: back to "for you"
  const touch = useRef(null)
  const swipeStart = e => { const t = e.touches[0]; touch.current = e.touches.length === 1 ? { x: t.clientX, y: t.clientY, t: Date.now() } : null }
  const swipeEnd = e => {
    const s = touch.current; touch.current = null
    if (!s || e.target.closest('input,textarea')) return
    const t = e.changedTouches[0], dx = t.clientX - s.x, dy = t.clientY - s.y
    if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5 || Date.now() - s.t > 800) return
    const m = dx > 0 ? 'fav' : 'all'
    if (m !== mode) { setMode(m); if (feed.current) feed.current.scrollTop = 0 }
  }

  const head = (
    <div className="lbl">
      <button type="button" aria-pressed={mode === 'all'} onClick={() => setMode('all')}>בשבילכם</button>
      <button type="button" aria-pressed={mode === 'fav'} onClick={() => setMode('fav')}>מועדפים</button>
    </div>
  )
  return (
    <section id="reels" className="view on" aria-label="רילס">
      <div className="reels hide-sb" id="rfeed" ref={feed} onTouchStart={swipeStart} onTouchEnd={swipeEnd}>
        {list && !reels.length && (
          <article className="reel" style={{ display: 'flex' }}>
            <div className="rempty">
              <b>{mode === 'fav' ? 'עוד אין רילס של מועדפים' : 'עוד אין רילס'}</b>
              <p>{mode === 'fav' ? 'שמרו כישרונות למועדפים, והרילס שלהם יופיעו כאן.' : 'כשכישרונות יעלו רילס, הם יופיעו כאן. רילס נשאר 7 ימים.'}</p>
              {mode === 'fav' && <button className="btn soft" onClick={() => setMode('all')}>לכל הרילס</button>}
            </div>
            {head}
          </article>
        )}
        {!list && <article className="reel" style={{ display: 'flex' }}><div className="rempty" aria-busy="true"><p>טוען רילס…</p></div></article>}
        {reels.map(p => <Reel key={p.id} p={p} t={byId.get(p.talent_id)} head={head} onNeedJoin={onNeedJoin} />)}
      </div>
    </section>
  )
}

function Reel({ p, t, head, onNeedJoin }) {
  const { me } = useAuth()
  const marks = useMarks()
  const toast = useToast()
  const nav = useNavigate()
  const [burst, setBurst] = useState(0)
  const [reporting, setReporting] = useState(false)
  const own = me?.id === p.talent_id
  const g = G[CAT[p.category_id]?.g ?? 0]
  const liked = marks.likes.has(p.talent_id), saved = marks.saves.has(p.talent_id)

  const mark = kind => async () => {
    if (!me?.role) return onNeedJoin(kind === 'likes' ? 'כדי לעשות לייק, נרשמים עם קוד הזמנה' : 'כדי לשמור למועדפים, נרשמים עם קוד הזמנה')
    try { const on = await marks.toggle(kind, p.talent_id); if (kind === 'saves') toast(on ? 'נשמר למועדפים' : 'הוסר מהמועדפים') } catch (x) { toast(x.message) }
  }
  const share = async () => {
    const url = `${location.origin}${location.pathname}#/t/${p.talent_id}`
    try { if (navigator.share) await navigator.share({ title: p.display_name, url }); else { await navigator.clipboard.writeText(url); toast('הקישור הועתק') } } catch { /* cancelled */ }
  }
  const remove = async () => {
    if (!confirm('למחוק את הרילס?')) return
    try { await api.removePost(p); await loadPosts(true); toast('הרילס נמחק') } catch (x) { toast(x.message) }
  }
  const report = async reason => {
    setReporting(false)
    try { await api.report(me.id, 'media', p.id, reason); toast('הדיווח נשלח. תודה, נבדוק אותו.') } catch (x) { toast(x.message) }
  }
  const dbl = e => { if (e.target.closest('button')) return; if (!liked) mark('likes')(); setBurst(Date.now()) }

  return (
    <article className="reel" aria-label={`רילס של ${p.display_name}`} onDoubleClick={dbl}>
      <div className="bg" style={p.url ? undefined : { backgroundImage: `linear-gradient(160deg,${g[0]},${g[1]} 45%,${G[((CAT[p.category_id]?.g ?? 0) + 3) % 6][1]})` }}>
        {p.url
          ? (p.media_type === 'video'
            ? <video data-snd src={p.url} muted loop playsInline preload="metadata" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }} />
            : <img src={p.url} alt="" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }} />)
          : <span className="e">{catEmoji(p.category_id)}</span>}
      </div>
      <div className="shade" />
      <div className="bar"><i /></div>
      {head}
      <div className="cap">
        <div className="who">
          <Av name={p.display_name} url={p.avatar_url} cls="sm" seed={p.talent_id} /><b>{p.display_name}</b>
          {!own && <button className="follow" aria-pressed={saved} onClick={mark('saves')}>{saved ? '✓ במועדפים' : '＋ מועדפים'}</button>}
        </div>
        {(p.caption || p.headline) && <p>{p.caption || p.headline}</p>}
        <div className="pills">
          {p.settlement && <span>📍 {p.settlement}</span>}
          {t?.rating ? <span>★ {Number(t.rating).toFixed(1)}</span> : <span>חדש בטאלנט</span>}
          {p.is_demo && <span>🎭 דוגמה</span>}
          {own && <span>⏱️ {timeLeft(p.expires_at)}</span>}
        </div>
        <button className="btn cta" onClick={() => nav(`/t/${p.talent_id}`)}>{t?.min_price != null ? `הזמינו מ־${nis(t.min_price)}` : 'לפרטים ולהזמנה'}</button>
      </div>
      <div className="rrail">
        <button aria-pressed={liked} aria-label="אהבתי" onClick={mark('likes')}><Svg name="heart" />לייק</button>
        <button data-fav="" aria-pressed={saved} aria-label="שמירה למועדפים" onClick={mark('saves')}><Svg name="book" />שמירה</button>
        <button aria-label="שיתוף" onClick={share}><Svg name="share" />שיתוף</button>
        {p.url && p.media_type === 'video' && <SoundBtn cls="" label />}
        {own
          ? <button aria-label="מחיקת הרילס" onClick={remove}><Svg name="x" />מחיקה</button>
          : me?.role && <button aria-label="דיווח על הרילס" onClick={() => setReporting(true)}><Svg name="flag" />דיווח</button>}
      </div>
      {burst > 0 && <div key={burst} className="burst">♥</div>}
      {reporting && <ReportSheet what={`הרילס של ${p.display_name}`} onPick={report} onClose={() => setReporting(false)} />}
    </article>
  )
}
