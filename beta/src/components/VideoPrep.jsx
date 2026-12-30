// The screens around an upload (the work itself is in src/lib/media.js):
//   useVideoInfo  – reads a picked video: length, and whether this phone can prepare it (if not: blocked, with why)
//   VideoTools    – a video over 60 seconds: choose which 60 seconds to keep; then choose the cover frame
//   useUpload     – runs an upload with steps (preparing → uploading → checking), a progress bar and a cancel button
//   UploadBar     – that progress bar
import { useEffect, useRef, useState } from 'react'
import { LIMITS, MediaError, isVideo, probeVideo, videoFrames } from '../lib/media.js'

export function useVideoInfo(file) {
  const [info, setInfo] = useState(null) // {duration, canPrepare} | {error}
  useEffect(() => {
    setInfo(null)
    if (!file || !isVideo(file)) return
    let live = true
    probeVideo(file).then(i => live && setInfo(i)).catch(x => live && setInfo({ error: x instanceof MediaError ? x.message : new MediaError('read').message }))
    return () => { live = false }
  }, [file])
  return info
}
export const blockedText = 'הטלפון או הדפדפן הזה לא יכולים להכין סרטונים להעלאה. אפשר להעלות תמונה, או לנסות מטלפון אחר / מדפדפן מעודכן (בסלולרי: ספארי או כרום בגרסה עדכנית).'

const fmt = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

export function VideoTools({ file, url, info, value, onChange }) {
  const long = info.duration > LIMITS.sec + 0.5
  const start = value.start || 0, end = Math.min(info.duration, start + LIMITS.sec)
  const prev = useRef(null)
  const [frames, setFrames] = useState([])
  // six frames from the kept part, to choose the cover
  const times = [0.1, 0.25, 0.4, 0.55, 0.7, 0.9].map(p => +(start + p * (end - start)).toFixed(2))
  useEffect(() => {
    let live = true, made = []
    const t = setTimeout(() => videoFrames(file, times).then(l => { made = l; if (live) setFrames(l) }).catch(() => {}), 250)
    return () => { live = false; clearTimeout(t); made.forEach(u => u && URL.revokeObjectURL(u)) }
  }, [file, start]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (value.coverAt == null || value.coverAt < start || value.coverAt > end) onChange({ ...value, coverAt: times[0] }) }, [start]) // eslint-disable-line react-hooks/exhaustive-deps
  // the preview plays only the kept part
  useEffect(() => { const v = prev.current; if (v && long) { v.currentTime = start } }, [start, long])
  const loop = e => { if (long && e.currentTarget.currentTime >= end) e.currentTarget.currentTime = start }

  return (
    <div className="vtools">
      {long && <>
        <video ref={prev} className="vtrim-prev" src={url} muted playsInline autoPlay loop onTimeUpdate={loop} aria-hidden="true" />
        <label className="field" htmlFor="vt-start">
          <span>הסרטון ארוך מ־{LIMITS.sec} שניות. בחרו איזה קטע להעלות</span>
          <input id="vt-start" type="range" min="0" max={Math.max(0, info.duration - LIMITS.sec).toFixed(1)} step="0.5" value={start}
            onChange={e => onChange({ ...value, start: +e.target.value, end: Math.min(info.duration, +e.target.value + LIMITS.sec) })}
            aria-valuetext={`מ־${fmt(start)} עד ${fmt(end)}`} />
          <small className="hint" id="vt-range">מ־{fmt(start)} עד {fmt(end)} מתוך {fmt(info.duration)}</small>
        </label>
      </>}
      <div className="field">
        <span id="vt-cov-l">תמונת שער (מה שרואים לפני שהסרטון מתחיל)</span>
        <div className="vcov" role="radiogroup" aria-labelledby="vt-cov-l">
          {times.map((t, i) => (
            <button key={t} type="button" role="radio" aria-checked={Math.abs((value.coverAt ?? times[0]) - t) < 0.01}
              aria-label={`שער מהשנייה ${Math.round(t)}`} onClick={() => onChange({ ...value, coverAt: t })}>
              {frames[i] ? <img src={frames[i]} alt="" /> : <span aria-hidden="true" />}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

const STEP = { prepare: 'מכינים את הקובץ', upload: 'מעלים', check: 'בודקים ומפרסמים' }
export function useUpload() {
  const [st, setSt] = useState(null) // {step, p}
  const ctl = useRef(null)
  // stays on screen: leaving the app pauses nothing on the server side; the same upload can be tried again
  const run = async job => {
    ctl.current = new AbortController()
    setSt({ step: 'prepare', p: 0 })
    try { return await job({ signal: ctl.current.signal, onStep: (step, p) => setSt({ step, p: Math.max(0, Math.min(1, p || 0)) }) }) }
    finally { ctl.current = null; setSt(null) }
  }
  const cancel = () => ctl.current?.abort()
  return { st, busy: !!st, run, cancel }
}

export function UploadBar({ up, label }) {
  if (!up.st) return null
  const { step, p } = up.st
  const pct = Math.round(p * 100)
  return (
    <div className="upbar" role="status" aria-live="polite">
      <div className="upbar-t"><span>{label || STEP[step]}{step !== 'check' ? ` · ${pct}%` : '…'}</span>
        {step !== 'check' && <button type="button" className="linkb" onClick={up.cancel}>ביטול</button>}</div>
      <div className="upbar-b" role="progressbar" aria-label={STEP[step]} aria-valuemin="0" aria-valuemax="100" aria-valuenow={step === 'check' ? undefined : pct}>
        <i style={{ width: step === 'check' ? '100%' : `${pct}%` }} className={step === 'check' ? 'pulse' : ''} />
      </div>
    </div>
  )
}
