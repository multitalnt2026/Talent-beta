import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { api } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'
import { Icon } from '../components/Icon.jsx'
import ReviewModal from '../components/ReviewModal.jsx'

const fmtDate = d => d ? new Date(d).toLocaleString('he-IL', { weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''

export default function ChatThread() {
  const { id } = useParams()
  const { me } = useAuth()
  const nav = useNavigate()
  const [th, setTh] = useState(undefined)
  const [text, setText] = useState('')
  const [offerOpen, setOfferOpen] = useState(false)
  const [reviewDeal, setReviewDeal] = useState(null)
  const [err, setErr] = useState('')
  const end = useRef(null)

  const load = useCallback(() => api.thread(id).then(setTh).catch(e => setErr(e.message)), [id])
  useEffect(() => { load(); return api.subscribe(id, load) }, [id, load])
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [th?.messages?.length])

  if (th === undefined) return <p className="muted center" aria-busy="true">טוען…</p>
  if (!th) return <div className="page"><p className="muted center">השיחה לא נמצאה.</p></div>

  const isTalent = th.conv.talent_id === me.id
  const other = isTalent ? th.conv.scout_name : th.conv.talent_name
  const act = fn => async (...a) => { setErr(''); try { await fn(...a); await load() } catch (x) { setErr(x.message) } }
  const send = act(async () => { const b = text.trim(); if (!b) return; setText(''); await api.sendText(id, b) })
  const confirmReceipt = act(async d => { await api.confirmDeal(d.id); setReviewDeal(d) })

  return (
    <div className="chat">
      <header className="chat-top">
        <button className="back" onClick={() => nav('/chat')} aria-label="חזרה לשיחות"><Icon name="back" /></button>
        <strong>{other}</strong>
      </header>

      <ol className="msgs" aria-live="polite">
        {th.messages.map(m => {
          if (m.kind === 'system') return <li key={m.id} className="sys">{m.body}</li>
          if (m.kind === 'offer') {
            const o = th.offers[m.offer_id]; if (!o) return null
            return <li key={m.id} className="offer-wrap">
              <OfferCard o={o} deal={th.deals[o.id]} pay={th.pay} isTalent={isTalent} reviewed={th.reviewed}
                onAccept={act(() => api.acceptOffer(o.id))} onClose={act(() => api.closeOffer(o.id))}
                onPaid={act(d => api.markPaid(d.id))} onDone={act(d => api.confirmDeal(d.id))}
                onReceived={confirmReceipt} onReview={setReviewDeal} />
            </li>
          }
          return <li key={m.id} className={`bubble ${m.sender_id === me.id ? 'mine' : ''}`}>{m.body}</li>
        })}
        <li ref={end} aria-hidden="true" />
      </ol>

      {err && <p className="err" role="alert">{err}</p>}
      {offerOpen && <OfferForm me={me} onCancel={() => setOfferOpen(false)}
        onSend={act(async o => { await api.sendOffer(id, o); setOfferOpen(false) })} />}

      <form className="composer" onSubmit={e => { e.preventDefault(); send() }}>
        {isTalent && <button type="button" className="ghost" onClick={() => setOfferOpen(v => !v)}>הצעת מחיר</button>}
        <input value={text} onChange={e => setText(e.target.value)} placeholder="הודעה" aria-label="הודעה" />
        <button className="cta small" disabled={!text.trim()}>שליחה</button>
      </form>

      {reviewDeal && <ReviewModal deal={reviewDeal} name={th.conv.talent_name}
        onDone={async () => { setReviewDeal(null); await load() }} />}
    </div>
  )
}

function OfferCard({ o, deal, pay, isTalent, reviewed, onAccept, onClose, onPaid, onDone, onReceived, onReview }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try { await navigator.clipboard.writeText(pay.bit_phone.replace(/\D/g, '')); setCopied(true) } catch { setCopied(false) }
  }
  const status = { sent: 'ממתינה לאישור', accepted: 'אושרה', declined: 'נדחתה', cancelled: 'בוטלה' }[o.status]
  return (
    <div className={`offer ${o.status}`}>
      <div className="offer-head"><span className="badge">הצעת מחיר</span><span className="muted">{status}</span></div>
      <div className="offer-title">{o.title}</div>
      <div className="offer-price">₪{o.price_nis}</div>
      {o.scheduled_for && <div className="muted">{fmtDate(o.scheduled_for)}</div>}

      {o.status === 'sent' && (isTalent
        ? <div className="actions"><button className="link" onClick={onClose}>ביטול ההצעה</button></div>
        : <div className="actions"><button className="cta small" onClick={onAccept}>אישור ההצעה</button><button className="ghost" onClick={onClose}>דחייה</button></div>)}

      {deal && (
        <div className="deal">
          <div className="deal-title">אישור עסקה</div>
          <ul className="steps">
            <Step done={!!deal.scout_paid_at}>הסקאוט/ית סימן/ה ששילם/ה</Step>
            <Step done={!!deal.talent_paid_at}>הכישרון אישר/ה שהתשלום התקבל</Step>
            <Step done={!!deal.talent_done_at}>אישור ביצוע</Step>
            <Step done={!!deal.scout_received_at}>אישור קבלה</Step>
          </ul>

          {!isTalent && !deal.scout_paid_at && (
            <div className="pay">
              <p className="muted">התשלום בבטא נעשה ישירות לכישרון, מחוץ לאפליקציה.</p>
              {pay?.pay_link && <a className="cta small" href={pay.pay_link} target="_blank" rel="noopener noreferrer">לתשלום ₪{o.price_nis}</a>}
              {pay?.bit_phone && <button className="ghost" onClick={copy}>{copied ? 'המספר הועתק' : `העתקת מספר לביט (${pay.bit_phone})`}</button>}
              {!pay?.pay_link && !pay?.bit_phone && <p className="muted">הכישרון עוד לא הוסיף פרטי תשלום. אפשר לתאם בצ׳אט.</p>}
              <button className="cta small" onClick={() => onPaid(deal)}>שילמתי</button>
            </div>
          )}
          {isTalent && !deal.talent_paid_at && <button className="cta small" onClick={() => onPaid(deal)}>קיבלתי את התשלום</button>}
          {isTalent && !deal.talent_done_at && <button className="ghost" onClick={() => onDone(deal)}>אישור ביצוע</button>}
          {!isTalent && !deal.scout_received_at && <button className="ghost" onClick={() => onReceived(deal)}>קיבלתי את השירות</button>}
          {!isTalent && deal.scout_received_at && !reviewed.has(deal.id) && <button className="link" onClick={() => onReview(deal)}>דירוג החוויה</button>}
        </div>
      )}
    </div>
  )
}

const Step = ({ done, children }) => <li className={done ? 'done' : ''}><span aria-hidden="true">{done ? '✓' : '○'}</span> {children}<span className="sr-only">{done ? ' (בוצע)' : ' (עוד לא)'}</span></li>

function OfferForm({ me, onSend, onCancel }) {
  const [items, setItems] = useState([])
  const [f, setF] = useState({ item_id: '', title: '', price: '', when: '' })
  useEffect(() => { api.myItems(me.id).then(setItems).catch(() => {}) }, [me.id])
  const pick = e => {
    const it = items.find(i => i.id === e.target.value)
    setF({ ...f, item_id: e.target.value, title: it?.title || f.title, price: it?.price_nis ?? f.price })
  }
  return (
    <form className="card form offer-form" onSubmit={e => { e.preventDefault(); onSend({ ...f, when: f.when ? new Date(f.when).toISOString() : null }) }}>
      <strong>הצעת מחיר</strong>
      {items.length > 0 && <label>מהקטלוג
        <select value={f.item_id} onChange={pick}><option value="">בלי פריט</option>{items.map(i => <option key={i.id} value={i.id}>{i.title}</option>)}</select>
      </label>}
      <label>מה כלול<input value={f.title} onChange={e => setF({ ...f, title: e.target.value })} required /></label>
      <label>מחיר (₪)<input type="number" min={0} inputMode="numeric" value={f.price} onChange={e => setF({ ...f, price: e.target.value })} required /></label>
      <label>מועד (לא חובה)<input type="datetime-local" value={f.when} onChange={e => setF({ ...f, when: e.target.value })} /></label>
      <div className="actions"><button className="cta small">שליחת ההצעה</button><button type="button" className="link" onClick={onCancel}>ביטול</button></div>
    </form>
  )
}
