import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { api } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'
import { useMarks } from '../lib/marks.jsx'
import { ago, loadPosts, usePosts, timeLeft } from '../lib/posts.js'
import { useTalents } from '../lib/talents.js'
import { Av, G, CAT, Sheet, SoundBtn, Svg, catEmoji, nis, playVideo, stopVideo, useToast } from '../lib/ui.jsx'
import ReportSheet from '../components/ReportSheet.jsx'
import { preloadNext, quietPlayback } from '../lib/media.js'

// Only the reel on screen plays, and nothing plays while something is open on top.
// Only the reel on screen and the next one have a video element at all (the rest show their cover), so scrolling
// through 20 reels downloads covers, not 20 videos. Data saver / reduce motion: nothing starts by itself.
export function useReelPlayback(feed, deps, paused) {
  const [active, setActive] = useState(0)
  useEffect(() => {
    const f = feed.current; if (!f) return
    const io = new IntersectionObserver(es => es.forEach(e => {
      e.target.classList.toggle('play', e.isIntersecting)
      if (e.isIntersecting && e.target.dataset.i) setActive(+e.target.dataset.i)
      // a reel on screen counts as a view (once a day per person, counted on the server)
      if (e.isIntersecting && e.target.dataset.post) api.logView(e.target.dataset.talent, e.target.dataset.post).catch(() => {})
      const v = e.target.querySelector('video')
      if (v) { if (e.isIntersecting && !f.dataset.paused && !quietPlayback()) playVideo(v); else stopVideo(v) }
    }), { root: f, threshold: 0.6 })
    f.querySelectorAll('.reel').forEach(r => io.observe(r))
    return () => io.disconnect()
  }, deps) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const f = feed.current; if (!f) return
    if (paused) { f.dataset.paused = '1'; f.querySelectorAll('video').forEach(stopVideo) }
    else { delete f.dataset.paused; const v = f.querySelector('.reel.play video'); if (v && !quietPlayback()) playVideo(v) }
  }, [paused, feed])
  return active
}

// Reels tab, like the prototype: full-screen vertical feed, "for you" / "favourites"
export default function Reels({ onNeedJoin }) {
  const { list } = usePosts()
  const { list: talents } = useTalents()
  const { saves } = useMarks()
  const [mode, setMode] = useState('all')
  const feed = useRef(null)
  const reels = useMemo(() => (list || []).filter(p => p.kind === 'reel' && (mode === 'all' || saves.has(p.talent_id))), [list, mode, saves])
  const byId = useMemo(() => new Map((talents || []).map(t => [t.id, t])), [talents])
  // talent details open on top of the reels (/reels/t/:id): pause, and come back to the same reel on close
  const loc = useLocation()
  const active = useReelPlayback(feed, [reels], loc.pathname !== '/reels')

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
        {reels.map((p, i) => <Reel key={p.id} i={i} near={i === active || i === active + 1} on={i === active} p={p} t={byId.get(p.talent_id)} head={head} onNeedJoin={onNeedJoin} />)}
      </div>
    </section>
  )
}

export function Reel({ p, t, head, onNeedJoin, onDetails, i = 0, near = true, on = false }) {
  const { me } = useAuth()
  const marks = useMarks()
  const toast = useToast()
  const nav = useNavigate()
  const [burst, setBurst] = useState(0)
  const [reporting, setReporting] = useState(false)
  const [talk, setTalk] = useState(false)
  const [like, setLike] = useState({ on: !!p.liked, n: p.like_count || 0 })
  const [cmts, setCmts] = useState(p.comment_count || 0)
  const own = me?.id === p.talent_id
  const g = G[CAT[p.category_id]?.g ?? 0]
  const saved = marks.saves.has(p.talent_id)

  // a like on this reel (with a count), not on the talent
  const likePost = async (force) => {
    if (!me?.role) return onNeedJoin('כדי לעשות לייק, נרשמים עם קוד הזמנה')
    const on = force ?? !like.on
    if (on === like.on) return
    const was = like
    const next = { on, n: Math.max(0, like.n + (on ? 1 : -1)) }
    setLike(next); p.liked = next.on; p.like_count = next.n
    try { await api.likePost(p.id, on) } catch (x) { setLike(was); p.liked = was.on; p.like_count = was.n; toast(x.message) }
  }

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
  const dbl = e => { if (e.target.closest('button')) return; if (!me?.role) return likePost(); likePost(true); setBurst(Date.now()) }

  return (
    <article className="reel" data-i={i} data-post={p.id} data-talent={p.talent_id} aria-label={`רילס של ${p.display_name}`} onDoubleClick={dbl}>
      <div className="bg" style={p.url ? undefined : { backgroundImage: `linear-gradient(160deg,${g[0]},${g[1]} 45%,${G[((CAT[p.category_id]?.g ?? 0) + 3) % 6][1]})` }}>
        {p.url
          ? (p.media_type === 'video'
            ? <ReelVideo p={p} near={near} on={on} />
            : <img src={p.url} alt="" loading={near ? 'eager' : 'lazy'} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }} />)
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
        <button className="btn cta" onClick={() => onDetails ? onDetails() : nav(`/reels/t/${p.talent_id}`)}>{t?.min_price != null ? `הזמינו מ־${nis(t.min_price)}` : 'לפרטים ולהזמנה'}</button>
      </div>
      <div className="rrail">
        <button aria-pressed={like.on} aria-label={`אהבתי · ${like.n} לייקים`} onClick={() => likePost()}><Svg name="heart" /><span className="n">{count(like.n)}</span></button>
        <button aria-label={`תגובות · ${cmts}`} onClick={() => setTalk(true)}><Svg name="chat" /><span className="n">{count(cmts)}</span></button>
        <button data-fav="" aria-pressed={saved} aria-label="שמירה למועדפים" onClick={mark('saves')}><Svg name="book" />שמירה</button>
        <button aria-label="שיתוף" onClick={share}><Svg name="share" />שיתוף</button>
        {p.url && p.media_type === 'video' && <SoundBtn cls="" label />}
        {own
          ? <button aria-label="מחיקת הרילס" onClick={remove}><Svg name="x" />מחיקה</button>
          : me?.role && <button aria-label="דיווח על הרילס" onClick={() => setReporting(true)}><Svg name="flag" />דיווח</button>}
      </div>
      {burst > 0 && <div key={burst} className="burst">♥</div>}
      {reporting && <ReportSheet what={`הרילס של ${p.display_name}`} onPick={report} onClose={() => setReporting(false)} />}
      {talk && <Comments p={p} own={own} onCount={n => { setCmts(n); p.comment_count = n }} onNeedJoin={onNeedJoin} onClose={() => setTalk(false)} />}
    </article>
  )
}

// 1234 → "1.2K", like the big apps
const count = n => n >= 1e4 ? `${Math.round(n / 1e3)}K` : n >= 1e3 ? `${(n / 1e3).toFixed(1).replace('.0', '')}K` : String(n)

// Comments on a reel. Anyone signed up can comment and like comments.
// Only the talent who posted the reel can reply, and replies show under the comment (checked on the server too).
function Comments({ p, own, onCount, onNeedJoin, onClose }) {
  const { me } = useAuth()
  const toast = useToast()
  const [list, setList] = useState(null)
  const [text, setText] = useState('')
  const [to, setTo] = useState(null) // the comment being answered
  const [busy, setBusy] = useState(false)
  const box = useRef(null)
  const load = () => api.comments(p.id).then(l => { setList(l); onCount(l.length) }).catch(x => { toast(x.message); setList(l => l || []) })
  useEffect(() => { load() }, [p.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const tops = (list || []).filter(c => !c.parent_id)
  const replies = id => (list || []).filter(c => c.parent_id === id)

  const send = async e => {
    e.preventDefault()
    const b = text.trim(); if (!b || busy) return
    setBusy(true)
    try { await api.addComment(p.id, b, to?.id); setText(''); setTo(null); await load() }
    catch (x) { toast(/only the talent/.test(x.message) ? 'רק הכישרון שהעלה את הרילס יכול/ה להשיב לתגובות' : x.message) }
    finally { setBusy(false) }
  }
  const likeC = async c => {
    if (!me?.role) return onNeedJoin('כדי לעשות לייק, נרשמים עם קוד הזמנה')
    const on = !c.liked
    setList(l => l.map(x => x.id === c.id ? { ...x, liked: on, like_count: x.like_count + (on ? 1 : -1) } : x))
    try { await api.likeComment(c.id, on) } catch (x) { toast(x.message); load() }
  }
  const remove = async c => {
    if (!confirm('למחוק את התגובה?')) return
    try { await api.removeComment(c.id); await load() } catch (x) { toast(x.message) }
  }
  const answer = c => { setTo(c); setTimeout(() => box.current?.focus(), 50) }

  const row = (c, reply) => (
    <li key={c.id} className={`cm${reply ? ' rep' : ''}`}>
      <Av name={c.display_name} url={c.avatar_url} cls="sm" seed={c.user_id} />
      <div className="cb">
        <div className="ch"><b>{c.display_name || 'משתמש/ת'}</b>{c.by_talent && <span className="crt">הכישרון</span>}<small>{ago(c.created_at)}</small></div>
        <p>{c.body}</p>
        <div className="ca">
          {own && !reply && <button type="button" onClick={() => answer(c)}>השב</button>}
          {(c.user_id === me?.id || own) && <button type="button" onClick={() => remove(c)}>מחיקה</button>}
        </div>
      </div>
      <button type="button" className="cl" aria-pressed={!!c.liked} aria-label={`לייק לתגובה · ${c.like_count}`} onClick={() => likeC(c)}>
        <Svg name="heart" />{c.like_count > 0 && <small>{count(c.like_count)}</small>}
      </button>
    </li>
  )

  return (
    <Sheet onClose={onClose} labelledBy="cm-t">
      <div className="grab" aria-hidden="true" />
      <div className="shead"><div className="tx"><b id="cm-t">תגובות{list ? ` · ${list.length}` : ''}</b>
        <small style={{ display: 'block' }}>{own ? 'רק אתם יכולים להשיב לתגובות על הרילס שלכם' : `רק ${p.display_name} יכול/ה להשיב לתגובות`}</small></div>
        <button className="icon-btn" aria-label="סגירה" onClick={onClose}><Svg name="x" /></button></div>
      <div className="sbody cms">
        {!list && <p className="empty" aria-busy="true">טוען…</p>}
        {list?.length === 0 && <p className="empty">עוד אין תגובות. {me?.role ? 'תהיו הראשונים!' : ''}</p>}
        <ul className="cml">
          {tops.map(c => <li key={c.id} className="cmg"><ul>
            {row(c)}
            {replies(c.id).map(r => row(r, true))}
          </ul></li>)}
        </ul>
      </div>
      {me?.role
        ? <form className="send cmf" onSubmit={send}>
          {to && <div className="cto">משיבים ל{to.display_name} <button type="button" aria-label="ביטול התשובה" onClick={() => setTo(null)}>✕</button></div>}
          <label className="sr" htmlFor="cm-in">כתבו תגובה</label>
          <textarea id="cm-in" ref={box} rows={1} maxLength={500} enterKeyHint="enter" placeholder={to ? 'כתבו תשובה…' : 'הוסיפו תגובה…'} value={text} onChange={e => setText(e.target.value)} />
          <button type="submit" aria-label="פרסום התגובה" disabled={!text.trim() || busy}><Svg name="send" /></button>
        </form>
        : <div className="cmf-g"><button className="btn" onClick={() => onNeedJoin('כדי להגיב, נרשמים עם קוד הזמנה')}>הרשמה כדי להגיב</button></div>}
    </Sheet>
  )
}

// One talent's reels, full screen, opened from the talent details by swiping right-to-left (or the "רילס" button).
// Back: the "לפרטים" button, a left-to-right swipe, or pulling down from the first reel.
export function TalentReels({ t, onClose, onNeedJoin }) {
  const { list } = usePosts()
  const feed = useRef(null)
  const reels = useMemo(() => (list || []).filter(p => p.kind === 'reel' && p.talent_id === t.id), [list, t.id])
  const active = useReelPlayback(feed, [reels], false)
  const touch = useRef(null)
  const start = e => { const p = e.touches[0]; touch.current = e.touches.length === 1 && !e.target.closest('.rrail,.cap button,.thead') ? { x: p.clientX, y: p.clientY, t: Date.now() } : null }
  const end = e => {
    const s0 = touch.current; touch.current = null; if (!s0) return
    const p = e.changedTouches[0], dx = p.clientX - s0.x, dy = p.clientY - s0.y
    if (dx > 60 && dx > Math.abs(dy) * 1.5 && Date.now() - s0.t < 800) onClose()
  }
  const first = (t.display_name || '').split(' ')[0]
  return (
    <Sheet cls="full trl fromr" swipe label={`הרילס של ${t.display_name}`} onClose={onClose}>
      <div className="reels hide-sb" ref={feed} onTouchStart={start} onTouchEnd={end}>
        {reels.map((p, i) => <Reel key={p.id} i={i} near={i === active || i === active + 1} on={i === active} p={p} t={t} head={null} onNeedJoin={onNeedJoin} onDetails={onClose} />)}
      </div>
      <div className="thead">
        <button type="button" className="rback" aria-label={`חזרה לפרטים של ${t.display_name}`} onClick={onClose}><Svg name="back" />לפרטים</button>
        <b>הרילס של {first}</b>
      </div>
      <div className="thint" aria-hidden="true">החליקו ימינה לפרטים · משכו למטה ליציאה</div>
    </Sheet>
  )
}

// A reel's video: the cover until it is near the screen; then the video (the next one only loads its start).
// When it leaves, the element is removed, which frees the phone's memory. Data saver / reduce motion: a play button.
const FILL = { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }
function ReelVideo({ p, near, on }) {
  const poster = p.cover_path ? api.mediaUrl(p.cover_path) : undefined
  const ref = useRef(null)
  const [tap, setTap] = useState(false)
  const quiet = quietPlayback()
  useEffect(() => {
    const v = ref.current; if (!v) return
    if (on && (!quiet || tap) && !v.closest('[data-paused]')) playVideo(v)
    if (!on) { stopVideo(v); setTap(false) }
  }, [on, near, tap, quiet])
  if (!near) return poster ? <img src={poster} alt="" loading="lazy" style={FILL} /> : null
  return <>
    <video ref={ref} data-snd src={p.url} poster={poster} muted loop playsInline preload={on ? 'auto' : preloadNext()} style={FILL} />
    {on && quiet && !tap && <button type="button" className="rplay" aria-label="הפעלת הסרטון" onClick={e => { e.stopPropagation(); setTap(true) }}>▶</button>}
  </>
}
