// The server check for every photo and video (media-upload).
// The phone compresses the file and uploads it into its own private folder: incoming/<user>/<upload id>/main.mp4|main.jpg
// (+ cover.jpg). This function reads the real content (not the name or the type the phone claims), checks the
// limits, moves it to "media" (public) or "chat" (private), and creates the reel / story / chat message as the user,
// so every database rule still applies. The same upload id twice gives the same answer (no double posts).
//   {id, purpose:'post', kind:'reel'|'story', caption?}   {id, purpose:'talent'|'catalog'|'avatar'}   {id, purpose:'chat', conv}
import { Input, BufferSource, MP4 } from 'npm:mediabunny@1.66.8'
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { asCaller, bearer, cors, reply, service } from '../_shared/common.ts'

// the limits (one place on the server; the app has the same numbers in src/lib/media.js)
const VIDEO_MAX = 25 * 1024 * 1024, IMAGE_MAX = 2 * 1024 * 1024
const VIDEO_LONG = 1280, IMAGE_LONG = 1600, COVER_LONG = 1280, MAX_SEC = 60.5, MAX_FPS = 31
const PURPOSES = ['post', 'talent', 'avatar', 'catalog', 'chat']
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

class Bad extends Error {}

// JPEG: the real bytes, and the size from the frame header
function jpeg(b: Uint8Array, maxLong: number) {
  if (b.length < 200 || b[0] !== 0xff || b[1] !== 0xd8 || b[2] !== 0xff) throw new Bad('not an image')
  let o = 2
  while (o + 9 < b.length) {
    if (b[o] !== 0xff) throw new Bad('broken image')
    const m = b[o + 1], len = (b[o + 2] << 8) | b[o + 3]
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      const h = (b[o + 5] << 8) | b[o + 6], w = (b[o + 7] << 8) | b[o + 8]
      if (!w || !h) throw new Bad('broken image')
      if (Math.max(w, h) > maxLong) throw new Bad('image too big')
      return { w, h }
    }
    o += 2 + len
  }
  throw new Bad('broken image')
}

// MP4 with H.264 video and AAC audio (or none), up to 60 seconds, 1280 px and 30 frames a second
async function mp4(b: Uint8Array) {
  if (b.length < 1000) throw new Bad('not a video')
  const brand = new TextDecoder().decode(b.subarray(4, 12))
  if (!brand.startsWith('ftyp') || brand.endsWith('qt  ')) throw new Bad('not mp4')
  let input: Input
  try { input = new Input({ source: new BufferSource(b), formats: [MP4] }) } catch { throw new Bad('broken video') }
  try {
    const v = await input.getPrimaryVideoTrack()
    if (!v) throw new Bad('no picture')
    if (v.codec !== 'avc') throw new Bad('bad codec')
    for (const a of await input.getAudioTracks()) if (a.codec !== 'aac') throw new Bad('bad codec')
    const w = v.displayWidth, h = v.displayHeight
    if (!w || !h) throw new Bad('broken video')
    if (Math.max(w, h) > VIDEO_LONG) throw new Bad('video too big')
    const dur = await input.computeDuration()
    if (!(dur > 0)) throw new Bad('broken video')
    if (dur > MAX_SEC) throw new Bad('video too long')
    const st = await v.computePacketStats(300)
    if (st.averagePacketRate > MAX_FPS) throw new Bad('bad frame rate')
    return { w, h, dur_ms: Math.round(dur * 1000) }
  } catch (x) { if (x instanceof Bad) throw x; throw new Bad('broken video') }
}

async function get(db: SupabaseClient, path: string): Promise<Uint8Array | null> {
  const r = await db.storage.from('incoming').download(path)
  return r.error || !r.data ? null : new Uint8Array(await r.data.arrayBuffer())
}
async function put(db: SupabaseClient, bucket: string, path: string, body: Uint8Array, type: string) {
  const r = await db.storage.from(bucket).upload(path, body, { contentType: type, upsert: true, cacheControl: '31536000' })
  if (r.error) throw new Error('storage')
}

// leftovers: this upload's folder now, and files anyone left for more than a day
async function tidy(db: SupabaseClient, folder: string | null) {
  if (folder) await db.storage.from('incoming').remove(['main.mp4', 'main.jpg', 'cover.jpg'].map(f => `${folder}/${f}`))
  const old = await db.rpc('incoming_abandoned', { p_limit: 50 })
  if (!old.error && old.data?.length) await db.storage.from('incoming').remove(old.data.map((r: { name: string }) => r.name))
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors(req) })
  if (req.method !== 'POST') return reply(req, 405, { error: 'method' })
  const jwt = bearer(req)
  if (!jwt) return reply(req, 401, { error: 'not signed in' })
  const db = service()
  const who = await db.auth.getUser(jwt)
  if (who.error || !who.data.user) return reply(req, 401, { error: 'not signed in' })
  const uid = who.data.user.id
  let body: { id?: string; purpose?: string; kind?: string; caption?: string; conv?: string }
  try { body = await req.json() } catch { return reply(req, 400, { error: 'bad request' }) }
  const id = String(body.id || '').toLowerCase(), purpose = String(body.purpose || '')
  if (!UUID.test(id) || !PURPOSES.includes(purpose)) return reply(req, 400, { error: 'bad request' })
  if (purpose === 'post' && !['reel', 'story'].includes(String(body.kind))) return reply(req, 400, { error: 'bad request' })
  if (purpose === 'chat' && !UUID.test(String(body.conv || ''))) return reply(req, 400, { error: 'bad request' })

  // the same upload again (a retry after a lost answer): the same result
  const seen = await db.from('media_uploads').select('user_id, status, reason, result').eq('id', id).maybeSingle()
  if (seen.data) {
    if (seen.data.user_id !== uid) return reply(req, 409, { error: 'bad request' })
    if (seen.data.status === 'done') return reply(req, 200, seen.data.result)
    if (seen.data.status === 'rejected') return reply(req, 400, { error: seen.data.reason })
    return reply(req, 409, { error: 'busy' })
  }
  const quota = await db.rpc('upload_quota_ok', { p_user: uid })
  if (quota.error) return reply(req, 500, { error: 'server' })
  if (!quota.data) return reply(req, 429, { error: 'too many uploads' })
  const claim = await db.from('media_uploads').insert({ id, user_id: uid, purpose })
  if (claim.error) return reply(req, 409, { error: 'busy' })

  const folder = `${uid}/${id}`
  const finish = (v: Record<string, unknown>) => db.from('media_uploads').update({ ...v, done_at: new Date().toISOString() }).eq('id', id)
  try {
    // which file is there decides photo or video, then the bytes are checked
    let type: 'video' | 'image', main = await get(db, `${folder}/main.mp4`)
    if (main) type = 'video'
    else { main = await get(db, `${folder}/main.jpg`); type = 'image' }
    if (!main) throw new Bad('no file')
    if (type === 'video' && purpose !== 'post' && purpose !== 'talent') throw new Bad('photos only')
    if (main.length > (type === 'video' ? VIDEO_MAX : IMAGE_MAX)) throw new Bad('file too big')
    const info = type === 'video' ? await mp4(main) : { ...jpeg(main, IMAGE_LONG), dur_ms: null }
    let cover = await get(db, `${folder}/cover.jpg`)
    if (cover) { if (cover.length > IMAGE_MAX) throw new Bad('file too big'); jpeg(cover, COVER_LONG) }
    if (type === 'video' && !cover) throw new Bad('no cover')
    if (purpose === 'chat' || purpose === 'avatar') cover = null

    const caller = asCaller(jwt)
    const size = main.length + (cover?.length || 0)
    let result: Record<string, unknown>
    if (purpose === 'chat') {
      const path = `${body.conv}/${id}.jpg`
      await put(db, 'chat', path, main, 'image/jpeg')
      const m = await caller.from('messages').insert({ conversation_id: body.conv, sender_id: uid, kind: 'image', media_path: path })
      if (m.error) { await db.storage.from('chat').remove([path]); throw new Bad('not allowed') }
      result = { path }
    } else {
      const path = `${uid}/${id}.${type === 'video' ? 'mp4' : 'jpg'}`, cpath = cover ? `${uid}/${id}-c.jpg` : null
      await put(db, 'media', path, main, type === 'video' ? 'video/mp4' : 'image/jpeg')
      if (cover && cpath) await put(db, 'media', cpath, cover, 'image/jpeg')
      result = { path, type, cover: cpath, w: info.w, h: info.h, dur_ms: info.dur_ms }
      if (purpose === 'post') {
        const p = await caller.from('media_posts').insert({ talent_id: uid, kind: body.kind, storage_path: path, media_type: type,
          caption: String(body.caption || '').trim().slice(0, 300) || null, cover_path: cpath, duration_ms: info.dur_ms,
          width: info.w, height: info.h, size_bytes: size, upload_id: id }).select('id').single()
        if (p.error) {
          await db.storage.from('media').remove([path, ...(cpath ? [cpath] : [])])
          const minor = await db.rpc('minor_blocked', { p_user: uid })
          throw new Bad(minor.data ? 'parent approval needed' : 'not allowed')
        }
        result.post = p.data.id
      }
    }
    await finish({ status: 'done', result, bytes: size })
    await tidy(db, folder)
    return reply(req, 200, result)
  } catch (x) {
    const reason = x instanceof Bad ? x.message : 'server'
    await finish({ status: reason === 'server' ? 'checking' : 'rejected', reason })
    if (reason === 'server') { await db.from('media_uploads').delete().eq('id', id); return reply(req, 500, { error: 'server' }) }
    await tidy(db, folder)
    return reply(req, 400, { error: reason })
  }
})
