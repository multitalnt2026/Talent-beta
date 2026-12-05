import { useEffect, useRef, useState } from 'react'
import { api } from '../lib/api.js'

// Centered popup, shown only after the scout confirms receipt (prototype dialog.rvm)
export default function ReviewModal({ deal, name, onDone }) {
  const [rating, setRating] = useState(0)
  const [body, setBody] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const ref = useRef(null)
  useEffect(() => { try { ref.current?.showModal() } catch { /* ignore */ } }, [])
  const submit = async e => {
    e.preventDefault()
    if (!rating) return setErr('בחרו דירוג, מכוכב אחד עד חמישה')
    setBusy(true)
    try { await api.review(deal, rating, body); onDone() } catch (x) { setErr(x.message) } finally { setBusy(false) }
  }
  return (
    <dialog ref={ref} className="rvm" id="rvm" aria-labelledby="rvm-t" onCancel={e => { e.preventDefault(); onDone() }}>
      <form onSubmit={submit} noValidate>
        <h2 id="rvm-t">איך היה אצל {name}?</h2>
        <p className="hint" style={{ textAlign: 'center' }}>הביקורת מופיעה בעמוד של הכישרון, עם תג „מאומת”.</p>
        <div className="rstars" role="radiogroup" aria-label="דירוג מ־1 עד 5">
          {[1, 2, 3, 4, 5].map(n => (
            <button key={n} type="button" role="radio" aria-checked={rating === n} aria-label={n === 1 ? 'כוכב אחד' : `${n} כוכבים`}
              className={'rstar' + (n <= rating ? ' on' : '')} onClick={() => { setRating(n); setErr('') }}>★</button>
          ))}
        </div>
        <label htmlFor="rvm-x" className="flab">ביקורת קצרה</label>
        <textarea id="rvm-x" rows={3} maxLength={280} placeholder="מה היה טוב? מה כדאי לדעת?" value={body} onChange={e => setBody(e.target.value)} />
        <p className="err" role="alert">{err}</p>
        <button className="btn" type="submit" disabled={busy} style={{ width: '100%', minHeight: 50 }}>פרסום הביקורת</button>
        <button className="linkb" type="button" style={{ width: '100%', marginTop: '.3rem' }} onClick={onDone}>לא עכשיו</button>
      </form>
    </dialog>
  )
}
