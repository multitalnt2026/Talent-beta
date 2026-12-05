import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { api, catName } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'
import { useMarks } from '../lib/marks.jsx'
import { Art, Av, Sheet, Svg, catEmoji, mediaList, nis, useToast } from '../lib/ui.jsx'
import ReportSheet from '../components/ReportSheet.jsx'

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
  useEffect(() => { setT(undefined); api.talent(id).then(setT).catch(() => setT(null)) }, [id])

  const close = () => nav('/')
  const own = me?.id === id
  const contact = async item => {
    if (!me?.role) return onNeedJoin('כדי לשלוח הודעה לכישרון, נרשמים עם קוד הזמנה')
    try {
      const conv = await api.openConversation(id)
      nav(`/chat/${conv}`, { state: item ? { draft: `היי, אשמח לשמוע על „${item.title}”` } : undefined })
    } catch (x) { toast(x.message) }
  }
  const mark = kind => async () => {
    if (!me?.role) return onNeedJoin('כדי לשמור ולעשות לייק, נרשמים עם קוד הזמנה')
    try { const on = await marks.toggle(kind, id); if (kind === 'saves') toast(on ? 'נשמר למועדפים' : 'הוסר מהמועדפים') } catch (x) { toast(x.message) }
  }
  const share = async () => {
    const url = location.href
    try {
      if (navigator.share) await navigator.share({ title: t.display_name, url })
      else { await navigator.clipboard.writeText(url); toast('הקישור הועתק') }
    } catch { /* cancelled */ }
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
        <div className="sbody">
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
          <h2 id="d-t">{t.headline || t.display_name}</h2>
          <div className="who-row">
            <Av name={t.display_name} url={t.avatar_url} seed={t.id} />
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

          {t.items?.length > 0 && <div id="d-shop">
            <h3>קטלוג</h3>
            <p className="hint">{own ? 'כך סקאוטים רואים את הקטלוג שלכם.' : 'לחצו על פריט כדי לשלוח הודעה עליו.'}</p>
            <div className="shop">
              {t.items.map(i => (
                <button key={i.id} type="button" className="si" aria-label={`${i.title}, ${nis(i.price_nis)}${i.unit ? ' ' + i.unit : ''}`} onClick={() => !own && contact(i)}>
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
                <div className="rt"><b>סקאוט/ית מאומת/ת</b><small aria-label={`${r.rating} מתוך 5`}>{'★'.repeat(Math.round(r.rating))}</small></div>
                {r.body && <p>{r.body}</p>}
                <small>{new Date(r.created_at).toLocaleDateString('he-IL')}</small>
              </div>
            )) : <p className="hint">ביקורת אפשר לכתוב רק אחרי עסקה, כשהסקאוט אישר/ה שקיבל/ה את השירות.</p>}
          </div>
        </div>
        <div className="foot">
          <div className="pr">{t.min_price != null ? <><small>החל מ־</small><b id="d-p">{nis(t.min_price)}</b> {t.min_unit && <small id="d-u" style={{ display: 'inline' }}>/ {t.min_unit}</small>}</> : <><small>מחיר</small><b>בצ׳אט</b></>}</div>
          <button className="icon-btn" id="d-x" aria-label="סגירה" onClick={close}><Svg name="x" /></button>
          <button className="btn" id="d-msg" disabled={own} onClick={() => contact()}>{own ? 'זה הכישרון שלכם' : 'שלחו הודעה'}</button>
        </div>
      </>}
      {reporting && <ReportSheet what={`הכישרון ${t.display_name}`} onPick={report} onClose={() => setReporting(false)} />}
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
      {list.map((m, k) => <div key={m.path} className="dg" aria-label={`${m.type === 'video' ? 'סרטון' : 'תמונה'} ${k + 1} מתוך ${list.length}`}><Art src={m.url} video={m.type === 'video'} /></div>)}
    </div>
    {list.length > 1 && <div className="dots" aria-hidden="true">{list.map((m, k) => <i key={m.path} className={k === i ? 'on' : ''} />)}</div>}
  </>
}
