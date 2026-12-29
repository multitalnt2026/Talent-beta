// End-to-end UI tests against the LOCAL Supabase stack (test users only). Never points at production.
const { chromium, devices } = require('playwright')
const { createClient } = require('@supabase/supabase-js')
const { Client } = require('pg')
const E = require('./env.cjs')
const APP = process.env.APP_URL || 'http://localhost:4173/'
const SHOTS = process.env.SHOTS || __dirname + '/out/'
require('fs').mkdirSync(SHOTS, { recursive: true })
const svc = createClient(E.URL, E.SVC, { auth: { persistSession: false } })
const sleep = ms => new Promise(r => setTimeout(r, ms))
let pass = 0, fail = 0
const t = (name, ok, info = '') => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' :: ' + String(info).slice(0, 300))) }
async function mailCode(to) {
  for (let i = 0; i < 30; i++) {
    const r = await fetch(E.MAIL + '/api/v1/search?query=' + encodeURIComponent('to:' + to)).then(r => r.json())
    const m = r.messages?.[0]
    if (m) { const full = await fetch(E.MAIL + '/api/v1/message/' + m.ID).then(r => r.json()); await fetch(E.MAIL + '/api/v1/messages', { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ IDs: [m.ID] }) }); return (full.Text || full.HTML).match(/\b(\d{6})\b/)?.[1] }
    await sleep(300)
  }
  return null
}
const run = Date.now() % 1e6
const phoneOf = n => '05' + String(2e7 + run * 10 + n).slice(-8) // local form 05XXXXXXXX
const e164 = p => '972' + p.slice(1)
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGPgrm/DihiGlgQAc45EASyrvBQAAAAASUVORK5CYII=', 'base64')

async function otp(page, code) { const first = page.locator('.otp input').first(); await first.click(); await page.keyboard.type(code) }
const hasErr = async page => (await page.locator('.err').allInnerTexts()).join(' ').trim()
async function noOverflow(page, name) {
  const w = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth])
  t(`${name}: no sideways scroll (${w[0]} ≤ ${w[1]})`, w[0] <= w[1] + 1, w)
}

async function signUpBase(page, phone, pw, email, kind, shot) {
  await page.goto(APP); await page.waitForSelector('#l-' + kind)
  await page.click('#l-' + kind)
  await page.fill('#gp-n', phone); await page.click('#g-phone button.btn.big')
  await page.waitForSelector('#g-pin'); await page.fill('#g-pin input', pw); await page.click('#g-pin button.btn.big')
  await page.waitForSelector('#g-pin2'); await page.fill('#g-pin2 input', pw); await page.click('#g-pin2 button.btn.big')
  await page.waitForSelector('#g-email', { timeout: 10000 })
  if (shot) await page.screenshot({ path: SHOTS + shot + '-email.png' })
  await page.fill('#gem-n', email); await page.click('#g-email button.btn.big')
  await page.waitForSelector('#g-ecode'); const code = await mailCode(email)
  if (shot) await page.screenshot({ path: SHOTS + shot + '-ecode.png' })
  await otp(page, code)
}

;(async () => {
  const db = new Client({ connectionString: E.DB }); await db.connect()
  const browser = await chromium.launch()
  const sizes = { phone: devices['iPhone 13'], ipad: devices['iPad (gen 7)'], desktop: { viewport: { width: 1440, height: 900 } } }

  // ── 1. scout sign-up, a weak password, then resume after a reload, at all three sizes
  for (const [size, dev] of Object.entries(sizes)) {
    const ctx = await browser.newContext({ ...dev, locale: 'he-IL' }); const page = await ctx.newPage()
    const errors = []; page.on('pageerror', e => errors.push(e.message))
    const ph = phoneOf({ phone: 1, ipad: 2, desktop: 3 }[size]); const em = `sc${run}${size}@test.local`
    await page.goto(APP); await page.waitForSelector('#l-scout'); await noOverflow(page, `${size} landing`)
    await page.screenshot({ path: SHOTS + size + '-land.png' })
    await page.click('#l-scout'); await page.fill('#gp-n', '12345'); await page.click('#g-phone button.btn.big')
    t(`${size}: invalid phone refused`, /מספר נייד/.test(await hasErr(page)))
    await page.fill('#gp-n', ph); await page.click('#g-phone button.btn.big')
    await page.waitForSelector('#g-pin'); await page.fill('#g-pin input', 'abcdefgh')
    t(`${size}: password without a digit can't continue`, await page.locator('#g-pin button.btn.big').isDisabled())
    await page.fill('#g-pin input', 'ab' + ph.slice(-7) + 'x')
    await page.click('#g-pin button.btn.big'); t(`${size}: password with the phone refused`, /טלפון/.test(await hasErr(page)), await hasErr(page))
    await page.fill('#g-pin input', 'Good' + size + '9'); await page.click('#g-pin button.btn.big')
    await page.fill('#g-pin2 input', 'other123'); await page.click('#g-pin2 button.btn.big')
    t(`${size}: mismatched confirm refused`, /לא זהות/.test(await hasErr(page)))
    await page.fill('#g-pin2 input', 'Good' + size + '9')
    await Promise.all([page.click('#g-pin2 button.btn.big'), page.click('#g-pin2 button.btn.big').catch(() => {})]) // double click
    await page.waitForSelector('#g-email', { timeout: 10000 }); await noOverflow(page, `${size} email step`)
    await page.screenshot({ path: SHOTS + size + '-email.png' })
    // interrupted: reload in the middle → continues at the e-mail step, not the phone
    await page.reload(); await page.waitForSelector('#g-email, #g-land, #l-scout', { timeout: 10000 })
    t(`${size}: interrupted sign-up resumes at the e-mail step`, await page.locator('#g-email').count() === 1)
    await page.fill('#gem-n', 'not-an-email'); await page.click('#g-email button.btn.big')
    t(`${size}: bad e-mail refused`, /מייל/.test(await hasErr(page)))
    await page.fill('#gem-n', em); await page.click('#g-email button.btn.big')
    await page.waitForSelector('#g-ecode'); const code = await mailCode(em)
    await otp(page, String((+code + 1) % 1e6).padStart(6, '0'))
    await page.waitForTimeout(800); t(`${size}: wrong e-mail code refused`, /הקוד לא נכון|פג תוקפו/.test(await hasErr(page)), await hasErr(page))
    await otp(page, code)
    await page.waitForSelector('#g-terms', { timeout: 10000 }); t(`${size}: e-mail confirmed → terms`, true)
    { const l = page.locator('#g-terms .terms a[href="https://www.cloudflare.com/turnstile-privacy-policy/"]')
      await l.scrollIntoViewIfNeeded()
      t(`${size}: terms link to the Turnstile privacy addendum`, await l.isVisible() && await l.getAttribute('target') === '_blank' && /noopener/.test(await l.getAttribute('rel')))
      for (const scheme of ['light', 'dark']) {
        await page.emulateMedia({ colorScheme: scheme }); await page.waitForTimeout(150)
        const c = await l.evaluate(e => [getComputedStyle(e).color, getComputedStyle(e.closest('.terms')).backgroundColor])
        t(`${size} ${scheme}: terms link uses the brand colour on the card`, c[0] !== c[1], c)
        await page.screenshot({ path: SHOTS + size + '-terms-' + scheme + '.png' })
      }
      await page.emulateMedia({ colorScheme: 'light' }) }
    await page.click('#g-terms label.check >> nth=0'); await page.click('#g-terms label.check >> nth=1'); await page.click('#g-terms button.btn.big')
    await page.waitForSelector('#g-sprof'); await noOverflow(page, `${size} scout profile`)
    await page.fill('#g-sprof input[autocomplete=given-name]', 'נועה')
    await page.fill('#g-sprof input[type=date]', '2000-01-01')
    await page.fill('#g-sprof input[list=places]', 'נהלל')
    for (const b of (await page.locator('#g-sprof .ints .chip').all()).slice(0, 3)) await b.click()
    await page.click('#g-sprof button.btn.big')
    await page.waitForFunction(() => !document.querySelector('#g-sprof'), null, { timeout: 15000 })
    await page.screenshot({ path: SHOTS + size + '-after-signup.png' })
    const { rows } = await db.query("select p.role, p.access from profiles p join auth.users u on u.id = p.id where u.phone = $1", [e164(ph)])
    t(`${size}: scout created, waiting for approval`, rows[0]?.role === 'scout' && rows[0]?.access === 'pending', JSON.stringify(rows))
    const u = await db.query('select email_confirmed_at is not null ok from auth.users where phone = $1', [e164(ph)])
    t(`${size}: recovery e-mail confirmed`, u.rows[0]?.ok === true)
    t(`${size}: no page errors`, errors.length === 0, errors.join(' | '))
    await ctx.close()
  }

  // ── 2. duplicate phone: generic message
  { const ctx = await browser.newContext({ ...sizes.phone, locale: 'he-IL' }); const page = await ctx.newPage()
    await page.goto(APP); await page.click('#l-scout'); await page.fill('#gp-n', phoneOf(1)); await page.click('#g-phone button.btn.big')
    await page.fill('#g-pin input', 'Another77'); await page.click('#g-pin button.btn.big'); await page.fill('#g-pin2 input', 'Another77'); await page.click('#g-pin2 button.btn.big')
    await page.waitForTimeout(1500); const m = await hasErr(page)
    t('duplicate phone: message does not say "registered"', m && !/כבר רשום/.test(m) && /לא הצלחנו ליצור חשבון/.test(m), m)
    await ctx.close() }

  // ── 3. talent: phone → password → e-mail → invite code (wrong, then right) → employees → terms → profile
  const tPhone = phoneOf(4), tPw = 'Talent' + run, tMail = `ta${run}@test.local`
  const code = 'TL-' + (run.toString(16).toUpperCase() + 'ABCDEF').slice(0, 6)
  await db.query("insert into invites(code, role, expires_at) values ($1, 'talent', now() + interval '7 days') on conflict do nothing", [code])
  { const ctx = await browser.newContext({ ...sizes.phone, locale: 'he-IL' }); const page = await ctx.newPage()
    const errors = []; page.on('pageerror', e => errors.push(e.message))
    await signUpBase(page, tPhone, tPw, tMail, 'talent', 'talent')
    await page.waitForSelector('#g-code', { timeout: 10000 }); t('talent: invite code comes after phone, password and e-mail', true)
    await page.fill('#g-code input', 'TL-000000'); await page.click('#g-code button.btn.big'); await page.waitForTimeout(800)
    t('talent: wrong invite refused', /לא תקף/.test(await hasErr(page)), await hasErr(page))
    await page.fill('#g-code input', code.toLowerCase().replace('-', ' ')); await page.click('#g-code button.btn.big')
    await page.waitForSelector('#g-emp', { timeout: 10000 }); t('talent: right code (typed loosely) accepted', true)
    await page.click('#g-emp .opt >> nth=0')
    await page.waitForSelector('#g-terms'); for (const i of [0, 1, 2]) await page.click(`#g-terms label.check >> nth=${i}`)
    await page.click('#g-terms button.btn.big'); await page.waitForSelector('#g-tprof')
    await page.setInputFiles('#g-tprof input[type=file]', { name: 'bad.png', mimeType: 'image/png', buffer: Buffer.from('not an image') }); await page.waitForTimeout(500)
    t('talent: a photo that cannot be processed is refused with a message', /לעבד את התמונה/.test(await hasErr(page)), await hasErr(page))
    await page.setInputFiles('#g-tprof input[type=file]', { name: 'me.png', mimeType: 'image/png', buffer: PNG }); await page.waitForTimeout(500)
    await page.fill('#g-tprof input[autocomplete=name]', 'דנה כהן'); await page.fill('#g-tprof input[type=date]', '1990-05-05')
    await page.fill('#g-tprof input[list=places]', 'נהלל'); await page.fill('#g-tprof input[maxlength="120"]', 'מורה לגיטרה כבר עשר שנים')
    await page.click('#g-tprof button.btn.big'); await page.waitForFunction(() => !document.querySelector('#g-tprof'), null, { timeout: 15000 })
    const { rows } = await db.query("select p.role, t.status, p.avatar_url is not null av from profiles p join talents t on t.id = p.id join auth.users u on u.id = p.id where u.phone = $1", [e164(tPhone)])
    t('talent: created, pending approval, photo uploaded', rows[0]?.role === 'talent' && rows[0]?.status === 'pending' && rows[0]?.av, JSON.stringify(rows))
    // the uploaded photo is a re-encoded JPEG (no hidden data)
    const o = await db.query("select metadata->>'mimetype' mt from storage.objects o join auth.users u on o.name like u.id::text || '/%' where u.phone = $1", [e164(tPhone)])
    t('talent: photo stored as re-encoded JPEG', o.rows.length > 0 && o.rows.every(r => r.mt === 'image/jpeg'), JSON.stringify(o.rows))
    t('talent: no page errors', errors.length === 0, errors.join(' | '))
    await ctx.close() }

  // ── 4. invite limit: after 5 wrong codes the screen shows a wait time
  { const ctx = await browser.newContext({ ...sizes.phone, locale: 'he-IL' }); const page = await ctx.newPage()
    await signUpBase(page, phoneOf(5), 'Limit' + run + 'a', `li${run}@test.local`, 'talent')
    await page.waitForSelector('#g-code', { timeout: 10000 })
    for (let i = 0; i < 6; i++) { await page.fill('#g-code input', 'TL-00000' + i); await page.click('#g-code button.btn.big'); await page.waitForTimeout(500) }
    t('invite: wait time shown after too many wrong codes', /יותר מדי קודים שגויים.*בעוד/.test(await hasErr(page)), await hasErr(page))
    await ctx.close() }

  // the beta team approves the scouts of step 1 (as in the admin site), so they reach their profile screen
  await db.query('begin'); await db.query("set local talent.signup = '1'")
  await db.query("update profiles set access = 'approved' where id in (select id from auth.users where phone = any($1))", [[e164(phoneOf(1)), e164(phoneOf(2)), e164(phoneOf(3))]]); await db.query('commit')
  // ── 5. sign in: wrong password, then sign out of this device leaves nothing behind
  { const ctx = await browser.newContext({ ...sizes.ipad, locale: 'he-IL' }); const page = await ctx.newPage()
    await page.goto(APP); await page.click('#l-login'); await page.fill('#gp-n', phoneOf(2)); await page.click('#g-phone button.btn.big')
    await page.fill('#g-pin input', 'Wrong' + run); await page.click('#g-pin button.btn.big'); await page.waitForTimeout(1000)
    const m = await hasErr(page); t('login: wrong password → generic message', /לא נכונים/.test(m) && !/לא רשום/.test(m), m)
    await page.fill('#g-pin input', 'Goodipad9'); await page.click('#g-pin button.btn.big')
    await page.waitForFunction(() => !document.querySelector('#g-pin'), null, { timeout: 15000 })
    await page.waitForTimeout(2000); await page.evaluate(() => { location.hash = '#/me' }); await page.waitForTimeout(2500)
    if (!await page.locator('.set button.danger').count()) { await page.screenshot({ path: SHOTS + 'dbg-me.png' }); console.log('sections:', await page.evaluate(() => [...document.querySelectorAll('section,[role=dialog]')].map(s => s.id || s.className).join(','))) }
    await page.locator('.set button.danger').first().click(); await page.waitForSelector('#so-t')
    await page.screenshot({ path: SHOTS + 'ipad-signout.png' })
    await page.click('text=התנתקות מהמכשיר הזה'); await page.waitForTimeout(1500)
    const left = await page.evaluate(() => [Object.keys(localStorage).filter(k => k !== 'talent-theme'), Object.keys(sessionStorage)])
    t('sign out: no private keys left in this browser', left[0].length === 0 && left[1].length === 0, JSON.stringify(left))
    t('sign out: back at the start screen', await page.locator('#l-login').count() === 1)
    await ctx.close() }

  // ── 6. sign out of all devices: a second browser is signed out too
  { const a = await browser.newContext(sizes.desktop), b = await browser.newContext(sizes.desktop)
    const login = async page => { await page.goto(APP); await page.click('#l-login'); await page.fill('#gp-n', phoneOf(3)); await page.click('#g-phone button.btn.big'); await page.fill('#g-pin input', 'Gooddesktop9'); await page.click('#g-pin button.btn.big'); await page.waitForFunction(() => !document.querySelector('#g-pin'), null, { timeout: 15000 }) }
    const pa = await a.newPage(), pb = await b.newPage(); await login(pa); await login(pb)
    const tokB = await pb.evaluate(() => { const k = Object.keys(localStorage).find(k => k.endsWith('-auth-token')); return JSON.parse(localStorage.getItem(k)).refresh_token })
    await pa.waitForTimeout(2000); await pa.evaluate(() => { location.hash = '#/me' }); await pa.waitForTimeout(1200); await pa.locator('.set button.danger').first().click(); await pa.click('text=התנתקות מכל המכשירים'); await pa.waitForTimeout(1500)
    const c = createClient(E.URL, E.ANON, { auth: { persistSession: false } })
    const r = await c.auth.refreshSession({ refresh_token: tokB })
    t('sign out everywhere: the other browser can no longer renew its session', !!r.error, 'refresh still worked')
    await a.close(); await b.close() }

  // ── 7. forgot password by e-mail → code → new password; then the old password fails
  { const ctx = await browser.newContext({ ...sizes.phone, locale: 'he-IL' }); const page = await ctx.newPage()
    await page.goto(APP); await page.click('#l-login'); await page.fill('#gp-n', tPhone); await page.click('#g-phone button.btn.big')
    await page.click('#g-forgot'); await page.waitForSelector('#g-remail'); await page.screenshot({ path: SHOTS + 'phone-forgot.png' })
    await page.fill('#grm-n', tMail); await page.click('#g-remail button.btn.big'); await page.waitForSelector('#g-rcode')
    const rc = await mailCode(tMail); await otp(page, rc)
    await page.waitForSelector('#g-pin', { timeout: 15000 }); t('recovery: code → choose a new password', /סיסמה חדשה/.test(await page.locator('#g-pin').innerText()))
    const np = 'Fresh' + run + 'z'; await page.fill('#g-pin input', np); await page.click('#g-pin button.btn.big')
    await page.fill('#g-pin2 input', np); await page.click('#g-pin2 button.btn.big')
    await page.waitForFunction(() => !document.querySelector('#g-pin2'), null, { timeout: 15000 })
    const c = createClient(E.URL, E.ANON, { auth: { persistSession: false } })
    t('recovery: old password refused', !!(await c.auth.signInWithPassword({ phone: '+' + e164(tPhone), password: tPw })).error)
    t('recovery: new password works', !(await c.auth.signInWithPassword({ phone: '+' + e164(tPhone), password: np })).error)
    // an unknown e-mail gets the same screen
    await page.evaluate(() => localStorage.clear()); await ctx.clearCookies()
    const p2 = await (await browser.newContext(sizes.phone)).newPage()
    await p2.goto(APP); await p2.click('#l-login'); await p2.fill('#gp-n', '0529999999'); await p2.click('#g-phone button.btn.big'); await p2.click('#g-forgot')
    await p2.fill('#grm-n', `nobody${run}@test.local`); await p2.click('#g-remail button.btn.big')
    t('recovery: unknown e-mail → the same "if it is registered" screen', await p2.waitForSelector('#g-rcode', { timeout: 8000 }).then(() => true).catch(() => false))
    await ctx.close() }

  // ── 8. an old 6-digit code signs in once, then a new password is required
  { const old = phoneOf(6)
    const { data } = await svc.auth.admin.createUser({ phone: '+' + e164(old), password: 'Temp' + run + 'q', phone_confirm: true, email: `old${run}@test.local`, email_confirm: true, user_metadata: { pin_set: true } })
    await db.query('begin'); await db.query("set local talent.signup = '1'")
    await db.query("insert into profiles(id, role, display_name, access) values ($1, 'scout', 'ותיק', 'approved') on conflict (id) do update set role = 'scout', access = 'approved', display_name = 'ותיק'", [data.user.id]); await db.query('commit')
    await db.query("update auth.users set encrypted_password = crypt('123456', gen_salt('bf')) where id = $1", [data.user.id])
    const ctx = await browser.newContext({ ...sizes.phone, locale: 'he-IL' }); const page = await ctx.newPage()
    await page.goto(APP); await page.click('#l-login'); await page.fill('#gp-n', old); await page.click('#g-phone button.btn.big')
    await page.fill('#g-pin input', '123456'); await page.click('#g-pin button.btn.big')
    t('old 6-digit code: signs in and asks for a new password', await page.waitForSelector('#g-pin input[autocomplete=new-password]', { timeout: 15000 }).then(() => true).catch(() => false))
    await page.reload(); await page.waitForTimeout(2000)
    t('old 6-digit code: after a reload the new password is still required', await page.locator('#g-pin input[autocomplete=new-password]').count() === 1)
    await ctx.close() }

  // ── 8b. an old 6-digit code on an account with an authenticator app (admins, like production's first accounts):
  //        the app asks for the authenticator code first, then a new password, then the recovery e-mail
  { const { authenticator } = require('otplib')
    const old = phoneOf(7), temp = 'Temp' + run + 'q', em = `mfa${run}@test.local`
    const { data } = await svc.auth.admin.createUser({ phone: '+' + e164(old), password: temp, phone_confirm: true, email: `pre${run}@test.local`, email_confirm: true, user_metadata: { pin_set: true } }) // an e-mail only to enroll (the QR code needs one), removed below like production's
    await db.query('begin'); await db.query("set local talent.signup = '1'")
    await db.query("insert into profiles(id, role, display_name, access) values ($1, 'scout', 'מנהלת', 'approved') on conflict (id) do update set role = 'scout', access = 'approved'", [data.user.id]); await db.query('commit')
    const c = createClient(E.URL, E.ANON, { auth: { persistSession: false } })
    await c.auth.signInWithPassword({ phone: '+' + e164(old), password: temp })
    const en = await c.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Talent Admin', issuer: 'Talent Admin' })
    await c.auth.mfa.challengeAndVerify({ factorId: en.data.id, code: authenticator.generate(en.data.totp.secret) })
    const code6 = async () => { await sleep(Math.max(0, 30500 - (Date.now() % 30000))); return authenticator.generate(en.data.totp.secret) } // a fresh code each time
    await db.query("update auth.users set encrypted_password = crypt('123456', gen_salt('bf')), email = null, email_confirmed_at = null where id = $1", [data.user.id])
    const ctx = await browser.newContext({ ...sizes.phone, locale: 'he-IL' }); const page = await ctx.newPage()
    await page.goto(APP); await page.click('#l-login'); await page.fill('#gp-n', old); await page.click('#g-phone button.btn.big')
    await page.fill('#g-pin input', '123456'); await page.click('#g-pin button.btn.big')
    t('2FA + old code: the authenticator code is asked right after sign-in', await page.waitForSelector('#g-totp', { timeout: 15000 }).then(() => true).catch(() => false), await hasErr(page))
    await page.screenshot({ path: SHOTS + 'phone-totp-signin.png' })
    await otp(page, await code6())
    t('2FA + old code: then a new password is required', await page.waitForSelector('#g-pin input[autocomplete=new-password]', { timeout: 15000 }).then(() => true).catch(() => false), await hasErr(page))
    const pw = 'Newpass' + run
    await page.fill('#g-pin input', pw); await page.click('#g-pin button.btn.big')
    await page.waitForSelector('#g-pin2'); await page.fill('#g-pin2 input', pw); await page.click('#g-pin2 button.btn.big')
    t('2FA + old code: after the new password, the recovery e-mail (no second authenticator code)', await page.waitForSelector('#g-email', { timeout: 15000 }).then(() => true).catch(() => false), await hasErr(page))
    await page.fill('#gem-n', em); await page.click('#g-email button.btn.big')
    t('2FA: the e-mail code is sent', await page.waitForSelector('#g-ecode', { timeout: 15000 }).then(() => true).catch(() => false), await hasErr(page))
    await otp(page, await mailCode(em))
    await page.waitForFunction(() => !document.querySelector('#g-ecode'), null, { timeout: 15000 }).catch(() => {})
    const u = (await db.query('select email, email_confirmed_at is not null ok, raw_user_meta_data->>\'pin_set\' pin from auth.users where id = $1', [data.user.id])).rows[0]
    t('2FA: e-mail confirmed and the new password saved', u.email === em && u.ok && u.pin === 'true', JSON.stringify(u))
    const c2 = createClient(E.URL, E.ANON, { auth: { persistSession: false } })
    t('2FA: the old 6-digit code no longer works', !!(await c2.auth.signInWithPassword({ phone: '+' + e164(old), password: '123456' })).error)
    await ctx.close()

    // stuck half-way (signed in, strong password, no e-mail yet): the e-mail step asks for the authenticator code first
    await db.query("update auth.users set email = null, email_confirmed_at = null where id = $1", [data.user.id])
    const ctx2 = await browser.newContext({ ...sizes.phone, locale: 'he-IL' }); const p2 = await ctx2.newPage()
    await p2.goto(APP); await p2.click('#l-login'); await p2.fill('#gp-n', old); await p2.click('#g-phone button.btn.big')
    await p2.fill('#g-pin input', pw); await p2.click('#g-pin button.btn.big')
    t('2FA, strong password: the authenticator code is asked after sign-in', await p2.waitForSelector('#g-totp', { timeout: 15000 }).then(() => true).catch(() => false), await hasErr(p2))
    await p2.reload(); await p2.waitForSelector('#g-email', { timeout: 15000 }).catch(() => {}) // closed the app half-way: back at the e-mail step
    const em2 = `mfa2${run}@test.local`
    await p2.fill('#gem-n', em2); await p2.click('#g-email button.btn.big')
    t('2FA, reopened at the e-mail step: the authenticator code is asked before sending', await p2.waitForSelector('#g-totp', { timeout: 15000 }).then(() => true).catch(() => false), await hasErr(p2))
    t('2FA: the screen says it is for the recovery e-mail', /מייל השחזור/.test(await p2.locator('#g-totp .lede').innerText()))
    await otp(p2, await code6())
    t('2FA: then the e-mail code is sent', await p2.waitForSelector('#g-ecode', { timeout: 15000 }).then(() => true).catch(() => false), await hasErr(p2))
    await otp(p2, await mailCode(em2))
    t('2FA: reaches the app', await p2.waitForFunction(() => !document.querySelector('#g-ecode') && !document.querySelector('.gs.on'), null, { timeout: 15000 }).then(() => true).catch(() => false))
    await ctx2.close() }

  // ── 8c. the SMS way (accounts from before passwords, with a fixed code and an authenticator app, like production's first ones):
  //        the authenticator code, then a password must be chosen, even though the account says it has one
  { const { authenticator } = require('otplib')
    const sms = '0529999001', full = '+972529999001', em = `sms${run}@test.local`
    const was = (await db.query('select id from auth.users where phone = $1', [full.slice(1)])).rows[0]; if (was) await svc.auth.admin.deleteUser(was.id)
    const unknown = 'Unknown' + run + 'x' // the owner doesn't know it
    const { data } = await svc.auth.admin.createUser({ phone: full, password: unknown, phone_confirm: true, email: em, email_confirm: true, user_metadata: { pin_set: true } }) // a confirmed e-mail: the account looks complete
    await db.query('begin'); await db.query("set local talent.signup = '1'")
    await db.query("insert into profiles(id, role, display_name, access) values ($1, 'scout', 'שותף', 'approved') on conflict (id) do update set role = 'scout', access = 'approved'", [data.user.id]); await db.query('commit')
    const c = createClient(E.URL, E.ANON, { auth: { persistSession: false } })
    await c.auth.signInWithPassword({ phone: full, password: unknown })
    const en = await c.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Talent Admin', issuer: 'Talent Admin' })
    await c.auth.mfa.challengeAndVerify({ factorId: en.data.id, code: authenticator.generate(en.data.totp.secret) })
    const ctx = await browser.newContext({ ...sizes.phone, locale: 'he-IL' }); const page = await ctx.newPage()
    await page.goto(APP); await page.click('#l-login'); await page.click('text=כניסה עם SMS')
    await page.fill('#gp-n', sms); await page.click('#g-phone button.btn.big')
    await page.waitForSelector('#g-otp'); await otp(page, '246810')
    t('SMS way: the authenticator code is asked (not straight home)', await page.waitForSelector('#g-totp', { timeout: 15000 }).then(() => true).catch(() => false), await hasErr(page))
    await page.waitForTimeout(1500)
    t('SMS way: still on the authenticator screen a moment later', await page.locator('#g-totp').count() === 1)
    t('SMS way: the account is marked "new password needed" (survives closing the app)', (await db.query("select raw_user_meta_data->>'pin_set' p from auth.users where id = $1", [data.user.id])).rows[0].p === 'false')
    await page.reload(); await page.waitForTimeout(2500)
    t('SMS way: reopened half-way → the new password is still required', await page.locator('#g-pin input[autocomplete=new-password]').count() === 1)
    const pw0 = 'Halfway' + run; await page.fill('#g-pin input', pw0); await page.click('#g-pin button.btn.big')
    await page.waitForSelector('#g-pin2'); await page.fill('#g-pin2 input', pw0); await page.click('#g-pin2 button.btn.big')
    t('SMS way: saving it asks for the authenticator code', await page.waitForSelector('#g-totp', { timeout: 15000 }).then(() => true).catch(() => false), await hasErr(page))
    await sleep(Math.max(0, 30500 - (Date.now() % 30000))); await otp(page, authenticator.generate(en.data.totp.secret))
    const pw = pw0
    t('SMS way: e-mail already confirmed → reaches the app', await page.waitForFunction(() => !document.querySelector('.gs.on'), null, { timeout: 15000 }).then(() => true).catch(() => false), await hasErr(page))
    const c2 = createClient(E.URL, E.ANON, { auth: { persistSession: false } })
    t('SMS way: the chosen password now signs in', !(await c2.auth.signInWithPassword({ phone: full, password: pw })).error)
    await ctx.close(); await svc.auth.admin.deleteUser(data.user.id) }

  // ── 9. delete account: confirmation, password again, then gone
  { const ph = phoneOf(1), pw = 'Goodphone9'
    const uid = (await db.query('select id from auth.users where phone = $1', [e164(ph)])).rows[0]?.id
    const ctx = await browser.newContext({ ...sizes.phone, locale: 'he-IL' }); const page = await ctx.newPage()
    await page.goto(APP); await page.click('#l-login'); await page.fill('#gp-n', ph); await page.click('#g-phone button.btn.big'); await page.fill('#g-pin input', pw); await page.click('#g-pin button.btn.big')
    await page.waitForFunction(() => !document.querySelector('#g-pin'), null, { timeout: 15000 })
    await page.waitForTimeout(2000); await page.evaluate(() => { location.hash = '#/me' }); await page.waitForTimeout(1500)
    await page.locator('.set button.danger').nth(1).click(); await page.waitForSelector('#dl-t'); await page.waitForTimeout(800)
    await page.screenshot({ path: SHOTS + 'phone-delete.png' })
    t('delete: needs the "final" checkbox first', await page.locator('text=המשך למחיקה').isDisabled())
    await page.click('.sbody label.check'); await page.click('text=המשך למחיקה')
    await page.fill('.sbody input[type=password]', 'Wrongpass1'); await page.click('text=למחוק לצמיתות'); await page.waitForTimeout(1500)
    t('delete: wrong password refused', /לא נכונים/.test(await page.locator('.sbody .err').innerText()), await page.locator('.sbody .err').innerText())
    await page.fill('.sbody input[type=password]', pw); await page.click('text=למחוק לצמיתות')
    await page.waitForSelector('#l-login', { timeout: 20000 }).catch(() => {})
    const r = await db.query("select status from deletion_requests where user_id = $1 order by created_at desc limit 1", [uid])
    t('delete: request done', r.rows[0]?.status === 'done', JSON.stringify(r.rows))
    const c = createClient(E.URL, E.ANON, { auth: { persistSession: false } })
    t('delete: cannot sign in any more', !!(await c.auth.signInWithPassword({ phone: '+' + e164(ph), password: pw })).error)
    t('delete: back at the start screen, nothing private left', await page.locator('#l-login').count() === 1 && (await page.evaluate(() => Object.keys(localStorage).filter(k => k !== 'talent-theme').length)) === 0)
    await ctx.close() }

  console.log(`\n${pass} passed, ${fail} failed`)
  await browser.close(); await db.end(); process.exit(fail ? 1 : 0)
})().catch(e => { console.error('CRASH', e); process.exit(2) })
