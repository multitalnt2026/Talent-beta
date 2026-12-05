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
