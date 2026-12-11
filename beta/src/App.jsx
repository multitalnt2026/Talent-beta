import { useEffect, useState } from 'react'
import { Route, Routes, useLocation, useNavigate, matchPath } from 'react-router-dom'
import { useAuth } from './lib/auth.jsx'
import { DEMO, api } from './lib/api.js'
import { Svg, useToast } from './lib/ui.jsx'
import { useMarks } from './lib/marks.jsx'
import Gate from './screens/Gate.jsx'
import Home from './screens/Home.jsx'
import Det from './screens/Det.jsx'
import Me from './screens/Me.jsx'
import Reels from './screens/Reels.jsx'
import ChatList from './screens/ChatList.jsx'
import ChatThread from './screens/ChatThread.jsx'
import { SearchSheet, FavSheet } from './screens/Sheets.jsx'
import MapSheet from './screens/MapSheet.jsx'
import CreateSheet from './screens/Create.jsx'
import { PLACE_NAMES } from './lib/places.js'
import { Calendar, Deals, Reviews } from './screens/MyLists.jsx'

const PEEK = 'talent-peek'
const peeking = () => { try { return sessionStorage.getItem(PEEK) === '1' } catch { return false } }

// Which prototype view is on screen (drives #app[data-view] styling)
function viewOf(path) {
  if (matchPath('/chat/:id', path) || /^\/me\/(deals|reviews|calendar)/.test(path)) return 'chat'
  if (path.startsWith('/chat')) return 'chats'
  if (path.startsWith('/reels')) return 'reels'
  if (path.startsWith('/me')) return 'mine'
  return 'home'
}

export default function App() {
  const { me } = useAuth()
  const loc = useLocation()
  const nav = useNavigate()
  const toast = useToast()
  const marks = useMarks()
  const [peek, setPeek] = useState(peeking)
  const [sheet, setSheet] = useState(null) // search | fav | map
  const [create, setCreate] = useState(null) // reel | story: the orange + (talents)

  useEffect(() => { if (me?.role) { try { sessionStorage.removeItem(PEEK) } catch { /* ignore */ } } }, [me?.role])

  // number of unread messages on the chats button; refreshed on every new message and screen change
  const [unread, setUnread] = useState(0)
  useEffect(() => {
    if (!me?.role) { setUnread(0); return }
    let on = true
    const count = () => api.unreadTotal().then(n => on && setUnread(n)).catch(() => {})
    count()
    const off = api.subscribeAll(() => setTimeout(count, 400))
    const vis = () => document.visibilityState === 'visible' && count()
    document.addEventListener('visibilitychange', vis)
    return () => { on = false; off(); document.removeEventListener('visibilitychange', vis) }
  }, [me?.role, me?.id])
  useEffect(() => { if (me?.role) api.unreadTotal().then(setUnread).catch(() => {}) }, [loc.pathname, me?.role])

  if (me === undefined) return (
    <div id="app" data-view="home" aria-busy="true">
      <div className="gate"><div className="gs on" style={{ justifyContent: 'center', alignItems: 'center' }}><p className="logo" style={{ fontSize: '2.3rem' }}>Talent<i /></p></div></div>
    </div>
  )

  // not signed up yet, or signed up by SMS before codes existed and must choose a code
  const needsProfile = (!!me && !me.role) || (!!me?.role && !me.pin_set)
  const showGate = needsProfile || loc.pathname.startsWith('/join') || (!me && !peek)
  const view = viewOf(loc.pathname)
  const guest = !me?.role

  const startPeek = () => { try { sessionStorage.setItem(PEEK, '1') } catch { /* ignore */ } setPeek(true); nav('/') }
  // Guests who try to like / save / message are sent to sign-up
  const needJoin = why => { toast(why); nav('/join') }

  const go = (to, v) => () => { if (v === 'chats' && guest) return needJoin('כדי לדבר עם כישרונות, נרשמים עם קוד הזמנה'); nav(to) }

  return (
    <div id="app" data-view={view} data-role={me?.role === 'talent' ? 'talent' : 'scout'}>
      {DEMO && !showGate && <div className="demo-bar" role="status">מצב דמו · נתונים לדוגמה</div>}

      {!showGate && <>
        <button className="fab" id="f-search" aria-label="חיפוש" title="חיפוש" onClick={() => setSheet('search')}><Svg name="search" /></button>
        <button className="fab" id="f-bot" aria-label="העוזר החכם של טאלנט: בקרוב" title="העוזר החכם" onClick={() => toast('🤖 העוזר החכם של טאלנט יגיע בקרוב')}><Svg name="spark" /></button>
        <button className="fab" id="f-fav" aria-label="מועדפים" title="מועדפים" onClick={() => guest ? needJoin('כדי לשמור למועדפים, נרשמים עם קוד הזמנה') : setSheet('fav')}>
          <Svg name="book" />{marks.saves.size > 0 && <span className="cnt" id="fav-n">{marks.saves.size}</span>}
        </button>
        <button className="fab" id="f-map" aria-label="מפה לפי יישוב" title="מפה" onClick={() => setSheet('map')}><Svg name="map" /></button>
      </>}

      <Routes>
        <Route path="/" element={<Home onNeedJoin={needJoin} onCreate={setCreate} />} />
        <Route path="/t/:id" element={<><Home onNeedJoin={needJoin} onCreate={setCreate} /><Det onNeedJoin={needJoin} /></>} />
        <Route path="/chat" element={<ChatList />} />
        <Route path="/chat/:id" element={me?.role ? <ChatThread /> : <Home onNeedJoin={needJoin} onCreate={setCreate} />} />
        {/* talent details open over the reels, so closing them returns to the same reel */}
        <Route path="/reels/*" element={<><Reels onNeedJoin={needJoin} /><Routes><Route path="t/:id" element={<Det onNeedJoin={needJoin} />} /></Routes></>} />
        <Route path="/me" element={<Me onNeedJoin={needJoin} onCreate={setCreate} />} />
        <Route path="/me/deals" element={me?.role ? <Deals /> : <Me onNeedJoin={needJoin} onCreate={setCreate} />} />
        <Route path="/me/reviews" element={me?.role ? <Reviews /> : <Me onNeedJoin={needJoin} onCreate={setCreate} />} />
        <Route path="/me/calendar" element={me?.role ? <Calendar /> : <Me onNeedJoin={needJoin} onCreate={setCreate} />} />
        <Route path="*" element={<Home onNeedJoin={needJoin} onCreate={setCreate} />} />
      </Routes>

      {!showGate && (
        <nav className="nav" id="nav" aria-label="ניווט ראשי">
          <button id="n-home" aria-current={view === 'home' ? 'page' : undefined} onClick={go('/')}><Svg name="compass" />גילוי</button>
          <button id="n-chats" aria-current={view === 'chats' ? 'page' : undefined} aria-label={unread ? `צ׳אטים, ${unread} הודעות שלא נקראו` : undefined} onClick={go('/chat', 'chats')}><Svg name="chat" />צ׳אטים{unread > 0 && <span className="badge" aria-hidden="true">{unread > 99 ? '99+' : unread}</span>}</button>
          <button className="plus" id="n-post" aria-label="יצירת תוכן: רילס, סטורי או קטלוג" onClick={() => setCreate('reel')}><Svg name="plus" /></button>
          <button id="n-reels" aria-current={view === 'reels' ? 'page' : undefined} onClick={go('/reels')}><Svg name="play" />רילס</button>
          <button id="n-mine" aria-current={view === 'mine' ? 'page' : undefined} onClick={go('/me')}><Svg name="user" />הפרופיל שלי</button>
        </nav>
      )}

      {sheet === 'search' && <SearchSheet onClose={() => setSheet(null)} />}
      {sheet === 'fav' && <FavSheet onClose={() => setSheet(null)} />}
      {sheet === 'map' && <MapSheet onClose={() => setSheet(null)} />}
      {create && me?.role === 'talent' && <CreateSheet kind={create} onClose={() => setCreate(null)} />}

      {showGate && <Gate onPeek={startPeek} />}
      {/* every settlement in Israel, for the settlement fields */}
      <datalist id="places">{PLACE_NAMES.map(n => <option key={n} value={n} />)}</datalist>
    </div>
  )
}
