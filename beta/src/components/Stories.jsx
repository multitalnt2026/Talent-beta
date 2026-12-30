import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../lib/api.js'
import { LIMITS } from '../lib/media.js'
import { useAuth } from '../lib/auth.jsx'
import { useMarks } from '../lib/marks.jsx'
import { ago, loadPosts, markSeen, seenStories, timeLeft, usePosts } from '../lib/posts.js'
import { Art, Av, G, CAT, Sheet, SoundBtn, Svg, catEmoji, playVideo, useToast } from '../lib/ui.jsx'

const FRAME_MS = 5000

// Stories row at the top of discover: your own first, then saved talents, unwatched before watched
export function StoryRow({ onCreate }) {
  const { me } = useAuth()
  const { saves } = useMarks()
  const { list } = usePosts()
  const [open, setOpen] = useState(null)
  const [seen, setSeen] = useState(seenStories)
  const groups = useMemo(() => {
    const by = new Map()
    ;(list || []).filter(p => p.kind === 'story').slice().reverse().forEach(p => {
      if (!by.has(p.talent_id)) by.set(p.talent_id, { id: p.talent_id, name: p.display_name, avatar: p.avatar_url, cat: p.category_id, f: [] })
      by.get(p.talent_id).f.push(p)
    })
    const gs = [...by.values()].map(g => ({ ...g, own: g.id === me?.id, seen: g.f.every(p => seen.has(p.id)) }))
    const rank = g => (g.own ? 0 : 10) + (g.seen ? 5 : 0) + (saves.has(g.id) ? 0 : 1)
    return gs.sort((a, b) => rank(a) - rank(b))
  }, [list, me?.id, saves, seen])
  const isTalent = me?.role === 'talent'
  const mine = groups.find(g => g.own)
  if (!groups.length && !isTalent) return null

  return <>
    <div className="stories hide-sb" id="stories" aria-label="סטוריז">
      {isTalent && !mine && (
        <button className="sto add" aria-label="הוספת סטורי" onClick={() => onCreate('story')}>
          <span className="ring"><span className="in"><Av name={me.display_name} url={me.avatar_url} seed={me.id} /></span></span>
          <span className="nm">הסטורי שלכם</span><span className="pl">+</span>
        </button>
      )}
      {groups.map((g, k) => (
        <button key={g.id} className={`sto${g.seen ? ' seen' : ''}`} aria-label={g.own ? 'הסטורי שלכם' : `סטורי של ${g.name}`} onClick={() => setOpen(k)}>
          <span className="ring"><span className="in">{g.avatar ? <img src={g.avatar} alt="" /> : <Art cat={g.cat} />}</span></span>
          <span className="nm">{g.own ? 'הסטורי שלכם' : g.name}</span>
          {g.own && <span className="pl" role="button" aria-label="סטורי נוסף" onClick={e => { e.stopPropagation(); onCreate('story') }}>+</span>}
        </button>
      ))}
    </div>
    {open != null && <StoryViewer groups={groups} start={open} onClose={() => { setOpen(null); setSeen(seenStories()) }} />}
  </>
}

// one talent's stories as a viewer group (oldest first), or null if none in the last 24 hours
export function storyGroup(list, t, meId) {
  const f = (list || []).filter(p => p.kind === 'story' && p.talent_id === t.id).slice().reverse()
  return f.length ? { id: t.id, name: t.display_name, avatar: t.avatar_url, cat: t.category_id, f, own: t.id === meId } : null
}

// fromDetails: opened from the talent details, so "לפרטים" just closes back to them
export function StoryViewer({ groups, start, onClose, fromDetails }) {
  const { me } = useAuth()
  const marks = useMarks()
  const toast = useToast()
  const nav = useNavigate()
  const [gi, setGi] = useState(start)
  const [fi, setFi] = useState(0)
  const [paused, setPaused] = useState(false)
  const [msg, setMsg] = useState('')
  const timer = useRef(0)
  const g = groups[gi]
  const f = g?.f[fi]

  const next = () => {
    if (!g) return
    markSeen([f.id])
    if (fi + 1 < g.f.length) setFi(fi + 1)
    else if (gi + 1 < groups.length) { setGi(gi + 1); setFi(0) }
    else onClose()
  }
  const prev = () => { if (fi > 0) setFi(fi - 1); else if (gi > 0) { setGi(gi - 1); setFi(0) } }

  useEffect(() => {
    clearTimeout(timer.current)
    if (!f || paused) return
    // a video plays to its end (up to 15 seconds); a photo stays 5 seconds
    if (f.media_type !== 'video' || !f.url) timer.current = setTimeout(next, FRAME_MS)
    return () => clearTimeout(timer.current)
  }, [gi, fi, paused])
  useEffect(() => { if (!g) onClose() }, [g])
  if (!g || !f) return null

  const like = async () => {
    if (!me?.role) return toast('כדי לעשות לייק, נרשמים עם קוד הזמנה')
    try { await marks.toggle('likes', g.id) } catch (x) { toast(x.message) }
  }
  const reply = async e => {
    e.preventDefault()
    const s = msg.trim(); if (!s) return
    if (!me?.role) return toast('כדי לשלוח הודעה, נרשמים עם קוד הזמנה')
    try {
      const conv = await api.openConversation(g.id)
      onClose(); nav(`/chat/${conv}`, { state: { draft: `↩︎ על הסטורי${f.caption ? ` „${f.caption}”` : ''}: ${s}` } })
    } catch (x) { toast(x.message) }
  }
  const remove = async () => {
    if (!confirm('למחוק את הסטורי?')) return
    try { await api.removePost(f); await loadPosts(true); toast('הסטורי נמחק'); onClose() } catch (x) { toast(x.message) }
  }
  const cg = G[CAT[g.cat]?.g ?? 0]

  return (
    <Sheet cls="full" swipe label="סטורי" onClose={onClose}>
      <div id="stv-in" className={paused ? 'paused' : ''} style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', background: '#000', color: '#fff' }}
        onPointerDown={e => { if (!e.target.closest('.sfoot,.shd')) setPaused(true) }}
        onPointerUp={() => setPaused(false)} onPointerCancel={() => setPaused(false)}>
        <div className="sframe" id="sv-frame">
          {f.url
            ? (f.media_type === 'video'
              ? <video key={f.id} data-snd src={f.url} poster={f.cover_path ? api.mediaUrl(f.cover_path) : undefined} playsInline preload="auto" onEnded={next}
                  onTimeUpdate={e => { if (e.currentTarget.currentTime > LIMITS.sec + 0.5) next() }} ref={v => { if (v) paused ? v.pause() : playVideo(v) }} />
              : <img key={f.id} src={f.url} alt="" />)
            : <div className="bgx" style={{ background: `radial-gradient(circle at 30% 20%,rgba(255,255,255,.45),transparent 50%),linear-gradient(160deg,${cg[0]},${cg[1]})` }}><span>{catEmoji(g.cat)}</span></div>}
          {f.caption && <div className="scap"><span>{f.caption}</span></div>}
        </div>
        <div className="ssegs" aria-hidden="true">
          {g.f.map((p, k) => <i key={p.id + (k === fi ? fi : '')} className={k < fi ? 'done' : k === fi ? 'cur' : ''}><b style={k === fi ? { animationPlayState: paused ? 'paused' : 'running', animationDuration: f.media_type === 'video' && f.url ? `${Math.min(LIMITS.sec, (f.duration_ms || LIMITS.sec * 1000) / 1000)}s` : '5s' } : undefined} /></i>)}
        </div>
        <div className="shd">
          <Av name={g.name} url={g.avatar} cls="sm" seed={g.id} />
          <div><b>{g.own ? 'הסטורי שלכם' : g.name}</b><small>{ago(f.created_at)}</small></div>
          {f.media_type === 'video' && f.url && <SoundBtn cls="icon-btn" />}
          <button className="icon-btn" aria-label="סגירת סטורי" onClick={onClose}><Svg name="x" /></button>
        </div>
        <button className="szone prev" aria-label="הקודם" onClick={prev} />
        <button className="szone next" aria-label="הבא" onClick={next} />
        <form className="sfoot" onSubmit={reply}>
          {g.own ? <>
            <div className="views" style={{ flex: 1 }}>⏱️ נעלם {timeLeft(f.expires_at)}</div>
            <button type="button" className="btn mini ghost" style={{ color: '#fff', borderColor: 'rgba(255,255,255,.5)' }} onClick={remove}>מחיקה</button>
          </> : <>
            <input value={msg} onChange={e => setMsg(e.target.value)} onFocus={() => setPaused(true)} onBlur={() => { if (!msg) setPaused(false) }}
              placeholder={`שלחו הודעה ל${g.name}…`} aria-label="תגובה לסטורי" />
            <button type="button" className="ic" aria-pressed={marks.likes.has(g.id)} aria-label="אהבתי" onClick={like} style={{ background: 'none', border: 0, color: marks.likes.has(g.id) ? 'var(--cta)' : '#fff', minWidth: 44, minHeight: 44 }}><Svg name="heart" /></button>
            <button type="button" className="btn mini" onClick={() => { onClose(); if (!fromDetails) nav(`/t/${g.id}`) }}>לפרטים</button>
          </>}
        </form>
      </div>
    </Sheet>
  )
}
