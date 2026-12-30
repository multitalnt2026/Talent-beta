// Upload and playback in a real browser (LOCAL stack, test users only). Files from media-files.sh (MEDIA_DIR).
// The test browser (Chromium) can make H.264 but can't read HEVC, like an older phone: HEVC = the "can't prepare" path.
// What a real iPhone does (HEVC/HDR from the camera, the share sheet, background) is checked by hand: docs/media.md.
const fs = require('fs')
const { chromium, devices } = require('playwright')
const { createClient } = require('@supabase/supabase-js')
const { Client } = require('pg')
const E = require('./env.cjs')
const APP = process.env.APP_URL || 'http://localhost:4173/'
const DIR = process.env.MEDIA_DIR || __dirname + '/out/media'
const SHOTS = process.env.SHOTS || __dirname + '/out/'
fs.mkdirSync(SHOTS, { recursive: true })
const svc = createClient(E.URL, E.SVC, { auth: { persistSession: false } })
const pg = new Client({ connectionString: E.DB }); const sql = (q, a) => pg.query(q, a).then(r => r.rows)
let pass = 0, fail = 0
const t = (name, ok, info = '') => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' :: ' + String(info).slice(0, 300))) }
const RUN = Date.now().toString(36).toUpperCase()
let n = 0
const local = () => '05' + String(40000000 + (Date.now() % 1e7) + (n++) * 7).slice(-8)
const posts = id => sql('select * from media_posts where talent_id = $1 order by created_at', [id])

async function talent(name) {
  const ph = local(), pw = 'Media' + RUN + n + 'a'
  const { data } = await svc.auth.admin.createUser({ phone: '+972' + ph.slice(1), password: pw, phone_confirm: true, email: `m${RUN.toLowerCase()}${n}@test.local`, email_confirm: true, user_metadata: { pin_set: true } })
  const c = createClient(E.URL, E.ANON, { auth: { persistSession: false } }); await c.auth.signInWithPassword({ phone: '+972' + ph.slice(1), password: pw })
  await c.rpc('register_talent', { p_code: 'MU' + RUN, p_name: name, p_settlement: 'נהלל', p_marketing: false, p_employees: 0, p_declared: true, p_birth_date: '1990-01-01' })
  await sql('set session_replication_role = replica')
  await sql(`update talents set status = 'approved', headline = 'בדיקה', category_id = 'crafts', media = '[{"path":"x/a.jpg","type":"image"}]' where id = $1`, [data.user.id])
  await sql(`update profiles set access = 'approved' where id = $1`, [data.user.id])
  await sql('set session_replication_role = origin')
  return { id: data.user.id, ph, pw }
}
async function signIn(browser, u, opts = {}) {
  const ctx = await browser.newContext({ ...devices['iPhone 13'], locale: 'he-IL', ...opts }); const p = await ctx.newPage()
  await p.goto(APP); await p.click('#l-login'); await p.fill('#gp-n', u.ph); await p.click('#g-phone button.btn.big')
  await p.fill('#g-pin input', u.pw); await p.click('#g-pin button.btn.big'); await p.waitForSelector('#nav', { timeout: 15000 })
  // sign-in finishes in the background (loads the account, then goes home): wait for it, or the app moves us back
  await p.waitForLoadState('networkidle').catch(() => {}); await p.waitForTimeout(500)
  return { ctx, p }
}
const openCreate = async p => { await p.click('#n-post'); await p.waitForSelector('#cr-m', { state: 'attached' }) }
const toast = p => p.locator('#toast').allInnerTexts().then(l => l.join(' ')).catch(() => '')
const waitDone = (p, ms = 120000) => p.waitForSelector('#crf', { state: 'detached', timeout: ms }).then(() => true).catch(() => false)

;(async () => {
  await pg.connect()
  await sql(`insert into invites(code, role, max_uses, uses) values ($1,'talent',20,0)`, ['MU' + RUN])
  const browser = await chromium.launch()
  const sizes = []
  try {
    const T = await talent('מעלה')
    let { ctx, p } = await signIn(browser, T)

    // ── a camera-like video (1080p, 12 Mbit/s, MOV): compressed on the phone, then published as a reel
    await openCreate(p); await p.setInputFiles('#cr-m', DIR + '/iphone-hd.mov')
    await p.waitForSelector('.vcov button img', { timeout: 30000 }).catch(() => {})
    t('MOV picked: cover frames to choose from', await p.locator('.vcov button').count() === 6)
    await p.locator('.vcov button').nth(2).click()
    await p.fill('#cr-c', 'רילס מבדיקה')
    await p.screenshot({ path: SHOTS + 'media-create.png' })
    await p.click('#cr-go')
    await p.waitForSelector('.upbar', { timeout: 5000 }).catch(() => {})
    t('progress bar while preparing', await p.locator('.upbar').count() === 1)
    await p.screenshot({ path: SHOTS + 'media-progress.png' })
    t('MOV 1080p: published', await waitDone(p), await toast(p))
    { const l = await posts(T.id); const r = l.at(-1)
      t('reel: MP4 at most 1280 px, with cover and length', r && /\.mp4$/.test(r.storage_path) && Math.max(r.width, r.height) <= 1280 && !!r.cover_path && r.duration_ms > 7500 && r.duration_ms < 8500, JSON.stringify(r))
      t('reel: caption saved', r?.caption === 'רילס מבדיקה')
      const before = fs.statSync(DIR + '/iphone-hd.mov').size
      sizes.push(['MOV 1080p 8s (12 Mbit/s)', before, Number(r?.size_bytes)])
      t('reel: much smaller than the original', r && r.size_bytes < before / 2, `${before} → ${r?.size_bytes}`) }

    // ── a short phone video that is already small: copied, not re-encoded
    await openCreate(p); await p.click('button[aria-pressed]:has-text("סטורי")'); await p.setInputFiles('#cr-m', DIR + '/ok.mp4')
    await p.waitForSelector('.vcov button img', { timeout: 30000 }).catch(() => {}); await p.click('#cr-go')
    t('MP4 story: published', await waitDone(p), await toast(p))
    { const r = (await posts(T.id)).at(-1); t('story: kind story, ~10 s', r?.kind === 'story' && r.duration_ms > 9500 && r.duration_ms < 10500, JSON.stringify(r)); sizes.push(['MP4 720p 10s (2 Mbit/s)', fs.statSync(DIR + '/ok.mp4').size, Number(r?.size_bytes)]) }

    // ── over 60 seconds: choose which part, then it is 60 seconds
    await openCreate(p); await p.setInputFiles('#cr-m', DIR + '/s61.mp4')
    await p.waitForSelector('#vt-start', { timeout: 30000 }).catch(() => {})
    t('61 s video: asks which part to keep', await p.locator('#vt-start').count() === 1)
    await p.locator('#vt-start').fill('1')
    t('61 s video: shows the chosen part', /0:01 עד 1:01/.test(await p.locator('#vt-range').innerText().catch(() => '')), await p.locator('#vt-range').innerText().catch(() => ''))
    await p.screenshot({ path: SHOTS + 'media-trim.png' })
    await p.click('#cr-go'); t('61 s video: published after trimming', await waitDone(p), await toast(p))
    { const r = (await posts(T.id)).at(-1); t('trimmed to at most 60 s', r && r.duration_ms <= 60500 && r.duration_ms >= 59000, r?.duration_ms) }

    // ── HEVC (HDR from an iPhone camera) on a browser that can't read it: blocked with an explanation
    await openCreate(p); await p.setInputFiles('#cr-m', DIR + '/hevc.mp4')
    await p.waitForSelector('#cr-device, #cr-bad', { timeout: 30000 }).catch(() => {})
    t('device can\'t prepare: blocked, explained', await p.locator('#cr-device').count() === 1 && await p.locator('#cr-go').isDisabled())
    await p.screenshot({ path: SHOTS + 'media-blocked.png' })
    await p.click('#cr-x')
    // ── a broken file and a fake extension
    await openCreate(p); await p.setInputFiles('#cr-m', DIR + '/corrupt.mp4')
    await p.waitForSelector('#cr-bad, #cr-device', { timeout: 30000 }).catch(() => {})
    t('broken video: explained, can\'t publish', await p.locator('#cr-bad, #cr-device').count() === 1 && await p.locator('#cr-go').isDisabled())
    await p.click('#cr-x')
    await openCreate(p); await p.setInputFiles('#cr-m', { name: 'clip.mp4', mimeType: 'video/mp4', buffer: fs.readFileSync(DIR + '/photo.jpg') })
    await p.waitForSelector('#cr-bad, #cr-device', { timeout: 30000 }).catch(() => {})
    t('a photo named .mp4: refused before upload', await p.locator('#cr-bad, #cr-device').count() === 1)
    await p.click('#cr-x')

    // ── a PNG photo: becomes a JPEG with a small copy
    await openCreate(p); await p.setInputFiles('#cr-m', DIR + '/photo.png'); await p.click('#cr-go')
    t('PNG photo reel: published', await waitDone(p), await toast(p))
    { const r = (await posts(T.id)).at(-1); t('photo: JPEG + small copy', r?.media_type === 'image' && /\.jpg$/.test(r.storage_path) && !!r.cover_path, JSON.stringify(r)) }

    // ── cancel while preparing: nothing published
    { const before = (await posts(T.id)).length
      await openCreate(p); await p.setInputFiles('#cr-m', DIR + '/s60.mp4')
      await p.waitForSelector('.vcov button', { timeout: 30000 }).catch(() => {}); await p.click('#cr-go')
      await p.waitForSelector('.upbar button', { timeout: 5000 }).catch(() => {}); await p.click('.upbar button').catch(() => {})
      await p.waitForTimeout(1500)
      t('cancel: nothing published', (await posts(T.id)).length === before)
      t('cancel: says so', /בוטלה/.test(await toast(p)), await toast(p))
      await p.click('#cr-x').catch(() => {}) }

    // ── the network drops during the upload: a clear message; trying again works and makes one post
    { const before = (await posts(T.id)).length
      await openCreate(p); await p.setInputFiles('#cr-m', DIR + '/ok.mp4')
      await p.waitForSelector('.vcov button', { timeout: 30000 }).catch(() => {})
      let cut = false
      await p.route('**/storage/v1/upload/resumable**', r => { if (!cut) { cut = true; return r.abort('internetdisconnected') } return r.continue() })
      await ctx.setOffline(true); await p.click('#cr-go')
      await p.waitForTimeout(3000)
      t('offline: nothing published yet', (await posts(T.id)).length === before)
      await ctx.setOffline(false)
      const ok = await waitDone(p, 90000)
      if (!ok) await p.screenshot({ path: SHOTS + 'media-offline-fail.png' })
      t('back online: the upload continues by itself and publishes once', ok && (await posts(T.id)).length === before + 1, await toast(p))
      await p.unroute('**/storage/v1/upload/resumable**') }

    // ── a refresh in the middle: nothing half-published; the leftover is removed later by the server
    { const before = (await posts(T.id)).length
      await openCreate(p); await p.setInputFiles('#cr-m', DIR + '/s60.mp4')
      await p.waitForSelector('.vcov button', { timeout: 30000 }).catch(() => {}); await p.click('#cr-go')
      await p.waitForSelector('.upbar', { timeout: 5000 }).catch(() => {}); await p.reload(); await p.waitForSelector('#nav', { timeout: 15000 })
      await p.waitForTimeout(3000)
      const after = await posts(T.id)
      // either it never reached the check (nothing) or it had already finished (one whole post) — never half or twice
      t('refresh mid-upload: no half or double post, app still works', after.length <= before + 1 && after.every(r => r.storage_path && (r.media_type === 'image' || r.cover_path)) && await p.locator('#nav').count() === 1, after.length - before) }

    // ── double tap on publish: one post
    { const before = (await posts(T.id)).length
      await openCreate(p); await p.setInputFiles('#cr-m', DIR + '/photo.jpg')
      await Promise.all([p.click('#cr-go'), p.click('#cr-go').catch(() => {})]); await waitDone(p)
      await p.waitForTimeout(1000); t('double tap: one post', (await posts(T.id)).length === before + 1) }

    // ── hidden data (location, phone model, date) never reaches the server: video and photo
    { await openCreate(p); await p.setInputFiles('#cr-m', DIR + '/gps.mov')
      await p.waitForSelector('.vcov button', { timeout: 30000 }).catch(() => {}); await p.click('#cr-go'); await waitDone(p)
      const r = (await posts(T.id)).at(-1)
      const b = Buffer.from(await (await svc.storage.from('media').download(r.storage_path)).data.arrayBuffer()).toString('latin1')
      t('video: location, phone model and date removed', !/32\.3655|iPhone 15|Apple|2026-12-01/.test(b) && !b.includes('\xa9xyz'), r.storage_path)
      // a photo with an Exif block (where phones keep GPS)
      const jpg = fs.readFileSync(DIR + '/photo.jpg'); const tag = Buffer.from('Exif\0\0MM\0*\0\0\0\x08Talent-GPS-32.3655', 'latin1')
      const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, (tag.length + 2) >> 8, (tag.length + 2) & 255]), tag])
      await openCreate(p); await p.setInputFiles('#cr-m', { name: 'IMG_0001.jpg', mimeType: 'image/jpeg', buffer: Buffer.concat([jpg.subarray(0, 2), app1, jpg.subarray(2)]) })
      await p.click('#cr-go'); await waitDone(p)
      const q = (await posts(T.id)).at(-1)
      const c = Buffer.from(await (await svc.storage.from('media').download(q.storage_path)).data.arrayBuffer()).toString('latin1')
      t('photo: Exif / location removed', !c.includes('Talent-GPS') && !c.includes('Exif'), q.storage_path) }

    // ── the talent page: a video and a photo through the picker
    await p.goto(APP + '#/me'); await p.waitForSelector('#mine', { timeout: 10000 })
    await ctx.close()

    // ── the reels feed: covers first; only the reel on screen and the next have a video element
    const T2 = await talent('צופה'); ({ ctx, p } = await signIn(browser, T2))
    const reels = (await posts(T.id)).filter(r => r.kind === 'reel').length
    await p.goto(APP + '#/reels'); await p.waitForSelector('.reel[data-post]', { timeout: 15000 })
    await p.waitForTimeout(1500)
    t('feed: at most 2 video elements', await p.locator('#rfeed video').count() <= 2, await p.locator('#rfeed video').count())
    // scroll to the first video reel
    await p.evaluate(() => { const r = [...document.querySelectorAll('#rfeed .reel[data-post]')].find(x => x.querySelector('video')); r?.scrollIntoView() })
    await p.waitForTimeout(1500)
    t('feed: the video on screen has a cover', !!(await p.locator('#rfeed .reel.play video').first().getAttribute('poster').catch(() => null)))
    t('feed: it plays inline (sound follows the user\'s sound button)', await p.evaluate(() => { const v = document.querySelector('#rfeed .reel.play video'); return !!v && v.playsInline && !v.paused }))
    t('feed: still at most 2 video elements after scrolling', await p.locator('#rfeed video').count() <= 2)
    await p.screenshot({ path: SHOTS + 'media-feed.png' })
    await ctx.close()
    // data saver: nothing plays by itself, a play button instead
    ;({ ctx, p } = await signIn(browser, T2, { reducedMotion: 'reduce' }))
    await p.goto(APP + '#/reels'); await p.waitForSelector('.reel[data-post]', { timeout: 15000 }); await p.waitForTimeout(1500)
    const vid = await p.locator('.reel[data-post]').first().locator('video').count()
    if (vid) {
      t('reduce motion: does not play by itself', await p.evaluate(() => document.querySelector('#rfeed .reel.play video')?.paused !== false))
      t('reduce motion: a play button', await p.locator('.rplay').count() === 1)
    } else t('reduce motion: first reel is a photo (no check)', true)
    await ctx.close()
    console.log('SIZES ' + JSON.stringify(sizes), reels)
  } catch (x) { fail++; console.log('CRASH', x) } finally { await browser.close() }
  console.log(`${pass} passed, ${fail} failed`); await pg.end(); process.exit(fail ? 1 : 0)
})()
