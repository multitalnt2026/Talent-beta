import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { api, CATEGORIES, catName } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'
import { useMarks } from '../lib/marks.jsx'
import { loadTalents } from '../lib/talents.js'
import { getTheme, setTheme } from '../lib/theme.js'
import { ScoutRank, TalentTokens } from '../components/Tokens.jsx'
import { Inquiries, MyLinks, Performance } from '../components/MyTalent.jsx'
import { Art, Av, SOON, Sheet, Svg, catEmoji, cover, nis, useToast } from '../lib/ui.jsx'
import MediaPicker from '../components/MediaPicker.jsx'
import { TERMS } from '../lib/terms.js'
import { loadPosts, timeLeft } from '../lib/posts.js'
import { findPlace } from '../lib/places.js'
import { WORK } from './Det.jsx'
import { Privacy } from './Gate.jsx'
import { FREQ, POLICIES } from '../lib/cancel.js'

const STATUS = {
  pending: { tag: '⏳ ממתין לאישור', t: 'הכישרון ממתין לאישור', d: 'צוות הבטא בודק כל כישרון חדש. עד האישור הכישרון לא מופיע בגילוי, אבל אפשר כבר למלא הכל.' },
  approved: { tag: '✓ מאושר ומופיע בגילוי' },
  rejected: { tag: 'לא אושר', t: 'הכישרון לא אושר', d: 'נשמח לדבר. כתבו לנו בקבוצת הבטא.' },
  suspended: { tag: 'מושהה', t: 'הכישרון מושהה', d: 'כתבו לנו בקבוצת הבטא.' }
}

export default function Me({ onNeedJoin, onCreate }) {
  const { me } = useAuth()
  const nav = useNavigate()
  const [sheet, setSheet] = useState(null) // terms | delete | details

  if (!me?.role) return (
    <section id="me" className="view on" aria-label="הפרופיל שלי">
      <div className="scroll hide-sb">
        <header className="page-h"><h1>הפרופיל שלי</h1><p>אתם מציצים בלי הרשמה.</p></header>
        <div className="empty"><p>כדי לשמור כישרונות, לדבר איתם ולסגור עסקאות, נרשמים עם קוד הזמנה.</p>
          <button className="btn" onClick={() => nav('/join')}>הרשמה</button></div>
        <ThemePick />
      </div>
    </section>
  )

  const common = <>
    <ThemePick />
    <div className="box">
      <h3>בקרוב בטאלנט</h3>
      <p className="hint" style={{ marginTop: 0 }}>דברים שכבר מחכים בצד, ויגיעו אחרי הבטא:</p>
      <div style={{ display: 'grid', gap: '.5rem', marginTop: '.6rem' }}>
        {SOON.map(s => <div key={s.t} className="lock" role="note"><span aria-hidden="true">{s.e}</span><span><b>{s.t}</b><small>בקרוב · {s.d}</small></span></div>)}
      </div>
    </div>
    <div className="set">
      {me.role !== 'talent' && <button onClick={() => setSheet('details')}><span>הפרטים שלי</span><span className="v">{me.settlement} ›</span></button>}
      <button onClick={() => setSheet('terms')}><span>תנאי הבטא ופרטיות</span><span className="v">›</span></button>
      <button className="danger" onClick={() => api.signOut().then(() => nav('/'))}><span>התנתקות</span><span className="v">›</span></button>
      <button className="danger" onClick={() => setSheet('delete')}><span>מחיקת חשבון</span><span className="v">›</span></button>
    </div>
    <p className="note">בבטא התשלום עובר ישירות לכישרון, מחוץ לאפליקציה.</p>
    {sheet === 'terms' && <TermsSheet onClose={() => setSheet(null)} />}
    {sheet === 'delete' && <DeleteSheet onClose={() => setSheet(null)} />}
    {sheet === 'details' && <DetailsSheet onClose={() => setSheet(null)} />}
  </>

  const top = me.is_admin ? <ViewSwitch /> : null
  return me.role === 'talent' ? <Mine top={top} onCreate={onCreate}>{common}</Mine> : <Scout top={top} setSheet={setSheet}>{common}</Scout>
}

// Light / dark / like the phone: the user's choice, saved on this phone
function ThemePick() {
  const [t, setT] = useState(getTheme)
  const pick = v => () => { setTheme(v); setT(v) }
  return (
    <div className="box theme" role="group" aria-labelledby="th-h">
      <h3 id="th-h">מראה האפליקציה</h3>
      <div className="seg2 seg3">
        <button type="button" aria-pressed={t === 'light'} onClick={pick('light')}>☀️ בהיר</button>
        <button type="button" aria-pressed={t === 'dark'} onClick={pick('dark')}>🌙 כהה</button>
        <button type="button" aria-pressed={t === 'auto'} onClick={pick('auto')}>📱 כמו הטלפון</button>
      </div>
    </div>
  )
}

// Admins (and the shadow account) switch between the scout view and the talent view
function ViewSwitch() {
  const { me, refresh } = useAuth()
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const go = role => async () => {
    if (busy || role === me.role) return
    setBusy(true)
    try { await api.switchView(role); await refresh(); loadTalents(true); toast(role === 'talent' ? 'עברת לתצוגת כישרון' : 'עברת לתצוגת סקאוט') }
    catch (x) { toast(x.message) } finally { setBusy(false) }
  }
  return (
    <div className="box" id="view-sw">
      <h3 id="vs-h">{me.is_demo ? '🎭 חשבון הצל · תצוגה' : '🛡️ חשבון מנהל · תצוגה'}</h3>
      <div className="seg2" role="group" aria-labelledby="vs-h">
        <button aria-pressed={me.role === 'scout'} disabled={busy} onClick={go('scout')}>🔎 סקאוט</button>
        <button aria-pressed={me.role === 'talent'} disabled={busy} onClick={go('talent')}>✨ כישרון</button>
      </div>
      <p className="hint" style={{ marginTop: '.2rem' }}>{me.is_demo
        ? 'הכישרון של חשבון הצל מופיע בגילוי עם תווית „דוגמה”, כדי שאפשר יהיה להדגים את כל הדרך.'
        : 'הכישרון שלך עובר אישור כמו כל כישרון, ואחרי האישור מופיע בגילוי. אישורים נעשים בממשק המנהלים.'}</p>
    </div>
  )
}

function Scout({ top, setSheet, children }) {
  const { me } = useAuth()
  const marks = useMarks()
  const [chats, setChats] = useState(null)
  useEffect(() => { api.conversations().then(l => setChats(l.length)).catch(() => {}) }, [])
  return (
    <section id="me" className="view on" aria-label="הפרופיל שלי">
      <div className="scroll hide-sb">
        <header className="page-h"><h1>הפרופיל שלי</h1><p>{me.is_admin ? 'מנהל/ת בבטא של טאלנט.' : 'סקאוט בטאלנט.'}</p></header>
        {top}
        <div id="me-body">
          <div className="pf-hero">
            <Av name={me.display_name} url={me.avatar_url} cls="xl" seed={me.id} />
            <h2>{me.display_name}</h2>
            <p>{me.is_admin ? 'מנהל/ת · סקאוט' : 'סקאוט'} · {me.settlement}</p>
            <span className="ptag"><i>✓</i>חבר/ה בבטא</span>
          </div>
          <Privacy />
          {(me.interests || []).length > 0
            ? <div className="box"><h3>תחומי העניין שלכם</h3><p style={{ margin: 0 }}>הגילוי מציג קודם כישרונות בתחומים האלה.</p>
                <div className="seen-list">{me.interests.map(i => <span key={i}>{catEmoji(i)} {catName(i)}</span>)}</div></div>
            : <button className="box boxbtn" onClick={() => setSheet('details')}><h3>✨ ספרו לנו מה מעניין אתכם</h3><p style={{ margin: 0 }}>לא חובה. עם תחומי עניין הגילוי מותאם לכם.</p></button>}
          <ScoutRank />
          <MyLinks />
          <div className="box">
            <h3>הפעילות שלכם</h3>
            <div className="mini-stats" style={{ gridTemplateColumns: 'repeat(3,1fr)' }}>
              <div><b>{marks.likes.size}</b><span>לייקים</span></div>
              <div><b>{marks.saves.size}</b><span>מועדפים</span></div>
              <div><b>{chats ?? '–'}</b><span>שיחות</span></div>
            </div>
          </div>
          {children}
        </div>
      </div>
    </section>
  )
}

function Mine({ top, onCreate, children }) {
  const { me } = useAuth()
  const loc = useLocation()
  const nav = useNavigate()
  const toast = useToast()
  const t = me.talent || {}
  const st = STATUS[t.status] || STATUS.pending
  const [items, setItems] = useState([])
  const [pub, setPub] = useState(null) // public card: rating, reviews
  const [editing, setEditing] = useState(false)
  const loadItems = () => api.myItems(me.id).then(setItems).catch(() => {})
  useEffect(() => { loadItems(); if (t.status === 'approved') api.talent(me.id).then(setPub).catch(() => {}) }, [])
  // The + button, or a fresh sign-up, opens the talent form
  useEffect(() => { if (loc.state?.edit || !t.headline) setEditing(true) }, [loc.state?.edit])
  const min = items.filter(i => i.active !== false).sort((a, b) => a.price_nis - b.price_nis)[0]

  return (
    <section id="mine" className="view on" aria-label="הכישרון שלי">
      <div className="scroll hide-sb">
        <header className="page-h"><h1>הכישרון שלי</h1><p>החנות שלכם בטאלנט.</p></header>
        {top}
        <div id="mine-body">
          <div className="prof">
            <Av name={me.display_name} url={me.avatar_url} cls="lg" seed={me.id} />
            <div><h2>{me.display_name}</h2><p style={{ margin: 0 }}>{t.category_id ? catName(t.category_id) + ' · ' : ''}{me.settlement}</p><span className="tag">{st.tag}</span></div>
          </div>

          {st.t && <div className="box" role="status" style={{ marginTop: '.85rem' }}><h3>{st.t}</h3><p style={{ margin: 0 }}>{st.d}</p></div>}
          {!(t.media || []).some(m => m.type === 'image') && <button className="box boxbtn" style={{ marginTop: '.85rem', outline: '2px solid var(--cta)' }} onClick={() => setEditing(true)}>
            <h3>📷 חסרה תמונה</h3><p style={{ margin: 0 }}>בלי לפחות תמונה אחת החנות שלכם לא מופיעה בגילוי. לחצו כדי להוסיף.</p></button>}

          <div className="stats">
            <div className="stat"><b>{pub?.rating ? `★ ${Number(pub.rating).toFixed(1)}` : 'חדש'}</b><span>דירוג</span></div>
            <div className="stat"><b>{pub?.review_count ?? 0}</b><span>ביקורות</span></div>
            <div className="stat"><b>{items.length}</b><span>בקטלוג</span></div>
          </div>

          <div className="plan hot">
            <div className="ph">{(() => { const c = cover(t); return <Art cat={t.category_id} src={c?.url} video={c?.type === 'video'} /> })()}</div>
            <h2>{t.headline || 'עוד לא כתבתם מה אתם מציעים'}</h2>
            <p>{[min && `החל מ־${nis(min.price_nis)}${min.unit ? ' ' + min.unit : ''}`, me.settlement, t.work_mode && WORK[t.work_mode]].filter(Boolean).join(' · ')}</p>
            <button className="btn" onClick={() => setEditing(true)}>עריכת הכישרון</button>
            <button className="btn ghost" onClick={() => t.status === 'approved' ? nav(`/t/${me.id}`) : toast('אחרי האישור תוכלו לראות איך סקאוטים רואים אתכם')}>איך סקאוטים רואים אותי</button>
          </div>

          {t.status === 'approved' && <Performance />}
          {t.status === 'approved' && <Inquiries me={me} />}
          <MyLinks talent />

          <MyPosts me={me} onCreate={onCreate} />
          <Catalog me={me} items={items} reload={loadItems} cat={t.category_id} openNow={loc.state?.catalog} />
          <Payment me={me} />

          <TalentTokens me={me} approved={t.status === 'approved'} />

          {children}
        </div>
      </div>
      {editing && <TalentSheet onClose={() => setEditing(false)} />}
    </section>
  )
}

// The talent's live reels and stories, with how long each one stays
function MyPosts({ me, onCreate }) {
  const toast = useToast()
  const [list, setList] = useState(null)
  const load = () => api.myPosts(me.id).then(l => setList(l.map(p => ({ ...p, url: p.storage_path ? api.mediaUrl(p.storage_path) : null })))).catch(() => setList([]))
  useEffect(() => { load() }, [])
  useEffect(() => { const h = () => load(); addEventListener('talent-posts', h); return () => removeEventListener('talent-posts', h) }, [])
  const remove = async p => {
    if (!confirm(p.kind === 'reel' ? 'למחוק את הרילס?' : 'למחוק את הסטורי?')) return
    try { await api.removePost(p); load(); loadPosts(true); toast('נמחק') } catch (x) { toast(x.message) }
  }
  return (
    <div className="box" id="my-posts">
      <div className="hrow"><h3>🎬 רילס וסטוריז</h3><span className="more2">{list ? `${list.length} באוויר` : ''}</span></div>
      <p>רילס נשאר 7 ימים, סטורי 24 שעות.{me.talent?.status !== 'approved' ? ' הם יופיעו לסקאוטים אחרי שהכישרון יאושר.' : ''}</p>
      {list?.map(p => (
        <div key={p.id} className="fs">
          <div className="fth">{p.url ? <Art src={p.url} video={p.media_type === 'video'} /> : <Art cat={me.talent?.category_id} />}</div>
          <div style={{ flex: 1, minWidth: 0 }}><b>{p.kind === 'reel' ? '🎬 רילס' : '⏱️ סטורי'}</b><small style={{ display: 'block', color: 'var(--muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.caption || 'בלי כיתוב'} · {timeLeft(p.expires_at)}</small></div>
          <button className="linkb" onClick={() => remove(p)}>מחיקה</button>
        </div>
      ))}
      <div className="srow" style={{ marginTop: '.6rem' }}>
        <button className="btn" onClick={() => onCreate('reel')}>＋ רילס</button>
        <button className="btn ghost" onClick={() => onCreate('story')}>＋ סטורי</button>
      </div>
    </div>
  )
}

function Catalog({ me, items, reload, cat, openNow }) {
  const toast = useToast()
  const [f, setF] = useState({ title: '', price: '', unit: '', description: '', photos: [] })
  const [open, setOpen] = useState(false)
  useEffect(() => { if (openNow) { setOpen(true); setTimeout(() => document.getElementById('my-cat')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100) } }, [openNow])
  const add = async e => {
    e.preventDefault()
    if (!f.photos.length) return toast('צריך תמונה לפריט')
    try { await api.addItem(me.id, { ...f, photos: f.photos.map(m => m.path) }); setF({ title: '', price: '', unit: '', description: '', photos: [] }); setOpen(false); reload(); loadTalents(true) } catch (x) { toast(x.message) }
  }
  const remove = async i => { try { await api.removeItem(i.id); reload(); loadTalents(true) } catch (x) { toast(x.message) } }
  return (
    <div className="box" id="my-cat">
      <div className="hrow"><h3>🛍️ הקטלוג שלי</h3><span className="more2">{items.length} פריטים</span>
        <button type="button" className="addp" aria-label="הוספת פריט לקטלוג" aria-expanded={open} onClick={() => setOpen(true)}><Svg name="plus" /></button></div>
      <p>שירותים ומוצרים עם מחיר. המחיר הנמוך מופיע בכרטיס בגילוי („החל מ־”).</p>
      {items.map(i => (
        <div key={i.id} className="fs">
          <div className="fth">{i.photos?.[0] ? <Art src={api.mediaUrl(i.photos[0])} /> : <Art cat={cat} />}</div>
          <div className="tx"><b>{catEmoji(cat)} {i.title}</b><small style={{ display: 'block' }}>{nis(i.price_nis)}{i.unit ? ` ${i.unit}` : ''}</small></div>
          <button className="btn soft mini" aria-label={`מחיקת ${i.title}`} onClick={() => remove(i)}>מחיקה</button>
        </div>
      ))}
      {open ? (
        <form onSubmit={add} style={{ marginTop: '.75rem' }}>
          <MediaPicker id="ci-ph" value={f.photos} onChange={photos => setF(x => ({ ...x, photos }))} max={1} photosOnly label="תמונה של הפריט" hint="תמונה אחת, חובה" />
          <label className="field"><span>שם הפריט</span><input value={f.title} onChange={e => setF({ ...f, title: e.target.value })} required placeholder="למשל: שיעור פרטי" /></label>
          <div className="row2">
            <label className="field"><span>מחיר (₪, לפחות 50)</span><input type="number" min={50} inputMode="numeric" value={f.price} onChange={e => setF({ ...f, price: e.target.value })} required /></label>
            <label className="field"><span>על מה המחיר?</span>
              <select value={f.unit} onChange={e => setF({ ...f, unit: e.target.value })}>
                <option value="">בלי</option>{['לשיעור', 'לשעה', 'לאדם', 'למוצר', 'לסדנה', 'לאירוע', 'לביקור'].map(u => <option key={u}>{u}</option>)}
              </select>
            </label>
          </div>
          <label className="field"><span>תיאור (לא חובה)</span><textarea rows={2} maxLength={400} value={f.description} onChange={e => setF({ ...f, description: e.target.value })} placeholder="מה כולל, כמה זמן, מה מביאים" /></label>
          <div className="srow"><button className="btn" disabled={!f.photos.length}>הוספה לקטלוג</button><button type="button" className="btn ghost" onClick={() => setOpen(false)}>ביטול</button></div>
        </form>
      ) : <button className="btn soft" style={{ width: '100%', marginTop: '.6rem' }} onClick={() => setOpen(true)}>＋ הוספת פריט</button>}
    </div>
  )
}

function Payment({ me }) {
  const toast = useToast()
  const [p, setP] = useState({ pay_link: '', bit_phone: '', show_phone: false })
  useEffect(() => { api.payment(me.id).then(x => x && setP({ pay_link: x.pay_link || '', bit_phone: x.bit_phone || '', show_phone: !!x.show_phone })).catch(() => {}) }, [])
  const save = async e => {
    e.preventDefault()
    if (p.pay_link && !/^https:\/\//i.test(p.pay_link)) return toast('הקישור צריך להתחיל ב־https://')
    try { await api.savePayment(me.id, p); toast('פרטי התשלום נשמרו') } catch (x) { toast(x.message) }
  }
  return (
    <form className="box" onSubmit={save}>
      <h3>💳 איך משלמים לי</h3>
      <p>בבטא התשלום עובר ישירות אליכם. הפרטים מופיעים רק לסקאוט שאישר/ה הצעה שלכם, בכרטיס ההצעה בצ׳אט.</p>
      <label className="field"><span>קישור תשלום (ביט, PayBox או PayPal)</span>
        <input value={p.pay_link} onChange={e => setP({ ...p, pay_link: e.target.value })} dir="ltr" inputMode="url" placeholder="https://" />
      </label>
      <label className="field"><span>או מספר נייד לביט</span>
        <input value={p.bit_phone} onChange={e => setP({ ...p, bit_phone: e.target.value })} dir="ltr" inputMode="tel" placeholder="050-1234567" />
      </label>
      <label className="check"><input type="checkbox" checked={p.show_phone} onChange={e => setP({ ...p, show_phone: e.target.checked })} />
        <span>להציג את הטלפון שלי באישור העסקה, אחרי שאישרתי שקיבלתי את התשלום (לא חובה)</span></label>
      <button className="btn" style={{ width: '100%' }}>שמירת פרטי התשלום</button>
    </form>
  )
}

// The prototype's "upload your talent" sheet, with the beta's fields
function TalentSheet({ onClose }) {
  const { me, refresh } = useAuth()
  const toast = useToast()
  const t = me.talent || {}
  const [f, setF] = useState({
    name: me.display_name || '', settlement: me.settlement || '', bio: me.bio || '', shabbat: !!me.shabbat_keeper,
    category: t.category_id || '', headline: t.headline || '', workMode: t.work_mode || 'home',
    travelKm: t.travel_km || 10, availability: t.availability || '', media: t.media || [],
    frequency: t.frequency || '', startPrice: t.start_price_nis ? String(t.start_price_nis) : '', priceNote: t.price_note || '', cancelPolicy: t.cancel_policy || ''
  })
  const [busy, setBusy] = useState(false)
  const hasPhoto = f.media.some(m => m.type === 'image')
  const set = k => e => setF({ ...f, [k]: e.target.value })
  const save = async e => {
    e.preventDefault()
    if (!f.headline.trim()) return toast('כתבו מה אתם מציעים')
    if (!hasPhoto) return toast('צריך לפחות תמונה אחת. הכישרונות הם האומנות, והתמונה היא הבמה.')
    if (!f.category) return toast('בחרו קטגוריה')
    if (!findPlace(f.settlement)) return toast('בחרו יישוב מהרשימה, כדי שתופיעו במפה')
    if (f.startPrice && +f.startPrice < 50) return toast('המחיר המינימלי בטאלנט הוא ₪50')
    if (!f.cancelPolicy && !t.headline) return toast('בחרו מדיניות ביטול') // new talents; existing ones aren't forced (5.5ב)
    setBusy(true)
    try {
      await api.saveTalent(me.id, f)
      const gone = (t.media || []).map(m => m.path).filter(p => !f.media.some(m => m.path === p))
      api.removeMedia(gone).catch(() => {})
      await refresh(); loadTalents(true); toast('הכישרון נשמר'); onClose() } catch (x) { toast(x.message) } finally { setBusy(false) }
  }
  return (
    <Sheet onClose={onClose} labelledBy="pt">
      <div className="grab" aria-hidden="true" />
      <form className="sbody" onSubmit={save}>
        <h2 id="pt" style={{ margin: '.3rem 0 0', fontSize: '1.35rem' }}>{t.headline ? 'עריכת הכישרון' : 'העלו את הכישרון שלכם'}</h2>
        <p style={{ margin: '.2rem 0 1rem', color: 'var(--muted)' }}>זה מה שסקאוטים יראו בגילוי. אפשר לערוך בכל רגע.</p>
        <label className="field"><span>מה אתם מציעים?</span><input value={f.headline} onChange={set('headline')} maxLength={80} required placeholder="למשל: תכשיטים בעבודת יד" /></label>
        <MediaPicker id="tm-ph" value={f.media} onChange={media => setF(x => ({ ...x, media }))} max={5} label="תמונות וסרטונים (1 עד 5)" hint="לפחות תמונה אחת. התמונה הראשית מופיעה בגילוי." />
        <label className="field"><span>קטגוריה</span>
          <select value={f.category} onChange={set('category')} required>
            <option value="" disabled>בחרו קטגוריה</option>
            {CATEGORIES.map(c => <option key={c.id} value={c.id}>{catEmoji(c.id)} {c.name}</option>)}
          </select>
        </label>
        <div className="row2">
          <label className="field"><span>השם שלכם</span><input value={f.name} onChange={set('name')} required /></label>
          <label className="field"><span>יישוב</span><input value={f.settlement} onChange={set('settlement')} required list="places" autoComplete="off" /></label>
        </div>
        <label className="field"><span>איפה אתם פועלים?</span>
          <select value={f.workMode} onChange={set('workMode')}>
            <option value="home">רק אצלי (ביישוב שלי)</option><option value="travel">מגיע/ה לסקאוט</option><option value="both">גם וגם</option>
          </select>
        </label>
        {f.workMode !== 'home' && <label className="field"><span>עד כמה רחוק אתם מגיעים?</span>
          <select value={f.travelKm} onChange={set('travelKm')}>{[5, 10, 20, 30, 50].map(k => <option key={k} value={k}>עד {k} ק״מ</option>)}</select>
        </label>}
        <div className="row2">
          <label className="field"><span>מחיר התחלתי (₪)</span><input value={f.startPrice} onChange={e => setF({ ...f, startPrice: e.target.value.replace(/\D/g, '').slice(0, 6) })} inputMode="numeric" placeholder="מ־50" /></label>
          <label className="field"><span>תדירות</span>
            <select value={f.frequency} onChange={set('frequency')}><option value="">בחרו</option>{Object.entries(FREQ).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          </label>
        </div>
        <label className="field"><span>מה המחיר ההתחלתי כולל?</span><input value={f.priceNote} onChange={set('priceNote')} maxLength={120} placeholder="למשל: שעה, כולל חומרים" /></label>
        <label className="field"><span>זמינות</span><input value={f.availability} onChange={set('availability')} placeholder="למשל: ערבים וימי שישי" /></label>
        <div className="field"><span id="f-pol">מדיניות ביטול</span>
          <div className="pol" role="group" aria-labelledby="f-pol">
            {Object.entries(POLICIES).map(([k, p]) => <button type="button" key={k} className="opt" aria-pressed={f.cancelPolicy === k} onClick={() => setF({ ...f, cancelPolicy: k })}><b>{p.name}</b><small>{p.rules.join(' · ')}</small></button>)}
          </div>
          <small>מופיעה בעמוד שלכם ובכל הצעה. כשמבטלים, האפליקציה מחשבת את ההחזר לפיה.</small>
        </div>
        <div className="field"><span id="f-shh">להציג אתכם כשומרי שבת ומועדים?</span>
          <div className="seg2" role="group" aria-labelledby="f-shh">
            <button type="button" aria-pressed={f.shabbat} onClick={() => setF({ ...f, shabbat: true })}>כן</button>
            <button type="button" aria-pressed={!f.shabbat} onClick={() => setF({ ...f, shabbat: false })}>לא</button>
          </div>
          <small>אם כן, יופיע התג „שומר שבת ומועדים”, וסקאוטים יידעו שלא תענו בשבת ובחג.</small>
        </div>
        <label className="field"><span>תיאור: ספרו על הכישרון בכמה שורות</span><textarea rows={3} value={f.bio} onChange={set('bio')} /></label>
        <div className="srow"><button className="btn" disabled={busy || !hasPhoto}>{hasPhoto ? 'שמירה' : 'צריך תמונה'}</button><button type="button" className="btn ghost" onClick={onClose}>ביטול</button></div>
      </form>
    </Sheet>
  )
}

function DetailsSheet({ onClose }) {
  const { me, refresh } = useAuth()
  const toast = useToast()
  const [f, setF] = useState({ name: me.display_name || '', settlement: me.settlement || '', age: me.age ? String(me.age) : '', interests: me.interests || [] })
  const toggle = id => setF(x => ({ ...x, interests: x.interests.includes(id) ? x.interests.filter(i => i !== id) : [...x.interests, id] }))
  const save = async e => {
    e.preventDefault()
    if (!findPlace(f.settlement)) return toast('בחרו יישוב מהרשימה')
    if (f.age && !(+f.age >= 18 && +f.age <= 110)) return toast('גיל: 18 ומעלה')
    try { await api.saveProfile(me.id, f); await refresh(); toast('נשמר'); onClose() } catch (x) { toast(x.message) }
  }
  return (
    <Sheet onClose={onClose} labelledBy="dt-t">
      <div className="grab" aria-hidden="true" />
      <div className="shead"><div className="tx"><b id="dt-t">הפרטים שלי</b></div><button className="icon-btn" aria-label="סגירה" onClick={onClose}><Svg name="x" /></button></div>
      <form className="sbody" onSubmit={save}>
        <label className="field"><span>שם</span><input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} required /></label>
        <label className="field"><span>יישוב</span><input value={f.settlement} onChange={e => setF({ ...f, settlement: e.target.value })} required list="places" autoComplete="off" /></label>
        <label className="field"><span>גיל (לא חובה)</span><input value={f.age} onChange={e => setF({ ...f, age: e.target.value.replace(/\D/g, '').slice(0, 3) })} inputMode="numeric" />
          <small>כישרונות רואים רק טווח גיל, למשל 25–34.</small></label>
        <div className="field"><span id="dt-i">תחומי עניין (לא חובה)</span>
          <div className="ints" role="group" aria-labelledby="dt-i">
            {CATEGORIES.map(c => <button type="button" key={c.id} className="chip" aria-pressed={f.interests.includes(c.id)} onClick={() => toggle(c.id)}>{catEmoji(c.id)} {c.name}</button>)}
          </div>
        </div>
        <button className="btn big">שמירה</button>
      </form>
    </Sheet>
  )
}

function TermsSheet({ onClose }) {
  return (
    <Sheet onClose={onClose} labelledBy="tr-t">
      <div className="grab" aria-hidden="true" />
      <div className="shead"><div className="tx"><b id="tr-t">תנאי הבטא ופרטיות</b></div><button className="icon-btn" aria-label="סגירה" onClick={onClose}><Svg name="x" /></button></div>
      <div className="sbody">
        <div className="terms">{TERMS.map(([h, p]) => <div key={h}><h3>{h}</h3><p>{p}</p></div>)}</div>
        <p>שאלות, תקלות או בקשה למחיקת מידע: כתבו לנו בקבוצת הבטא.</p>
      </div>
    </Sheet>
  )
}

function DeleteSheet({ onClose }) {
  const nav = useNavigate()
  const toast = useToast()
  const del = async () => { try { await api.deleteAccount(); nav('/') } catch (x) { toast(x.message) } }
  return (
    <Sheet onClose={onClose} labelledBy="dl-t">
      <div className="grab" aria-hidden="true" />
      <div className="sbody">
        <h2 id="dl-t" style={{ margin: '.3rem 0' }}>למחוק את החשבון?</h2>
        <p>הפרופיל יוסתר מיד, והשיחות לא יהיו זמינות יותר. אי אפשר לשחזר.</p>
        <div className="srow"><button className="btn dangerb ghost" onClick={del}>כן, למחוק</button><button className="btn" onClick={onClose}>ביטול</button></div>
      </div>
    </Sheet>
  )
}
