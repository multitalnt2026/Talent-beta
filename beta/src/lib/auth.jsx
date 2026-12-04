import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { api } from './api.js'

const Ctx = createContext(null)

export function AuthProvider({ children }) {
  const [me, setMe] = useState(undefined) // undefined = loading, null = guest
  const refresh = useCallback(async () => {
    try { setMe(await api.me()) } catch { setMe(null) }
  }, [])
  useEffect(() => {
    refresh()
    const sub = api.onAuth(refresh)
    return () => sub?.unsubscribe?.()
  }, [refresh])
  return <Ctx.Provider value={{ me, refresh, setMe }}>{children}</Ctx.Provider>
}

export const useAuth = () => useContext(Ctx)
