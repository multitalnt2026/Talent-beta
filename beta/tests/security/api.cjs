// API-level tests against the LOCAL Supabase stack (test users only).
const { createClient } = require('@supabase/supabase-js')
const E = require('./env.cjs')
const { Client } = require('pg')
const FN = E.URL + '/functions/v1/'
const mk = () => createClient(E.URL, E.ANON, { auth: { persistSession: false, autoRefreshToken: false } })
const svc = createClient(E.URL, E.SVC, { auth: { persistSession: false } })
let pass = 0, fail = 0; const out = []
const t = (name, ok, info = '') => { ok ? pass++ : fail++; out.push(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ' :: ' + info}`) }
const rnd = () => '9725' + String(Math.floor(10000000 + Math.random() * 89999999))
const pg = new Client({ connectionString: E.DB })
const sql = (q, a) => pg.query(q, a).then(r => r.rows)
const sleep = ms => new Promise(r => setTimeout(r, ms))
async function mailCode(to) {
  for (let i = 0; i < 20; i++) {
    const r = await fetch(E.MAIL + '/api/v1/search?query=' + encodeURIComponent('to:' + to)).then(r => r.json())
    const m = r.messages?.[0]
    if (m) { const full = await fetch(E.MAIL + '/api/v1/message/' + m.ID).then(r => r.json()); await fetch(E.MAIL + '/api/v1/messages', { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ IDs: [m.ID] }) }); return (full.Text || full.HTML).match(/\b(\d{6})\b/)?.[1] }
    await sleep(300)
  }
  return null
}
async function newUser(pw = 'abcd1234') {
  const c = mk(); const phone = rnd()
  const r = await c.auth.signUp({ phone: '+' + phone, password: pw })
  return { c, phone, id: r.data.user?.id, err: r.error?.message, session: r.data.session }
}
const call = async (fn, body, jwt) => {
  const r = await fetch(FN + fn, { method: 'POST', headers: { 'content-type': 'application/json', ...(jwt ? { authorization: 'Bearer ' + jwt } : {}), origin: 'http://localhost:4173' }, body: JSON.stringify(body) })
  return { status: r.status, body: await r.json().catch(() => ({})) }
}
const years = (n, d = 0) => { const x = new Date(); x.setFullYear(x.getFullYear() - n); x.setDate(x.getDate() + d); return x.toISOString().slice(0, 10) }
const INT = ['crafts', 'beauty', 'sport']

;(async () => {
  await pg.connect(); await pg.query("select set_config('talent.signup','1',false)")
  // ── sign-up, password rules (server)
  { const u = await newUser('abcdefgh'); t('signup: letters only rejected by Auth', !!u.err) }
  { const u = await newUser('1234567'); t('signup: 7 chars rejected by Auth', !!u.err) }
  const A = await newUser()
  t('signup scout: account created with session', !!A.session, A.err)
  { const d = await mk().auth.signUp({ phone: '+' + A.phone, password: 'abcd1234' }); t('signup: same phone again fails', !!d.error) }
  // an account opened with an e-mail address only can't become a scout or a talent (0022)
  { const em = `mailonly${Date.now()}@test.local`
    const cu = await svc.auth.admin.createUser({ email: em, password: 'abcd1234', email_confirm: true })
    const M = mk(); const si = await M.auth.signInWithPassword({ email: em, password: 'abcd1234' })
    t('email-only: can sign in', !si.error, si.error?.message)
    const rs = await M.rpc('register_scout', { p_name: 'בדיקה', p_settlement: 'חדרה', p_birth_date: years(30), p_interests: INT, p_marketing: false })
    t('email-only: scout sign-up refused', !!rs.error && /phone needed/.test(rs.error.message), rs.error?.message || 'allowed')
    const rt = await M.rpc('register_talent', { p_code: 'TL-NOPE00', p_name: 'בדיקה', p_settlement: 'חדרה', p_marketing: false, p_employees: 0, p_declared: true, p_birth_date: years(30) })
    t('email-only: talent sign-up refused', !!rt.error && /phone needed/.test(rt.error.message), rt.error?.message || 'allowed')
    const pr = await sql('select count(*)::int n from profiles where id = $1', [cu.data.user.id]); t('email-only: no profile created', pr[0].n === 0)
    const hp = await M.rpc('has_phone'); t('email-only: has_phone not callable from the app', !!hp.error) }
  // add + verify email
  const email = `t${Date.now()}@test.local`
  { const r = await A.c.auth.updateUser({ email }); t('email: change requested', !r.error, r.error?.message)
    const code = await mailCode(email); t('email: code arrives (6 digits)', !!code)
    const v = await A.c.auth.verifyOtp({ email, token: code, type: 'email_change' }); t('email: verified with code', !v.error, v.error?.message)
    const { data } = await A.c.auth.getUser(); t('email: confirmed on the account', data.user?.email === email && !!data.user?.email_confirmed_at) }
  { const r = await A.c.rpc('register_scout', { p_name: 'בודק', p_settlement: 'נהלל', p_birth_date: years(15), p_interests: INT, p_marketing: false }); t('age: scout 15 rejected', /under 16/.test(r.error?.message || ''), JSON.stringify(r)) }
  { const r = await A.c.rpc('register_scout', { p_name: 'בודק', p_settlement: 'נהלל', p_birth_date: years(16, -1), p_interests: INT, p_marketing: false }); t('age: scout 16 accepted', r.data === 'scout', JSON.stringify(r)) }
  { const r = await A.c.rpc('register_scout', { p_name: 'בודק', p_settlement: 'נהלל', p_birth_date: years(17), p_interests: INT, p_marketing: false }); t('signup: double submit returns same role', r.data === 'scout', JSON.stringify(r)) }

  // ── invite codes
  const RUN = Date.now().toString(36).toUpperCase(); const TOK = 'TOK' + RUN, AOK = 'AOK' + RUN
  await sql(`insert into invites(code, role, max_uses, uses, admin) values ($1,'talent',5,0,false),($2,'talent',5,0,true)`, [TOK, AOK])
  { const r = await mk().rpc('check_invite_code', { p_code: TOK }); t('invite: guest cannot check codes', !!r.error) }
  const B = await newUser()
  { const r = await B.c.rpc('check_invite_code', { p_code: AOK }); t('invite: admin code answers talent, not admin', r.data?.ok === true && r.data?.role === 'talent', JSON.stringify(r)) }
  let last
  for (let i = 0; i < 5; i++) last = await B.c.rpc('check_invite_code', { p_code: 'WRONG' + i })
  t('invite: 5th wrong code -> wait', last.data?.ok === false && last.data?.wait > 0, JSON.stringify(last))
  { const r = await B.c.rpc('check_invite_code', { p_code: TOK }); t('invite: blocked even with right code', r.data?.ok === false && r.data?.wait > 0, JSON.stringify(r)) }
  { const r = await B.c.rpc('register_talent', { p_code: TOK, p_name: 'בודק', p_settlement: 'נהלל', p_marketing: false, p_employees: 1, p_declared: true, p_birth_date: years(30) }); t('invite: register_talent also blocked', /too many attempts/.test(r.error?.message || ''), JSON.stringify(r)) }
  const C = await newUser()
  { const r = await C.c.rpc('register_talent', { p_code: 'NOPE', p_name: 'בודק', p_settlement: 'נהלל', p_marketing: false, p_employees: 1, p_declared: true, p_birth_date: years(30) }); t('invite: wrong code in sign-up returns null', r.data === null && !r.error, JSON.stringify(r))
    const n = await sql(`select count(*)::int n from rate_hits where key=$1`, [C.id]); t('invite: wrong code in sign-up is counted', n[0].n === 1) }
  { const r = await C.c.rpc('register_talent', { p_code: TOK, p_name: 'בודק', p_settlement: 'נהלל', p_marketing: false, p_employees: 1, p_declared: true, p_birth_date: years(15) }); t('age: talent 15 rejected', /under 16/.test(r.error?.message || ''), JSON.stringify(r)) }
  { const r = await C.c.rpc('register_talent', { p_code: TOK, p_name: 'בודק', p_settlement: 'נהלל', p_marketing: false, p_employees: 1, p_declared: true, p_birth_date: years(30) }); t('signup talent with code', r.data === 'talent', JSON.stringify(r)) }
  { const r = await mk().rpc('redeem_invite', { p_code: TOK, p_name: 'x', p_settlement: 'x', p_marketing: false }); t('redeem_invite closed to guests', !!r.error) }
  { const D = await newUser(); const r = await D.c.rpc('redeem_invite', { p_code: TOK, p_name: 'בודק', p_settlement: 'נהלל', p_marketing: false }); t('redeem_invite closed to users', !!r.error, JSON.stringify(r)) }

  // ── admin (aal2) setup: make an admin with TOTP via SQL flags + MFA enroll
  const ADM = await newUser()
  await sql(`insert into profiles(id, role, display_name, is_admin, access) values ($1,'scout','מנהל בדיקה',true,'approved')`, [ADM.id])
  await svc.auth.admin.updateUserById(ADM.id, { email: `admin${Date.now()}@test.local`, email_confirm: true })
  const { authenticator } = require('otplib')
  const en = await ADM.c.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Talent Admin', issuer: 'Talent Admin' }); if (en.error) throw new Error('enroll: ' + en.error.message)
  const fid = en.data.id
  { const r = await ADM.c.auth.mfa.challengeAndVerify({ factorId: fid, code: authenticator.generate(en.data.totp.secret) }); t('admin: TOTP enrolled', !r.error, r.error?.message) }
  const ADM1 = mk(); await ADM1.auth.signInWithPassword({ phone: '+' + ADM.phone, password: 'abcd1234' })
  { const r = await ADM1.rpc('admin_rate_limits'); t('admin without 2FA: rate view refused', /admins only/.test(r.error?.message || ''), JSON.stringify(r)) }
  { const r = await ADM.c.rpc('admin_rate_limits'); t('admin 2FA: rate view lists blocked user', (r.data || []).some(x => x.user_id === B.id && x.wait_seconds > 0), JSON.stringify(r).slice(0, 200)) }
  { const r = await ADM.c.rpc('admin_rate_release', { p_kind: 'invite', p_key: B.id, p_note: 'בדיקה' }); t('admin: release block', !r.error, r.error?.message)
    const q = await B.c.rpc('check_invite_code', { p_code: TOK }); t('invite: works after release', q.data?.ok === true, JSON.stringify(q))
    const lg = await sql(`select count(*)::int n from admin_actions where action='rate_released' and target_id=$1`, [B.id]); t('admin: release logged', lg[0].n === 1) }

  // ── email password reset (official Auth flow)
  { const other = mk(); await other.auth.signInWithPassword({ phone: '+' + A.phone, password: 'abcd1234' })
    const r = await mk().auth.resetPasswordForEmail(email); t('reset: email requested', !r.error, r.error?.message)
    const r2 = await mk().auth.resetPasswordForEmail('nobody' + Date.now() + '@test.local'); t('reset: unknown email gives same answer', !r2.error, r2.error?.message)
    const code = await mailCode(email); t('reset: code arrives', !!code)
    const W = mk(); const bad = await W.auth.verifyOtp({ email, token: '000000', type: 'recovery' }); t('reset: wrong code refused', !!bad.error)
    const v = await W.auth.verifyOtp({ email, token: code, type: 'recovery' }); t('reset: code accepted', !v.error, v.error?.message)
    const v2 = await mk().auth.verifyOtp({ email, token: code, type: 'recovery' }); t('reset: code is single-use', !!v2.error)
    const u = await W.auth.updateUser({ password: 'newpass99' }); t('reset: new password saved', !u.error, u.error?.message)
    const so = await W.auth.signOut({ scope: 'others' }); t('reset: other devices signed out', !so.error, so.error?.message)
    const ref = await other.auth.refreshSession(); t('reset: old device session ended', !!ref.error)
    const old = await mk().auth.signInWithPassword({ phone: '+' + A.phone, password: 'abcd1234' }); t('reset: old password refused', !!old.error)
    const nw = await mk().auth.signInWithPassword({ phone: '+' + A.phone, password: 'newpass99' }); t('reset: new password works', !nw.error, nw.error?.message) }
  // admin: email recovery must not change the password without the authenticator code
  { const ae = (await svc.auth.admin.getUserById(ADM.id)).data.user.email
    await mk().auth.resetPasswordForEmail(ae); const code = await mailCode(ae)
    const W = mk(); const v = await W.auth.verifyOtp({ email: ae, token: code, type: 'recovery' })
    t('admin: the recovery code from the e-mail never signs in', !!v.error && !v.data?.session, 'admin recovery code worked')
    const u = await W.auth.updateUser({ password: 'hacked999' }); t('admin: email reset alone cannot set a password', !!u.error, 'password changed') }

  // ── manual reset (admin approves) via the server function
  { const E2 = await newUser(); const token = 'x'.repeat(40)
    const id = (await mk().rpc('request_password_reset', { p_phone: '0' + E2.phone.slice(3), p_token: token })).data
    t('manual reset: requested', !!id)
    const pre = await call('password-reset', { id, token, password: 'good1234x' }); t('manual reset: refused before approval', pre.body.error === 'reset not approved', JSON.stringify(pre))
    await ADM.c.rpc('admin_decide_reset', { p_id: id, p_approve: true, p_note: 'בדיקה' })
    const weak = await call('password-reset', { id, token, password: 'abc' + E2.phone.slice(-7) }); t('manual reset: password with phone refused', weak.body.error === 'weak password', JSON.stringify(weak))
    const wrongTok = await call('password-reset', { id, token: 'y'.repeat(40), password: 'good1234x' }); t('manual reset: wrong token refused', wrongTok.body.error === 'reset not approved', JSON.stringify(wrongTok))
    const okr = await call('password-reset', { id, token, password: 'good1234x' }); t('manual reset: password set', okr.body.ok === true, JSON.stringify(okr))
    const ref = await E2.c.auth.refreshSession(); t('manual reset: old sessions ended', !!ref.error)
    const again = await call('password-reset', { id, token, password: 'good1234y' }); t('manual reset: single use', again.body.error === 'reset not approved')
    const nw = await mk().auth.signInWithPassword({ phone: '+' + E2.phone, password: 'good1234x' }); t('manual reset: new password works', !nw.error, nw.error?.message) }
  // shared cap removed: 120 requests for other numbers don't block a new one
  { for (let i = 0; i < 120; i++) await mk().rpc('request_password_reset', { p_phone: rnd(), p_token: 'z'.repeat(40) })
    const r = await mk().rpc('request_password_reset', { p_phone: rnd(), p_token: 'z'.repeat(40) }); t('manual reset: no shared cap', !!r.data && !r.error, JSON.stringify(r)) }

  // ── sign out everywhere
  { const F = await newUser(); const F2 = mk(); await F2.auth.signInWithPassword({ phone: '+' + F.phone, password: 'abcd1234' })
    await F.c.auth.signOut({ scope: 'global' }); const r = await F2.auth.refreshSession(); t('sign out of all devices', !!r.error) }

  // ── account deletion
  {
    const S = await newUser(); await S.c.rpc('register_scout', { p_name: 'למחיקה', p_settlement: 'נהלל', p_birth_date: years(30), p_interests: INT, p_marketing: false })
    await sql(`update profiles set access='approved' where id=$1`, [S.id])
    // a talent to chat with
    const Tl = C // talent from above
    await sql(`update talents set status='approved' where id=$1`, [Tl.id]).catch(async()=>{ await ADM.c.rpc('admin_set_talent_status',{p_talent:Tl.id,p_status:'approved',p_note:'בדיקה'}) })
    const conv = (await S.c.from('conversations').insert({ scout_id: S.id, talent_id: Tl.id }).select('id').single()).data?.id
    t('deletion setup: conversation', !!conv)
    await S.c.from('messages').insert({ conversation_id: conv, sender_id: S.id, body: 'שלום' })
    const img = `${conv}/test.jpg`; const up = await S.c.storage.from('chat').upload(img, Buffer.from([0xff, 0xd8, 0xff, 0xd9]), { contentType: 'image/jpeg' })
    t('deletion setup: chat photo', !up.error, up.error?.message)
    await S.c.from('messages').insert({ conversation_id: conv, sender_id: S.id, kind: 'image', media_path: img })
    const av = await S.c.storage.from('media').upload(`${S.id}/a.jpg`, Buffer.from([0xff, 0xd8, 0xff, 0xd9]), { contentType: 'image/jpeg' })
    t('deletion setup: media file', !av.error, av.error?.message)
    await sql(`insert into user_birthdates(user_id,birth_date) values ($1,'1990-01-01') on conflict do nothing`, [S.id])
    // chat photo access
    { const u = await S.c.storage.from('chat').createSignedUrl(img, 300); t('chat photo: sender gets a link', !!u.data?.signedUrl)
      const tl = mk(); await tl.auth.signInWithPassword({ phone: '+' + Tl.phone, password: 'abcd1234' })
      const u2 = await tl.storage.from('chat').createSignedUrl(img, 300); t('chat photo: other side gets a link', !!u2.data?.signedUrl)
      const X = await newUser(); const u3 = await X.c.storage.from('chat').createSignedUrl(img, 300); t('chat photo: stranger refused', !u3.data?.signedUrl)
      const u4 = await mk().storage.from('chat').createSignedUrl(img, 300); t('chat photo: guest refused', !u4.data?.signedUrl)
      const pub = await fetch(E.URL + '/storage/v1/object/public/chat/' + img); t('chat photo: no public link', pub.status >= 400)
      const raw = await fetch(E.URL + '/storage/v1/object/chat/' + img, { headers: { apikey: E.ANON } }); t('chat photo: direct path without login refused', raw.status >= 400) }
    // open deal blocks
    const offer = (await sql(`insert into offers(conversation_id, title, price_nis) values ($1,'בדיקה',100) returning id`, [conv]).catch(e => [{ err: e.message }]))[0]
    if (offer.err) out.push('INFO offers insert: ' + offer.err)
    const deal = offer.id ? (await sql(`insert into deals(offer_id,talent_id,scout_id,price_nis) values ($1,$2,$3,100) returning id`, [offer.id, Tl.id, S.id]))[0].id : null
    const fresh = mk(); await fresh.auth.signInWithPassword({ phone: '+' + S.phone, password: 'abcd1234' })
    const tok = (await fresh.auth.getSession()).data.session.access_token
    if (deal) { const r = await call('account-delete', { action: 'self' }, tok); t('deletion: open deal blocks', r.status === 409 && r.body.error === 'open deal', JSON.stringify(r))
      await sql(`update deals set cancelled_at=now(), cancelled_by='scout' where id=$1`, [deal]) }
    { const r = await call('account-delete', { action: 'self' }); t('deletion: needs sign-in', r.status === 401) }
    // a session that did not come from a password sign-in (e.g. a reset link) is not enough
    { const se = `del${Date.now()}@test.local`; await svc.auth.admin.updateUserById(S.id, { email: se, email_confirm: true }); await mk().auth.resetPasswordForEmail(se); const code = await mailCode(se)
      const W = mk(); await W.auth.verifyOtp({ email: se, token: code, type: 'recovery' }); const wt = (await W.auth.getSession()).data.session.access_token
      const r = await call('account-delete', { action: 'self' }, wt); t('deletion: needs a fresh password sign-in', r.status === 403 && r.body.error === 'reauth needed', JSON.stringify(r)) }
    const r = await call('account-delete', { action: 'self' }, tok); t('deletion: done', r.status === 200 && r.body.ok, JSON.stringify(r))
    const au = (await sql(`select deleted_at, phone, email, encrypted_password from auth.users where id=$1`, [S.id]))[0]
    t('deletion: sign-in account deleted', !au || !!au.deleted_at, JSON.stringify(au && { deleted: !!au.deleted_at, phone: !!au.phone, email: !!au.email }))
    const li = await mk().auth.signInWithPassword({ phone: '+' + S.phone, password: 'abcd1234' }); t('deletion: cannot sign in', !!li.error)
    const ref = await S.c.auth.refreshSession(); t('deletion: devices signed out', !!ref.error)
    const re = await mk().auth.signUp({ phone: '+' + S.phone, password: 'abcd1234' }); t('deletion: phone number free again', !re.error, re.error?.message)
    const p = (await sql(`select display_name, avatar_url, settlement, deleted_at from profiles where id=$1`, [S.id]))[0]
    t('deletion: profile anonymised', p && p.display_name === 'משתמש/ת שנמחק/ה' && !p.settlement && !!p.deleted_at, JSON.stringify(p))
    const bd = await sql(`select 1 from user_birthdates where user_id=$1`, [S.id]); t('deletion: birth date deleted', bd.length === 0)
    const msgs = await sql(`select kind, body, media_path from messages where conversation_id=$1 order by created_at`, [conv])
    t('deletion: messages kept for the other side, photo removed', msgs.filter(m => m.kind !== 'offer').length === 2 && msgs.every(m => !m.media_path) && msgs.some(m => m.body === 'שלום'), JSON.stringify(msgs))
    const objs = await sql(`select name, bucket_id from storage.objects where (bucket_id='media' and name like $1) or (bucket_id='chat' and name=$2)`, [S.id + '/%', img])
    t('deletion: files removed from storage', objs.length === 0, JSON.stringify(objs))
    const req = await sql(`select status from deletion_requests where user_id=$1`, [S.id]); t('deletion: request recorded as done', req[0]?.status === 'done')
    const feed = await mk().from('profiles').select('id').eq('id', S.id); t('deletion: profile hidden from guests', (feed.data || []).length === 0)
  }
  // support deletion by admin; last admin protected
  { const G = await newUser(); await G.c.rpc('register_scout', { p_name: 'תמיכה', p_settlement: 'נהלל', p_birth_date: years(30), p_interests: INT, p_marketing: false })
    const at = (await ADM.c.auth.getSession()).data.session.access_token
    const a1 = (await ADM1.auth.getSession()).data.session.access_token
    const r0 = await call('account-delete', { action: 'support', user_id: G.id, note: 'בקשה בטלפון' }, a1); t('support deletion: admin without 2FA refused', r0.status === 403)
    const r1 = await call('account-delete', { action: 'support', user_id: G.id, note: '' }, at); t('support deletion: note required', r1.body.error === 'note needed')
    const r = await call('account-delete', { action: 'support', user_id: G.id, note: 'בקשה בטלפון' }, at); t('support deletion: done', r.body.status === 'done', JSON.stringify(r))
    const lg = await sql(`select count(*)::int n from admin_actions where action='deletion_support' and target_id=$1`, [G.id]); t('support deletion: logged', lg[0].n === 1)
    const dl = await ADM.c.rpc('admin_deletions'); t('admin: deletion list', (dl.data || []).some(x => x.user_id === G.id && x.status === 'done'), JSON.stringify(dl.error))
    const n = (await sql(`select count(*)::int n from profiles where is_admin and not is_demo and deleted_at is null`))[0].n
    if (n === 1) { const fr = mk(); await fr.auth.signInWithPassword({ phone: '+' + ADM.phone, password: 'abcd1234' }); const tk = (await fr.auth.getSession()).data.session.access_token
      const rr = await call('account-delete', { action: 'self' }, tk); t('deletion: last admin cannot delete', rr.status === 409 && rr.body.error === 'last admin', JSON.stringify(rr)) }
    else { await pg.query('begin'); await pg.query(`update profiles set is_admin=false where is_admin and id<>$1`, [ADM.id])
      const b = (await sql(`select public.deletion_block($1) b`, [ADM.id]))[0].b; await pg.query('rollback')
      t('deletion: last admin cannot delete', b === 'last admin', String(b)) } }

  console.log(out.join('\n')); console.log(`\n${pass} passed, ${fail} failed`)
  await pg.end(); process.exit(fail ? 1 : 0)
})().catch(e => { console.error(e); process.exit(2) })
