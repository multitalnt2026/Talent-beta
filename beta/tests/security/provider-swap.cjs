// Provider-ready (item 11): the file provider can change without touching the screens.
// The app is built with VITE_MEDIA_BASE_URL pointing at another file host (here a small stand-in on :4190
// that serves the same files), and the screens must show every photo from there.
// The server side of the same swap: the functions' tests pass with FILE_PROVIDER=s3 (docs/provider-migration.md).
//   needs: the local stack, and the app built with VITE_MEDIA_BASE_URL=http://127.0.0.1:4190 served on SWAP_APP_URL
const http = require('http')
const { chromium, devices } = require('playwright')
const { createClient } = require('@supabase/supabase-js')
const { Client } = require('pg')
const E = require('./env.cjs')
const APP = process.env.SWAP_APP_URL || 'http://localhost:4177/'
let pass = 0, fail = 0
const t = (name, ok, info = '') => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok || !info ? '' : ' :: ' + info)) }
const img = require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'supabase', 'staging', 'img', 'crafts.jpg'))

;(async () => {
  // the other file host: counts what it serves, fetches the bytes from wherever the files are today
  const served = []
  const host = http.createServer(async (req, res) => {
    served.push(req.url)
    const r = await fetch(`${E.URL}/storage/v1/object/public/media${req.url}`)
    res.writeHead(r.status, { 'content-type': r.headers.get('content-type') || 'application/octet-stream', 'access-control-allow-origin': '*' })
    res.end(Buffer.from(await r.arrayBuffer()))
  }).listen(4190, '127.0.0.1')

  const svc = createClient(E.URL, E.SVC, { auth: { persistSession: false } })
  const db = new Client({ connectionString: E.DB }); await db.connect()
  const run = Date.now().toString(36).toUpperCase()
  await db.query(`insert into invites(code, role, max_uses, uses) values ($1,'talent',1,0)`, ['SW' + run])
  const c = createClient(E.URL, E.ANON, { auth: { persistSession: false } })
  const phone = '9725' + String(Math.floor(1e7 + Math.random() * 8e7))
  const { data: su } = await c.auth.signUp({ phone: '+' + phone, password: 'abcd1234', options: { data: { pin_set: true } } })
  const id = su.user.id
  await c.rpc('register_talent', { p_code: 'SW' + run, p_name: 'בדיקת ספק', p_settlement: 'חיפה', p_marketing: false, p_employees: 0, p_declared: true, p_birth_date: '1990-01-01' })
  for (const f of ['av.jpg', 'item.jpg', 'cover.jpg']) await svc.storage.from('media').upload(`${id}/${f}`, img, { contentType: 'image/jpeg', upsert: true })
  await db.query('set session_replication_role = replica')
  await db.query(`update talents set status='approved', category_id='crafts', headline='בדיקה', media=$2 where id=$1`, [id, JSON.stringify([{ path: `${id}/cover.jpg`, type: 'image' }])])
  await db.query(`update profiles set access='approved', avatar_url=$2 where id=$1`, [id, `${id}/av.jpg`])
  await db.query('set session_replication_role = origin')
  await c.from('catalog_items').insert({ talent_id: id, title: 'פריט', price_nis: 100, photos: [`${id}/item.jpg`] })
  const sess = (await c.auth.getSession()).data.session

  const b = await chromium.launch()
  const ctx = await b.newContext({ ...devices['iPhone 13'], locale: 'he-IL' })
  await ctx.addInitScript(([k, v]) => localStorage.setItem(k, v), ['sb-127-auth-token', JSON.stringify(sess)])
  const p = await ctx.newPage()
  await p.goto(APP + '#/me'); await p.waitForSelector('#my-cat', { timeout: 20000 }).catch(() => {})
  await p.locator('#my-cat').scrollIntoViewIfNeeded().catch(() => {}); await p.waitForTimeout(2000)
  const imgs = await p.$$eval('img', l => l.map(i => ({ src: i.currentSrc || i.src, ok: i.complete && i.naturalWidth > 0 })))
  const ours = imgs.filter(i => /\/(av|item|cover)\.jpg/.test(i.src))
  t('the screens show the photos', ours.length >= 2, JSON.stringify(imgs.slice(0, 5)))
  t('every photo comes from the new file host', ours.length > 0 && ours.every(i => i.src.startsWith('http://127.0.0.1:4190/')), JSON.stringify(ours))
  t('the photos load from there', ours.length > 0 && ours.every(i => i.ok), JSON.stringify(ours))
  t('the new host served the files', served.some(u => u.endsWith('/av.jpg')) && served.some(u => u.endsWith('/item.jpg')), served.join(' '))
  t('the database keeps paths, not addresses', !/^https?:/.test((await db.query('select avatar_url from profiles where id=$1', [id])).rows[0].avatar_url))
  await b.close(); host.close()
  await svc.auth.admin.deleteUser(id).catch(() => {}); await db.end()
  console.log(`\n${pass} passed, ${fail} failed`)
  process.exit(fail ? 1 : 0)
})().catch(e => { console.error(e); process.exit(1) })
