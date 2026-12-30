import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'
import { loadPosts } from '../lib/posts.js'
import { MAX_SEC, Sheet, SoundBtn, playVideo, tooLong, useToast, videoSeconds } from '../lib/ui.jsx'

const HINT = {
  reel: 'רילס מופיע בלשונית הרילס ונשאר 7 ימים. סקאוטים עושים לייק, שומרים ושולחים הודעה.',
  story: 'סטורי מופיע בראש מסך הגילוי ונעלם אחרי 24 שעות. מושלם לעדכונים: מקום שהתפנה, מבצע, מאחורי הקלעים.'
}
const MAX_VIDEO = 50 * 1024 * 1024

// The orange +: create a reel, a story, or a catalog item (talents only, like the prototype)
export default function CreateSheet({ kind: k0 = 'reel', onClose }) {
  const { me } = useAuth()
  const nav = useNavigate()
  const toast = useToast()
  const [kind, setKind] = useState(k0)
  const [file, setFile] = useState(null)
  const [url, setUrl] = useState(null)
  const [cap, setCap] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => () => { if (url) URL.revokeObjectURL(url) }, [url])
  // under 18 without a parent's approval: nothing is published (the server refuses too)
  const [blocked, setBlocked] = useState(false)
  useEffect(() => { api.parentStatus().then(p => setBlocked(!!p?.minor && p.state !== 'approved')).catch(() => {}) }, [])

  const [secs, setSecs] = useState(0)
  const long = k => `הסרטון ארוך מ־${MAX_SEC[k]} שניות. ${k === 'story' ? 'סטורי' : 'רילס'} יכול להיות עד ${MAX_SEC[k]} שניות.`
  const pick = async e => {
    const f = e.target.files?.[0]; e.target.value = ''
    if (!f) return
    if (!/^(image|video)\//.test(f.type)) return toast('רק תמונה או סרטון')
    const s = f.type.startsWith('video/') ? await videoSeconds(f) : 0
    if (tooLong(s, MAX_SEC[kind])) return toast(long(kind))
    if (f.type.startsWith('video/') && f.size > MAX_VIDEO) return toast('הסרטון כבד מדי. נסו לצלם באיכות נמוכה יותר, או סרטון קצר יותר.')
    setSecs(s); setFile(f); setUrl(URL.createObjectURL(f))
  }
  const tab = k => () => {
    if (k === 'cat') { onClose(); nav('/me', { state: { catalog: Date.now() } }); return }
    setKind(k)
  }
  const publish = async e => {
    e.preventDefault()
    if (!file || busy) return
    if (tooLong(secs, MAX_SEC[kind])) return toast(long(kind)) // switched from reel to story after picking
    setBusy(true)
    try {
      await api.addPost(me.id, { kind, file, caption: cap.trim() })
      await loadPosts(true)
      dispatchEvent(new Event('talent-posts'))
      onClose()
      const live = me.talent?.status === 'approved'
      if (kind === 'reel') { nav('/reels'); toast(live ? 'הרילס שלכם באוויר 🎬' : 'הרילס נשמר. הוא יופיע אחרי שהכישרון יאושר') }
      else { nav('/'); toast(live ? 'הסטורי שלכם באוויר ל־24 שעות' : 'הסטורי נשמר. הוא יופיע אחרי שהכישרון יאושר') }
    } catch (x) { toast(x.message) } finally { setBusy(false) }
  }
  const video = file?.type.startsWith('video/')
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
          <span style={{ fontWeight: 400, fontSize: '.88rem' }}>אנכי 9:16 נראה הכי טוב · סרטון עד {MAX_SEC[kind]} שניות</span>
        </label>}
        <input className="sr" id="cr-m" type="file" accept="video/*,image/*" onChange={pick} />
        {file && <div className="cprev" id="cr-prev">
          {video ? <video key={url} data-snd src={url} muted loop playsInline ref={v => { if (v && !v.dataset.on) playVideo(v) }} /> : <img src={url} alt="תצוגה מקדימה" />}
          {video && <SoundBtn />}
          <span>{cap}</span>
        </div>}
        {file && <button type="button" className="linkb" style={{ justifySelf: 'center' }} onClick={() => { setFile(null); setUrl(null) }}>החלפת קובץ</button>}
        <label htmlFor="cr-c">כיתוב</label>
        <textarea id="cr-c" rows="2" maxLength={300} value={cap} onChange={e => setCap(e.target.value)}
          placeholder={kind === 'reel' ? 'מה רואים כאן? למשל: ככה נראה שיעור ראשון 🎸' : 'טקסט קצר על המסך, למשל: נשאר מקום אחד לשישי!'} />
        <div className="row">
          <button className="btn" type="submit" id="cr-go" disabled={!file || busy}>{busy ? 'מעלה…' : kind === 'reel' ? 'פרסום רילס' : 'פרסום סטורי'}</button>
          <button className="btn ghost" type="button" id="cr-x" onClick={onClose}>ביטול</button>
        </div>
      </form>
    </Sheet>
  )
}
