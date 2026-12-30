import { useRef, useState } from 'react'
import { api } from '../lib/api.js'
import { Art, Sheet, useToast } from '../lib/ui.jsx'
import { LIMITS, isImage, isVideo } from '../lib/media.js'
import { UploadBar, VideoTools, blockedText, useUpload, useVideoInfo } from './VideoPrep.jsx'

// Pick photos / videos and upload them right away (compressed on the phone, checked on the server: src/lib/media.js).
// value: [{ path, type, cover?, w?, h?, dur_ms? }]. The first photo is the cover in discover.
// purpose: 'talent' (photos + videos) or 'catalog' (photos).
export default function MediaPicker({ value, onChange, max = 5, photosOnly = false, label, hint, id = 'mp', purpose = 'talent' }) {
  const toast = useToast()
  const input = useRef(null)
  const up = useUpload()
  const [ask, setAsk] = useState(null) // a video waiting for "which part / which cover": {file, url, done}
  const left = max - value.length

  // a video: the user chooses the part to keep and the cover first (or cancels)
  const choose = file => new Promise(done => setAsk({ file, url: URL.createObjectURL(file), done }))
  const closeAsk = r => { URL.revokeObjectURL(ask.url); ask.done(r); setAsk(null) }

  const add = async e => {
    const files = [...e.target.files]; e.target.value = ''
    if (!files.length) return
    if (files.length > left) toast(`אפשר עד ${max} ${max === 1 ? 'תמונה' : 'תמונות וסרטונים'}. העלינו את ה־${left} הראשונים.`)
    let next = [...value]
    for (const f of files.slice(0, left)) {
      const video = isVideo(f)
      if (photosOnly && video) { toast('כאן אפשר להעלות רק תמונה'); continue }
      if (!video && !isImage(f)) { toast('הקובץ צריך להיות תמונה או סרטון'); continue }
      const opts = video ? await choose(f) : {}
      if (!opts) continue
      try {
        const m = await up.run(o => api.uploadMedia(null, f, { ...opts, ...o, purpose }))
        next = [...next, m]; onChange(next)
      } catch (x) { toast(x.code === 'cancelled' ? x.message : 'ההעלאה לא הצליחה: ' + x.message) }
    }
  }
  const remove = i => onChange(value.filter((_, k) => k !== i))
  const makeCover = i => onChange([value[i], ...value.filter((_, k) => k !== i)])
  const firstPhoto = value.findIndex(m => m.type === 'image')

  return (
    <div className="field mpick">
      {label && <span>{label}</span>}
      {(value.length > 0 || up.busy) && (
        <div className="thumbs" role="list">
          {value.map((m, i) => (
            <div key={m.path} className="thumb" role="listitem">
              <Art src={api.mediaUrl(m.cover || m.path)} video={m.type === 'video' && !m.cover} />
              {m.type === 'video' && <span className="vmark" aria-hidden="true">▶</span>}
              {i === firstPhoto && <span className="cov">ראשית</span>}
              <button type="button" className="tx" aria-label={`הסרת ${m.type === 'video' ? 'הסרטון' : 'התמונה'} ${i + 1}`} onClick={() => remove(i)}>✕</button>
              {m.type === 'image' && i !== firstPhoto && <button type="button" className="mk" onClick={() => makeCover(i)}>לראשית</button>}
            </div>
          ))}
          {up.busy && <div className="thumb up" role="listitem" aria-busy="true"><span>{up.st?.step === 'check' ? 'בודקים…' : `${Math.round((up.st?.p || 0) * 100)}%`}</span></div>}
        </div>
      )}
      <UploadBar up={up} />
      {left > 0 && !up.busy && (
        <label className="drop" htmlFor={id}>
          <span style={{ fontSize: '2rem' }} aria-hidden="true">＋</span>
          <span>{photosOnly ? 'הוסיפו תמונה (חובה)' : value.length ? `עוד תמונה או סרטון (עד ${max})` : 'הוסיפו תמונה או סרטון (חובה)'}</span>
          <span style={{ fontWeight: 400, fontSize: '.88rem' }}>{hint || 'כדי שהלקוח יראה מה הוא מקבל'}{!photosOnly && ` · סרטון עד ${LIMITS.sec} שניות`}</span>
        </label>
      )}
      <input ref={input} className="sr" id={id} type="file" accept={photosOnly ? 'image/*' : 'image/*,video/*'} multiple={max > 1} onChange={add} />
      {ask && <VideoAsk ask={ask} onDone={closeAsk} />}
    </div>
  )
}

function VideoAsk({ ask, onDone }) {
  const info = useVideoInfo(ask.file)
  const [v, setV] = useState({ start: 0 })
  return (
    <Sheet onClose={() => onDone(null)} labelledBy="va-t">
      <div className="grab" aria-hidden="true" />
      <div className="sbody form" id="va">
        <h2 id="va-t" style={{ margin: '.3rem 0 0', fontSize: '1.25rem' }}>הסרטון</h2>
        {!info && <p className="hint" aria-busy="true">בודקים את הסרטון…</p>}
        {info?.error && <div className="box" role="alert"><p style={{ margin: 0 }}>{info.error}</p></div>}
        {info && !info.error && !info.canPrepare && <div className="box" role="alert" id="va-device"><h3>אי אפשר להעלות סרטון מכאן</h3><p style={{ margin: 0 }}>{blockedText}</p></div>}
        {info?.canPrepare && <VideoTools file={ask.file} url={ask.url} info={info} value={v} onChange={setV} />}
        <div className="row">
          <button className="btn" type="button" id="va-go" disabled={!info?.canPrepare} onClick={() => onDone({ trim: { start: v.start, end: v.start + LIMITS.sec }, coverAt: v.coverAt })}>הוספה</button>
          <button className="btn ghost" type="button" onClick={() => onDone(null)}>ביטול</button>
        </div>
      </div>
    </Sheet>
  )
}
