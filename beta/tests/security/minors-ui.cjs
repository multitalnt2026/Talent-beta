// The under-18 screens in a browser (LOCAL stack, test users only): the talent's "parent approval" box, the + sheet,
// payment without a phone, the parent's page from the e-mail link, the birth-date box for old accounts,
// and the safety reminder before accepting an offer. E-mails go to a stub (see minors.cjs).
const http = require('http')
const { chromium, devices } = require('playwright')
const { createClient } = require('@supabase/supabase-js')
const { Client } = require('pg')
const E = require('./env.cjs')
const APP = process.env.APP_URL || 'http://localhost:4173/'
const SHOTS = process.env.SHOTS || __dirname + '/out/'
const PORT = Number(process.env.MAIL_STUB_PORT || 4790)
require('fs').mkdirSync(SHOTS, { recursive: true })
const svc = createClient(E.URL, E.SVC, { auth: { persistSession: false } })
const mk = () => createClient(E.URL, E.ANON, { auth: { persistSession: false, autoRefreshToken: false } })
const pg = new Client({ connectionString: E.DB }); const sql = (q, a) => pg.query(q, a).then(r => r.rows)
let pass = 0, fail = 0
const t = (name, ok, info = '') => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' :: ' + String(info).slice(0, 300))) }
const RUN = Date.now().toString(36).toUpperCase() // invite codes are upper case
const ilToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date())
const years = n => { const x = new Date(ilToday() + 'T12:00:00Z'); x.setUTCFullYear(x.getUTCFullYear() - n); return x.toISOString().slice(0, 10) }
const mails = []
const stub = http.createServer((req, res) => { let b = ''; req.on('data', c => { b += c }); req.on('end', () => { try { mails.push(JSON.parse(b)) } catch { /* */ } res.end('{}') }) })
let n = 0
const local = () => '05' + String(30000000 + (Date.now() % 1e7) + (n++) * 7).slice(-8)

// a user with a confirmed recovery e-mail and a strong password, so the app opens straight away
async function account(role, birth, name) {
  const ph = local(), pw = 'Minors' + RUN + n + 'a'
  const { data } = await svc.auth.admin.createUser({ phone: '+972' + ph.slice(1), password: pw, phone_confirm: true, email: `u${RUN.toLowerCase()}${n}@test.local`, email_confirm: true, user_metadata: { pin_set: true } })
  const c = mk(); await c.auth.signInWithPassword({ phone: '+972' + ph.slice(1), password: pw })
  if (role === 'talent') await c.rpc('register_talent', { p_code: 'MU' + RUN, p_name: name, p_settlement: 'נהלל', p_marketing: false, p_employees: 0, p_declared: true, p_birth_date: birth })
  if (role === 'scout') await c.rpc('register_scout', { p_name: name, p_settlement: 'נהלל', p_birth_date: birth, p_interests: ['crafts', 'beauty', 'sport'], p_marketing: false })
  return { id: data.user.id, ph, pw, c }
}
async function signIn(browser, u) {
  const ctx = await browser.newContext({ ...devices['iPhone 13'], locale: 'he-IL' }); const p = await ctx.newPage()
  // what went wrong in the page goes into the test log (CI screenshots are not always at hand)
  p.on('pageerror', e => console.log('page error:', e.message)); p.on('crash', () => console.log('page crashed'))
  p.on('console', m => m.type() === 'error' && console.log('console error:', m.text().slice(0, 300)))
  await p.goto(APP); await p.click('#l-login'); await p.fill('#gp-n', u.ph); await p.click('#g-phone button.btn.big')
  await p.fill('#g-pin input', u.pw); await p.click('#g-pin button.btn.big'); await p.waitForSelector('#nav', { timeout: 15000 }).catch(async e => { await p.screenshot({ path: SHOTS + 'signin-fail.png' }); throw e })
  // sign-in finishes in the background (loads the account, then goes home): wait for it, or the app moves us back
  await p.waitForLoadState('networkidle').catch(() => {}); await p.waitForTimeout(500)
  return { ctx, p }
}

;(async () => {
  await new Promise(r => stub.listen(PORT, '0.0.0.0', r)); await pg.connect(); await pg.query("select set_config('talent.signup','1',false)")
  await sql(`insert into invites(code, role, max_uses, uses) values ($1,'talent',20,0)`, ['MU' + RUN])
  const browser = await chromium.launch()
  try {
    // ── a 17-year-old talent without a parent's approval
    const M = await account('talent', years(17), 'נועה')
    await sql(`update talents set headline = 'צמידים בעבודת יד', category_id = 'crafts' where id = $1`, [M.id]) // else the talent form opens first
    { const { ctx, p } = await signIn(browser, M)
      await p.goto(APP + '#/me'); await p.waitForSelector('#me-parent', { timeout: 10000 }).catch(() => {})
      t('talent 17: "parent approval" box on my talent page', await p.locator('#me-parent').count() === 1, `${p.url()} :: ${(await p.locator('body').innerText().catch(() => '?')).replace(/\s+/g, ' ').slice(0, 300)}`)
      t('talent 17: no age or birth date on screen', !/\d{4}-\d{2}-\d{2}|גיל 1[67]/.test(await p.locator('#mine').innerText()))
      t('talent 17: payment without a phone field', await p.locator('#pay-minor').count() === 1 && await p.locator('input[inputmode=tel]').count() === 0)
      await p.screenshot({ path: SHOTS + 'minor-parent-box.png' })
      await p.fill('#me-parent input[type=email]', `Parent${RUN}@test.local`); await p.click('#me-parent button.btn')
      await p.waitForFunction(() => /מחכים לאישור/.test(document.querySelector('#me-parent')?.textContent || ''), null, { timeout: 10000 }).catch(() => {})
      t('talent 17: request sent, box says waiting', /מחכים לאישור ההורה/.test(await p.locator('#me-parent').innerText()), await p.locator('#me-parent').innerText().catch(() => ''))
      await p.click('#n-post'); await p.waitForSelector('#cr-minor', { timeout: 5000 }).catch(() => {})
      t('talent 17: the + sheet explains a parent must approve first', await p.locator('#cr-minor').count() === 1)
      await p.screenshot({ path: SHOTS + 'minor-create.png' })
      await ctx.close() }
    const link = (/href="([^"]+)"/.exec(mails.at(-1)?.html || '') || [])[1] || ''
    t('parent e-mail: link to the parent page', /#\/parent\/[0-9a-f]{64}$/.test(link))
    // ── the parent opens the link (no sign-in) on their own phone
    { const ctx = await browser.newContext({ ...devices['iPhone 13'], locale: 'he-IL' }); const p = await ctx.newPage()
      await p.goto(link.replace(/^https:\/\/[^#]+/, APP)); await p.waitForSelector('#pa-h')
      t('parent page: names the child, asks to approve', /אישור הורה עבור נועה/.test(await p.locator('#pa-h').innerText()))
      t('parent page: right to left', await p.evaluate(() => getComputedStyle(document.querySelector('.parent')).direction) === 'rtl')
      t('parent page: button off until name + tick', await p.locator('.parent button.btn.big').isDisabled())
      await p.waitForTimeout(1500); await p.screenshot({ path: SHOTS + 'parent-page.png', fullPage: true })
      await p.fill('.parent input[autocomplete=name]', 'הורה בדיקה'); await p.check('.parent input[type=checkbox]'); await p.click('.parent button.btn.big')
      await p.waitForFunction(() => /תודה/.test(document.querySelector('#pa-h')?.textContent || ''), null, { timeout: 10000 }).catch(() => {})
      t('parent page: approved', /תודה, האישור נשמר/.test(await p.locator('#pa-h').innerText()))
      t('parent page: revoke is offered', await p.locator('.parent details summary').count() === 1)
      await p.screenshot({ path: SHOTS + 'parent-done.png' })
      await ctx.close() }
    { const { ctx, p } = await signIn(browser, M)
      await p.goto(APP + '#/me'); await p.waitForSelector('#mine'); await p.waitForTimeout(1500)
      t('talent 17 after the parent: the box is gone', await p.locator('#me-parent').count() === 0)
      await ctx.close() }

    // ── an account from before birth dates adds one
    const O = await account(null, null, null)
    await sql(`insert into profiles(id, role, display_name, settlement, access, terms_at) values ($1,'talent','ותיק','נהלל','approved', now())`, [O.id])
    await sql(`insert into talents(id, status, headline, category_id) values ($1,'pending','בדיקה','crafts')`, [O.id])
    { const { ctx, p } = await signIn(browser, O)
      await p.goto(APP + '#/me'); await p.waitForSelector('#me-birth', { timeout: 10000 }).catch(() => {})
      t('old account: asked for a birth date', await p.locator('#me-birth').count() === 1)
      await p.fill('#me-birth input[type=date]', years(30)); await p.click('#me-birth button.btn'); await p.waitForTimeout(1500)
      t('old account: saved, box gone', await p.locator('#me-birth').count() === 0)
      const b = await sql('select count(*)::int n from user_birthdates where user_id = $1', [O.id]); t('old account: birth date stored', b[0].n === 1)
      await ctx.close() }

    // ── a scout accepts an offer: safety reminder first
    const S = await account('scout', years(17), 'סקאוטית'); const T = await account('talent', years(30), 'מורה')
    // test setup only: approve the two directly (the admin buttons are covered by minors.cjs and perm.cjs)
    await sql('set session_replication_role = replica'); await sql(`update profiles set access = 'approved' where id = $1`, [S.id])
    await sql(`update talents set status = 'approved', media = '[{"path":"x/a.jpg","type":"image"}]' where id = $1`, [T.id]); await sql('set session_replication_role = origin')
    const conv = (await sql(`insert into conversations(talent_id, scout_id) values ($1,$2) returning id`, [T.id, S.id]))[0].id
    const off = (await T.c.from('offers').insert({ conversation_id: conv, title: 'שיעור גיטרה', price_nis: 120 }).select('id').single()).data.id
    { const { ctx, p } = await signIn(browser, S)
      await p.goto(APP + '#/chat/' + conv); await p.waitForSelector('button[aria-label="אישור ההצעה"]', { timeout: 10000 })
      await p.click('button[aria-label="אישור ההצעה"]'); await p.waitForSelector('#safety', { timeout: 5000 }).catch(() => {})
      t('accept offer: safety reminder first', await p.locator('#safety').count() === 1)
      t('safety reminder: report button there', await p.locator('#safety button', { hasText: 'דיווח' }).count() === 1)
      const before = await sql('select count(*)::int n from deals where offer_id = $1', [off]); t('safety reminder: no deal yet', before[0].n === 0)
      await p.waitForTimeout(800); await p.screenshot({ path: SHOTS + 'safety.png' })
      await p.click('#safety button.btn.big'); await p.waitForTimeout(2000)
      const after = await sql('select count(*)::int n from deals where offer_id = $1', [off]); t('safety reminder: "understood" closes the deal', after[0].n === 1)
      t('minor scout: chat has the report flag', await p.locator('#c-rep').count() === 1)
      await ctx.close() }
  } catch (x) { fail++; console.log('CRASH', x) } finally { await browser.close() }
  console.log(`${pass} passed, ${fail} failed`); stub.close(); await pg.end(); process.exit(fail ? 1 : 0)
})()
