import { useEffect, useRef, useState } from 'react'
import { api } from '../lib/api.js'

// Centered popup, shown only after the scout confirms receipt.
export default function ReviewModal({ deal, name, onDone }) {
  const [rating, setRating] = useState(0)
  const [body, setBody] = useState('')
  const [err, setErr] = useState('')
  const ref = useRef(null)
  useEffect(() => { ref.current?.showModal?.() }, [])
  const submit = async e => {
    e.preventDefault()
    if (!rating) return setErr('בחרו דירוג')
    try { await api.review(deal, rating, body); onDone() } catch (x) { setErr(x.message) }
  }
  return (
    <dialog ref={ref} className="modal" aria-labelledby="rv-title" onCancel={onDone}>
      <form className="form" onSubmit={submit}>
        <h2 id="rv-title">איך היה אצל {name}?</h2>
        <div className="stars" role="radiogroup" aria-label="דירוג">
          {[1, 2, 3, 4, 5].map(n => (
            <button key={n} type="button" role="radio" aria-checked={rating === n} aria-label={`${n} כוכבים`}
              className={n <= rating ? 'on' : ''} onClick={() => setRating(n)}>★</button>
          ))}
        </div>
        <label>כמה מילים (לא חובה)<textarea rows={3} value={body} onChange={e => setBody(e.target.value)} /></label>
        {err && <p className="err" role="alert">{err}</p>}
        <button className="cta">פרסום הביקורת</button>
        <button type="button" className="link" onClick={onDone}>אחר כך</button>
      </form>
    </dialog>
  )
}
