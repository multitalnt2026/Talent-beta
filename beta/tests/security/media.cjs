// The server check for photos and videos (0024 + media-verify). LOCAL stack, test users only.
// Files come from media-files.sh (MEDIA_DIR). They go straight into the private folder, the way a phone would after
// compressing, plus files a phone of ours would never send (a MOV, HEVC, 61 seconds, a fake extension…).
const fs = require('fs')
const { createClient } = require('@supabase/supabase-js')
const { Client } = require('pg')
const E = require('./env.cjs')
const DIR = process.env.MEDIA_DIR || __dirname + '/out/media'
const FN = E.URL + '/functions/v1/media-verify'
const mk = () => createClient(E.URL, E.ANON, { auth: { persistSession: false, autoRefreshToken: false } })
const svc = createClient(E.URL, E.SVC, { auth: { persistSession: false } })
const pg = new Client({ connectionString: E.DB }); const sql = (q, a) => pg.query(q, a).then(r => r.rows)
let pass = 0, fail = 0; const out = []
const t = (name, ok, info = '') => { ok ? pass++ : fail++; out.push(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ' :: ' + String(info).slice(0, 300)}`) }
const RUN = Date.now().toString(36).toUpperCase()
const uuid = () => require('crypto').randomUUID()
const file = n => fs.readFileSync(DIR + '/' + n)
const rnd = () => '9725' + String(Math.floor(10000000 + Math.random() * 89999999))

async function user(role, birth = '1990-01-01') {
  const c = mk(); const r = await c.auth.signUp({ phone: '+' + rnd(), password: 'abcd1234' })
  const u = { c, id: r.data.user.id, jwt: r.data.session.access_token }
  if (role === 'talent') {
    await c.rpc('register_talent', { p_code: 'MD' + RUN, p_name: 'כישרון', p_settlement: 'נהלל', p_marketing: false, p_employees: 0, p_declared: true, p_birth_date: birth })
  
  } else await c.rpc('register_scout', { p_name: 'סקאוט', p_settlement: 'נהלל', p_birth_date: birth, p_interests: ['crafts', 'beauty', 'sport'], p_marketing: false })
  return u
}
// put files in the private folder as the user, then ask for the check
async function send(u, files, body, id = uuid()) {
  const errs = []
  for (const [name, n] of Object.entries(files)) {
    const r = await u.c.storage.from('incoming').upload(`${u.id}/${id}/${name}`, file(n), { contentType: name.endsWith('mp4') ? 'video/mp4' : 'image/jpeg', upsert: true })
    if (r.error) errs.push(name + ': ' + r.error.message)
  }
  const res = await fetch(FN, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + u.jwt }, body: JSON.stringify({ id, ...body }) })
  return { id, status: res.status, body: await res.json().catch(() => ({})), upErr: errs }
}
const left = async (u, id) => (await svc.storage.from('incoming').list(`${u.id}/${id}`)).data?.length || 0

;(async () => {
  await pg.connect()
  await sql(`insert into invites(code, role, max_uses, uses) values ($1,'talent',20,0)`, ['MD' + RUN])
  const T = await user('talent'), S = await user('scout'), X = await user('scout')
  await sql(`update profiles set access = 'approved' where id = any($1)`, [[T.id, S.id, X.id]]).catch(async () => {
    await sql('set session_replication_role = replica'); await sql(`update profiles set access = 'approved' where id = any($1)`, [[T.id, S.id, X.id]]); await sql('set session_replication_role = origin') })

  // ── a good video becomes a reel, with its cover, length and size
  const R = await send(T, { 'main.mp4': 'ok.mp4', 'cover.jpg': 'cover.jpg' }, { purpose: 'post', kind: 'reel', caption: 'בדיקה' })
  t('good MP4 + cover: published', R.status === 200 && !!R.body.post, JSON.stringify(R))
  { const p = (await sql('select * from media_posts where upload_id = $1', [R.id]))[0]
    t('reel knows cover, length, width, height, size', p && p.cover_path && p.duration_ms >= 9900 && p.duration_ms <= 10100 && p.width === 720 && p.height === 1280 && p.size_bytes > 0, JSON.stringify(p))
    t('files in the user\'s own folder, unguessable name', p && p.storage_path === `${T.id}/${R.id}.mp4` && p.cover_path === `${T.id}/${R.id}-c.jpg`)
    const pub = await fetch(svc.storage.from('media').getPublicUrl(p.storage_path).data.publicUrl); t('video served as MP4, cached for a year', pub.ok && pub.headers.get('content-type') === 'video/mp4' && /31536000/.test(pub.headers.get('cache-control') || ''), pub.status + ' ' + pub.headers.get('cache-control'))
    t('private folder emptied after the check', await left(T, R.id) === 0)
    await sql('set session_replication_role = replica'); await sql(`update talents set status = 'approved', media = '[{"path":"x/a.jpg","type":"image"}]' where id = $1`, [T.id]); await sql('set session_replication_role = origin')
    const pc = await mk().from('post_cards').select('cover_path, duration_ms, width, height').eq('id', p.id).maybeSingle()
    t('feed (post_cards) has the cover and size', pc.data?.cover_path === p.cover_path && pc.data?.width === 720, JSON.stringify(pc)) }
  // the same upload again (answer lost on a bad network): the same post, not two
  { const again = await fetch(FN, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + T.jwt }, body: JSON.stringify({ id: R.id, purpose: 'post', kind: 'reel' }) }).then(r => r.json())
    const n = await sql('select count(*)::int n from media_posts where upload_id = $1', [R.id])
    t('same upload twice: one post, same answer', again.post === R.body.post && n[0].n === 1, JSON.stringify(again)) }
  { const r = await fetch(FN, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + S.jwt }, body: JSON.stringify({ id: R.id, purpose: 'post', kind: 'reel' }) })
    t('someone else\'s upload id: refused', r.status === 409) }

  // ── lengths and kinds that pass
  for (const [n, what] of [['noaudio.mp4', 'no sound'], ['s59.mp4', '59 seconds'], ['s60.mp4', '60 seconds'], ['landscape.mp4', 'landscape'], ['rotated.mp4', 'portrait by rotation flag']]) {
    const r = await send(T, { 'main.mp4': n, 'cover.jpg': 'cover.jpg' }, { purpose: 'post', kind: 'story' })
    t(`video ${what}: accepted`, r.status === 200, JSON.stringify(r.body))
  }
  { const r = await send(T, { 'main.mp4': 's60.mp4', 'cover.jpg': 'cover.jpg' }, { purpose: 'talent' }); t('talent page video: accepted, nothing posted', r.status === 200 && r.body.type === 'video' && !r.body.post, JSON.stringify(r.body)) }
  // ── refused: the reason is a code the app turns into Hebrew
  const bad = [
    ['61 seconds', { 'main.mp4': 's61.mp4', 'cover.jpg': 'cover.jpg' }, 'video too long'],
    ['1920 px', { 'main.mp4': 'wide1080.mp4', 'cover.jpg': 'cover.jpg' }, 'video too big'],
    ['60 frames a second', { 'main.mp4': 'fps60.mp4', 'cover.jpg': 'cover.jpg' }, 'bad frame rate'],
    ['MOV named .mp4', { 'main.mp4': 'iphone.mov', 'cover.jpg': 'cover.jpg' }, 'not mp4'],
    ['HEVC / HDR', { 'main.mp4': 'hevc.mp4', 'cover.jpg': 'cover.jpg' }, 'bad codec'],
    ['VP9', { 'main.mp4': 'vp9.mp4', 'cover.jpg': 'cover.jpg' }, 'bad codec'],
    ['MP3 sound', { 'main.mp4': 'mp3audio.mp4', 'cover.jpg': 'cover.jpg' }, 'bad codec'],
    ['cut off (corrupt)', { 'main.mp4': 'corrupt.mp4', 'cover.jpg': 'cover.jpg' }, 'broken video'],
    ['a photo named .mp4', { 'main.mp4': 'fake.mp4', 'cover.jpg': 'cover.jpg' }, 'not mp4'],
    ['video without a cover', { 'main.mp4': 'ok.mp4' }, 'no cover'],
    ['text named .jpg', { 'main.jpg': 'text.jpg' }, 'not an image'],
    ['PNG named .jpg', { 'main.jpg': 'photo-png.jpg' }, 'not an image'],
    ['photo 2400 px', { 'main.jpg': 'big.jpg' }, 'image too big'],
    ['photo over 2 MB', { 'main.jpg': 'heavy.jpg' }, 'file too big'],
    ['broken cover', { 'main.mp4': 'ok.mp4', 'cover.jpg': 'text.jpg' }, 'not an image'],
    ['nothing uploaded', {}, 'no file']
  ]
  for (const [what, files, code] of bad) {
    const r = await send(T, files, { purpose: 'post', kind: 'reel' })
    t(`refused: ${what}`, r.status === 400 && r.body.error === code, JSON.stringify(r.body) + r.upErr)
    if (Object.keys(files).length) t(`refused ${what}: private folder emptied`, await left(T, r.id) === 0)
  }
  { const r = await send(T, { 'main.mp4': 'large.mp4', 'cover.jpg': 'cover.jpg' }, { purpose: 'post', kind: 'reel' })
    t('29 MB video: storage refuses the upload itself', r.upErr.some(e => /main.mp4/.test(e)) && r.body.error === 'no file', JSON.stringify(r)) }
  { const r = await send(T, { 'main.mp4': 'ok.mp4', 'cover.jpg': 'cover.jpg' }, { purpose: 'avatar' }); t('profile picture: photos only', r.body.error === 'photos only') }
  { const r = await send(T, { 'main.jpg': 'photo.jpg' }, { purpose: 'avatar' }); t('profile picture: photo accepted', r.status === 200 && r.body.type === 'image' && !r.body.cover, JSON.stringify(r.body)) }
  { const r = await send(T, { 'main.jpg': 'photo.jpg', 'cover.jpg': 'cover.jpg' }, { purpose: 'catalog' }); t('catalog photo with a small copy: accepted', r.status === 200 && !!r.body.cover) }
  { const n = await sql(`select count(*)::int n from media_posts where talent_id = $1`, [T.id]); t('refused files made no posts', n[0].n === 6, n[0].n) }

  // ── the chat (private bucket)
  const conv = (await sql(`insert into conversations(talent_id, scout_id) values ($1,$2) returning id`, [T.id, S.id]))[0].id
  { const r = await send(S, { 'main.jpg': 'photo.jpg' }, { purpose: 'chat', conv })
    t('chat photo: sent', r.status === 200, JSON.stringify(r.body))
    const m = await sql(`select media_path from messages where conversation_id = $1 and kind = 'image'`, [conv]); t('chat photo: message in the chat', m.length === 1 && m[0].media_path === r.body.path)
    const u = await T.c.storage.from('chat').createSignedUrl(r.body.path, 60); t('chat photo: the other side can open it', !!u.data?.signedUrl)
    const o = await X.c.storage.from('chat').createSignedUrl(r.body.path, 60); t('chat photo: others can\'t', !o.data?.signedUrl) }
  { const r = await send(X, { 'main.jpg': 'photo.jpg' }, { purpose: 'chat', conv }); t('chat photo into someone else\'s chat: refused', r.body.error === 'not allowed', JSON.stringify(r.body))
    const f = await svc.storage.from('chat').list(conv); t('refused chat photo: not left in the chat folder', (f.data || []).length === 1) }
  { const r = await send(S, { 'main.mp4': 'ok.mp4', 'cover.jpg': 'cover.jpg' }, { purpose: 'chat', conv }); t('chat: photos only', r.body.error === 'photos only') }

  // ── the app can't go around the check
  { const r = await T.c.storage.from('media').upload(`${T.id}/x.mp4`, file('ok.mp4'), { contentType: 'video/mp4' }); t('direct upload to media: refused', !!r.error) }
  { const r = await S.c.storage.from('chat').upload(`${conv}/x.jpg`, file('photo.jpg'), { contentType: 'image/jpeg' }); t('direct upload to chat: refused', !!r.error) }
  { const r = await T.c.storage.from('incoming').upload(`${S.id}/${uuid()}/main.jpg`, file('photo.jpg'), { contentType: 'image/jpeg' }); t('upload into someone else\'s folder: refused', !!r.error) }
  { const r = await T.c.storage.from('incoming').upload(`${T.id}/${uuid()}/page.html`, Buffer.from('<b>x</b>'), { contentType: 'text/html' }); t('other names or types: refused', !!r.error) }
  { const r = await T.c.storage.from('incoming').upload(`${T.id}/main.jpg`, file('photo.jpg'), { contentType: 'image/jpeg' }); t('outside an upload folder: refused', !!r.error) }
  { const r = await mk().storage.from('incoming').upload(`${T.id}/${uuid()}/main.jpg`, file('photo.jpg'), { contentType: 'image/jpeg' }); t('guest upload: refused', !!r.error) }
  { const r = await S.c.storage.from('incoming').list(T.id); t('can\'t see someone else\'s private folder', (r.data || []).length === 0) }
  { const r = await T.c.from('media_uploads').select('*'); t('upload log closed to users', !r.data?.length) }
  { const r = await fetch(FN, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: uuid(), purpose: 'talent' }) }); t('check needs sign-in', r.status === 401) }
  { const r = await T.c.from('media_posts').insert({ talent_id: T.id, kind: 'reel', storage_path: `${S.id}/x.mp4` }).select(); t('a post can\'t point at someone else\'s file', !!r.error) }
  { const r = await T.c.rpc('upload_quota_ok', { p_user: S.id }); t('quota function closed', !!r.error) }

  // ── 30 an hour
  const Q = await user('talent')
  await sql(`insert into media_uploads(id, user_id, purpose, status) select gen_random_uuid(), $1, 'talent', 'done' from generate_series(1, 29)`, [Q.id])
  { const a = await send(Q, { 'main.jpg': 'photo.jpg' }, { purpose: 'talent' }); t('upload 30 in an hour: allowed', a.status === 200, JSON.stringify(a.body))
    const b = await send(Q, { 'main.jpg': 'photo.jpg' }, { purpose: 'talent' }); t('upload 31: refused, and the file can\'t even go up', b.status === 429 && b.upErr.length === 1, JSON.stringify(b)) }
  await sql(`update media_uploads set created_at = now() - interval '61 minutes' where user_id = $1`, [Q.id])
  { const c = await send(Q, { 'main.jpg': 'photo.jpg' }, { purpose: 'talent' }); t('an hour later: allowed again', c.status === 200) }

  // ── minors without a parent's approval publish nothing
  const M = await user('talent', new Date(Date.now() - 17 * 365.25 * 864e5).toISOString().slice(0, 10))
  { const r = await send(M, { 'main.mp4': 'ok.mp4', 'cover.jpg': 'cover.jpg' }, { purpose: 'post', kind: 'reel' }); t('minor without approval: reel refused', r.body.error === 'parent approval needed', JSON.stringify(r.body))
    const f = await svc.storage.from('media').list(M.id); t('refused reel: no file left in media', (f.data || []).length === 0) }

  // ── files left behind for a day are removed
  { const id = uuid(); await T.c.storage.from('incoming').upload(`${T.id}/${id}/main.jpg`, file('photo.jpg'), { contentType: 'image/jpeg' })
    await sql(`update storage.objects set created_at = now() - interval '25 hours' where bucket_id = 'incoming' and name like $1`, [`${T.id}/${id}/%`])
    await send(T, { 'main.jpg': 'photo.jpg' }, { purpose: 'talent' })
    t('abandoned upload (over a day): removed', await left(T, id) === 0) }
  // ── deleting the account empties the private folder too
  { const id = uuid(); await Q.c.storage.from('incoming').upload(`${Q.id}/${id}/main.jpg`, file('photo.jpg'), { contentType: 'image/jpeg' })
    await sql(`update auth.users set last_sign_in_at = now() where id = $1`, [Q.id])
    const s = await Q.c.auth.signInWithPassword({ phone: (await svc.auth.admin.getUserById(Q.id)).data.user.phone.replace(/^/, '+'), password: 'abcd1234' })
    const r = await fetch(E.URL + '/functions/v1/account-delete', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + s.data.session?.access_token }, body: '{"action":"self"}' })
    const m = await svc.storage.from('media').list(Q.id)
    const L = await left(Q, id); t('account deletion: private uploads and media removed', r.ok && L === 0 && (m.data || []).length === 0, r.status + ' left=' + L) }

  console.log(out.join('\n')); console.log(`\n${pass} passed, ${fail} failed`)
  await pg.end(); process.exit(fail ? 1 : 0)
})().catch(e => { console.error(e); process.exit(2) })
