// Likes and saves for the signed-in user, shared by every screen
import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { api } from './api.js'
import { useAuth } from './auth.jsx'

const Ctx = createContext(null)

export function MarksProvider({ children }) {
  const { me } = useAuth()
  const [m, setM] = useState({ likes: new Set(), saves: new Set() })
  useEffect(() => {
    if (me?.role) api.marks().then(setM).catch(() => {})
    else setM({ likes: new Set(), saves: new Set() })
  }, [me?.id, me?.role])

  // Optimistic: the heart turns on at once, and turns back if saving fails
  const toggle = useCallback(async (kind, id) => {
    let on
    setM(cur => {
      const s = new Set(cur[kind]); on = !s.has(id); on ? s.add(id) : s.delete(id)
      return { ...cur, [kind]: s }
    })
    try { await api.setMark(kind, id, on) } catch {
      setM(cur => { const s = new Set(cur[kind]); on ? s.delete(id) : s.add(id); return { ...cur, [kind]: s } })
      throw new Error('לא הצלחנו לשמור. נסו שוב.')
    }
    return on
  }, [])

  return <Ctx.Provider value={{ ...m, toggle }}>{children}</Ctx.Provider>
}

export const useMarks = () => useContext(Ctx)
