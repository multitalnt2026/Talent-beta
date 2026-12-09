import React from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import { AuthProvider } from './lib/auth.jsx'
import { MarksProvider } from './lib/marks.jsx'
import { ToastProvider } from './lib/ui.jsx'
import App from './App.jsx'
import { CONFIG_ERROR } from './lib/api.js'
import { ErrorBoundary, ConfigProblem } from './components/Problems.jsx'
import './proto.css'
import './beta.css'
import { registerSW } from 'virtual:pwa-register'
import { initTheme } from './lib/theme.js'

initTheme()

// New versions install in the background and the app reloads itself once they are ready.
// It also checks for a new version whenever it comes back to the screen.
registerSW({
  immediate: true,
  onRegisteredSW(url, reg) {
    if (!reg) return
    const check = () => { if (navigator.onLine) reg.update().catch(() => {}) }
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check() })
    setInterval(check, 30 * 60 * 1000)
  }
})

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ErrorBoundary>
      {CONFIG_ERROR ? <ConfigProblem msg={CONFIG_ERROR} /> : (
        <HashRouter>
          <AuthProvider>
            <MarksProvider>
              <ToastProvider>
                <App />
              </ToastProvider>
            </MarksProvider>
          </AuthProvider>
        </HashRouter>
      )}
    </ErrorBoundary>
  </React.StrictMode>
)
