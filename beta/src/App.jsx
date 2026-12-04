import { NavLink, Route, Routes, useLocation } from 'react-router-dom'
import { useAuth } from './lib/auth.jsx'
import { DEMO } from './lib/api.js'
import { Icon } from './components/Icon.jsx'
import Feed from './screens/Feed.jsx'
import TalentPage from './screens/TalentPage.jsx'
import Join from './screens/Join.jsx'
import Me from './screens/Me.jsx'
import Admin from './screens/Admin.jsx'
import Building from './screens/Building.jsx'
import ChatList from './screens/ChatList.jsx'
import ChatThread from './screens/ChatThread.jsx'

const TABS = [
  { to: '/', label: 'גילוי', icon: 'home' },
  { to: '/map', label: 'מפה', icon: 'map' },
  { to: '/chat', label: 'צ׳אט', icon: 'chat' },
  { to: '/me', label: 'אני', icon: 'user' }
]

export default function App() {
  const { me } = useAuth()
  const loc = useLocation()
  const fullScreen = loc.pathname.startsWith('/join') || loc.pathname.startsWith('/chat/')
  if (me === undefined) return <div className="splash" aria-busy="true"><div className="logo big">טאלנט</div></div>
  // Signed in but profile not finished → finish sign-up first
  const needsProfile = me && !me.role
  return (
    <div className="app">
      {DEMO && <div className="demo-bar" role="status">מצב דמו · נתונים לדוגמה</div>}
      <main className="main">
        <Routes>
          <Route path="/" element={needsProfile ? <Join /> : <Feed />} />
          <Route path="/t/:id" element={<TalentPage />} />
          <Route path="/map" element={<Building title="מפה" text="מפת הכישרונות לפי יישוב. בשלב הבנייה הבא." />} />
          <Route path="/chat" element={needsProfile ? <Join /> : <ChatList />} />
          <Route path="/chat/:id" element={me?.role ? <ChatThread /> : <Join />} />
          <Route path="/join/*" element={<Join />} />
          <Route path="/me" element={needsProfile ? <Join /> : <Me />} />
          <Route path="/admin" element={<Admin />} />
        </Routes>
      </main>
      {!fullScreen && (
        <nav className="tabbar" aria-label="ניווט ראשי">
          {TABS.map(t => (
            <NavLink key={t.to} to={t.to} end={t.to === '/'} className="tab">
              <Icon name={t.icon} /><span>{t.label}</span>
            </NavLink>
          ))}
        </nav>
      )}
    </div>
  )
}
