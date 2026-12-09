// Light / dark: the user's own choice, saved on this phone. 'auto' follows the phone's setting.
const KEY = 'talent-theme'
const BAR = { light: '#f3fafa', dark: '#0b1c24' }
const dark = () => globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches

export function getTheme() { try { return localStorage.getItem(KEY) || 'auto' } catch { return 'auto' } }

export function applyTheme(t = getTheme()) {
  const root = document.documentElement
  if (t === 'light' || t === 'dark') root.dataset.theme = t
  else delete root.dataset.theme
  const shown = t === 'auto' ? (dark() ? 'dark' : 'light') : t
  const m = document.querySelector('meta[name="theme-color"]')
  if (m) m.setAttribute('content', BAR[shown])
}

export function setTheme(t) {
  try { if (t === 'auto') localStorage.removeItem(KEY); else localStorage.setItem(KEY, t) } catch { /* ignore */ }
  applyTheme(t)
}

// call once at start: applies the saved choice and follows the phone while on 'auto'
export function initTheme() {
  applyTheme()
  globalThis.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => applyTheme())
}
