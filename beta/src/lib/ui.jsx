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
export function Sheet({ cls = 'sheet', onClose, children, label, labelledBy }) {
  const ref = useRef(null)
  useEffect(() => {
    const d = ref.current
    if (d && !d.open) { try { d.showModal() } catch { d.setAttribute('open', '') } }
  }, [])
  return (
    <dialog ref={ref} className={cls} aria-label={label} aria-labelledby={labelledBy}
      onCancel={e => { e.preventDefault(); onClose() }}
      onClick={e => { if (e.target === ref.current) onClose() }}>
      {children}
    </dialog>
  )
}

export const SOON = [
  { e: '💳', t: 'תשלום באפליקציה', d: 'בבטא משלמים ישירות לכישרון: קישור תשלום או ביט.' },
  { e: '⭐', t: 'מסלולים בתשלום', d: 'טאלנט מתקדם ופרו: יומן, קופונים, אנליטיקס ועוד.' },
  { e: '🤖', t: 'העוזר החכם', d: 'בוט AI שעוזר למצוא כישרון ולכתוב תיאור.' },
  { e: '🧾', t: 'ניהול מסים', d: 'קבלות וחשבוניות אוטומטיות.' }
]
