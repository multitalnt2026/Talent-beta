// Users aged 16–18 (0023): ages, the parent's approval by e-mail, what a minor talent can do before and after it,
// revoking, no ages for others, the admin site's view, the 16–17 switch and deletion. LOCAL stack, test users only.
// The e-mail goes to a stub (this file starts it on MAIL_STUB_PORT); the server function must be started with
//   RESEND_API_KEY=test  RESEND_API_URL=http://host.docker.internal:<port>/emails
const http = require('http')
const { createClient } = require('@supabase/supabase-js')
const { Client } = require('pg')
const { authenticator } = require('otplib')
const E = require('./env.cjs')
const FN = E.URL + '/functions/v1/'
const PORT = Number(process.env.MAIL_STUB_PORT || 4790)
const mk = () => createClient(E.URL, E.ANON, { auth: { persistSession: false, autoRefreshToken: false } })
const svc = createClient(E.URL, E.SVC, { auth: { persistSession: false } })
let pass = 0, fail = 0; const out = []
const t = (name, ok, info = '') => { ok ? pass++ : fail++; out.push(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ' :: ' + String(info).slice(0, 300)}`) }
const pg = new Client({ connectionString: E.DB })
const sql = (q, a) => pg.query(q, a).then(r => r.rows)
const RUN = Date.now().toString(36).toUpperCase()
const rnd = () => '9725' + String(Math.floor(10000000 + Math.random() * 89999999))
// a birth date n years ago, shifted by d days, on Israel's date
const ilToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date())
const years = (n, d = 0) => { const x = new Date(ilToday() + 'T12:00:00Z'); x.setUTCFullYear(x.getUTCFullYear() - n); x.setUTCDate(x.getUTCDate() + d); return x.toISOString().slice(0, 10) }
const INT = ['crafts', 'beauty', 'sport']
const IMG = [{ path: 'x/a.jpg', type: 'image' }]

// ── e-mail stub
const mails = []
const stub = http.createServer((req, res) => {
  let b = ''; req.on('data', c => { b += c }); req.on('end', () => {
    try { mails.push({ auth: req.headers.authorization, ...JSON.parse(b) }) } catch { /* ignore */ }
    res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"id":"stub"}')
  })
})
const tokenFor = to => { const m = [...mails].reverse().find(m => (m.to || []).includes(to.toLowerCase())); return m && /#\/parent\/([0-9a-f]{64})/.exec(m.html)?.[1] }

async function user(label) {
  const c = mk(); const phone = rnd()
  const r = await c.auth.signUp({ phone: '+' + phone, password: 'abcd1234' })
  return { c, phone, id: r.data.user?.id, label, jwt: r.data.session?.access_token }
}
const talent = async (label, birth) => { const u = await user(label); u.reg = await u.c.rpc('register_talent', { p_code: 'MN' + RUN, p_name: label + ' בדיקה', p_settlement: 'נהלל', p_marketing: false, p_employees: 0, p_declared: true, p_birth_date: birth }); return u }
const scout = async (label, birth) => { const u = await user(label); u.reg = await u.c.rpc('register_scout', { p_name: label, p_settlement: 'נהלל', p_birth_date: birth, p_interests: INT, p_marketing: false }); return u }
const ask = (u, email) => fetch(FN + 'parent-consent', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + u.jwt, origin: 'http://localhost:4173' }, body: JSON.stringify({ email }) })
  .then(async r => ({ status: r.status, body: await r.json().catch(() => ({})) }))
const G = mk()

;(async () => {
  await new Promise(r => stub.listen(PORT, '0.0.0.0', r))
  await pg.connect()
  await sql(`insert into invites(code, role, max_uses, uses) values ($1,'talent',50,0)`, ['MN' + RUN])
  const AD = await user('admin'); await sql(`insert into profiles(id, role, display_name, is_admin, access) values ($1,'scout','מנהל',true,'approved')`, [AD.id])
  await svc.auth.admin.updateUserById(AD.id, { email: `m${RUN}@test.local`, email_confirm: true })
  const en = await AD.c.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'T', issuer: 'T' }); await AD.c.auth.mfa.challengeAndVerify({ factorId: en.data.id, code: authenticator.generate(en.data.totp.secret) })
  const A = AD.c
  const approve = id => A.rpc('admin_set_talent_status', { p_talent: id, p_status: 'approved', p_note: 'בדיקה' })
  const isMinor = id => sql('select public.is_minor($1) m', [id]).then(r => r[0].m)

  // ── 1. ages at sign-up (Israel's date)
  { const u = await talent('בן15', years(15)); t('age 15: talent refused', /under 16/.test(u.reg.error?.message || ''), JSON.stringify(u.reg)) }
  { const u = await scout('בן15', years(15)); t('age 15: scout refused', /under 16/.test(u.reg.error?.message || ''), JSON.stringify(u.reg)) }
  { const u = await scout('ביום הולדת 16', years(16)); t('age 16 today: scout accepted, minor', u.reg.data === 'scout' && await isMinor(u.id), JSON.stringify(u.reg)) }
  const T16 = await talent('בת16', years(16, -3)); t('age 16: talent accepted', T16.reg.data === 'talent', JSON.stringify(T16.reg))
  const T17 = await talent('בן17', years(17, -40)); t('age 17: talent accepted, minor', T17.reg.data === 'talent' && await isMinor(T17.id))
  const TE = await talent('ערב18', years(18, 1)); t('a day before 18: still a minor', TE.reg.data === 'talent' && await isMinor(TE.id))
  const T18 = await talent('בן18', years(18)); t('18 today: an adult', T18.reg.data === 'talent' && !(await isMinor(T18.id)))
  const S17 = await scout('סקאוט17', years(17)); const SA = await scout('סקאוט', years(30))
  for (const u of [S17, SA]) await A.rpc('admin_set_access', { p_user: u.id, p_access: 'approved', p_note: 'בדיקה' })
  await sql(`update talents set media = $2 where id = any($1)`, [[T16.id, T17.id, TE.id, T18.id], JSON.stringify(IMG)])

  // ── 2. no birth date: can't be approved; adds it once
  const NB = await user('בלי תאריך'); await sql(`insert into profiles(id, role, display_name, settlement, access) values ($1,'talent','בלי תאריך','נהלל','approved')`, [NB.id])
  await sql(`insert into talents(id, status, media) values ($1,'pending',$2)`, [NB.id, JSON.stringify(IMG)])
  { const r = await approve(NB.id); t('no birth date: approval refused', /birth date needed/.test(r.error?.message || ''), JSON.stringify(r.error)) }
  { const r = await NB.c.rpc('my_parent_status'); t('no birth date: the talent sees it is missing', r.data?.has_birth === false, JSON.stringify(r)) }
  { const r = await NB.c.rpc('set_my_birth_date', { p_birth: years(30) }); t('no birth date: added once', !r.error, r.error?.message)
    const r2 = await NB.c.rpc('set_my_birth_date', { p_birth: years(40) }); t('birth date: can\'t be changed after', /birth date fixed/.test(r2.error?.message || ''), JSON.stringify(r2.error))
    const r3 = await approve(NB.id); t('with a birth date: approval works', !r3.error, r3.error?.message) }
  { const r = await svc.rpc('set_my_birth_date', { p_birth: years(30) }); t('set_my_birth_date needs a signed-in user', !!r.error) }

  // ── 3. a minor talent without approval: browse and chat yes; publish, offer, deal, payment no (direct API calls)
  { const r = await approve(T17.id); t('minor: approval refused without a parent', /parent approval needed/.test(r.error?.message || ''), JSON.stringify(r.error)) }
  { const r = await T17.c.from('media_posts').insert({ talent_id: T17.id, kind: 'reel', storage_path: T17.id + '/a.mp4' }).select(); t('blocked minor: can\'t publish a reel', !!r.error, JSON.stringify(r.data)) }
  { const r = await T17.c.from('media_posts').insert({ talent_id: T17.id, kind: 'story', storage_path: T17.id + '/b.jpg' }).select(); t('blocked minor: can\'t publish a story', !!r.error) }
  { const r = await T17.c.from('catalog_items').insert({ talent_id: T17.id, title: 'שיעור', price_nis: 80, photos: [T17.id + '/i.jpg'] }).select(); t('blocked minor: can\'t add a catalog item', !!r.error) }
  { const r = await T17.c.from('talent_payment').upsert({ talent_id: T17.id, pay_link: 'https://pay.example/x' }).select(); t('blocked minor: can\'t add payment details', !!r.error && /parent approval needed/.test(r.error.message), JSON.stringify(r)) }
  const conv = (await sql(`insert into conversations(talent_id, scout_id) values ($1,$2) returning id`, [T17.id, SA.id]))[0].id
  { const r = await T17.c.from('offers').insert({ conversation_id: conv, title: 'שיעור', price_nis: 80, photos: [T17.id + '/i.jpg'] }).select(); t('blocked minor: can\'t send an offer', !!r.error) }
  { const r = await T17.c.from('messages').insert({ conversation_id: conv, sender_id: T17.id, kind: 'text', body: 'שלום' }).select(); t('blocked minor: can still chat', !r.error, r.error?.message) }
  { const o = (await sql(`insert into offers(conversation_id, title, price_nis) values ($1,'בדיקה',80) returning id`, [conv]))[0].id
    const r = await SA.c.rpc('accept_offer', { p_offer: o }); t('blocked minor: a scout can\'t close a deal with them', /talent unavailable/.test(r.error?.message || ''), JSON.stringify(r)) }
  { const r = await G.rpc('minor_blocked', { p_user: T17.id }); t('API: guests can\'t ask who is a blocked minor', !!r.error) }
  { const r = await SA.c.rpc('is_minor', { p_user: T17.id }); t('API: users can\'t ask who is a minor', !!r.error) }
  { const r = await T17.c.rpc('parent_consent_create', { p_user: T17.id, p_email: 'x@y.co' }); t('API: the talent can\'t make the parent link itself', !!r.error) }
  { const r = await T17.c.from('parent_approvals').insert({ user_id: T17.id, method: 'email', parent_name: 'אני' }).select(); t('API: the talent can\'t write an approval', !!r.error) }

  // ── 4. the parent's e-mail
  { const r = await ask(T18, `p18${RUN}@test.local`); t('parent e-mail: refused for an adult', r.status === 400 && r.body.error === 'not a minor', JSON.stringify(r)) }
  { const r = await ask(S17, `ps${RUN}@test.local`); t('parent e-mail: scouts don\'t need one', r.status === 400 && r.body.error === 'talents only', JSON.stringify(r)) }
  { const r = await ask(T17, 'not-an-email'); t('parent e-mail: bad address refused', r.status === 400 && r.body.error === 'bad email', JSON.stringify(r)) }
  { const r = await fetch(FN + 'parent-consent', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"email":"a@b.co"}' }); t('parent e-mail: needs sign-in', r.status === 401) }
  const PE = `parent${RUN}@test.local`.toLowerCase() // the server keeps addresses in lower case
  { const r = await ask(T17, PE); t('parent e-mail: sent', r.status === 200, JSON.stringify(r)) }
  const tok = tokenFor(PE)
  t('parent e-mail: arrived with a one-time link', !!tok, JSON.stringify(mails.slice(-1)).slice(0, 200))
  t('parent e-mail: sent with the server key, Hebrew, no phone or birth date', mails.at(-1)?.auth === 'Bearer test' && /dir="rtl"/.test(mails.at(-1)?.html || '') && !/\d{4}-\d{2}-\d{2}|\+972|05\d{8}/.test(mails.at(-1)?.html || ''))
  { const n = await sql(`select count(*)::int n from parent_consent_requests where token_hash = $1`, [tok]); t('the link itself is not kept (only its hash)', n[0].n === 0) }
  { const r = await T17.c.rpc('my_parent_status'); t('talent sees: waiting, address masked', r.data?.state === 'sent' && /•••@/.test(r.data?.sent_to || '') && !(r.data.sent_to || '').includes('parent' + RUN), JSON.stringify(r.data)) }
  { const r = await G.rpc('parent_consent_info', { p_token: tok }); t('parent page: opens without sign-in', r.data?.state === 'open' && r.data?.child === 'בן17', JSON.stringify(r)) }
  { const r = await G.rpc('parent_consent_info', { p_token: 'f'.repeat(64) }); t('parent page: a made-up link is invalid', r.data?.state === 'invalid') }
  { const r = await G.rpc('parent_consent_confirm', { p_token: tok, p_name: 'הורה', p_agree: false, p_version: 'p1-draft' }); t('parent: must tick the box', /agree needed/.test(r.error?.message || '')) }
  { const r = await G.rpc('parent_consent_confirm', { p_token: tok, p_name: 'הורה בדיקה', p_agree: true, p_version: 'p1-draft' }); t('parent: confirms', !r.error, r.error?.message) }
  { const r = await G.rpc('parent_consent_confirm', { p_token: tok, p_name: 'הורה בדיקה', p_agree: true, p_version: 'p1-draft' }); t('parent: the link works once', /link used/.test(r.error?.message || '')) }
  { const r = await sql(`select method, parent_name, parent_email, text_version from parent_approvals where user_id = $1`, [T17.id]); t('approval stored: name, address, version, by e-mail', r[0]?.method === 'email' && r[0]?.parent_name === 'הורה בדיקה' && r[0]?.parent_email === PE && r[0]?.text_version === 'p1-draft', JSON.stringify(r)) }
  { const r = await ask(T17, PE); t('parent e-mail: not again once approved', r.body.error === 'already approved', JSON.stringify(r)) }
  { const r = await T17.c.rpc('my_parent_status'); t('talent sees: approved', r.data?.state === 'approved') }

  // ── 5. after the approval
  { const r = await approve(T17.id); t('minor with approval: admin can approve', !r.error, r.error?.message) }
  { const r = await T17.c.from('media_posts').insert({ talent_id: T17.id, kind: 'reel', storage_path: T17.id + '/a.mp4' }).select('id'); t('approved minor: publishes a reel', !r.error, r.error?.message) }
  { const r = await T17.c.from('catalog_items').insert({ talent_id: T17.id, title: 'שיעור', price_nis: 80, photos: [T17.id + '/i.jpg'] }).select('id'); t('approved minor: adds a catalog item', !r.error, r.error?.message) }
  { const r = await T17.c.from('talent_payment').upsert({ talent_id: T17.id, bit_phone: '0501234567' }).select(); t('minor: a Bit phone is never kept', /minor phone/.test(r.error?.message || ''), JSON.stringify(r)) }
  { const r = await T17.c.from('talent_payment').upsert({ talent_id: T17.id, show_phone: true }).select(); t('minor: "show my phone" can\'t be turned on', /minor phone/.test(r.error?.message || '')) }
  { const r = await T17.c.from('talent_payment').upsert({ talent_id: T17.id, pay_link: 'https://pay.example/x' }).select(); t('minor: a payment link works', !r.error, r.error?.message) }
  { const r = await G.from('talent_cards').select('*').eq('id', T17.id); t('approved minor: in the feed', r.data?.length === 1, JSON.stringify(r.error))
    t('feed card: no age, birth date or minor mark', r.data?.[0] && !Object.keys(r.data[0]).some(k => /age|birth|minor|parent/.test(k)), Object.keys(r.data?.[0] || {}).join(',')) }
  // deals: one unpaid, one paid, one offer still open
  const o1 = (await T17.c.from('offers').insert({ conversation_id: conv, title: 'שיעור א', price_nis: 80 }).select('id').single()).data?.id
  t('approved minor: sends an offer', !!o1)
  const d1 = (await SA.c.rpc('accept_offer', { p_offer: o1 })).data
  const o2 = (await T17.c.from('offers').insert({ conversation_id: conv, title: 'שיעור ב', price_nis: 90 }).select('id').single()).data?.id
  const d2 = (await SA.c.rpc('accept_offer', { p_offer: o2 })).data; await SA.c.rpc('mark_paid', { p_deal: d2 })
  const o3 = (await T17.c.from('offers').insert({ conversation_id: conv, title: 'שיעור ג', price_nis: 70 }).select('id').single()).data?.id
  t('approved minor: deals close', !!d1 && !!d2 && !!o3)
  { const r = await T17.c.rpc('scout_card', { p_scout: SA.id }); t('scout card: no age range for talents (owner: hide for everyone)', r.data && !('age_range' in r.data), JSON.stringify(r.data)) }
  // reports that involve a minor are urgent
  await S17.c.from('reports').insert({ reporter_id: S17.id, target_type: 'profile', target_id: T18.id, reason: 'בדיקה מקטין' })
  await SA.c.from('reports').insert({ reporter_id: SA.id, target_type: 'profile', target_id: T18.id, reason: 'בדיקה ממבוגר' })
  await SA.c.from('reports').insert({ reporter_id: SA.id, target_type: 'conversation', target_id: conv, reason: 'בדיקה בצ׳אט עם קטין' })
  { const r = await A.rpc('admin_reports'); const by = x => (r.data || []).find(q => q.reason === x)
    t('report by a minor: urgent', by('בדיקה מקטין')?.urgent === true, JSON.stringify(r.error))
    t('report in a chat with a minor: urgent', by('בדיקה בצ׳אט עם קטין')?.urgent === true)
    t('report between adults: not urgent', by('בדיקה ממבוגר')?.urgent === false) }
  { const r = await A.rpc('admin_talents'); const x = (r.data || []).find(q => q.id === T17.id)
    t('admin sees: minor, approved by the parent, with the parent\'s details', x?.minor === true && x?.parent_ok === true && x?.parent?.email === PE, JSON.stringify(x?.parent)) }
  { const r = await SA.c.rpc('admin_talents'); t('admin list closed to users', !!r.error) }

  // ── 6. the parent revokes (same link)
  { const r = await G.rpc('parent_consent_revoke', { p_token: tok, p_reason: 'שינינו את דעתנו' }); t('parent: revokes through the link', !r.error, r.error?.message) }
  { const r = await sql(`select id, cancelled_at, cancelled_by from deals where id = any($1) order by created_at`, [[d1, d2]])
    t('revoked: the unpaid deal is cancelled', r.find(x => x.id === d1)?.cancelled_by === 'system')
    t('revoked: the paid deal stays for an admin', r.find(x => x.id === d2)?.cancelled_at === null) }
  { const r = await sql(`select status from offers where id = $1`, [o3]); t('revoked: the open offer is closed', r[0]?.status === 'cancelled') }
  { const r = await sql(`select body from messages where conversation_id = $1 and kind = 'system' order by created_at desc limit 3`, [conv]); t('revoked: the scout sees why in the chat', r.some(m => /לא זמין כרגע/.test(m.body))) }
  { const r = await A.rpc('admin_reports'); const x = (r.data || []).find(q => q.reason === 'אישור הורה בוטל'); t('revoked: the paid deal is an urgent report', x?.urgent === true && /#/.test(x?.details || ''), JSON.stringify(x)) }
  { const r = await G.from('talent_cards').select('id').eq('id', T17.id); t('revoked: hidden from the feed', (r.data || []).length === 0) }
  { const r = await SA.c.from('talents').select('id').eq('id', T17.id); t('revoked: hidden from talents for users', (r.data || []).length === 0) }
  { const r = await G.from('post_cards').select('id').eq('talent_id', T17.id); t('revoked: reels hidden', (r.data || []).length === 0) }
  { const r = await T17.c.from('media_posts').insert({ talent_id: T17.id, kind: 'reel', storage_path: T17.id + '/c.mp4' }).select(); t('revoked: can\'t publish again', !!r.error) }
  { const r = await T17.c.from('offers').insert({ conversation_id: conv, title: 'ד', price_nis: 70 }).select(); t('revoked: can\'t send offers', !!r.error) }
  { const r = await T17.c.rpc('my_parent_status'); t('talent sees: revoked', r.data?.state === 'revoked', JSON.stringify(r.data)) }
  { const r = await G.rpc('parent_consent_info', { p_token: tok }); t('parent page: shows revoked', r.data?.state === 'revoked') }
  { const r = await G.rpc('parent_consent_revoke', { p_token: tok, p_reason: null }); t('revoke twice: refused', /not active/.test(r.error?.message || '')) }

  // ── 7. an admin revokes (with a reason, logged)
  { const r = await ask(T16, `p16${RUN}@test.local`); const tk = tokenFor(`p16${RUN}@test.local`)
    await G.rpc('parent_consent_confirm', { p_token: tk, p_name: 'אמא', p_agree: true, p_version: 'p1-draft' })
    const a = await approve(T16.id); t('second minor approved after the parent', r.status === 200 && !a.error, a.error?.message)
    const n1 = await A.rpc('admin_parent_revoke', { p_user: T16.id, p_reason: '' }); t('admin revoke: needs a reason', /note needed/.test(n1.error?.message || ''))
    const n2 = await SA.c.rpc('admin_parent_revoke', { p_user: T16.id, p_reason: 'בדיקה' }); t('admin revoke: users refused', !!n2.error)
    const n3 = await A.rpc('admin_parent_revoke', { p_user: T16.id, p_reason: 'ההורה התקשר' }); t('admin revoke: works', !n3.error, n3.error?.message)
    const lg = await sql(`select count(*)::int n from admin_actions where action = 'parent_revoked' and target_id = $1 and note = 'ההורה התקשר'`, [T16.id]); t('admin revoke: logged with the reason', lg[0].n === 1)
    const v = await G.from('talent_cards').select('id').eq('id', T16.id); t('admin revoke: hidden', (v.data || []).length === 0) }

  // ── 8. turning 18: limits drop by the date; exact location and phone stay off until chosen
  await sql(`update user_birthdates set birth_date = $2 where user_id = $1`, [TE.id, years(18)])
  { t('turned 18: no longer a minor', !(await isMinor(TE.id)))
    const r = await approve(TE.id); t('turned 18: approved without a parent', !r.error, r.error?.message)
    const s = await sql(`select share_exact from talents where id = $1`, [TE.id]); t('turned 18: exact location still off', s[0].share_exact === false)
    const p = await TE.c.from('talent_payment').upsert({ talent_id: TE.id, pay_link: 'https://pay.example/y' }).select('show_phone'); t('turned 18: phone stays hidden until chosen', p.data?.[0]?.show_phone === false, JSON.stringify(p)) }
  { const r = await approve(T18.id); t('adult talent: approved without a parent', !r.error, r.error?.message) }

  // ── 9. the 16–17 sign-up switch (built off = open)
  { const r = await SA.c.rpc('admin_set_minors_signup', { p_open: false, p_note: 'בדיקה' }); t('switch: users refused', !!r.error) }
  { const r = await A.rpc('admin_minors_signup'); t('switch: open by default', r.data === true, JSON.stringify(r)) }
  { const r = await A.rpc('admin_set_minors_signup', { p_open: false, p_note: 'עד עורך דין' }); t('switch: admin closes', !r.error, r.error?.message)
    const a = await scout('17 סגור', years(17)); t('switch closed: 17 refused', /minors closed/.test(a.reg.error?.message || ''), JSON.stringify(a.reg))
    const b = await scout('30 סגור', years(30)); t('switch closed: adults still sign up', b.reg.data === 'scout')
    const c = await A.rpc('admin_set_minors_signup', { p_open: true, p_note: 'בדיקה' }); const d = await scout('17 פתוח', years(17)); t('switch reopened: 17 accepted', !c.error && d.reg.data === 'scout', JSON.stringify(d.reg))
    const lg = await sql(`select count(*)::int n from admin_actions where action in ('minors_open','minors_closed') and admin_id = $1`, [AD.id]); t('switch: logged', lg[0].n === 2) }
  { const r = await sql(`select min_age() a`); t('min_age stays 16', r[0].a === 16) }

  // ── 10. deletion removes the parent's details and links
  { await svc.rpc('account_purge', { p_user: T16.id })
    const r = await sql(`select (select count(*) from parent_approvals where user_id = $1)::int a, (select count(*) from parent_consent_requests where user_id = $1)::int b, (select count(*) from user_birthdates where user_id = $1)::int c`, [T16.id])
    t('deletion: parent approval, e-mail links and birth date removed', r[0].a === 0 && r[0].b === 0 && r[0].c === 0, JSON.stringify(r[0])) }

  console.log(out.join('\n')); console.log(`\n${pass} passed, ${fail} failed`)
  stub.close(); await pg.end(); process.exit(fail ? 1 : 0)
})().catch(e => { console.error(e); process.exit(2) })
