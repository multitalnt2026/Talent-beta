// Every sign-in path sends a Turnstile token (Supabase rejects sign-ins without one once Captcha is on).
// LOCAL only: the app and the admin site are built with a dummy site key, Cloudflare's script is replaced by a stub
// that answers "stub-token", and the test reads the token from the requests to the local Auth server.
//   APP_URL   the app built with VITE_TURNSTILE_SITE_KEY set (default http://localhost:4175/)
//   ADMIN_URL the admin site built the same way (default http://localhost:4176/)
const { chromium, devices } = require('playwright')
const { createClient } = require('@supabase/supabase-js')
const E = require('./env.cjs')
const APP = process.env.APP_URL || 'http://localhost:4175/', ADMIN = process.env.ADMIN_URL || 'http://localhost:4176/'
const svc = createClient(E.URL, E.SVC, { auth: { persistSession: false } })
let pass = 0, fail = 0
const t = (name, ok, info = '') => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' :: ' + String(info).slice(0, 300))) }
const STUB = 'window.turnstile={render:function(b,o){setTimeout(function(){o.callback("stub-token")},20);return "w"},remove:function(){}};'
const run = Date.now() % 1e6
const local = '05' + String(2e7 + run * 10 + 3).slice(-8), full = '+972' + local.slice(1), pw = 'Captcha' + run + 'a'
const SMS = '0529999001', SMS_FULL = '+972529999001' // the local stack's fixed-code test number (config.toml)

async function page(browser) {
  const ctx = await browser.newContext({ ...devices['iPhone 13'], locale: 'he-IL' })
  await ctx.route('https://challenges.cloudflare.com/**', r => r.fulfill({ contentType: 'application/javascript', body: STUB }))
  const p = await ctx.newPage(), seen = []
  p.on('request', r => { const u = r.url(); if (/\/auth\/v1\/(token|otp|signup|recover)/.test(u) && r.method() === 'POST') { let b = {}; try { b = JSON.parse(r.postData() || '{}') } catch { /* not json */ } seen.push({ path: u.replace(/^.*\/auth\/v1\//, '').replace(/\?.*$/, ''), token: b.gotrue_meta_security?.captcha_token }) } })
  return { ctx, p, seen }
}
const sent = (seen, path) => seen.filter(x => x.path === path)

;(async () => {
  const browser = await chromium.launch()
  try {
    const { data } = await svc.auth.admin.createUser({ phone: full, password: pw, phone_confirm: true, user_metadata: { pin_set: true } })
    const was = await svc.auth.admin.listUsers({ perPage: 1000 }); const old = was.data.users.find(u => u.phone === SMS_FULL.slice(1)); if (old) await svc.auth.admin.deleteUser(old.id)
    const sms = await svc.auth.admin.createUser({ phone: SMS_FULL, password: 'Unknown' + run + 'x', phone_confirm: true, user_metadata: { pin_set: true } })

    { const { ctx, p, seen } = await page(browser) // app: phone + password
      await p.goto(APP); await p.click('#l-login'); await p.fill('#gp-n', local); await p.click('#g-phone button.btn.big')
      await p.fill('#g-pin input', pw); await p.click('#g-pin button.btn.big'); await p.waitForTimeout(2500)
      const s = sent(seen, 'token'); t('app, password sign-in sends the bot-check token', s.length > 0 && s.every(x => x.token === 'stub-token'), JSON.stringify(seen))
      await ctx.close() }
    { const { ctx, p, seen } = await page(browser) // app: the SMS way
      await p.goto(APP); await p.click('#l-login'); await p.click('text=כניסה עם SMS'); await p.fill('#gp-n', SMS); await p.click('#g-phone button.btn.big')
      await p.waitForSelector('#g-otp', { timeout: 10000 }).catch(() => {})
      const s = sent(seen, 'otp'); t('app, SMS way sends the bot-check token', s.length > 0 && s.every(x => x.token === 'stub-token'), JSON.stringify(seen))
      t('app, SMS way reaches the code screen', await p.locator('#g-otp').count() === 1)
      await ctx.close() }
    { const { ctx, p, seen } = await page(browser) // admin site: phone + password
      await p.goto(ADMIN); await p.fill('.login input[type=tel]', local); await p.fill('.login input[type=password]', pw); await p.click('.login button.btn'); await p.waitForTimeout(2500)
      const s = sent(seen, 'token'); t('admin site, password sign-in sends the bot-check token', s.length > 0 && s.every(x => x.token === 'stub-token'), JSON.stringify(seen))
      await ctx.close() }
    await new Promise(r => setTimeout(r, 6000)) // the Auth server allows one SMS code per number every 5 seconds
    { const { ctx, p, seen } = await page(browser) // admin site: the SMS way
      await p.goto(ADMIN); await p.click('text=כניסה עם SMS'); await p.fill('.login input[type=tel]', SMS); await p.click('.login button.btn'); await p.waitForTimeout(2500)
      const s = sent(seen, 'otp'); t('admin site, SMS way sends the bot-check token', s.length > 0 && s.every(x => x.token === 'stub-token'), JSON.stringify(seen))
      t('admin site, SMS way asks for the code', await p.locator('.login input[autocomplete=one-time-code]').count() === 1)
      await ctx.close() }
    { const { ctx, p, seen } = await page(browser) // app: forgot password by e-mail
      await p.goto(APP); await p.click('#l-login'); await p.fill('#gp-n', local); await p.click('#g-phone button.btn.big'); await p.click('#g-forgot')
      await p.fill('#grm-n', `nobody${run}@test.local`); await p.click('#g-remail button.btn.big'); await p.waitForTimeout(2500)
      const s = sent(seen, 'recover'); t('app, forgot-password e-mail sends the bot-check token', s.length > 0 && s.every(x => x.token === 'stub-token'), JSON.stringify(seen))
      await ctx.close() }
    await svc.auth.admin.deleteUser(data.user.id); await svc.auth.admin.deleteUser(sms.data.user.id)
  } catch (x) { fail++; console.log('CRASH', x) } finally { await browser.close() }
  console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0)
})()
