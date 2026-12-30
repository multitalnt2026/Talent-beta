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
import { captchaToken } from '../lib/captcha.js'
import { ilToday } from '../lib/age.js'

const STATUS = {
  pending: { tag: '⏳ ממתין לאישור', t: 'הכישרון ממתין לאישור', d: 'צוות הבטא בודק כל כישרון חדש. עד האישור הכישרון לא מופיע בגילוי, אבל אפשר כבר למלא הכל.' },
  approved: { tag: '✓ מאושר ומופיע בגילוי' },
  rejected: { tag: 'לא אושר', t: 'הכישרון לא אושר', d: 'נשמח לדבר. כתבו לנו בקבוצת הבטא.' },
  suspended: { tag: 'מושהה', t: 'הכישרון מושהה', d: 'כתבו לנו בקבוצת הבטא.' }
}

export default function Me({ onNeedJoin, onCreate }) {
  const { me } = useAuth()
  const nav = useNavigate()
  const [sheet, setSheet] = useState(null) // terms | delete | details | out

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
      <button className="danger" onClick={() => setSheet('out')}><span>התנתקות</span><span className="v">›</span></button>
      <button className="danger" onClick={() => setSheet('delete')}><span>מחיקת חשבון</span><span className="v">›</span></button>
    </div>
    <p className="note">בבטא התשלום עובר ישירות לכישרון, מחוץ לאפליקציה.</p>
    {sheet === 'terms' && <TermsSheet onClose={() => setSheet(null)} />}
    {sheet === 'delete' && <DeleteSheet onClose={() => setSheet(null)} />}
    {sheet === 'details' && <DetailsSheet onClose={() => setSheet(null)} />}
    {sheet === 'out' && <SignOutSheet onClose={() => setSheet(null)} />}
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
  const [pro, setPro] = useState(null) // טאלנט פרו, the catalog limit and what is hidden (0027)
  const loadPro = () => api.myPro().then(setPro).catch(() => {})
  const loadItems = () => { loadPro(); return api.myItems(me.id).then(setItems).catch(() => {}) }
  const [ps, setPs] = useState(null) // birth date known? under 18? parent approval state
  const loadPs = () => api.parentStatus().then(setPs).catch(() => {})
  useEffect(() => { loadPs() }, [])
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
          {ps && <ParentBox ps={ps} reload={loadPs} />}
          {!(t.media || []).some(m => m.type === 'image') && <button className="box boxbtn" style={{ marginTop: '.85rem', outline: '2px solid var(--cta)' }} onClick={() => setEditing(true)}>
            <h3>📷 חסרה תמונה</h3><p style={{ margin: 0 }}>בלי לפחות תמונה אחת החנות שלכם לא מופיעה בגילוי. לחצו כדי להוסיף.</p></button>}

          <div className="stats">
            <div className="stat"><b>{pub?.rating ? `★ ${Number(pub.rating).toFixed(1)}` : 'חדש'}</b><span>דירוג</span></div>
            <div className="stat"><b>{pub?.review_count ?? 0}</b><span>ביקורות</span></div>
            <div className="stat"><b>{items.filter(i => !i.hidden_at).length}</b><span>בקטלוג</span></div>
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

          {pro && <ProBox pro={pro} />}
          <MyPosts me={me} onCreate={onCreate} pro={pro} reloadPro={loadPro} />
          <Catalog me={me} items={items} reload={loadItems} cat={t.category_id} openNow={loc.state?.catalog} pro={pro} />
          <Payment me={me} minor={!!ps?.minor} />

          <TalentTokens me={me} approved={t.status === 'approved'} />

          {children}
        </div>
      </div>
      {editing && <TalentSheet onClose={() => setEditing(false)} />}
    </section>
  )
}

// The talent's live reels and stories, with how long each one stays
function MyPosts({ me, onCreate, pro, reloadPro }) {
  const toast = useToast()
  const [list, setList] = useState(null)
  const load = () => api.myPosts(me.id).then(l => setList(l.map(p => ({ ...p, url: p.storage_path ? api.mediaUrl(p.storage_path) : null })))).catch(() => setList([]))
  useEffect(() => { load() }, [])
  useEffect(() => { const h = () => load(); addEventListener('talent-posts', h); return () => removeEventListener('talent-posts', h) }, [])
  const remove = async p => {
    if (!confirm(p.kind === 'reel' ? 'למחוק את הרילס?' : 'למחוק את הסטורי?')) return
    try { await api.removePost(p); load(); loadPosts(true); reloadPro?.(); toast('נמחק') } catch (x) { toast(x.message) }
  }
  // טאלנט פרו: keep a reel past its days (up to 20)
  const keep = async (p, on) => {
    try { await api.keepReel(p.id, on); load(); loadPosts(true); reloadPro?.(); toast(on ? 'הרילס נשמר. הוא יישאר כל עוד טאלנט פרו פעיל.' : 'השמירה בוטלה') } catch (x) { toast(x.message) }
  }
  const days = pro?.reel_days ?? 14, hours = pro?.story_hours ?? 24
  return (
    <div className="box" id="my-posts">
      <div className="hrow"><h3>🎬 רילס וסטוריז</h3><span className="more2">{list ? `${list.filter(p => !p.hidden_at).length} באוויר` : ''}</span></div>
      <p>רילס נשאר {days} ימים, סטורי {hours} שעות. אחר כך הם נמחקים, והמספרים שלהם (צפיות, לייקים, תגובות) נשמרים בביצועים.{pro?.pro ? ` בטאלנט פרו אפשר לשמור עד ${pro.keep_limit} רילס לתמיד (שמורים: ${pro.kept_reels}).` : ''}{me.talent?.status !== 'approved' ? ' הם יופיעו לסקאוטים אחרי שהכישרון יאושר.' : ''}</p>
      {list?.map(p => (
        <div key={p.id} className="fs">
          <div className="fth">{p.cover_path ? <Art src={api.mediaUrl(p.cover_path)} /> : p.url ? <Art src={p.url} video={p.media_type === 'video'} /> : <Art cat={me.talent?.category_id} />}</div>
          <div style={{ flex: 1, minWidth: 0 }}><b>{p.kind === 'reel' ? '🎬 רילס' : '⏱️ סטורי'}</b><small style={{ display: 'block', color: 'var(--muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.caption || 'בלי כיתוב'} · {p.hidden_at ? 'מוסתר: טאלנט פרו הסתיים' : p.kept_at ? '⭐ שמור לתמיד' : timeLeft(p.expires_at)}</small></div>
          {p.kind === 'reel' && pro?.pro && !p.hidden_at && <button className="linkb" aria-pressed={!!p.kept_at} onClick={() => keep(p, !p.kept_at)}>{p.kept_at ? 'ביטול שמירה' : 'שמירה לתמיד'}</button>}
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

function Catalog({ me, items, reload, cat, openNow, pro }) {
  const toast = useToast()
  const limit = pro?.catalog_limit ?? null // null = no limit (טאלנט פרו)
  const shown = items.filter(i => !i.hidden_at), hidden = items.filter(i => i.hidden_at)
  const full = limit != null && shown.length >= limit
  // after Pro ended: the talent picks which items stay (up to the limit)
  const [pick, setPick] = useState(null)
  const startPick = () => setPick(new Set(shown.map(i => i.id)))
  const togglePick = id => setPick(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.size < limit ? n.add(id) : toast(`אפשר לבחור עד ${limit}`); return n })
  const savePick = async () => { try { await api.chooseItems([...pick]); setPick(null); reload(); loadTalents(true); toast('נשמר. הפריטים שבחרתם מוצגים.') } catch (x) { toast(x.message) } }
  const openAdd = () => full ? toast(`בלי טאלנט פרו אפשר עד ${limit} פריטים. כדי להוסיף, מחקו פריט קודם.`) : setOpen(true)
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
      <div className="hrow"><h3>🛍️ הקטלוג שלי</h3><span className="more2" id="cat-count">{limit != null ? `${shown.length} מתוך ${limit}` : `${shown.length} פריטים`}</span>
        <button type="button" className="addp" aria-label="הוספת פריט לקטלוג" aria-expanded={open} onClick={openAdd}><Svg name="plus" /></button></div>
      <p>שירותים ומוצרים עם מחיר. המחיר הנמוך מופיע בכרטיס בגילוי („החל מ־”).{limit != null ? ` בלי טאלנט פרו אפשר עד ${limit} פריטים.` : ''}</p>
      {hidden.length > 0 && limit != null && !pick && <div className="box" role="status" style={{ background: 'var(--soft)' }}>
        <p style={{ margin: 0 }}>{hidden.length === 1 ? 'פריט אחד מוסתר' : `${hidden.length} פריטים מוסתרים`} כי טאלנט פרו הסתיים. הם לא נמחקו. אפשר לבחור אילו {limit} יוצגו{pro?.restore_until ? `, וחידוש עד ${new Date(pro.restore_until).toLocaleDateString('he-IL')} מחזיר את כולם` : ''}.</p>
        <button className="btn soft" style={{ marginTop: '.5rem' }} onClick={startPick}>בחירת {limit} הפריטים שיוצגו</button></div>}
      {items.map(i => (
        <div key={i.id} className="fs" style={i.hidden_at && !pick ? { opacity: .55 } : undefined}>
          {pick && <input type="checkbox" aria-label={`להציג את ${i.title}`} checked={pick.has(i.id)} onChange={() => togglePick(i.id)} style={{ width: 22, height: 22 }} />}
          <div className="fth">{i.photos?.[0] ? <Art src={api.mediaUrl(i.photos[0])} /> : <Art cat={cat} />}</div>
          <div className="tx"><b>{catEmoji(cat)} {i.title}</b><small style={{ display: 'block' }}>{nis(i.price_nis)}{i.unit ? ` ${i.unit}` : ''}{i.hidden_at ? ' · מוסתר' : ''}</small></div>
          {!pick && <button className="btn soft mini" aria-label={`מחיקת ${i.title}`} onClick={() => remove(i)}>מחיקה</button>}
        </div>
      ))}
      {pick && <div className="srow" style={{ marginTop: '.6rem' }}><button className="btn" onClick={savePick}>שמירה ({pick.size} מתוך {limit})</button><button className="btn ghost" onClick={() => setPick(null)}>ביטול</button></div>}
      {open ? (
        <form onSubmit={add} style={{ marginTop: '.75rem' }}>
          <MediaPicker id="ci-ph" purpose="catalog" value={f.photos} onChange={photos => setF(x => ({ ...x, photos }))} max={1} photosOnly label="תמונה של הפריט" hint="תמונה אחת, חובה" />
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
      ) : !pick && <button className="btn soft" style={{ width: '100%', marginTop: '.6rem' }} onClick={openAdd} aria-disabled={full}>{full ? `הגעתם ל־${limit} פריטים` : '＋ הוספת פריט'}</button>}
    </div>
  )
}

// טאלנט פרו: status, the notices before it ends (7 days, 1 day), the grace day, and what was hidden after
function ProBox({ pro }) {
  const d = x => new Date(x).toLocaleDateString('he-IL')
  if (pro.pro) return (
    <div className="box" id="pro-box" role="status" style={{ marginTop: '.85rem', ...(pro.notice ? { outline: '2px solid var(--cta)' } : {}) }}>
      <h3>⭐ טאלנט פרו {pro.notice === 'last' ? 'מסתיים מחר' : pro.notice === 'soon' ? `מסתיים ב־${d(pro.ends_at)}` : 'פעיל'}</h3>
      <p style={{ margin: 0 }}>{pro.notice ? 'כדי להמשיך, פנו לצוות טאלנט לחידוש. ' : `בתוקף עד ${d(pro.ends_at)}. `}קטלוג בלי הגבלה, ועד {pro.keep_limit} רילס שמורים לתמיד (שמורים: {pro.kept_reels}).</p>
    </div>)
  if (pro.in_grace) return (
    <div className="box" id="pro-box" role="status" style={{ marginTop: '.85rem', outline: '2px solid var(--cta)' }}>
      <h3>⭐ טאלנט פרו הסתיים</h3>
      <p style={{ margin: 0 }}>עד {d(pro.grace_until)} הכל נשאר כמו שהוא. אחר כך יוצגו עד {pro.catalog_free_limit} פריטים בקטלוג (תוכלו לבחור אילו), והרילס השמורים יוסתרו ל־30 יום ואז יימחקו. חידוש מחזיר הכל.</p>
    </div>)
  if (pro.catalog_hidden || pro.reels_hidden) return (
    <div className="box" id="pro-box" role="status" style={{ marginTop: '.85rem' }}>
      <h3>⭐ טאלנט פרו הסתיים</h3>
      <p style={{ margin: 0 }}>{[pro.catalog_hidden && `${pro.catalog_hidden} פריטים בקטלוג מוסתרים`, pro.reels_hidden && `${pro.reels_hidden} רילס מוסתרים`].filter(Boolean).join(' ו־')}. שום דבר לא נמחק עדיין{pro.restore_until ? `: חידוש עד ${d(pro.restore_until)} מחזיר הכל` : ''}.</p>
    </div>)
  return null
}

// Under 18: what is missing and where it stands. Accounts from before birth dates add theirs here (once).
function ParentBox({ ps, reload }) {
  const toast = useToast()
  const [birth, setBirth] = useState('')
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const run = fn => async e => { e.preventDefault(); setBusy(true); try { await fn() } catch (x) { toast(x.message) } finally { setBusy(false) } }
  if (!ps.has_birth) return (
    <form className="box" id="me-birth" style={{ marginTop: '.85rem' }} onSubmit={run(async () => { await api.setBirthDate(birth); toast('תאריך הלידה נשמר'); reload() })}>
      <h3>🎂 חסר תאריך לידה</h3>
      <p>צריך אותו לפני שצוות הבטא מאשר את הכישרון. הוא נשמר באופן פרטי: רק אתם וצוות הבטא רואים אותו, ואי אפשר לשנות אותו אחר כך.</p>
      <label className="field"><span>תאריך לידה</span><input type="date" value={birth} onChange={e => setBirth(e.target.value)} max={ilToday()} min="1900-01-01" autoComplete="bday" required /></label>
      <button className="btn" style={{ width: '100%' }} disabled={busy || !birth}>שמירה</button>
    </form>
  )
  if (!ps.minor || ps.state === 'approved') return null
  const sent = ps.state === 'sent'
  return (
    <form className="box" id="me-parent" role="status" style={{ marginTop: '.85rem', outline: '2px solid var(--cta)' }} onSubmit={run(async () => { await api.askParent(email); setEmail(''); toast('המייל נשלח להורה'); reload() })}>
      <h3>👨‍👩‍👧 {ps.state === 'revoked' ? 'אישור ההורה בוטל' : sent ? 'מחכים לאישור ההורה' : 'חסר אישור הורה'}</h3>
      <p>מתחת לגיל 18, עד שהורה מאשר: הפרופיל לא מופיע, ואי אפשר לפרסם רילס, סטורי ופריטים, לשלוח הצעות או להוסיף פרטי תשלום. אפשר לגלוש ולהתכתב.</p>
      {sent && <p>שלחנו מייל ל־<bdi dir="ltr">{ps.sent_to}</bdi>. הקישור בתוקף 7 ימים. לא הגיע? בדקו בספאם, או שלחו שוב.</p>}
      {ps.state === 'expired' && <p>הקישור הקודם פג. שלחו בקשה חדשה.</p>}
      <label className="field"><span>המייל של אמא, אבא או אפוטרופוס</span>
        <input type="email" dir="ltr" value={email} onChange={e => setEmail(e.target.value)} autoComplete="off" inputMode="email" required /></label>
      <button className="btn" style={{ width: '100%' }} disabled={busy || !/^\S+@\S+\.\S+$/.test(email.trim())}>{sent ? 'שליחה שוב' : 'שליחת בקשת אישור'}</button>
    </form>
  )
}

function Payment({ me, minor }) {
  const toast = useToast()
  const [p, setP] = useState({ pay_link: '', bit_phone: '', show_phone: false })
  useEffect(() => { api.payment(me.id).then(x => x && setP({ pay_link: x.pay_link || '', bit_phone: x.bit_phone || '', show_phone: !!x.show_phone })).catch(() => {}) }, [])
  const save = async e => {
    e.preventDefault()
    if (p.pay_link && !/^https:\/\//i.test(p.pay_link)) return toast('הקישור צריך להתחיל ב־https://')
    try { await api.savePayment(me.id, minor ? { ...p, bit_phone: '', show_phone: false } : p); toast('פרטי התשלום נשמרו') } catch (x) { toast(x.message) }
  }
  return (
    <form className="box" onSubmit={save}>
      <h3>💳 איך משלמים לי</h3>
      <p>בבטא התשלום עובר ישירות אליכם. הפרטים מופיעים רק לסקאוט שאישר/ה הצעה שלכם, בכרטיס ההצעה בצ׳אט.</p>
      <label className="field"><span>קישור תשלום (ביט, PayBox או PayPal)</span>
        <input value={p.pay_link} onChange={e => setP({ ...p, pay_link: e.target.value })} dir="ltr" inputMode="url" placeholder="https://" />
      </label>
      {minor ? <p className="muted small" id="pay-minor">מתחת לגיל 18 לא מציגים מספר טלפון. סקאוטים משלמים בקישור תשלום (בקשת תשלום בביט או PayBox) או במזומן במפגש.</p> : <>
      <label className="field"><span>או מספר נייד לביט</span>
        <input value={p.bit_phone} onChange={e => setP({ ...p, bit_phone: e.target.value })} dir="ltr" inputMode="tel" placeholder="050-1234567" />
      </label>
      <label className="check"><input type="checkbox" checked={p.show_phone} onChange={e => setP({ ...p, show_phone: e.target.checked })} />
        <span>להציג את הטלפון שלי באישור העסקה, אחרי שאישרתי שקיבלתי את התשלום (לא חובה)</span></label></>}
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
      const gone = (t.media || []).filter(o => !f.media.some(m => m.path === o.path)).flatMap(m => [m.path, m.cover]).filter(Boolean)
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
  const [f, setF] = useState({ name: me.display_name || '', settlement: me.settlement || '', interests: me.interests || [] })
  const toggle = id => setF(x => ({ ...x, interests: x.interests.includes(id) ? x.interests.filter(i => i !== id) : [...x.interests, id] }))
  const save = async e => {
    e.preventDefault()
    if (!findPlace(f.settlement)) return toast('בחרו יישוב מהרשימה')
    try { await api.saveProfile(me.id, f); await refresh(); toast('נשמר'); onClose() } catch (x) { toast(x.message) }
  }
  return (
    <Sheet onClose={onClose} labelledBy="dt-t">
      <div className="grab" aria-hidden="true" />
      <div className="shead"><div className="tx"><b id="dt-t">הפרטים שלי</b></div><button className="icon-btn" aria-label="סגירה" onClick={onClose}><Svg name="x" /></button></div>
      <form className="sbody" onSubmit={save}>
        <label className="field"><span>שם</span><input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} required /></label>
        <label className="field"><span>יישוב</span><input value={f.settlement} onChange={e => setF({ ...f, settlement: e.target.value })} required list="places" autoComplete="off" /></label>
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
        <div className="terms">{TERMS.map(([h, p, l]) => <div key={h}><h3>{h}</h3><p>{p}{l && <> <a href={l.href} target="_blank" rel="noopener noreferrer">{l.label}</a></>}</p></div>)}</div>
        <p>שאלות, תקלות או בקשה למחיקת מידע: כתבו לנו בקבוצת הבטא.</p>
      </div>
    </Sheet>
  )
}

// Sign out of this device, or of every device (a lost phone, a shared computer)
function SignOutSheet({ onClose }) {
  const nav = useNavigate()
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const out = scope => async () => {
    setBusy(true)
    try { await api.signOut(scope); nav('/') } catch (x) { toast(x.message) } finally { setBusy(false) }
  }
  return (
    <Sheet onClose={onClose} labelledBy="so-t">
      <div className="grab" aria-hidden="true" />
      <div className="sbody">
        <h2 id="so-t" style={{ margin: '.3rem 0' }}>להתנתק?</h2>
        <p>אחרי ההתנתקות לא נשאר במכשיר הזה מידע פרטי. כדי לחזור נכנסים עם הטלפון והסיסמה.</p>
        <div style={{ display: 'grid', gap: '.6rem' }}>
          <button className="btn big" disabled={busy} onClick={out('local')}>התנתקות מהמכשיר הזה</button>
          <button className="btn ghost big" disabled={busy} onClick={out('global')}>התנתקות מכל המכשירים</button>
          <p className="note" style={{ margin: 0 }}>"מכל המכשירים": גם טלפונים ומחשבים אחרים שמחוברים לחשבון יתנתקו, תוך שעה לכל היותר.</p>
          <button className="btn soft" onClick={onClose}>ביטול</button>
        </div>
      </div>
    </Sheet>
  )
}

// Full deletion. First what happens, then the password again, then the server deletes everything it can.
function DeleteSheet({ onClose }) {
  const nav = useNavigate()
  const toast = useToast()
  const [block, setBlock] = useState(undefined) // undefined = checking, null = can delete, else the reason
  const [step, setStep] = useState('info') // info | pass
  const [pw, setPw] = useState('')
  const [sure, setSure] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => { api.deletionBlock().then(setBlock).catch(() => setBlock(null)) }, [])
  const del = async e => {
    e.preventDefault(); setErr(''); setBusy(true)
    try { await api.deleteAccount(pw, await captchaToken()); toast('החשבון נמחק'); nav('/') } catch (x) { setPw(''); setErr(x.message) } finally { setBusy(false) }
  }
  return (
    <Sheet onClose={onClose} labelledBy="dl-t">
      <div className="grab" aria-hidden="true" />
      <div className="sbody">
        <h2 id="dl-t" style={{ margin: '.3rem 0' }}>למחוק את החשבון?</h2>
        {block === undefined && <p aria-busy="true">בודקים…</p>}
        {block === 'open deal' && <>
          <p role="alert">יש לכם עסקה פתוחה. כדי למחוק את החשבון, סיימו אותה (הכישרון מסמן "התקבל") או בטלו אותה, ואז חזרו לכאן.</p>
          <div className="srow"><button className="btn" onClick={() => { onClose(); nav('/me/deals') }}>לעסקאות שלי</button><button className="btn soft" onClick={onClose}>סגירה</button></div>
        </>}
        {block === 'last admin' && <>
          <p role="alert">אתם המנהל/ת האחרון/ה של טאלנט. קודם צרפו מנהל/ת נוסף/ת, ואז אפשר למחוק.</p>
          <div className="srow"><button className="btn" onClick={onClose}>סגירה</button></div>
        </>}
        {block === null && step === 'info' && <>
          <p>המחיקה סופית ואי אפשר לשחזר אותה. מה קורה:</p>
          <ul className="del-list">
            <li>נמחקים: הפרופיל, התמונות והסרטונים, תאריך הלידה, הלייקים, השמירות, התגובות והטוקנים.</li>
            <li>נשארים בלי השם שלכם: הודעות בצ׳אט (התמונות בהן נמחקות), עסקאות וביקורות, כי הם שייכים גם לצד השני.</li>
            <li>כל המכשירים מתנתקים, ואי אפשר להיכנס יותר עם הטלפון והסיסמה. אפשר להירשם מחדש בעתיד.</li>
          </ul>
          <label className="check"><input type="checkbox" checked={sure} onChange={e => setSure(e.target.checked)} /><span>הבנתי שהמחיקה סופית</span></label>
          <div className="srow"><button className="btn dangerb ghost" disabled={!sure} onClick={() => setStep('pass')}>המשך למחיקה</button><button className="btn" onClick={onClose}>ביטול</button></div>
        </>}
        {block === null && step === 'pass' && (
          <form onSubmit={del} noValidate>
            <p>כדי לוודא שזה אתם, הקלידו שוב את הסיסמה.</p>
            <label className="field pass"><span>הסיסמה שלכם</span>
              <input type="password" dir="ltr" value={pw} onChange={e => setPw(e.target.value)} autoComplete="current-password" autoCapitalize="off" autoCorrect="off" spellCheck={false} autoFocus />
            </label>
            <p className="err" role="alert">{err}</p>
            <div className="srow"><button className="btn dangerb ghost" disabled={busy || pw.length < 6}>{busy ? 'מוחקים…' : 'למחוק לצמיתות'}</button><button type="button" className="btn" onClick={onClose}>ביטול</button></div>
          </form>
        )}
      </div>
    </Sheet>
  )
}
