import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'
import { loadPosts } from '../lib/posts.js'
import { Sheet, SoundBtn, playVideo, useToast } from '../lib/ui.jsx'
import { LIMITS, isImage, isVideo } from '../lib/media.js'
import { UploadBar, VideoTools, blockedText, useUpload, useVideoInfo } from '../components/VideoPrep.jsx'

const HINT = {
  reel: 'רילס מופיע בלשונית הרילס ונשאר 14 ימים. סקאוטים עושים לייק, שומרים ושולחים הודעה.',
  story: 'סטורי מופיע בראש מסך הגילוי ונעלם אחרי 24 שעות. מושלם לעדכונים: מקום שהתפנה, מבצע, מאחורי הקלעים.'
}

// The orange +: create a reel, a story, or a catalog item (talents only, like the prototype)
export default function CreateSheet({ kind: k0 = 'reel', onClose }) {
  const { me } = useAuth()
  const nav = useNavigate()
  const toast = useToast()
  const [kind, setKind] = useState(k0)
  const [file, setFile] = useState(null)
  const [url, setUrl] = useState(null)
  const [cap, setCap] = useState('')
  const up = useUpload(), busy = up.busy
  useEffect(() => () => { if (url) URL.revokeObjectURL(url) }, [url])
  // under 18 without a parent's approval: nothing is published (the server refuses too)
  const [blocked, setBlocked] = useState(false)
  useEffect(() => { api.parentStatus().then(p => setBlocked(!!p?.minor && p.state !== 'approved')).catch(() => {}) }, [])

  // a video: its length and whether this phone can prepare it; over 60 seconds the user picks the part to keep
  const info = useVideoInfo(file)
  const [tools, setTools] = useState({ start: 0 })
  const pick = async e => {
    const f = e.target.files?.[0]; e.target.value = ''
    if (!f) return
    if (!isVideo(f) && !isImage(f)) return toast('רק תמונה או סרטון')
    setTools({ start: 0 }); setFile(f); setUrl(URL.createObjectURL(f))
  }
  const tab = k => () => {
    if (k === 'cat') { onClose(); nav('/me', { state: { catalog: Date.now() } }); return }
    setKind(k)
  }
  const publish = async e => {
    e.preventDefault()
    if (!file || busy || (video && (!info || info.error || !info.canPrepare))) return
    try {
      await up.run(o => api.addPost(me.id, { kind, file, caption: cap.trim(), trim: video ? { start: tools.start, end: tools.start + LIMITS.sec } : null, coverAt: tools.coverAt, ...o }))
      await loadPosts(true)
      dispatchEvent(new Event('talent-posts'))
      onClose()
      const live = me.talent?.status === 'approved'
      if (kind === 'reel') { nav('/reels'); toast(live ? 'הרילס שלכם באוויר 🎬' : 'הרילס נשמר. הוא יופיע אחרי שהכישרון יאושר') }
      else { nav('/'); toast(live ? 'הסטורי שלכם באוויר ל־24 שעות' : 'הסטורי נשמר. הוא יופיע אחרי שהכישרון יאושר') }
    } catch (x) { toast(x.message) }
  }
  const video = !!file && isVideo(file)
  const long = video && info?.duration > LIMITS.sec + 0.5
  return (
    <Sheet onClose={onClose} labelledBy="cr-t">
      <div className="grab" aria-hidden="true" />
      <form id="crf" className="sbody form" noValidate onSubmit={publish}>
        <h2 id="cr-t" style={{ margin: '.3rem 0 0', fontSize: '1.35rem' }}>יצירת תוכן</h2>
        <p style={{ margin: '.15rem 0 0', color: 'var(--muted)' }}>תמונות בקטלוג, רילס וסטוריז מביאים לכישרון שלכם עוד סקאוטים.</p>
        {blocked && <div className="box" role="alert" id="cr-minor"><h3>👨‍👩‍👧 קודם אישור הורה</h3><p style={{ margin: 0 }}>מתחת לגיל 18 אפשר לפרסם אחרי שהורה מאשר במייל. שולחים את הבקשה מ״הכישרון שלי״.</p>
          <button type="button" className="btn" style={{ width: '100%', marginTop: '.6rem' }} onClick={() => { onClose(); nav('/me') }}>ל״הכישרון שלי״</button></div>}
        <div className="seg2" role="group" aria-label="סוג תוכן" style={{ gridTemplateColumns: 'repeat(3,1fr)' }}>
          <button type="button" aria-pressed={kind === 'reel'} onClick={tab('reel')}>🎬 רילס</button>
          <button type="button" aria-pressed={kind === 'story'} onClick={tab('story')}>⏱️ סטורי</button>
          <button type="button" aria-pressed={false} onClick={tab('cat')}>🛍️ קטלוג</button>
        </div>
        <p className="hint" id="cr-h" style={{ marginTop: 0 }}>{HINT[kind]}</p>
        {!file && <label className="drop" htmlFor="cr-m">
          <span style={{ fontSize: '2rem' }} aria-hidden="true">＋</span><span>הוסיפו סרטון או תמונה</span>
          <span style={{ fontWeight: 400, fontSize: '.88rem' }}>אנכי 9:16 נראה הכי טוב · סרטון עד {LIMITS.sec} שניות (ארוך יותר? בוחרים קטע)</span>
        </label>}
        <input className="sr" id="cr-m" type="file" accept="video/*,image/*" onChange={pick} />
        {file && !long && <div className="cprev" id="cr-prev">
          {video ? <video key={url} data-snd src={url} muted loop playsInline ref={v => { if (v && !v.dataset.on) playVideo(v) }} /> : <img src={url} alt="תצוגה מקדימה" />}
          {video && <SoundBtn />}
          <span>{cap}</span>
        </div>}
        {video && !info && <p className="hint" aria-busy="true">בודקים את הסרטון…</p>}
        {video && info?.error && <div className="box" role="alert" id="cr-bad"><p style={{ margin: 0 }}>{info.error}</p></div>}
        {video && info && !info.error && !info.canPrepare && <div className="box" role="alert" id="cr-device"><h3>אי אפשר להעלות סרטון מכאן</h3><p style={{ margin: 0 }}>{blockedText}</p></div>}
        {video && info?.canPrepare && !busy && <VideoTools file={file} url={url} info={info} value={tools} onChange={setTools} />}
        {file && !busy && <button type="button" className="linkb" style={{ justifySelf: 'center' }} onClick={() => { setFile(null); setUrl(null) }}>החלפת קובץ</button>}
        <label htmlFor="cr-c">כיתוב</label>
        <textarea id="cr-c" rows="2" maxLength={300} value={cap} onChange={e => setCap(e.target.value)}
          placeholder={kind === 'reel' ? 'מה רואים כאן? למשל: ככה נראה שיעור ראשון 🎸' : 'טקסט קצר על המסך, למשל: נשאר מקום אחד לשישי!'} />
        <UploadBar up={up} />
        <div className="row">
          <button className="btn" type="submit" id="cr-go" disabled={!file || busy || (video && !info?.canPrepare)}>{busy ? 'מעלה…' : kind === 'reel' ? 'פרסום רילס' : 'פרסום סטורי'}</button>
          <button className="btn ghost" type="button" id="cr-x" onClick={() => { up.cancel(); onClose() }}>סגירה</button>
        </div>
      </form>
    </Sheet>
  )
}
