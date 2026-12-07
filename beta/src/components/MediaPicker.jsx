import { useRef, useState } from 'react'
import { api } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'
import { Art, MAX_SEC, tooLong, useToast, videoSeconds } from '../lib/ui.jsx'

const MAX_MB = 25

// Pick photos / videos and upload them right away.
// value: [{ path, type }]. The first photo is the cover in discover.
export default function MediaPicker({ value, onChange, max = 5, photosOnly = false, label, hint, id = 'mp' }) {
  const { me } = useAuth()
  const toast = useToast()
  const input = useRef(null)
  const [busy, setBusy] = useState(0)
  const left = max - value.length

  const add = async e => {
    const files = [...e.target.files]; e.target.value = ''
    if (!files.length) return
    if (files.length > left) toast(`אפשר עד ${max} ${max === 1 ? 'תמונה' : 'תמונות וסרטונים'}. העלינו את ה־${left} הראשונים.`)
    let next = [...value]
    for (const f of files.slice(0, left)) {
      const video = f.type.startsWith('video/')
      if (photosOnly && video) { toast('כאן אפשר להעלות רק תמונה'); continue }
      if (!video && !f.type.startsWith('image/')) { toast('הקובץ צריך להיות תמונה או סרטון'); continue }
      if (video && tooLong(await videoSeconds(f), MAX_SEC.talent)) { toast(`הסרטון ארוך מ־${MAX_SEC.talent} שניות. קצרו אותו ונסו שוב.`); continue }
      if (video && f.size > MAX_MB * 1024 * 1024) { toast('הסרטון כבד מדי. נסו לצלם באיכות נמוכה יותר, או סרטון קצר יותר.'); continue }
      setBusy(b => b + 1)
      try { next = [...next, await api.uploadMedia(me.id, f)]; onChange(next) }
      catch (x) { toast('ההעלאה לא הצליחה: ' + x.message) }
      finally { setBusy(b => b - 1) }
    }
  }
  const remove = i => onChange(value.filter((_, k) => k !== i))
  const makeCover = i => onChange([value[i], ...value.filter((_, k) => k !== i)])
  const firstPhoto = value.findIndex(m => m.type === 'image')

  return (
    <div className="field mpick">
      {label && <span>{label}</span>}
      {value.length > 0 && (
        <div className="thumbs" role="list">
          {value.map((m, i) => (
            <div key={m.path} className="thumb" role="listitem">
              <Art src={api.mediaUrl(m.path)} video={m.type === 'video'} />
              {i === firstPhoto && <span className="cov">ראשית</span>}
              <button type="button" className="tx" aria-label={`הסרת ${m.type === 'video' ? 'הסרטון' : 'התמונה'} ${i + 1}`} onClick={() => remove(i)}>✕</button>
              {m.type === 'image' && i !== firstPhoto && <button type="button" className="mk" onClick={() => makeCover(i)}>לראשית</button>}
            </div>
          ))}
          {busy > 0 && <div className="thumb up" role="listitem" aria-busy="true"><span>מעלה…</span></div>}
        </div>
      )}
      {left > 0 && (
        <label className="drop" htmlFor={id}>
          <span style={{ fontSize: '2rem' }} aria-hidden="true">＋</span>
          <span>{photosOnly ? 'הוסיפו תמונה (חובה)' : value.length ? `עוד תמונה או סרטון (עד ${max})` : 'הוסיפו תמונה או סרטון (חובה)'}</span>
          <span style={{ fontWeight: 400, fontSize: '.88rem' }}>{hint || 'כדי שהלקוח יראה מה הוא מקבל'}{!photosOnly && ` · סרטון עד ${MAX_SEC.talent} שניות`}</span>
        </label>
      )}
      <input ref={input} className="sr" id={id} type="file" accept={photosOnly ? 'image/*' : 'image/*,video/*'} multiple={max > 1} onChange={add} />
    </div>
  )
}
