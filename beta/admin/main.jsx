import React from 'react'
import { createRoot } from 'react-dom/client'
import { CONFIG_ERROR, STAGING } from '../src/lib/api.js'
import AdminApp from './AdminApp.jsx'
import './admin.css'

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    {STAGING && <div className="stage-bar" role="status">סביבת בדיקות · נתונים מומצאים, לא האתר האמיתי</div>}
    {CONFIG_ERROR
      ? <div className="login"><div className="card"><h1>הגדרות חסרות</h1><p>{CONFIG_ERROR}</p></div></div>
      : <AdminApp />}
  </React.StrictMode>
)
