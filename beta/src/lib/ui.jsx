// Small building blocks shared by the screens, copied from the prototype's look
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { IC } from './icons.js'
import { api, catName } from './api.js'

// Prototype palette and category emojis
export const G = [['#bfece7', '#4fb8b0'], ['#ffd3c4', '#ff8f73'], ['#fff0b8', '#f2c14e'], ['#d6e4ff', '#8fa8e8'], ['#e6d7f7', '#b69be0'], ['#c9f1d4', '#6cc48a']]
export const CAT = {
  crafts: { e: '🎨', g: 4 },
  beauty: { e: '💄', g: 1 },
  lessons: { e: '📚', g: 3 },
  sport: { e: '🏄', g: 0 },
  activity: { e: '🧭', g: 2 }
}
export const catEmoji = id => CAT[id]?.e || '✨'
export const catLabel = id => `${catEmoji(id)} ${catName(id)}`

export const nis = n => '₪' + Number(n || 0).toLocaleString('he-IL')
export const initials = n => (n || '?').trim().split(/\s+/).map(w => w[0]).slice(0, 2).join('')
// A stable colour per person, so the same talent always gets the same avatar
export const hue = s => [...String(s || '')].reduce((a, c) => a + c.charCodeAt(0), 0) % 6

export function Svg({ name, size }) {
  return <svg className="i" viewBox="0 0 24 24" aria-hidden="true" width={size} height={size} dangerouslySetInnerHTML={{ __html: IC[name] }} />
}

// Talent photos and videos, with ready-to-show URLs. The cover is the first photo.
export const mediaList = t => (t?.media || []).map(m => ({ ...m, url: api.mediaUrl(m.path) }))
export const cover = t => { const l = mediaList(t); return l.find(m => m.type === 'image') || l[0] || null }

export function Art({ cat, emoji, src, video }) {
  if (src && video) return <video className="art" src={src} muted loop autoPlay playsInline aria-hidden="true" />
  if (src) return <img className="art" src={src} alt="" loading="lazy" />
  const g = G[CAT[cat]?.g ?? 0]
  return (
    <div className="art" aria-hidden="true"
      style={{ background: `radial-gradient(circle at 28% 18%,rgba(255,255,255,.6),transparent 55%),linear-gradient(145deg,${g[0]},${g[1]})` }}>
      <span>{emoji || catEmoji(cat)}</span>
    </div>
  )
}

export function Av({ name, url, cls = '', seed }) {
  const g = G[hue(seed ?? name)]
  return (
    <div className={`av ${cls}`} aria-hidden="true" style={{ background: `linear-gradient(145deg,${g[0]},${g[1]})` }}>
      {url ? <img src={url} alt="" /> : initials(name)}
    </div>
  )
}

// Toast, same element and behaviour as the prototype (#toast popover)
const ToastCtx = createContext(() => {})
export const useToast = () => useContext(ToastCtx)
export function ToastProvider({ children }) {
  const ref = useRef(null)
  const [msg, setMsg] = useState('')
  const timer = useRef(0)
  const show = useCallback(t => {
    setMsg(t)
    const e = ref.current; if (!e) return
    try { e.hidePopover(); e.showPopover() } catch { /* old browsers */ }
    requestAnimationFrame(() => e.classList.add('on'))
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      e.classList.remove('on')
      setTimeout(() => { if (!e.classList.contains('on')) try { e.hidePopover() } catch { /* ignore */ } }, 250)
    }, 2600)
  }, [])
  return (
    <ToastCtx.Provider value={show}>
      {children}
      <div id="toast" ref={ref} role="status" popover="manual"><span>{msg}</span></div>
    </ToastCtx.Provider>
  )
}

// <dialog> that opens as a modal when mounted, and calls onClose on Esc / backdrop
export function Sheet({ cls = 'sheet', onClose, children, label, labelledBy, swipe = cls === 'sheet' }) {
  const ref = useRef(null)
  const closeRef = useRef(onClose); closeRef.current = onClose
  useEffect(() => {
    const d = ref.current
    if (d && !d.open) { try { d.showModal() } catch { d.setAttribute('open', '') } }
  }, [])
  // Drag down to close: from anywhere on the sheet, as long as the content under the finger is scrolled to the top.
  // Sideways swipes (photo galleries) and text fields are left alone.
  useEffect(() => {
    const d = ref.current
    if (!d || !swipe) return
    let on = false, drag = false, moved = false, y0 = 0, x0 = 0, t0 = 0, dy = 0
    const scrolled = el => {
      for (let n = el; n && n !== d; n = n.parentElement) if (n.scrollTop > 0 && n.scrollHeight > n.clientHeight) return true
      return false
    }
    const start = e => {
      moved = false
      if (e.touches.length !== 1 || e.target.closest('input,textarea,select,[data-noswipe]') || scrolled(e.target)) return
      on = true; drag = false; dy = 0; y0 = e.touches[0].clientY; x0 = e.touches[0].clientX; t0 = Date.now()
    }
    const move = e => {
      if (!on) return
      const y = e.touches[0].clientY - y0, x = e.touches[0].clientX - x0
      if (!drag) {
        if ((Math.abs(x) > 10 && Math.abs(x) > Math.abs(y)) || y < -6) { on = false; return }
        if (y < 10) return
        drag = moved = true; d.style.transition = 'none'
      }
      e.preventDefault()
      dy = Math.max(0, y - 10); d.style.transform = `translateY(${dy}px)`
    }
    const end = () => {
      if (!on) return
      on = false
      if (!drag) return
      drag = false
      const h = d.offsetHeight, fast = dy / Math.max(1, Date.now() - t0) > 0.6
      if (dy > Math.min(130, h * 0.25) || (fast && dy > 40)) {
        d.style.transition = 'transform .18s ease-in'; d.style.transform = `translateY(${h}px)`
        setTimeout(() => closeRef.current(), 170)
      } else { d.style.transition = 'transform .2s ease-out'; d.style.transform = '' }
    }
    const click = e => { if (moved) { e.stopPropagation(); e.preventDefault(); moved = false } } // a drag is not a tap
    d.addEventListener('touchstart', start, { passive: true })
    d.addEventListener('touchmove', move, { passive: false })
    d.addEventListener('touchend', end); d.addEventListener('touchcancel', end)
    d.addEventListener('click', click, true)
    return () => {
      d.removeEventListener('touchstart', start); d.removeEventListener('touchmove', move)
      d.removeEventListener('touchend', end); d.removeEventListener('touchcancel', end); d.removeEventListener('click', click, true)
    }
  }, [swipe])
  return (
    <dialog ref={ref} className={cls} aria-label={label} aria-labelledby={labelledBy}
      onCancel={e => { e.preventDefault(); onClose() }}
      onClick={e => { if (e.target === ref.current) onClose() }}>
      {children}
    </dialog>
  )
}

// Sound for reels, stories and the upload preview: on by default, one switch for all of them.
// If the phone refuses to play with sound before a tap, the video plays muted and the switch shows muted.
let soundOn = true
const soundSubs = new Set()
export const getSound = () => soundOn
export function setSound(on) {
  soundOn = on
  // inside the tap itself, so phones allow the sound
  document.querySelectorAll('video[data-snd]').forEach(v => { v.muted = !on; if (on && v.dataset.on === '1' && v.paused) v.play().catch(() => {}) })
  soundSubs.forEach(f => f(on))
}
export function useSound() {
  const [on, set] = useState(soundOn)
  useEffect(() => { soundSubs.add(set); set(soundOn); return () => { soundSubs.delete(set) } }, [])
  return on
}
export async function playVideo(v) {
  if (!v) return
  v.dataset.on = '1'
  v.muted = !soundOn
  try { await v.play() } catch {
    if (!v.muted) { v.muted = true; setSound(false); try { await v.play() } catch { /* ignore */ } }
  }
}
export const stopVideo = v => { if (v) { v.dataset.on = ''; v.pause() } }
export function SoundBtn({ cls = 'snd', label }) {
  const on = useSound()
  return (
    <button type="button" className={cls} aria-pressed={!on} aria-label={on ? 'השתקת הסרטון' : 'הפעלת סאונד'}
      onClick={e => { e.stopPropagation(); setSound(!on) }}>
      <Svg name={on ? 'vol' : 'mute'} />{label && (on ? 'סאונד' : 'מושתק')}
    </button>
  )
}

// Longest video allowed, in seconds
export const MAX_SEC = { story: 15, reel: 60, talent: 60 }
// A video file's length in seconds (0 if the phone can't tell)
export const videoSeconds = file => new Promise(res => {
  const v = document.createElement('video'), u = URL.createObjectURL(file)
  let t = 0
  const done = d => { clearTimeout(t); URL.revokeObjectURL(u); res(d) }
  v.preload = 'metadata'; v.muted = true
  v.onloadedmetadata = () => done(Number.isFinite(v.duration) ? v.duration : 0)
  v.onerror = () => done(0)
  t = setTimeout(() => done(0), 6000)
  v.src = u
})
export const tooLong = (sec, max) => sec > max + 0.5

export const SOON = [
  { e: '💳', t: 'תשלום באפליקציה', d: 'בבטא משלמים ישירות לכישרון: קישור תשלום או ביט.' },
  { e: '⭐', t: 'מסלולים בתשלום', d: 'טאלנט מתקדם ופרו: יומן, קופונים, אנליטיקס ועוד.' },
  { e: '🤖', t: 'העוזר החכם', d: 'בוט AI שעוזר למצוא כישרון ולכתוב תיאור.' },
  { e: '🧾', t: 'ניהול מסים', d: 'קבלות וחשבוניות אוטומטיות.' }
]
