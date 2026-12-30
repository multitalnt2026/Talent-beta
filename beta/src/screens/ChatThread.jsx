import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { api } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'
import { Art, Av, Sheet, Svg, nis, useToast } from '../lib/ui.jsx'
import ReviewModal from '../components/ReviewModal.jsx'
import ReportSheet from '../components/ReportSheet.jsx'
import { ScoutBadge } from '../components/Tokens.jsx'
import { POLICIES, policyName } from '../lib/cancel.js'

const tm = d => d ? new Date(d).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' }) : ''
const fmtDate = d => d ? new Date(d).toLocaleString('he-IL', { weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''
const first = n => (n || '').split(' ')[0]

export default function ChatThread() {
  const { id } = useParams()
  const { me } = useAuth()
  const nav = useNavigate()
  const loc = useLocation()
  const toast = useToast()
  const [th, setTh] = useState(undefined)
  const [text, setText] = useState(loc.state?.draft || '')
  const [offerOpen, setOfferOpen] = useState(false)
  const [reviewDeal, setReviewDeal] = useState(null)
  const [reporting, setReporting] = useState(false)
  const [safety, setSafety] = useState(null) // the offer about to be accepted: a safety reminder first
  const log = useRef(null)
  const [sending, setSending] = useState(false)
  const [badge, setBadge] = useState(null) // the talent sees the scout's ranking badge

  const box = useRef(null)
  // opening the chat (and every new message while it's open) marks it as read
  const load = useCallback(() => api.thread(id).then(t => { setTh(t); if (t) api.markRead(id).catch(() => {}) }).catch(e => { toast(e.message); setTh(t => t ?? null) }), [id, toast])
  useEffect(() => { load(); return api.subscribe(id, load) }, [id, load])
  const scoutId = th?.conv.talent_id === me.id ? th.conv.scout_id : null
  useEffect(() => { if (scoutId) api.scoutBadges([scoutId]).then(m => setBadge(m[scoutId] || null)).catch(() => {}) }, [scoutId])
  useEffect(() => { const l = log.current; if (l) l.scrollTop = l.scrollHeight }, [th])
  // when the talent confirms after the scout did, the review window opens once by itself ("לא עכשיו" keeps the button)
  useEffect(() => {
    if (!th || th.conv.scout_id !== me.id || reviewDeal) return
    let asked = []; try { asked = JSON.parse(localStorage.getItem('talent-review-asked') || '[]') } catch { /* ignore */ }
    const d = Object.values(th.deals).find(d => d.talent_done_at && d.scout_received_at && !th.reviewed.has(d.id) && !asked.includes(d.id))
    if (!d) return
    try { localStorage.setItem('talent-review-asked', JSON.stringify([...asked, d.id].slice(-200))) } catch { /* ignore */ }
    setReviewDeal(d)
  }, [th, me.id, reviewDeal])
  // the box grows with the text, up to about 5 lines
  useEffect(() => { const b = box.current; if (b) { b.style.height = 'auto'; b.style.height = Math.min(b.scrollHeight, 132) + 'px' } }, [text, th])

  if (th === undefined) return <section id="chat" className="view on" aria-label="צ׳אט"><p className="empty" aria-busy="true">טוען…</p></section>
  if (!th) return <section id="chat" className="view on" aria-label="צ׳אט"><p className="empty">השיחה לא נמצאה.</p><button className="btn" style={{ margin: '0 auto' }} onClick={() => nav('/chat')}>לכל הצ׳אטים</button></section>

  const isTalent = th.conv.talent_id === me.id
  const other = isTalent ? th.conv.scout_name : th.conv.talent_name
  const act = fn => async (...a) => { try { await fn(...a); await load() } catch (x) { toast(x.message) } }
  const send = act(async b => { b = (b ?? text).trim(); if (!b) return; setText(''); await api.sendText(id, b) })
  // the review opens only when both sides confirmed: the talent gave the service and the scout got it
  const confirmReceipt = act(async d => { await api.confirmDeal(d.id) })
  // cancelling: the server says what the refund is by the talent's policy; ask before doing it
  const cancelDeal = act(async d => {
    const q = await api.cancelQuote(d.id)
    if (!q.can_cancel) throw new Error('אי אפשר לבטל עסקה שכבר בוצעה או בוטלה')
    const why = q.side === 'talent' ? 'כשהכישרון מבטל, הסקאוט/ית מקבל/ת החזר מלא.' : q.policy ? `לפי מדיניות הביטול (${policyName(q.policy)}).` : 'לכישרון אין מדיניות ביטול, אז ההחזר מלא.'
    const money = q.paid ? `החזר: ₪${q.refund_nis} מתוך ₪${q.price_nis} (${q.pct}%). ${why}\nההחזר עובר ישירות ביניכם, מחוץ לאפליקציה.` : 'עוד לא סומן תשלום, אז אין מה להחזיר.'
    if (!confirm(`לבטל את העסקה?\n\n${money}`)) return
    await api.cancelDeal(d.id)
  })
  const report = async reason => {
    setReporting(false)
    try { await api.report(me.id, 'conversation', id, reason); toast('הדיווח נשלח. תודה, נבדוק אותו.') } catch (x) { toast(x.message) }
  }
  const quick = QUICK[stage(th)][isTalent ? 1 : 0]
  // ✓ sent · ✓✓ read (the other side opened the chat after it was sent)
  const seen = m => m.sender_id === me.id && <i className={`rd${th.conv.other_read_at && new Date(th.conv.other_read_at) >= new Date(m.created_at) ? ' on' : ''}`}
    aria-label={th.conv.other_read_at && new Date(th.conv.other_read_at) >= new Date(m.created_at) ? 'נקרא' : 'נשלח'}>{th.conv.other_read_at && new Date(th.conv.other_read_at) >= new Date(m.created_at) ? '✓✓' : '✓'}</i>
  const sendPhoto = async e => {
    const f = e.target.files?.[0]; e.target.value = ''
    if (!f) return
    if (!/^image\//.test(f.type)) return toast('אפשר לצרף רק תמונות')
    if (f.size > 20 * 1024 * 1024) return toast('התמונה גדולה מדי')
    setSending(true); try { await api.sendImage(id, f); await load() } catch (x) { toast(x.message) } finally { setSending(false) }
  }

  return (
    <section id="chat" className="view on" aria-label="צ׳אט">
      <div className="chat-h">
        <button className="icon-btn" id="back" aria-label="חזרה" onClick={() => nav('/chat')}><Svg name="back" /></button>
        <button className="who" id="c-who" aria-label={isTalent ? `שיחה עם ${other}` : `פרטי הכישרון ${other}`} onClick={() => !isTalent && nav(`/t/${th.conv.talent_id}`)}>
          <Av name={other} cls="sm" seed={isTalent ? th.conv.scout_id : th.conv.talent_id} />
          <div className="tx"><strong id="cn">{other}</strong><small id="ct">{isTalent ? <>סקאוט/ית <ScoutBadge level={badge} small /></> : 'כישרון · לחצו לפרופיל'}</small></div>
        </button>
        <button className="icon-btn" id="c-rep" aria-label="דיווח על השיחה" style={{ marginInlineStart: 'auto' }} onClick={() => setReporting(true)}><Svg name="flag" /></button>
      </div>

      <div id="log" className="log" role="log" aria-live="polite" aria-label="הודעות" ref={log}>
        <div className="day">{th.messages.length ? new Date(th.messages[0].created_at).toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'numeric' }) : 'שיחה חדשה'}</div>
        {!th.messages.length && <div className="m sys">{isTalent ? 'כתבו לסקאוט, או שלחו הצעת מחיר' : `כתבו ל${first(other)} מה אתם מחפשים`}</div>}
        {th.messages.map(m => {
          if (m.kind === 'system') return <div key={m.id} className="m sys">{m.body}</div>
          if (m.kind === 'item') {
            const i = th.items?.[m.item_id]
            return <div key={m.id} className={`m icard ${m.sender_id === me.id ? 'me' : 'them'}`}>
              <small>🛍️ {m.sender_id === me.id ? 'שאלתם על פריט מהקטלוג' : 'פנייה על פריט מהקטלוג'}</small>
              {i ? <div className="ic"><div className="e">{i.photos?.[0] ? <Art src={api.mediaUrl(i.photos[0])} /> : <Art cat={th.conv.category_id} />}</div>
                <div className="tx"><b>{i.title}</b><span>{nis(i.price_nis)}{i.unit ? ` ${i.unit}` : ''}</span></div></div>
                : <p className="hint" style={{ margin: 0 }}>הפריט כבר לא בקטלוג</p>}
              <span className="tm">{tm(m.created_at)}{seen(m)}</span>
            </div>
          }
          if (m.kind === 'image') return <div key={m.id} className={`m pic ${m.sender_id === me.id ? 'me' : 'them'}`}>
            <ChatPhoto path={m.media_path} /><span className="tm">{tm(m.created_at)}{seen(m)}</span></div>
          if (m.kind === 'offer') {
            const o = th.offers[m.offer_id]; if (!o) return null
            // payment details saved on this offer win; older offers use the talent's profile details
            const pay = o.pay_link || o.bit_phone ? { pay_link: o.pay_link, bit_phone: o.bit_phone } : th.pay
            return <OfferCard key={m.id} o={o} deal={th.deals[o.id]} pay={pay} isTalent={isTalent} other={other} reviewed={th.reviewed}
              onAccept={() => setSafety(o)} onClose={act(() => api.closeOffer(o.id))}
              onPaid={act(d => api.markPaid(d.id))} onDone={act(d => api.confirmDeal(d.id))}
              onReceived={confirmReceipt} onReview={setReviewDeal} onCancel={cancelDeal} toast={toast} />
          }
          const mine = m.sender_id === me.id
          return <div key={m.id} className={`m txt ${mine ? 'me' : 'them'}`}>{m.body}<span className="tm">{tm(m.created_at)}{seen(m)}</span></div>
        })}
      </div>

      <div className="quick hide-sb" id="quick">
        {isTalent && <button className="chip slot" onClick={() => setOfferOpen(true)}>📄 שליחת הצעת מחיר</button>}
        {quick.map(q => <button key={q} className="chip" onClick={() => send(q)}>{q}</button>)}
      </div>
      <form className="send" id="send" onSubmit={e => { e.preventDefault(); send() }}>
        <label className="attach" aria-label="צירוף תמונה" aria-busy={sending}>
          <input type="file" accept="image/*" onChange={sendPhoto} disabled={sending} hidden /><Svg name="clip" /></label>
        <label className="sr" htmlFor="msg">כתבו הודעה</label>
        {/* the keyboard's return key adds a new line; only the round button sends.
            With a real keyboard (computer), Enter sends and Shift+Enter adds a line. */}
        <textarea id="msg" ref={box} rows={1} enterKeyHint="enter" autoComplete="off" placeholder="כתבו הודעה…" value={text}
          onChange={e => setText(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && matchMedia('(pointer: fine)').matches) { e.preventDefault(); send() } }} />
        <button type="submit" aria-label="שליחה" id="send-b" disabled={!text.trim()}><Svg name="send" /></button>
      </form>

      {offerOpen && <OfferSheet me={me} other={other} onClose={() => setOfferOpen(false)}
        onSend={act(async o => { await api.sendOffer(id, o); setOfferOpen(false) })} />}
      {reviewDeal && <ReviewModal deal={reviewDeal} name={th.conv.talent_name} onDone={async () => { setReviewDeal(null); await load() }} />}
      {safety && <Sheet onClose={() => setSafety(null)} labelledBy="sf-h">
        <div className="grab" aria-hidden="true" />
        <div className="shead"><div className="tx"><b id="sf-h">🛟 לפני שנפגשים</b></div>
          <button className="icon-btn" aria-label="סגירה" onClick={() => setSafety(null)}><Svg name="x" /></button></div>
        <div className="sbody" id="safety">
          <ul style={{ margin: '0 0 1rem', paddingInlineStart: '1.2rem', lineHeight: 1.7 }}>
            <li>עדיף להיפגש במקום ציבורי, או אונליין.</li>
            <li>מתחת לגיל 18? כדאי שהורה יידע איפה ומתי, או יהיה נוכח.</li>
            <li>משאירים את ההתכתבות כאן בצ׳אט, ולא עוברים לאפליקציה אחרת.</li>
            <li>משהו לא מרגיש בסדר? מדווחים בכפתור הדגל למעלה, ונבדוק מהר.</li>
          </ul>
          <button className="btn big" style={{ width: '100%' }} onClick={() => { const o = safety; setSafety(null); act(() => api.acceptOffer(o.id))() }}>הבנתי, אישור ההצעה</button>
          <button className="btn ghost" style={{ width: '100%', marginTop: '.5rem' }} onClick={() => { setSafety(null); setReporting(true) }}>🚩 דיווח על השיחה</button>
        </div>
      </Sheet>}
      {reporting && <ReportSheet what={`השיחה עם ${other}`} onPick={report} onClose={() => setReporting(false)} />}
    </section>
  )
}

// The offer card. In the beta the money goes straight to the talent (pay link or Bit),
// and both sides tick the four confirmations here.
function OfferCard({ o, deal, pay, isTalent, other, reviewed, onAccept, onClose, onPaid, onDone, onReceived, onReview, onCancel, toast }) {
  const copy = async () => {
    try { await navigator.clipboard.writeText(pay.bit_phone.replace(/\D/g, '')); toast('המספר הועתק. פתחו את ביט והדביקו.') } catch { toast(pay.bit_phone) }
  }
  const closed = o.status === 'declined' || o.status === 'cancelled' || !!deal?.cancelled_at
  const steps = deal && [
    ['💳 הסקאוט/ית שילם/ה', deal.scout_paid_at],
    ['✅ הכישרון קיבל/ה את התשלום', deal.talent_paid_at],
    ['🛠️ הכישרון אישר/ה ביצוע', deal.talent_done_at],
    ['📦 הסקאוט/ית אישר/ה קבלה', deal.scout_received_at]
  ]
  return (
    <div className={`offer${isTalent ? ' mine' : ''}`} style={closed ? { opacity: .55 } : undefined}>
      <h4>{isTalent ? `ההצעה שלכם ל${first(other)}` : `הצעה מ${other}`}</h4>
      <p className="big">{nis(o.price_nis)}</p>
      <ul>
        <li>{o.title}</li>
        <li>{o.scheduled_for ? `מועד: ${fmtDate(o.scheduled_for)}` : 'מועד: נתאם בצ׳אט'}</li>
        {POLICIES[o.cancel_policy] && <li className="opol">מדיניות ביטול {POLICIES[o.cancel_policy].name}: {POLICIES[o.cancel_policy].short}</li>}
      </ul>
      <div className="osum">
        <div className="kv"><span>מחיר</span><b>{nis(o.price_nis)}</b></div>
        <div className="kv tot"><span>תשלום</span><b>ישירות לכישרון</b></div>
      </div>

      {o.status === 'declined' && <p className="pay">ההצעה נדחתה</p>}
      {o.status === 'cancelled' && <p className="pay">ההצעה בוטלה</p>}
      {o.status === 'sent' && (isTalent
        ? <><p className="pay">⏳ מחכה לאישור של {first(other)}</p><div className="row"><button className="btn ghost" onClick={onClose}>ביטול ההצעה</button></div></>
        : <><div className="row"><button className="btn" onClick={onAccept} aria-label="אישור ההצעה">אישור</button><button className="btn ghost" onClick={onClose}>דחייה</button></div>
          <p className="pay">אחרי האישור תקבלו את פרטי התשלום לכישרון</p></>)}

      {deal?.cancelled_at && <p className="pay">❌ העסקה בוטלה{deal.refund_nis ? ` · החזר של ${nis(deal.refund_nis)}` : ''}</p>}
      {deal && !deal.cancelled_at && <>
        <div className="osum" aria-label="אישורי העסקה">
          {steps.map(([t, done]) => <div key={t} className="kv"><span>{t}</span><b aria-label={done ? 'בוצע' : 'עוד לא'}>{done ? '✓' : '○'}</b></div>)}
        </div>

        {!isTalent && !deal.scout_paid_at && <div className="oopt">
          {pay?.pay_link && <a className="btn" href={pay.pay_link} target="_blank" rel="noopener noreferrer">לתשלום {nis(o.price_nis)}</a>}
          {pay?.bit_phone && <button className="btn soft" onClick={copy}>העתקת מספר לביט · <span dir="ltr">{pay.bit_phone}</span></button>}
          {!pay?.pay_link && !pay?.bit_phone && <p className="hint" style={{ margin: 0 }}>הכישרון עוד לא הוסיף/ה פרטי תשלום. אפשר לתאם בצ׳אט.</p>}
          <button className="btn ghost" onClick={() => onPaid(deal)}>שילמתי</button>
          <p className="pay" style={{ marginTop: 0 }}>🔒 התשלום בבטא עובר ישירות לכישרון, מחוץ לאפליקציה</p>
        </div>}
        {isTalent && !deal.talent_paid_at && <div className="row"><button className="btn" onClick={() => onPaid(deal)}>קיבלתי את התשלום</button></div>}
        {isTalent && !deal.talent_done_at && <div className="row"><button className="btn soft" onClick={() => onDone(deal)}>ביצעתי את השירות</button></div>}
        {!isTalent && !deal.scout_received_at && <div className="row"><button className="btn soft" onClick={() => onReceived(deal)}>קיבלתי את השירות</button></div>}
        {!isTalent && deal.scout_received_at && deal.talent_done_at && !reviewed.has(deal.id) && <div className="row"><button className="btn" onClick={() => onReview(deal)}>★ כתיבת ביקורת</button></div>}
        {!isTalent && deal.scout_received_at && !deal.talent_done_at && <p className="pay">⭐ הביקורת תיפתח אחרי שגם {first(other)} יאשר/תאשר שנתן/ה את השירות</p>}
        {deal.scout_received_at && deal.talent_done_at && (isTalent || reviewed.has(deal.id)) && <p className="done">✓ העסקה הושלמה</p>}
        {deal.talent_paid_at && <Receipt deal={deal} isTalent={isTalent} />}
        {!deal.talent_done_at && !deal.scout_received_at && <button type="button" className="linkb cxl" onClick={() => onCancel(deal)}>ביטול העסקה</button>}
      </>}
    </div>
  )
}

// Quick replies fit the deal's stage: [scout, talent]
const QUICK = {
  start: [['כמה זה עולה?', 'מתי יש לך זמן פנוי?', 'אפשר להגיע אליי?'], ['היי! איך אפשר לעזור?', 'מתי נוח לך?', 'אשלח לך הצעת מחיר']],
  offer: [['אפשר מחיר אחר?', 'אפשר מועד אחר?', 'מה כלול במחיר?'], ['ההצעה מחכה לך כאן למטה', 'אפשר לשנות את המועד', 'יש שאלות על ההצעה?']],
  pay: [['שילמתי, אפשר לבדוק?', 'איך משלמים?'], ['פרטי התשלום בכרטיס ההצעה', 'תודה! מחכה לתשלום']],
  work: [['מתי מתאים לך?', 'איפה נפגשים?', 'תודה!'], ['קיבלתי את התשלום, תודה!', 'מתי נוח לך?', 'נתראה!']],
  done: [['תודה רבה!', 'אשמח לחזור שוב'], ['תודה רבה! אשמח לביקורת', 'מוזמנים לחזור']]
}
function stage(th) {
  const o = Object.values(th.offers).filter(o => o.status === 'sent' || o.status === 'accepted').sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0))[0]
  if (!o) return 'start'
  if (o.status === 'sent') return 'offer'
  const d = th.deals[o.id]; if (!d) return 'offer'
  if (d.cancelled_at) return 'start'
  if (d.talent_done_at && d.scout_received_at) return 'done'
  return d.talent_paid_at ? 'work' : 'pay'
}

// a chat photo: private (only the two sides and a verified admin), opened with a link that lasts 5 minutes.
// A link that ran out is asked for again; opening it full size asks for a fresh one.
function ChatPhoto({ path }) {
  const [url, setUrl] = useState(null)
  const tries = useRef(0)
  const load = useCallback(() => api.chatImage(path).then(setUrl).catch(() => {}), [path])
  useEffect(() => { tries.current = 0; let on = true; api.chatImage(path).then(u => on && setUrl(u)).catch(() => {}); return () => { on = false } }, [path])
  const again = () => { if (tries.current++ < 2) load() }
  const open = async () => { try { const u = await api.chatImage(path); window.open(u, '_blank', 'noopener,noreferrer') } catch { /* stays as is */ } }
  return url
    ? <button type="button" className="chat-photo" aria-label="פתיחת התמונה בגודל מלא" onClick={open}><img src={url} alt="תמונה בצ׳אט" loading="lazy" referrerPolicy="no-referrer" onError={again} /></button>
    : <div className="ph" aria-busy="true" />
}

// After the talent confirms the payment: a deal confirmation with its number
// (and the talent's phone, only if the talent allowed it in "איך משלמים לי")
function Receipt({ deal, isTalent }) {
  const [r, setR] = useState(null)
  const [open, setOpen] = useState(false)
  useEffect(() => { if (open && !r) api.dealReceipt(deal.id).then(setR).catch(() => setR({ error: true })) }, [open, r, deal.id])
  return <div className="rcpt2">
    <button type="button" className="linkb" aria-expanded={open} onClick={() => setOpen(!open)}>🧾 אישור עסקה{deal.number ? ` מס׳ ${deal.number}` : ''} {open ? '▴' : '▾'}</button>
    {open && (!r ? <p className="hint" aria-busy="true">טוען…</p> : r.error ? <p className="hint">לא הצלחנו לטעון את האישור</p> :
      <div className="osum">
        <div className="kv"><span>מספר עסקה</span><b dir="ltr">#{r.number}</b></div>
        <div className="kv"><span>מה</span><b>{r.title}</b></div>
        <div className="kv"><span>סכום ששולם</span><b>{nis(r.price)}</b></div>
        <div className="kv"><span>תאריך התשלום</span><b>{new Date(r.paid_at).toLocaleDateString('he-IL')}</b></div>
        <div className="kv"><span>הכישרון</span><b>{r.talent}</b></div>
        <div className="kv"><span>הסקאוט/ית</span><b>{r.scout}</b></div>
        {r.phone ? <div className="kv"><span>הטלפון של הכישרון</span><b><a href={`tel:${r.phone}`} dir="ltr">{r.phone.replace(/^\+972/, '0')}</a></b></div>
          : !isTalent && <p className="hint" style={{ margin: '.3rem 0 0' }}>הכישרון בחר/ה לא להציג טלפון. ממשיכים לדבר כאן בצ׳אט.</p>}
      </div>)}
  </div>
}

function OfferSheet({ me, other, onSend, onClose }) {
  const [items, setItems] = useState([])
  const [f, setF] = useState({ item_id: '', title: '', price: '', when: '', pay_link: '', bit_phone: '' })
  const [busy, setBusy] = useState(false)
  const [payEdit, setPayEdit] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => { api.myItems(me.id).then(setItems).catch(() => {}) }, [me.id])
  // payment details default to what the talent saved in "איך משלמים לי"; can be changed for this offer only
  useEffect(() => {
    api.payment(me.id).then(p => { if (p) setF(f => ({ ...f, pay_link: f.pay_link || p.pay_link || '', bit_phone: f.bit_phone || p.bit_phone || '' })); else setPayEdit(true) }).catch(() => setPayEdit(true))
  }, [me.id])
  const pick = e => {
    const it = items.find(i => i.id === e.target.value)
    setF({ ...f, item_id: e.target.value, title: it?.title || f.title, price: it?.price_nis ?? f.price })
  }
  const submit = async e => {
    e.preventDefault()
    const link = f.pay_link.trim()
    if (link && !/^https:\/\//i.test(link)) { setPayEdit(true); return setErr('קישור התשלום צריך להתחיל ב-https://') }
    setErr('')
    setBusy(true)
    try { await onSend({ ...f, pay_link: link, bit_phone: f.bit_phone.trim(), when: f.when ? new Date(f.when).toISOString() : null }) } finally { setBusy(false) }
  }
  return (
    <Sheet onClose={onClose} labelledBy="of-t">
      <div className="grab" aria-hidden="true" />
      <div className="shead"><div className="tx"><b id="of-t">הצעת מחיר ל{first(other)}</b><small style={{ display: 'block' }}>אחרי שיאשר/תאשר, יופיעו פרטי התשלום שלכם בכרטיס.</small></div>
        <button className="icon-btn" aria-label="סגירה" onClick={onClose}><Svg name="x" /></button></div>
      <form className="sbody" onSubmit={submit}>
        {items.length > 0 && <label className="field"><span>מהקטלוג</span>
          <select value={f.item_id} onChange={pick}><option value="">בלי פריט מהקטלוג</option>{items.map(i => <option key={i.id} value={i.id}>{i.title} · {nis(i.price_nis)}</option>)}</select>
        </label>}
        <label className="field"><span>מה כלול?</span><input value={f.title} onChange={e => setF({ ...f, title: e.target.value })} required placeholder="למשל: שיעור של שעה" /></label>
        <div className="row2">
          <label className="field"><span>מחיר (₪, לפחות 50)</span><input type="number" min={50} inputMode="numeric" value={f.price} onChange={e => setF({ ...f, price: e.target.value })} required /></label>
          <label className="field"><span>מועד (לא חובה)</span><input type="datetime-local" value={f.when} onChange={e => setF({ ...f, when: e.target.value })} /></label>
        </div>
        <div className="opay">
          <div className="opay-h"><b>💳 איך ישלמו לכם על ההצעה הזו</b>
            {!payEdit && <button type="button" className="lnk" onClick={() => setPayEdit(true)}>שינוי להצעה הזו</button>}</div>
          {!payEdit ? <>
            {f.pay_link && <p className="hint" style={{ margin: 0 }}>קישור לתשלום: <span dir="ltr">{f.pay_link}</span></p>}
            {f.bit_phone && <p className="hint" style={{ margin: 0 }}>ביט: <span dir="ltr">{f.bit_phone}</span></p>}
            <p className="hint" style={{ margin: 0 }}>מתוך „איך משלמים לי” בפרופיל שלכם.</p>
          </> : <>
            <label className="field"><span>קישור לתשלום (לא חובה)</span><input type="url" dir="ltr" inputMode="url" placeholder="https://" value={f.pay_link} onChange={e => setF({ ...f, pay_link: e.target.value })} /></label>
            <label className="field"><span>מספר לביט (לא חובה)</span><input type="tel" dir="ltr" inputMode="tel" placeholder="050-0000000" value={f.bit_phone} onChange={e => setF({ ...f, bit_phone: e.target.value })} /></label>
            <p className="hint" style={{ margin: 0 }}>השינוי חל רק על ההצעה הזו. כדי לשנות לכל ההצעות, עדכנו את „איך משלמים לי” בפרופיל.</p>
          </>}
        </div>
        {err && <p className="err" role="alert">{err}</p>}
        <button className="btn big" disabled={busy || !f.title.trim() || f.price === ''}>שליחת ההצעה</button>
      </form>
    </Sheet>
  )
}
