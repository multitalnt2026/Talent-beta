// All approved talents, loaded once and shared by discover, search, favourites and the map.
// The beta has up to ~50 talents, so filtering happens on the phone.
import { useEffect, useState } from 'react'
import { api } from './api.js'

let cache = null
let pending = null
const subs = new Set()

export function loadTalents(force) {
  if (cache && !force) return Promise.resolve(cache)
  if (!pending) pending = api.talents(null)
    .then(l => { cache = l; subs.forEach(f => f(l)); return l })
    .finally(() => { pending = null })
  return pending
}

export function useTalents() {
  const [list, setList] = useState(cache)
  const [err, setErr] = useState('')
  useEffect(() => {
    subs.add(setList)
    loadTalents().catch(e => setErr(e.message))
    return () => subs.delete(setList)
  }, [])
  return { list, err }
}
