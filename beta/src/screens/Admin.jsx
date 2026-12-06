import { useNavigate } from 'react-router-dom'
import { useAuth } from '../lib/auth.jsx'
import { Svg } from '../lib/ui.jsx'

export const ADMIN_URL = (import.meta.env.VITE_ADMIN_URL || 'https://talent-admin.netlify.app').trim()

// Approvals moved to the admin site, which needs two-step sign-in.
// (In the app, with the SMS code only, the server no longer gives admin powers.)
export default function Admin() {
  const { me } = useAuth()
  const nav = useNavigate()
  return (
    <section id="admin" className="view on" aria-label="ניהול הבטא">
      <div className="scroll hide-sb">
        <div className="chat-h" style={{ borderBottom: 0, background: 'none' }}>
          <button className="icon-btn" aria-label="חזרה" onClick={() => nav('/me')}><Svg name="back" /></button>
        </div>
        <header className="page-h" style={{ paddingTop: '.25rem' }}><h1>ניהול הבטא</h1></header>
        {!me?.is_admin ? <p className="empty">המסך הזה למנהלים בלבד.</p> : (
          <div className="box">
            <p style={{ marginTop: 0 }}>אישור כישרונות, דיווחים, מספרים ויומן הפעולות נמצאים באתר הניהול.</p>
            <p className="hint">כניסה עם אותו מספר טלפון, ובנוסף קוד מאפליקציית אימות (הזדהות דו־שלבית). בכניסה הראשונה מגדירים את האפליקציה, וזה לוקח דקה.</p>
            <a className="btn" style={{ textDecoration: "none" }} href={ADMIN_URL} target="_blank" rel="noopener">לאתר הניהול</a>
          </div>
        )}
      </div>
    </section>
  )
}
