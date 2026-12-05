// Live reels and stories, loaded once and shared by the reels tab and the stories row.
import { useEffect, useState } from 'react'
import { api } from './api.js'

let cache = null
let pending = null
const subs = new Set()

export function loadPosts(force) {
  if (cache && !force) return Promise.resolve(cache)
  if (!pending) pending = api.posts()
    .then(l => { cache = l.map(p => ({ ...p, url: p.storage_path ? api.mediaUrl(p.storage_path) : null })); subs.forEach(f => f(cache)); return cache })
    .finally(() => { pending = null })
  return pending
}

export function usePosts() {
  const [list, setList] = useState(cache)
  const [err, setErr] = useState('')
  useEffect(() => {
    subs.add(setList)
    loadPosts().catch(e => { setErr(e.message); setList(l => l || []) })
    return () => subs.delete(setList)
  }, [])
  return { list, err }
}

// Stories the viewer already watched, kept on this phone only
const SEEN = 'talent-seen-stories'
export const seenStories = () => { try { return new Set(JSON.parse(localStorage.getItem(SEEN) || '[]')) } catch { return new Set() } }
export const markSeen = ids => {
  try { const s = seenStories(); ids.forEach(i => s.add(i)); localStorage.setItem(SEEN, JSON.stringify([...s].slice(-500))) } catch { /* ignore */ }
}

export const timeLeft = iso => {
  const h = Math.max(0, Math.round((new Date(iso) - Date.now()) / 36e5))
  if (h >= 48) return `עוד ${Math.round(h / 24)} ימים`
  if (h >= 1) return `עוד ${h} שעות`
  return 'עוד פחות משעה'
}
export const ago = iso => {
  const m = Math.max(1, Math.round((Date.now() - new Date(iso)) / 6e4))
  if (m < 60) return `לפני ${m} דק׳`
  const h = Math.round(m / 60)
  return h < 24 ? `לפני ${h} שע׳` : `לפני ${Math.round(h / 24)} ימים`
}
