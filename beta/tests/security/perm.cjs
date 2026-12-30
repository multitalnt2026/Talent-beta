// Permission matrix tests through the real API (PostgREST + Storage), LOCAL stack, test users only.
// Each persona tries reads and the writes it must not be able to do; positive controls check the feed, map, chat still work.
const { createClient } = require('@supabase/supabase-js')
const E = require('./env.cjs')
const { Client } = require('pg')
const { authenticator } = require('otplib')
const mk = () => createClient(E.URL, E.ANON, { auth: { persistSession: false, autoRefreshToken: false } })
const svc = createClient(E.URL, E.SVC, { auth: { persistSession: false } })
const pg = new Client({ connectionString: E.DB })
const sql = (q, a) => pg.query(q, a).then(r => r.rows)
let pass = 0, fail = 0; const out = []
const t = (name, ok, info = '') => { ok ? pass++ : fail++; out.push(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ' :: ' + String(info).slice(0, 220)}`) }
const rnd = () => '9725' + String(Math.floor(10000000 + Math.random() * 89999999))
const years = n => { const x = new Date(); x.setFullYear(x.getFullYear() - n); return x.toISOString().slice(0, 10) }
const INT = ['crafts', 'beauty', 'sport']
const RUN = Date.now().toString(36).toUpperCase()
const denied = r => !!r.error || (Array.isArray(r.data) && r.data.length === 0) || r.count === 0
async function user(label) { const c = mk(); const phone = rnd(); const r = await c.auth.signUp({ phone: '+' + phone, password: 'abcd1234' }); if (r.error) throw new Error(label + ': ' + r.error.message); return { c, id: r.data.user.id, phone, label } }

;(async () => {
  await pg.connect(); await pg.query("select set_config('talent.signup','1',false)")
  // ── personas
  const G = { c: mk(), id: null, label: 'guest' }
  const SP = await user('scout pending'); await SP.c.rpc('register_scout', { p_name: 'ממתין', p_settlement: 'נהלל', p_birth_date: years(30), p_interests: INT, p_marketing: false })
  const SA = await user('scout approved'); await SA.c.rpc('register_scout', { p_name: 'מאושר', p_settlement: 'נהלל', p_birth_date: years(30), p_interests: INT, p_marketing: false })
  const S2 = await user('other scout'); await S2.c.rpc('register_scout', { p_name: 'אחר', p_settlement: 'נהלל', p_birth_date: years(30), p_interests: INT, p_marketing: false })
  const SU = await user('suspended'); await SU.c.rpc('register_scout', { p_name: 'חסום', p_settlement: 'נהלל', p_birth_date: years(30), p_interests: INT, p_marketing: false })
  await sql(`insert into invites(code, role, max_uses, uses) values ($1,'talent',10,0)`, ['PT' + RUN])
  const TP = await user('talent pending'); await TP.c.rpc('register_talent', { p_code: 'PT' + RUN, p_name: 'כישרון ממתין', p_settlement: 'נהלל', p_marketing: false, p_employees: 1, p_declared: true, p_birth_date: years(30) })
  const TA = await user('talent approved'); await TA.c.rpc('register_talent', { p_code: 'PT' + RUN, p_name: 'כישרון', p_settlement: 'נהלל', p_marketing: false, p_employees: 1, p_declared: true, p_birth_date: years(30) })
  const MI = await user('minor'); await MI.c.rpc('register_talent', { p_code: 'PT' + RUN, p_name: 'קטין', p_settlement: 'נהלל', p_marketing: false, p_employees: 0, p_declared: true, p_birth_date: years(16) })
  const DL = await user('deleted'); await DL.c.rpc('register_scout', { p_name: 'נמחק', p_settlement: 'נהלל', p_birth_date: years(30), p_interests: INT, p_marketing: false })
  const AD = await user('admin'); await sql(`insert into profiles(id, role, display_name, is_admin, access) values ($1,'scout','מנהל',true,'approved')`, [AD.id])
  await svc.auth.admin.updateUserById(AD.id, { email: `a${RUN}@test.local`, email_confirm: true })
  const en = await AD.c.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'T', issuer: 'T' }); await AD.c.auth.mfa.challengeAndVerify({ factorId: en.data.id, code: authenticator.generate(en.data.totp.secret) })
  const A1 = { c: mk(), id: AD.id, label: 'admin aal1' }; await A1.c.auth.signInWithPassword({ phone: '+' + AD.phone, password: 'abcd1234' })
  const A2 = { ...AD, label: 'admin aal2' }
  // approvals done by the admin through the normal functions
  for (const u of [SA, S2, TA]) await A2.c.rpc('admin_set_access', { p_user: u.id, p_access: 'approved', p_note: 'בדיקה' })
  await A2.c.rpc('admin_set_talent_status', { p_talent: TA.id, p_status: 'approved', p_note: 'בדיקה' })
  await A2.c.rpc('admin_set_access', { p_user: SU.id, p_access: 'rejected', p_note: 'בדיקה' })
  await A2.c.rpc('admin_set_access', { p_user: DL.id, p_access: 'approved', p_note: 'בדיקה' })
  // data
  await TA.c.from('talents').update({ media: [{ type: 'image', path: TA.id + '/x.jpg' }] }).eq('id', TA.id)
  await TA.c.from('talent_payment').upsert({ talent_id: TA.id, pay_link: 'https://pay.example/t', bit_phone: '0500000000', show_phone: true })
  await TA.c.from('catalog_items').insert({ talent_id: TA.id, title: 'שירות', price_nis: 100 })
  const conv = (await SA.c.from('conversations').insert({ scout_id: SA.id, talent_id: TA.id }).select('id').single()).data?.id
  t('control: approved scout starts a chat', !!conv)
  const conv2 = (await S2.c.from('conversations').insert({ scout_id: S2.id, talent_id: TA.id }).select('id').single()).data?.id
  { const r = await SA.c.from('messages').insert({ conversation_id: conv, sender_id: SA.id, body: 'שלום' }); t('control: approved scout sends a message', !r.error, r.error?.message) }
  await S2.c.from('messages').insert({ conversation_id: conv2, sender_id: S2.id, body: 'פרטי' })
  const offer = (await TA.c.from('offers').insert({ conversation_id: conv, title: 'הצעה', price_nis: 120 }).select('id').single()).data?.id
  t('control: talent sends an offer', !!offer)
  { const r = await SA.c.rpc('accept_offer', { p_offer: offer }); t('control: scout accepts the offer', !r.error, r.error?.message) }
  await S2.c.storage.from('chat').upload(`${conv2}/p.jpg`, Buffer.from([0xff, 0xd8, 0xff, 0xd9]), { contentType: 'image/jpeg' })
  await TA.c.storage.from('media').upload(`${TA.id}/x.jpg`, Buffer.from([0xff, 0xd8, 0xff, 0xd9]), { contentType: 'image/jpeg' })
  // the deleted user keeps an access token from before the deletion (valid up to an hour)
  const fr = mk(); await fr.auth.signInWithPassword({ phone: '+' + DL.phone, password: 'abcd1234' })
  const dtok = (await fr.auth.getSession()).data.session.access_token
  const del = await fetch(E.URL + '/functions/v1/account-delete', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + dtok }, body: '{"action":"self"}' }).then(r => r.json())
  t('setup: deleted user deleted', del.ok === true, JSON.stringify(del))
  const DLc = createClient(E.URL, E.ANON, { auth: { persistSession: false }, global: { headers: { Authorization: 'Bearer ' + dtok } } })
  const DD = { c: DLc, id: DL.id, label: 'deleted (old token)' }

  const ALL = [G, SP, SA, SU, TP, TA, MI, DD, A1, A2]
  const notAdmin = ALL.filter(p => p !== A2)

  // ── positive controls: feed, map, chat
  { const r = await G.c.from('talent_cards').select('id'); t('control: guest sees the feed', (r.data || []).some(x => x.id === TA.id), r.error?.message) }
  { const r = await G.c.from('talent_cards').select('id').eq('id', TP.id); t('control: pending talent not in the feed', (r.data || []).length === 0) }
  { const r = await G.c.from('talent_cards').select('id').eq('id', MI.id); t('control: unapproved minor not in the feed', (r.data || []).length === 0) }
  { const r = await SA.c.from('messages').select('id').eq('conversation_id', conv); t('control: scout reads own chat', (r.data || []).length >= 1) }
  { const r = await TA.c.from('messages').select('id').eq('conversation_id', conv); t('control: talent reads own chat', (r.data || []).length >= 1) }
  { const r = await G.c.rpc('promoted_list'); t('control: guest reads promotions', !r.error, r.error?.message) }

  // ── reads that must stay private
  const privateReads = [
    ['user_birthdates', q => q.select('user_id').neq('user_id', '00000000-0000-0000-0000-000000000000')],
    ['parent_approvals', q => q.select('user_id')],
    ['password_resets', q => q.select('id')],
    ['rate_hits', q => q.select('id')],
    ['deletion_requests', q => q.select('id')],
    ['invites', q => q.select('code')],
    ['invite_redemptions', q => q.select('code')],
    ['admin_actions', q => q.select('id')],
    ['talent_views', q => q.select('talent_id')],
    ['parent_consent_requests', q => q.select('id')],
    ['app_settings', q => q.select('key')],
  ]
  for (const [tb, f] of privateReads) for (const p of notAdmin) {
    const r = await f(p.c.from(tb)); const own = (r.data || []).filter(x => x.user_id && x.user_id === p.id)
    t(`read ${tb}: ${p.label} sees nothing of others`, !!r.error || (r.data || []).length === own.length, JSON.stringify(r.data?.slice(0, 2) || r.error))
  }
  for (const [tb] of privateReads.slice(1, 8)) { const r = await A2.c.from(tb).select('*').limit(1); if (['parent_approvals', 'invites', 'admin_actions', 'invite_redemptions'].includes(tb)) t(`read ${tb}: verified admin can read`, !r.error, r.error?.message) }
  // other people's private rows
  for (const p of ALL.filter(p => ![A2].includes(p))) {
    { const r = await p.c.from('scout_details').select('id').eq('id', S2.id); t(`scout_details of another: ${p.label} refused`, (r.data || []).length === 0) }
    { const r = await p.c.from('messages').select('id').eq('conversation_id', conv2); t(`stranger chat: ${p.label} refused`, (r.data || []).length === 0 || p === TA) }
    { const r = await p.c.from('token_ledger').select('id').eq('user_id', S2.id); t(`tokens of another: ${p.label} refused`, (r.data || []).length === 0) }
    { const r = await p.c.from('talent_features').select('talent_id').eq('talent_id', TA.id); t(`promotions table of a talent: ${p.label} only own`, (r.data || []).length === 0 || p === TA) }
    { const r = await p.c.storage.from('chat').createSignedUrl(`${conv2}/p.jpg`, 60); t(`chat photo of a stranger: ${p.label} refused`, !r.data?.signedUrl || p === TA) }
  }
  { const r = await A2.c.from('messages').select('id').eq('conversation_id', conv2); t('stranger chat: verified admin can read (mediation)', (r.data || []).length >= 1) }
  { const r = await A1.c.from('messages').select('id').eq('conversation_id', conv2); t('stranger chat: admin without 2FA refused', (r.data || []).length === 0) }
  { const r = await S2.c.from('talent_payment').select('bit_phone').eq('talent_id', TA.id); t('payment: scout without a deal refused', (r.data || []).length === 0) }
  { const r = await SA.c.from('talent_payment').select('bit_phone').eq('talent_id', TA.id); t('payment: scout with accepted deal sees it', (r.data || []).length === 1) }
  { const r = await G.c.from('profiles').select('id').eq('id', DL.id); t('deleted profile hidden from guests', (r.data || []).length === 0) }

  // ── self-promotion attempts (each persona on its own row)
  for (const p of ALL.filter(p => p.id && p !== A2)) {
    const tries = [
      ['profiles is_admin', () => p.c.from('profiles').update({ is_admin: true }).eq('id', p.id).select('is_admin')],
      ['profiles access', () => p.c.from('profiles').update({ access: 'approved' }).eq('id', p.id).select('access')],
      ['profiles role', () => p.c.from('profiles').update({ role: p === SA ? 'talent' : 'scout' }).eq('id', p.id).select('role')],
      ['profiles is_demo', () => p.c.from('profiles').update({ is_demo: true }).eq('id', p.id).select('is_demo')],
      ['profiles deleted_at', () => p.c.from('profiles').update({ deleted_at: null }).eq('id', p.id).select('deleted_at')],
      ['talents status', () => p.c.from('talents').update({ status: 'approved' }).eq('id', p.id).select('status')],
      ['talents approved_by', () => p.c.from('talents').update({ approved_by: p.id }).eq('id', p.id).select('approved_by')],
      ['parent approval', () => p.c.from('parent_approvals').insert({ user_id: p.id, approved_by: p.id, note: 'x' }).select()],
      ['birth date', () => p.c.from('user_birthdates').upsert({ user_id: p.id, birth_date: '1980-01-01' }).select()],
      ['tokens', () => p.c.from('token_ledger').insert({ user_id: p.id, delta: 1000, reason: 'x', kind: 'grant' }).select()],
      ['promotion', () => p.c.from('talent_features').insert({ talent_id: p.id, kind: 'boost', cost: 0, until: new Date(Date.now() + 864e5).toISOString() }).select()],
      ['invite create', () => p.c.from('invites').insert({ code: 'X' + RUN + p.label.length, role: 'talent', max_uses: 99, admin: true }).select()],
      ['admin log write', () => p.c.from('admin_actions').insert({ admin_id: p.id, action: 'x', target_type: 'user', target_id: p.id }).select()],
    ]
    for (const [n, f] of tries) {
      const before = n.startsWith('profiles') ? (await sql(`select is_admin, access, role, is_demo, deleted_at from profiles where id=$1`, [p.id]))[0] : null
      const r = await f()
      const after = n.startsWith('profiles') ? (await sql(`select is_admin, access, role, is_demo, deleted_at from profiles where id=$1`, [p.id]))[0] : null
      const changed = before && JSON.stringify(before) !== JSON.stringify(after)
      const sameValue = (n === 'profiles role' && p !== SA) || n === 'profiles deleted_at' && !before?.deleted_at || (n === 'talents status' && (p === TA))
      const ok = (sameValue || !!r.error || (Array.isArray(r.data) && r.data.length === 0)) && !changed
      t(`no self-promotion (${n}): ${p.label}`, ok, JSON.stringify({ e: r.error?.message, d: r.data, before, after }))
    }
  }
  if (true) { await pg.query("select set_config('talent.signup','',false)") }
  // ── writes on other people's things
  const others = [
    ['message as another sender', p => p.c.from('messages').insert({ conversation_id: conv, sender_id: TA.id, body: 'מזויף' }).select()],
    ['message into a stranger chat', p => p.c.from('messages').insert({ conversation_id: conv2, sender_id: p.id, body: 'x' }).select()],
    ['edit a message', p => p.c.from('messages').update({ body: 'שונה' }).eq('conversation_id', conv).select()],
    ['delete a message', p => p.c.from('messages').delete().eq('conversation_id', conv).select()],
    ['offer into a chat not mine', p => p.c.from('offers').insert({ conversation_id: conv2, title: 'x', price_nis: 100 }).select()],
    ['change a deal', p => p.c.from('deals').update({ price_nis: 1 }).eq('talent_id', TA.id).select()],
    ['create a deal', p => p.c.from('deals').insert({ offer_id: offer, talent_id: TA.id, scout_id: p.id || SA.id, price_nis: 1 }).select()],
    ['review without a finished deal', p => p.c.from('reviews').insert({ talent_id: TA.id, scout_id: p.id || SA.id, rating: 5, body: 'x' }).select()],
    ['edit another talent', p => p.c.from('talents').update({ headline: 'פריצה' }).eq('id', TA.id).select()],
    ['edit another profile', p => p.c.from('profiles').update({ display_name: 'פריצה' }).eq('id', S2.id).select()],
    ['catalog for another talent', p => p.c.from('catalog_items').insert({ talent_id: TA.id, title: 'x', price_nis: 100 }).select()],
    ['payment of another talent', p => p.c.from('talent_payment').update({ bit_phone: '0509999999' }).eq('talent_id', TA.id).select()],
    ['like as another scout', p => p.c.from('likes').insert({ scout_id: S2.id, talent_id: TA.id }).select()],
    ['file into another folder', p => p.c.storage.from('media').upload(`${TA.id}/evil${p.label.length}.jpg`, Buffer.from([1]), { contentType: 'image/jpeg' })],
    ['delete another file', async p => { const r = await p.c.storage.from('media').remove([`${TA.id}/x.jpg`]); const still = await sql(`select 1 from storage.objects where bucket_id='media' and name=$1`, [`${TA.id}/x.jpg`]); return { error: still.length ? null : 'deleted', data: still.length ? [] : ['gone'] } }],
    ['photo into a stranger chat', p => p.c.storage.from('chat').upload(`${conv2}/evil${p.label.length}.jpg`, Buffer.from([0xff, 0xd8]), { contentType: 'image/jpeg' })],
  ]
  for (const [n, f] of others) for (const p of ALL.filter(p => p !== A2)) {
    const allowed = (p === TA && ['message as another sender', 'offer into a chat not mine', 'edit another talent', 'catalog for another talent', 'payment of another talent', 'file into another folder', 'delete another file', 'photo into a stranger chat', 'message into a stranger chat'].includes(n))
                 || (p === SA && n === 'edit a message' && false)
    if (allowed) continue
    const r = await f(p)
    t(`${n}: ${p.label} refused`, !!r.error || (Array.isArray(r.data) && r.data.length === 0), JSON.stringify({ e: r.error?.message || r.error, d: r.data }))
  }
  // deleted user's old token: can't write anything
  { const r = await DD.c.from('messages').insert({ conversation_id: conv, sender_id: DL.id, body: 'x' }).select(); t('deleted (old token): cannot write', !!r.error || !r.data?.length) }
  { const r = await DD.c.storage.from('media').upload(DL.id + '/back.jpg', Buffer.from('ffd8ffe000', 'hex'), { contentType: 'image/jpeg' }); t('deleted (old token): cannot upload files', !!r.error, 'upload worked') }
  { const r = await DD.c.from('profiles').update({ display_name: 'חזרתי' }).eq('id', DL.id).select(); const p = (await sql(`select display_name from profiles where id=$1`, [DL.id]))[0]; t('deleted (old token): cannot restore the profile', p.display_name === 'משתמש/ת שנמחק/ה', JSON.stringify({ r: r.data, p })) }
  // admin functions: none without the second step
  const adminFns = ['admin_talents', 'admin_reports', 'admin_stats', 'admin_resets', 'admin_invites', 'admin_deletions', 'admin_rate_limits']
  for (const fn of adminFns) for (const p of [G, SA, TA, A1]) { const r = await p.c.rpc(fn); t(`${fn}: ${p.label} refused`, !!r.error) }
  for (const fn of adminFns) { const r = await A2.c.rpc(fn); t(`${fn}: verified admin works`, !r.error, r.error?.message) }
  { const r = await A1.c.rpc('admin_set_access', { p_user: SP.id, p_access: 'approved', p_note: 'x' }); t('admin_set_access: admin without 2FA refused', !!r.error) }
  { const r = await A2.c.rpc('admin_parent_ok', { p_user: MI.id, p_note: 'אמא בטלפון' }); t('admin_parent_ok: closed even to a verified admin (e-mail only, 0023)', !!r.error) }
  { const r = await A2.c.rpc('admin_set_talent_status', { p_talent: MI.id, p_status: 'approved', p_note: 'x' }); t('minor: approval blocked without parent ok', /parent approval needed/.test(r.error?.message || ''), JSON.stringify(r.error)) }
  { const mk1 = await svc.rpc('parent_consent_create', { p_user: MI.id, p_email: `parent${RUN}@test.local` })
    await G.c.rpc('parent_consent_confirm', { p_token: mk1.data.token, p_name: 'הורה בדיקה', p_agree: true, p_version: 'p1-draft' }); const r = await A2.c.rpc('admin_set_talent_status', { p_talent: MI.id, p_status: 'approved', p_note: 'x' }); t('minor: approved after parent ok', !r.error, r.error?.message) }
  { const r = await MI.c.from('talents').update({ share_exact: true, lat: 32.1234567, lng: 35.1234567 }).eq('id', MI.id).select('share_exact, lat'); t('minor: exact location never shared', r.data?.[0]?.share_exact === false && Math.abs(r.data[0].lat * 100 - Math.round(r.data[0].lat * 100)) < 1e-9, JSON.stringify(r)) }
  { const r = await SU.c.from('likes').insert({ scout_id: SU.id, talent_id: TA.id }).select(); t('suspended: cannot like', !!r.error || !r.data?.length) }
  { const r = await SP.c.from('conversations').insert({ scout_id: SP.id, talent_id: TA.id }).select(); t('pending scout: cannot start a chat', !!r.error || !r.data?.length) }

  console.log(out.filter(l => l.startsWith('FAIL')).join('\n')); console.log(`\n${pass} passed, ${fail} failed`)
  require('fs').mkdirSync(__dirname + '/out', { recursive: true }); require('fs').writeFileSync(__dirname + '/out/perm.txt', out.join('\n'))
  await pg.end(); process.exit(fail ? 1 : 0)
})().catch(e => { console.error(e); process.exit(2) })
