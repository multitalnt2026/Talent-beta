// Upload and playback: everything in one place (media-upload).
//   prepare  → the phone compresses: video MP4 H.264/AAC, up to 1280 px, 30 fps, about 2 Mbit/s, up to 60 seconds
//              (longer: trimmed in the app); photo JPEG up to 1600 px, about 400 KB, plus a small copy for the feed.
//              Hidden data (location, device, dates) never leaves the phone: the files are written anew.
//   upload   → into the user's private folder, resumable (a dropped connection continues where it stopped).
//   finish   → the server check (media-verify) reads the real content and only then publishes it.
//   playback → covers first, one video plays at a time, the next one is prepared, data saver and reduced motion respected.
// Mediabunny (MPL-2.0, free) is loaded only when a video is picked, so the app itself stays small.
import { Upload } from 'tus-js-client'

export const LIMITS = {
  sec: 60,                // reels, stories and talent videos (owner's decision: one setting)
  videoBytes: 25 * 1024 * 1024,
  imageBytes: 2 * 1024 * 1024,
  videoLong: 1280, fps: 30, videoBitrate: 2_000_000, audioBitrate: 128_000,
  imageLong: 1600, imageTarget: 400 * 1024, thumbLong: 480, coverLong: 720,
  perHour: 30
}

// what the user sees when something can't go up (codes come from here and from the server)
const HE = {
  'device': 'הטלפון הזה לא מצליח להכין את הסרטון. נסו מטלפון אחר, או עדכנו את הדפדפן ונסו שוב.',
  'sound': 'אי אפשר להעלות את הסאונד של הסרטון הזה מהטלפון הזה. נסו סרטון אחר או טלפון אחר.',
  'no picture': 'בקובץ הזה אין תמונה. בחרו סרטון אחר.',
  'read': 'לא הצלחנו לקרוא את הקובץ. ייתכן שהוא פגום. נסו קובץ אחר.',
  'image read': 'לא הצלחנו לפתוח את התמונה. נסו תמונה אחרת (מהמצלמה או צילום מסך).',
  'not media': 'אפשר להעלות רק תמונה או סרטון.',
  'too big': 'גם אחרי הכיווץ הסרטון כבד מדי. קצרו אותו ונסו שוב.',
  'cancelled': 'ההעלאה בוטלה.',
  'offline': 'אין חיבור לאינטרנט. כשהחיבור יחזור, נסו שוב.',
  'upload': 'ההעלאה נקטעה. בדקו את החיבור ונסו שוב: נמשיך מאיפה שעצרנו.',
  'too many uploads': `אפשר להעלות עד ${30} קבצים בשעה. נסו שוב קצת יותר מאוחר.`,
  'video too long': 'הסרטון ארוך מ־60 שניות.',
  'video too big': 'הסרטון גדול מדי. נסו שוב: האפליקציה תכווץ אותו.',
  'bad frame rate': 'הסרטון לא הוכן כמו שצריך. נסו שוב.',
  'not mp4': 'הסרטון לא הוכן כמו שצריך. נסו שוב.',
  'bad codec': 'הסרטון לא הוכן כמו שצריך. נסו שוב.',
  'broken video': 'הסרטון פגום. נסו סרטון אחר.',
  'not a video': 'הקובץ הוא לא סרטון.',
  'no cover': 'חסרה תמונת שער לסרטון. נסו שוב.',
  'not an image': 'הקובץ הוא לא תמונה.',
  'broken image': 'התמונה פגומה. נסו תמונה אחרת.',
  'image too big': 'התמונה גדולה מדי. נסו שוב.',
  'file too big': 'הקובץ כבד מדי.',
  'photos only': 'כאן אפשר להעלות רק תמונה.',
  'no file': 'הקובץ לא הגיע. בדקו את החיבור ונסו שוב.',
  'not allowed': 'אין הרשאה לפרסם כאן.',
  'parent approval needed': 'מתחת לגיל 18 צריך קודם אישור הורה. שולחים אותו מהפרופיל שלי.',
  'busy': 'הקובץ עוד בבדיקה. נסו שוב בעוד רגע.'
}
export class MediaError extends Error { constructor(code) { super(HE[code] || 'ההעלאה לא הצליחה. נסו שוב.'); this.code = code } }
const fail = code => { throw new MediaError(code) }

const mb = () => import('./media-lib.js')
// phones record MP4 (Android) or MOV (iPhone); WebM for a few browsers. Only these readers are loaded.
const FORMATS = m => [m.MP4, m.QTFF, m.WEBM]
export const isVideo = f => /^video\//.test(f?.type || '') || /\.(mov|mp4|m4v|webm|3gp)$/i.test(f?.name || '')
export const isImage = f => /^image\//.test(f?.type || '') || /\.(heic|heif|jpe?g|png|webp)$/i.test(f?.name || '')
const even = n => Math.max(2, Math.round(n / 2) * 2)
const fitLong = (w, h, long) => { const r = Math.min(1, long / Math.max(w, h)); return { w: even(w * r), h: even(h * r) } }

// ── video ───────────────────────────────────────────────────────────────────────────────
// What the phone knows about a video before anything is done: length, size, and whether this phone can prepare it
export async function probeVideo(file) {
  const m = await mb(), { Input, BlobSource, canEncodeVideo } = m
  const input = new Input({ source: new BlobSource(file), formats: FORMATS(m) })
  try {
    const v = await input.getPrimaryVideoTrack().catch(() => fail('read'))
    if (!v) fail('no picture')
    const duration = await input.computeDuration().catch(() => fail('read'))
    // a cut-off file says how long it is but has no picture data at the end: read the last frame's bytes
    const last = await new m.EncodedPacketSink(v).getPacket(Math.max(0, duration - 0.2)).catch(() => null)
    if (!last?.data?.byteLength) fail('read')
    const w = v.displayWidth, h = v.displayHeight, out = fitLong(w, h, LIMITS.videoLong)
    const decode = await v.canDecode().catch(() => false)
    const encode = await canEncodeVideo('avc', { width: out.w, height: out.h, bitrate: LIMITS.videoBitrate }).catch(() => false)
    return { duration, w, h, canPrepare: decode && encode }
  } finally { input.dispose?.() }
}

// The compressed video + its cover. start/end: the part to keep (trim); coverAt: the frame for the cover (seconds).
// Already small enough (H.264, ≤1280 px, ≤30 fps, low bit rate): copied as is, only written into a clean MP4.
export async function prepareVideo(file, { start = 0, end, coverAt, onProgress, signal } = {}) {
  const m = await mb()
  const input = new m.Input({ source: new m.BlobSource(file), formats: FORMATS(m) })
  try {
    const v = await input.getPrimaryVideoTrack().catch(() => fail('read'))
    if (!v) fail('no picture')
    if (!(await v.canDecode().catch(() => false))) fail('device')
    const total = await input.computeDuration().catch(() => fail('read'))
    end = Math.min(end ?? total, total, start + LIMITS.sec)
    const out = fitLong(v.displayWidth, v.displayHeight, LIMITS.videoLong)
    let small = false
    if (v.codec === 'avc' && Math.max(v.displayWidth, v.displayHeight) <= LIMITS.videoLong) {
      const st = await v.computePacketStats(120).catch(() => null)
      small = !!st && st.averagePacketRate <= LIMITS.fps + 0.5 && st.averageBitrate <= LIMITS.videoBitrate * 1.3
    }
    const audio = (await input.getAudioTracks())[0]
    const aac = !audio || audio.codec === 'aac' || await m.canEncodeAudio('aac').catch(() => false)
    if (!aac) fail('sound')

    const run = async copy => {
      const target = new m.BufferTarget()
      const output = new m.Output({ format: new m.Mp4OutputFormat({ fastStart: 'in-memory' }), target })
      const conv = await m.Conversion.init({
        input, output, trim: { start, end }, tags: {}, showWarnings: false,
        video: copy ? { codec: 'avc' } : { codec: 'avc', width: out.w, height: out.h, fit: 'contain', frameRate: LIMITS.fps,
          bitrate: LIMITS.videoBitrate, keyFrameInterval: 2, forceTranscode: true, allowTransformationMetadata: false },
        audio: { codec: 'aac', bitrate: LIMITS.audioBitrate }
      })
      if (!conv.isValid || conv.utilizedTracks.every(t => t.type !== 'video')) fail('device')
      const stop = () => conv.cancel()
      signal?.addEventListener('abort', stop)
      conv.onProgress = p => onProgress?.(p)
      try { await conv.execute() } catch (x) { if (signal?.aborted) fail('cancelled'); throw x.code ? x : new MediaError('device') }
      finally { signal?.removeEventListener('abort', stop) }
      return new Blob([target.buffer], { type: 'video/mp4' })
    }
    let main = await run(small)
    if (main.size > LIMITS.videoBytes && small) main = await run(false)
    if (main.size > LIMITS.videoBytes) fail('too big')
    const cover = await videoFrame(input, v, Math.min(Math.max(coverAt ?? start + 0.5, start), end - 0.05))
    return { main, cover, w: out.w, h: out.h, duration: end - start, copied: small }
  } finally { input.dispose?.() }
}

// One frame as a JPEG (the cover, and the pictures in the cover chooser)
async function videoFrame(input, track, at) {
  const { CanvasSink } = await mb()
  const size = fitLong(track.displayWidth, track.displayHeight, LIMITS.coverLong)
  const sink = new CanvasSink(track, { width: size.w, height: size.h, fit: 'contain' })
  const f = await sink.getCanvas(at).catch(() => null) || await sink.getCanvas(0).catch(() => null)
  if (!f) fail('device')
  return toJpeg(f.canvas, 0.8)
}
export async function videoFrames(file, times) {
  const m = await mb()
  const input = new m.Input({ source: new m.BlobSource(file), formats: FORMATS(m) })
  try {
    const v = await input.getPrimaryVideoTrack(); if (!v) fail('no picture')
    const sink = new m.CanvasSink(v, { ...fitLong(v.displayWidth, v.displayHeight, 160), fit: 'contain' })
    const out = []
    for await (const f of sink.canvasesAtTimestamps(times)) out.push(f ? URL.createObjectURL(await toJpeg(f.canvas, 0.7)) : null)
    return out
  } finally { input.dispose?.() }
}

// ── photos ──────────────────────────────────────────────────────────────────────────────
// Redrawn on a canvas: only the pixels go up, the right way round (the photo's own orientation), as JPEG.
export async function prepareImage(file, { thumb = true } = {}) {
  let bmp
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }) } catch { fail('image read') }
  const draw = (long) => {
    const s = fitLong(bmp.width, bmp.height, long)
    const c = document.createElement('canvas'); c.width = s.w; c.height = s.h
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, s.w, s.h); g.drawImage(bmp, 0, 0, s.w, s.h)
    return c
  }
  const big = draw(LIMITS.imageLong)
  let main
  for (const q of [0.85, 0.75, 0.65, 0.55]) { main = await toJpeg(big, q); if (main.size <= LIMITS.imageTarget * 1.15) break }
  if (main.size > LIMITS.imageBytes) fail('image read')
  const small = thumb ? await toJpeg(draw(LIMITS.thumbLong), 0.75) : null
  bmp.close?.()
  return { main, cover: small, w: big.width, h: big.height }
}
const toJpeg = (canvas, q) => new Promise((res, rej) => canvas.toBlob(b => b ? res(b) : rej(new MediaError('image read')), 'image/jpeg', q))

// ── upload ──────────────────────────────────────────────────────────────────────────────
// Resumable (tus): sent in 6 MB parts; a dropped connection retries and continues from the last part.
export function sendFile({ url, key, token, path, blob, onProgress, signal }) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new MediaError('cancelled'))
    const up = new Upload(blob, {
      endpoint: `${url}/storage/v1/upload/resumable`,
      retryDelays: [0, 1000, 3000, 5000, 10000, 20000, 30000],
      headers: { authorization: `Bearer ${token}`, apikey: key, 'x-upsert': 'true' },
      uploadDataDuringCreation: true, removeFingerprintOnSuccess: true, chunkSize: 6 * 1024 * 1024,
      metadata: { bucketName: 'incoming', objectName: path, contentType: blob.type, cacheControl: '3600' },
      onProgress: (sent, total) => onProgress?.(sent / total),
      // retry on any network failure, also while the phone says it is offline (tus alone would stop)
      onShouldRetry: x => { const st = x?.originalResponse?.getStatus?.() || 0; return !st || st >= 500 || st === 409 || st === 423 },
      onError: x => {
        const st = x?.originalResponse?.getStatus?.() || 0
        // no connection for a while: wait for it to come back (up to 10 minutes), then continue from the last part
        if (!st && restarts < 5) {
          restarts++
          const go = () => { clearTimeout(tm); removeEventListener('online', go); if (!signal?.aborted) up.start() }
          const tm = setTimeout(() => { removeEventListener('online', go); reject(new MediaError('offline')) }, 10 * 60 * 1000)
          if (navigator.onLine) setTimeout(go, 3000); else addEventListener('online', go)
          return
        }
        reject(new MediaError(st === 413 || st === 403 || /quota|limit|row-level/i.test(String(x)) ? 'too many uploads' : !navigator.onLine ? 'offline' : 'upload'))
      },
      onSuccess: () => resolve()
    })
    let restarts = 0
    signal?.addEventListener('abort', () => { up.abort(true).catch(() => {}); reject(new MediaError('cancelled')) }, { once: true })
    up.findPreviousUploads().then(prev => { if (prev.length) up.resumeFromPreviousUpload(prev[0]); up.start() })
  })
}
export const newUploadId = () => crypto.randomUUID()

// ── playback ────────────────────────────────────────────────────────────────────────────
// Data saver (the phone's setting) or "reduce motion": nothing plays by itself, the cover shows a play button
export const quietPlayback = () => !!(navigator.connection?.saveData || matchMedia?.('(prefers-reduced-motion: reduce)').matches)
// How much of the next video to load ahead: nothing on data saver or a slow network
export const preloadNext = () => {
  const c = navigator.connection
  return c?.saveData || /(^|-)2g$/.test(c?.effectiveType || '') ? 'none' : 'metadata'
}
