import { useEffect, useMemo, useRef, useState } from 'react'
import { FREQ, POLICIES } from '../lib/cancel.js'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { usePosts, seenStories } from '../lib/posts.js'
import { StoryViewer, storyGroup } from '../components/Stories.jsx'
import { TalentReels } from './Reels.jsx'
import { api, catName } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'
import { useMarks } from '../lib/marks.jsx'
import { Art, Av, Sheet, Svg, catEmoji, mediaList, nis, playVideo, stopVideo, useToast } from '../lib/ui.jsx'
import { quietPlayback } from '../lib/media.js'
import ReportSheet, { REVIEW_REASONS } from '../components/ReportSheet.jsx'
import { ScoutBadge } from '../components/Tokens.jsx'

export const WORK = { home: 'מקבל/ת אצלי', travel: 'מגיע/ה אליכם', both: 'אצלי או אצלכם' }
const WORK_SHORT = { home: 'אצלי', travel: 'מגיע/ה', both: 'גמיש' }

// Talent details as the prototype's bottom sheet, opened over discover
export default function Det({ onNeedJoin }) {
  const { id } = useParams()
  const { me } = useAuth()
  const marks = useMarks()
  const toast = useToast()
  const nav = useNavigate()
  const [t, setT] = useState(undefined)
  const [reporting, setReporting] = useState(false)
  const [layer, setLayer] = useState(null) // 'reels' | 'story'
  const [badReview, setBadReview] = useState(null) // a review the talent reports
  const [seen, setSeen] = useState(seenStories)
  const [item, setItem] = useState(null) // a catalog item opened from the shop
  const [badges, setBadges] = useState({}) // scout ranking badge of each reviewer
  const loc = useLocation()
  const { list: posts } = usePosts()
  useEffect(() => { setT(undefined); setLayer(null); api.talent(id).then(setT).catch(() => setT(null)) }, [id])
  useEffect(() => { if (t?.id && me?.role && me.id !== t.id) api.logView(t.id).catch(() => {}) }, [t?.id, me?.role, me?.id])
  useEffect(() => { const ids = [...new Set((t?.reviews || []).map(r => r.scout_id).filter(Boolean))]; if (ids.length) api.scoutBadges(ids).then(setBadges).catch(() => {}) }, [t])
  const reelCount = useMemo(() => (posts || []).filter(p => p.kind === 'reel' && p.talent_id === id).length, [posts, id])
  const story = useMemo(() => t ? storyGroup(posts, t, me?.id) : null, [posts, t, me?.id])
  const storySeen = story?.f.every(p => seen.has(p.id))

  // opened from the reels tab: closing goes back to the same reel
  const close = () => nav(loc.pathname.startsWith('/reels') ? '/reels' : '/')
  // swipe right-to-left anywhere on the details: that talent's reels
  const touch = useRef(null)
  const swipeStart = e => { const p = e.touches[0]; touch.current = e.touches.length === 1 && !e.target.closest('input,textarea,select,.dgal,.shop,.rail,.hide-sb') ? { x: p.clientX, y: p.clientY, t: Date.now() } : null }
  const swipeEnd = e => {
    const s0 = touch.current; touch.current = null; if (!s0 || !t) return
    const p = e.changedTouches[0], dx = p.clientX - s0.x, dy = p.clientY - s0.y
    if (dx < -60 && -dx > Math.abs(dy) * 1.5 && Date.now() - s0.t < 800) openReels()
  }
  const openReels = () => reelCount ? setLayer('reels') : toast(`ל${(t.display_name || '').split(' ')[0]} עוד אין רילס`)
  const own = me?.id === id
  const contact = async item => {
    if (!me?.role) return onNeedJoin('כדי לשלוח הודעה לכישרון, נרשמים עם קוד הזמנה')
    try {
      const conv = await api.openConversation(id)
      // asking about a catalog item: its card goes first in the chat, then the scout writes
      if (item) await api.sendItem(conv, item.id)
      nav(`/chat/${conv}`, { state: item ? { draft: 'היי, אשמח לשמוע עוד על הפריט' } : undefined })
    } catch (x) { toast(x.message) }
  }
  const mark = kind => async () => {
    if (!me?.role) return onNeedJoin('כדי לשמור ולעשות לייק, נרשמים עם קוד הזמנה')
    try { const on = await marks.toggle(kind, id); if (kind === 'saves') toast(on ? 'נשמר למועדפים' : 'הוסר מהמועדפים') } catch (x) { toast(x.message) }
  }
  const share = async () => {
    const url = `${location.origin}${location.pathname}#/t/${id}`
    try {
      if (navigator.share) await navigator.share({ title: t.display_name, url })
      else { await navigator.clipboard.writeText(url); toast('הקישור הועתק') }
    } catch { /* cancelled */ }
  }
  const reportReview = async reason => {
    const r = badReview; setBadReview(null)
    try { await api.report(me.id, 'review', r.id, reason); toast('הדיווח נשלח. צוות טאלנט יבדוק את הביקורת.') } catch (x) { toast(x.message) }
  }
  const report = async reason => {
    setReporting(false)
    try { await api.report(me.id, 'profile', id, reason); toast('הדיווח נשלח. תודה, נבדוק אותו.') } catch (x) { toast(x.message) }
  }

  return (
    <Sheet onClose={close} labelledBy="d-t">
      <div className="grab" aria-hidden="true" />
      {t === undefined && <div className="sbody"><p className="empty" aria-busy="true">טוען…</p></div>}
      {t === null && <div className="sbody"><p className="empty">הכישרון לא נמצא, או שעוד לא אושר.</p></div>}
      {t && <>
        <div className="sbody" onTouchStart={swipeStart} onTouchEnd={swipeEnd}>
          <div className="d-hero" id="d-art">
            <Gallery t={t} />
            <button className="heart" aria-pressed={marks.likes.has(id)} aria-label={`אהבתי: ${t.headline || t.display_name}`} onClick={mark('likes')}><Svg name="heart" /></button>
            <button className="heart bm" aria-pressed={marks.saves.has(id)} aria-label="שמירה למועדפים" onClick={mark('saves')}><Svg name="book" /></button>
            <button className="heart sh" aria-label="שיתוף" onClick={share}><Svg name="share" /></button>
          </div>
          <div className="d-top" id="d-tags">
            {t.category_id && <span className="tag">{catEmoji(t.category_id)} {catName(t.category_id)}</span>}
            {t.settlement && <span className="tag">📍 {t.settlement}</span>}
            {t.work_mode && <span className="tag">{WORK[t.work_mode]}{t.work_mode !== 'home' && t.travel_km ? ` · עד ${t.travel_km} ק״מ` : ''}</span>}
            {t.availability && <span className="tag">🗓️ {t.availability}</span>}
            {t.shabbat_keeper && <span className="tag shb">🕯️ טאלנט שומר שבת ומועדים</span>}
            {t.is_demo && <span className="tag demo-tag">🎭 כישרון לדוגמה, להדגמה בלבד</span>}
          </div>
          {reelCount > 0 && <button type="button" className="dreels" onClick={openReels} aria-label={`הרילס של ${t.display_name}: ${reelCount}`}>
            <Svg name="play" /><span>{reelCount === 1 ? 'רילס אחד' : `${reelCount} רילס`}</span><small>או החליקו שמאלה ›</small></button>}
          <h2 id="d-t">{t.headline || t.display_name}</h2>
          <div className="who-row">
            {story
              ? <button type="button" className={`dsto${storySeen ? ' seen' : ''}`} aria-label={`הסטורי של ${t.display_name}`} onClick={() => setLayer('story')}>
                <span className="ring"><span className="in"><Av name={t.display_name} url={t.avatar_url} seed={t.id} /></span></span></button>
              : <Av name={t.display_name} url={t.avatar_url} seed={t.id} />}
            <div style={{ flex: 1 }}><b id="d-who">{t.display_name}</b><small id="d-resp">{t.review_count ? `${t.review_count} ביקורות מאומתות` : 'חדש בטאלנט'}</small></div>
            <span className="vf">✓ מאושר</span>
            {me?.role && !own && <button className="linkb" id="d-rep" style={{ minHeight: 44, fontSize: '.8rem' }} onClick={() => setReporting(true)}>דיווח</button>}
          </div>
          <div className="facts" id="d-facts">
            <div className="fact"><b>{t.rating ? `★ ${Number(t.rating).toFixed(1)}` : 'חדש'}</b><span>דירוג</span></div>
            <div className="fact"><b>{WORK_SHORT[t.work_mode] || 'גמיש'}</b><span>איפה</span></div>
            <div className="fact"><b>{t.review_count || 0}</b><span>ביקורות</span></div>
          </div>
          {t.bio && <p id="d-d" style={{ whiteSpace: 'pre-line' }}>{t.bio}</p>}
          {(t.start_price_nis || t.frequency) && <p className="hint" id="d-price">{[t.start_price_nis && `החל מ־${nis(t.start_price_nis)}${t.price_note ? ` (${t.price_note})` : ''}`, t.frequency && FREQ[t.frequency]].filter(Boolean).join(' · ')}</p>}
          {t.cancel_policy && POLICIES[t.cancel_policy] && <div className="box polbox" id="d-pol"><h3>מדיניות ביטול: {POLICIES[t.cancel_policy].name}</h3><ul>{POLICIES[t.cancel_policy].rules.map(r => <li key={r}>{r}</li>)}</ul></div>}

          {t.items?.length > 0 && <div id="d-shop">
            <h3>קטלוג</h3>
            <p className="hint">{own ? 'כך סקאוטים רואים את הקטלוג שלכם.' : 'לחצו על פריט לפרטים ולשליחת הודעה עליו.'}</p>
            <div className="shop">
              {t.items.map(i => (
                <button key={i.id} type="button" className="si" aria-label={`${i.title}, ${nis(i.price_nis)}${i.unit ? ' ' + i.unit : ''}`} onClick={() => setItem(i)}>
                  <div className="e">{i.photos?.[0] ? <Art src={api.mediaUrl(i.photos[0])} /> : <Art cat={t.category_id} />}</div>
                  <b>{i.title}</b>
                  <span>{nis(i.price_nis)}{i.unit ? <small style={{ fontWeight: 400, color: 'var(--muted)' }}> {i.unit}</small> : null}</span>
                </button>
              ))}
            </div>
          </div>}

          <div className="rvh"><h3>{t.reviews?.length ? `★ ${Number(t.rating).toFixed(1)} · ${t.review_count} ביקורות` : 'עדיין אין ביקורות'}</h3></div>
          <div id="d-rv">
            {t.reviews?.length ? t.reviews.map((r, k) => (
              <div key={k} className="rv">
                <div className="rt"><b>סקאוט/ית <ScoutBadge level={badges[r.scout_id]} small /></b><small aria-label={`${r.rating} מתוך 5`}>{'★'.repeat(Math.round(r.rating))}</small></div>
                {r.body && <p>{r.body}</p>}
                <div className="rvf">
                  <span className="rvv">✓ ביקורת מאומתת{r.deal_done_at ? ` · עסקה מ־${new Date(r.deal_done_at).toLocaleDateString('he-IL')}` : ''}</span>
                  {own && r.id && <button type="button" className="linkb" onClick={() => setBadReview(r)}>דיווח על הביקורת</button>}
                </div>
              </div>
            )) : <p className="hint">ביקורת אפשר לכתוב רק אחרי עסקה: הכישרון אישר/ה שנתן/ה את השירות, והסקאוט אישר/ה שקיבל/ה אותו.</p>}
            {own && t.reviews?.length > 0 && <p className="hint">ביקורת שפורסמה אי אפשר למחוק. אם ביקורת לא נכונה, דווחו עליה וצוות טאלנט יבדוק.</p>}
          </div>
        </div>
        <div className="foot">
          <div className="pr">{t.min_price != null ? <><small>החל מ־</small><b id="d-p">{nis(t.min_price)}</b> {t.min_unit && <small id="d-u" style={{ display: 'inline' }}>/ {t.min_unit}</small>}</> : <><small>מחיר</small><b>בצ׳אט</b></>}</div>
          <button className="icon-btn" id="d-x" aria-label="סגירה" onClick={close}><Svg name="x" /></button>
          <button className="btn" id="d-msg" disabled={own} onClick={() => contact()}>{own ? 'זה הכישרון שלכם' : 'שלחו הודעה'}</button>
        </div>
      </>}
      {item && <Sheet onClose={() => setItem(null)} labelledBy="it-t">
        <div className="grab" aria-hidden="true" />
        <div className="sbody itemv">
          <div className="ith">{item.photos?.[0] ? <Art src={api.mediaUrl(item.photos[0])} /> : <Art cat={t.category_id} />}</div>
          <h2 id="it-t">{item.title}</h2>
          <p className="itp">{nis(item.price_nis)}{item.unit ? <small> {item.unit}</small> : null}</p>
          {item.description && <p style={{ whiteSpace: 'pre-line' }}>{item.description}</p>}
          <p className="hint">מאת {t.display_name} · {catName(t.category_id)}</p>
          <button className="btn big" style={{ width: '100%' }} disabled={own} onClick={() => { const i = item; setItem(null); contact(i) }}>
            {own ? 'זה פריט מהקטלוג שלכם' : 'שליחת הודעה על הפריט'}</button>
        </div>
      </Sheet>}
      {reporting && <ReportSheet what={`הכישרון ${t.display_name}`} onPick={report} onClose={() => setReporting(false)} />}
      {badReview && <ReportSheet what="ביקורת" reasons={REVIEW_REASONS} note="צוות טאלנט בודק כל דיווח. אם הביקורת לא עומדת בכללים, היא תוסר." onPick={reportReview} onClose={() => setBadReview(null)} />}
      {layer === 'reels' && t && <TalentReels t={t} onNeedJoin={onNeedJoin} onClose={() => setLayer(null)} />}
      {layer === 'story' && story && <StoryViewer groups={[story]} start={0} fromDetails onClose={() => { setLayer(null); setSeen(seenStories()) }} />}
    </Sheet>
  )
}

// All of the talent's photos and videos, swiped sideways, with dots
function Gallery({ t }) {
  const list = mediaList(t)
  const [i, setI] = useState(0)
  if (!list.length) return <Art cat={t.category_id} />
  return <>
    <div className="dgal hide-sb" onScroll={e => { const el = e.currentTarget; setI(Math.round(Math.abs(el.scrollLeft) / el.clientWidth)) }}>
      {list.map((m, k) => <div key={m.path} className="dg" aria-label={`${m.type === 'video' ? 'סרטון' : 'תמונה'} ${k + 1} מתוך ${list.length}`}>{m.type === 'video' ? <GalleryVideo m={m} on={k === i} /> : <Art src={m.url} />}</div>)}
    </div>
    {list.length > 1 && <div className="dots" aria-hidden="true">{list.map((m, k) => <i key={m.path} className={k === i ? 'on' : ''} />)}</div>}
  </>
}

// a video in the gallery plays only while it is the one showing (not on data saver / reduce motion: tap to play)
function GalleryVideo({ m, on }) {
  const ref = useRef(null)
  useEffect(() => { const v = ref.current; if (!v) return; if (on && !quietPlayback()) playVideo(v); else stopVideo(v) }, [on])
  return <video ref={ref} className="art" data-snd src={m.url} poster={m.poster} muted loop playsInline controls={quietPlayback()} preload={on ? 'metadata' : 'none'} />
}
