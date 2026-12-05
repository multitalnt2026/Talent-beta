import React from 'react'
import { createRoot } from 'react-dom/client'
import { CONFIG_ERROR } from '../src/lib/api.js'
import AdminApp from './AdminApp.jsx'
import './admin.css'

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    {CONFIG_ERROR
      ? <div className="login"><div className="card"><h1>הגדרות חסרות</h1><p>{CONFIG_ERROR}</p></div></div>
      : <AdminApp />}
  </React.StrictMode>
)
