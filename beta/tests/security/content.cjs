// Content rules (0027): automatic deletion of posts and files, kept numbers, open reports, the catalog limit,
// "טאלנט פרו" and what happens when it ends. LOCAL stack, test users only.
// The content-cleanup server function must be running (supabase functions serve).
const { createClient } = require('@supabase/supabase-js')
const { Client } = require('pg')
const { authenticator } = require('otplib')
const E = require('./env.cjs')
const FN = E.URL + '/functions/v1/content-cleanup'
const mk = () => createClient(E.URL, E.ANON, { auth: { persistSession: false, autoRefreshToken: false } })
const svc = createClient(E.URL, E.SVC, { auth: { persistSession: false } })
let pass = 0, fail = 0
const t = (name, ok, info = '') => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' :: ' + String(info).slice(0, 300))) }
const pg = new Client({ connectionString: E.DB }); const sql = (q, a) => pg.query(q, a).then(r => r.rows)
const RUN = Date.now().toString(36).toUpperCase()
const rnd = () => '9725' + String(Math.floor(10000000 + Math.random() * 89999999))
const JPG = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP////////////////////////////////////////////////////////////////////////////////////8AAAsIAAEAAQEBEQD/xAAUAAEAAAAAAAAAAAAAAAAAAAAD/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQAAPwBH/9k=', 'base64')

async function user(label) {
  const c = mk(); const phone = rnd()
  const r = await c.auth.signUp({ phone: '+' + phone, password: 'abcd1234' })
  return { c, phone, id: r.data.user?.id, label, jwt: r.data.session?.access_token }
}
async function talent(label) {
  const u = await user(label)
  const r = await u.c.rpc('register_talent', { p_code: 'CR' + RUN, p_name: label, p_settlement: 'נהלל', p_marketing: false, p_employees: 0, p_declared: true, p_birth_date: '1990-01-01' })
  if (r.error) throw new Error('register: ' + r.error.message)
  await sql('set session_replication_role = replica')
  await sql(`update talents set status = 'approved', category_id = 'crafts', media = $2 where id = $1`, [u.id, JSON.stringify([{ path: u.id + '/p.jpg', type: 'image' }])])
  await sql(`update profiles set access = 'approved' where id = $1`, [u.id])
  await sql('set session_replication_role = origin')
  await svc.storage.from('media').upload(u.id + '/p.jpg', JPG, { contentType: 'image/jpeg', upsert: true })
  return u
}
const put = (path, ct = 'image/jpeg') => svc.storage.from('media').upload(path, JPG, { contentType: ct, upsert: true }).then(r => { if (r.error) throw new Error('upload ' + r.error.message) })
const exists = (path, b = 'media') => sql('select 1 from storage.objects where bucket_id = $1 and name = $2', [b, path]).then(r => r.length > 0)
// a post with its video and cover in storage; the server sets its expiry
async function post(u, kind = 'reel', files = true) {
  const id = require('crypto').randomUUID(); const p = `${u.id}/${id}.mp4`, c = `${u.id}/${id}-c.jpg`
  if (files) { await put(p, 'video/mp4'); await put(c) }
  await sql(`insert into media_posts(id, talent_id, kind, storage_path, media_type, cover_path, size_bytes) values ($1,$2,$3,$4,'video',$5,1000)`, [id, u.id, kind, p, c])
  return { id, p, c }
}
// move a post's time without waiting (the server protects these columns; the test uses its flags)
const setExpiry = async (id, when) => { await sql(`select set_config('talent.extend_post', $1, false)`, [id]); await sql(`update media_posts set expires_at = ${when} where id = $1`, [id]); await sql(`select set_config('talent.extend_post', '', false)`) }
// the upload time is protected by a trigger too: the test moves it with triggers off (local stack only)
const backdate = async (id, ago) => { await sql('set session_replication_role = replica'); await sql(`update media_posts set created_at = now() - interval '${ago}' where id = $1`, [id]); await sql('set session_replication_role = origin') }
const flags = async q => { await sql(`select set_config('talent.content_flags', '1', false)`); await sql(q); await sql(`select set_config('talent.content_flags', '', false)`) }
const alive = id => sql('select 1 from media_posts where id = $1', [id]).then(r => r.length > 0)
let KEY
const call = (body, headers = {}) => fetch(FN, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
  .then(async r => ({ status: r.status, body: await r.json().catch(() => ({})) }))
const runNow = () => call({ mode: 'run' }, { 'x-cleanup-key': KEY })

;(async () => {
  await pg.connect()
  await sql(`insert into invites(code, role, max_uses, uses) values ($1,'talent',50,0)`, ['CR' + RUN])
  KEY = (await sql('select token from cleanup_key where id = 1'))[0].token
  // an admin with a two-step sign-in
  const AD = await user('admin'); await sql(`insert into profiles(id, role, display_name, is_admin, access) values ($1,'scout','מנהל',true,'approved')`, [AD.id])
  await svc.auth.admin.updateUserById(AD.id, { email: `c${RUN.toLowerCase()}@test.local`, email_confirm: true })
  const en = await AD.c.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'C', issuer: 'C' }); await AD.c.auth.mfa.challengeAndVerify({ factorId: en.data.id, code: authenticator.generate(en.data.totp.secret) })
  const A = AD.c; const AJWT = (await A.auth.getSession()).data.session.access_token
  // everything due from earlier test runs goes first, so the counts below are this run's
  await runNow()

  // ── 0. the rules are in one place and the server uses them
  { const r = await sql(`select key, value from content_rules where key in ('story_hours','reel_days','catalog_free_limit','pro_keep_reels')`)
    const m = Object.fromEntries(r.map(x => [x.key, Number(x.value)]))
    t('rules: story 24h, reel 14 days, catalog 5, keep 20', m.story_hours === 24 && m.reel_days === 14 && m.catalog_free_limit === 5 && m.pro_keep_reels === 20, JSON.stringify(m)) }
  const T = await talent('מוחק'); const S = await user('צופה')
  await sql(`insert into profiles(id, role, display_name, access) values ($1,'scout','צופה','approved')`, [S.id])
  { const p = await post(T, 'reel'); const s = await post(T, 'story')
    const r = await sql(`select kind, round(extract(epoch from expires_at - created_at) / 3600) h from media_posts where id = any($1)`, [[p.id, s.id]])
    const h = Object.fromEntries(r.map(x => [x.kind, Number(x.h)]))
    t('new reel expires in 14 days, story in 24 hours', h.reel === 336 && h.story === 24, JSON.stringify(h)) }

  // ── 1. a minute before and after expiry
  const before = await post(T); await setExpiry(before.id, "now() + interval '1 minute'")
  const after = await post(T)
  // numbers on the post that goes: 1 view, 1 like, 1 comment from someone else (while it was live)
  await sql(`insert into talent_views(talent_id, viewer_id, post_id) values ($1, $2, $3)`, [T.id, S.id, after.id])
  await sql(`insert into post_likes(post_id, user_id) values ($1, $2)`, [after.id, S.id])
  await sql(`insert into post_comments(post_id, user_id, body) values ($1, $2, 'יפה')`, [after.id, S.id])
  await setExpiry(after.id, "now() - interval '1 minute'")
  const stats0 = (await T.c.rpc('my_talent_stats')).data
  // dry run: lists, deletes nothing
  { const r = await call({ mode: 'dry' }, { authorization: 'Bearer ' + AJWT })
    t('dry run: lists the expired post', r.status === 200 && (r.body.posts || []).some(p => p.id === after.id), JSON.stringify(r.body).slice(0, 200))
    t('dry run: deletes nothing', await alive(after.id) && await exists(after.p) && r.body.dry_run === true) }
  { const r = await runNow(); t('run: answers with what it deleted', r.status === 200 && r.body.posts_deleted >= 1, JSON.stringify(r.body)) }
  t('a minute before expiry: kept', await alive(before.id) && await exists(before.p))
  t('a minute after expiry: record deleted', !(await alive(after.id)))
  t('a minute after expiry: video and cover deleted from storage', !(await exists(after.p)) && !(await exists(after.c)))
  { const s1 = (await T.c.rpc('my_talent_stats')).data
    t("talent's numbers didn't drop (views, likes, comments)", s1.reel_views === stats0.reel_views && s1.post_likes === stats0.post_likes && s1.comments === stats0.comments && s1.reel_views_30 === stats0.reel_views_30, JSON.stringify([stats0, s1]))
    const a = await sql('select views, likes, comments from post_archive where post_id = $1', [after.id])
    t('kept numbers have no viewer identity', a.length === 1 && a[0].views === 1 && Object.keys(a[0]).length === 3) }

  // ── 2. a reel extended with tokens
  { const p = await post(T); await setExpiry(p.id, "now() - interval '1 minute'")
    await sql(`insert into token_ledger(user_id, delta, kind, reason) values ($1, 100, 'admin', 'בדיקה')`, [T.id])
    await setExpiry(p.id, "now() + interval '1 hour'")
    const b = await T.c.rpc('buy_feature', { p_kind: 'reel', p_post: p.id })
    await runNow()
    t('a reel extended with tokens: kept past its 14 days', !b.error && await alive(p.id), b.error?.message) }

  // ── 3. an open report pauses the deletion; only admins see it meanwhile
  { const p = await post(T); await setExpiry(p.id, "now() - interval '1 minute'")
    const rep = await sql(`insert into reports(reporter_id, target_type, target_id, reason) values ($1,'media',$2,'בדיקה') returning id`, [S.id, p.id])
    await runNow()
    t('open report: not deleted', await alive(p.id) && await exists(p.p))
    { const r = await S.c.from('media_posts').select('id').eq('id', p.id); t('open report: other users don\'t see it', (r.data || []).length === 0) }
    { const r = await A.rpc('admin_cleanup_status'); t('admin sees posts paused by a report', r.data?.paused_by_report >= 1, JSON.stringify(r)) }
    await sql(`update reports set status = 'handled' where id = $1`, [rep[0].id])
    await runNow(); t('report handled: deleted on the next run', !(await alive(p.id)) && !(await exists(p.p))) }

  // ── 4. a file that is already missing
  { const p = await post(T, 'reel', false); await setExpiry(p.id, "now() - interval '1 minute'")
    const r = await runNow(); t('already-missing file: the record still goes, no failure', !(await alive(p.id)) && (r.body.failures || []).length === 0, JSON.stringify(r.body)) }

  // ── 5. a failure midway: the post is claimed but the run stops; it comes back after 15 minutes
  { const p = await post(T); await setExpiry(p.id, "now() - interval '1 minute'")
    const run = (await sql(`select public.cleanup_begin(false, 'test') id`))[0].id
    const got = await sql(`select post_id from public.cleanup_claim($1, 200)`, [run])
    t('midway: the stuck run had the post', got.some(x => x.post_id === p.id))
    await runNow(); t('midway: another run leaves it for now (no double delete)', await alive(p.id))
    await flags(`update media_posts set cleanup_claimed_at = now() - interval '16 minutes' where id = '${p.id}'`)
    await runNow(); t('midway: picked up again after 15 minutes and deleted', !(await alive(p.id)) && !(await exists(p.p)))
    await sql(`select public.cleanup_end($1, '{}')`, [run]) }

  // ── 6. two runs at the same moment
  { const ps = []; for (let i = 0; i < 12; i++) { const p = await post(T); await setExpiry(p.id, "now() - interval '1 minute'"); ps.push(p) }
    const [a, b] = await Promise.all([runNow(), runNow()])
    const left = (await sql('select count(*)::int n from media_posts where id = any($1)', [ps.map(p => p.id)]))[0].n
    t('two runs at once: all deleted, each once, no failures', left === 0 && a.body.posts_deleted + b.body.posts_deleted === 12 && !a.body.failed && !b.body.failed, JSON.stringify([a.body.posts_deleted, b.body.posts_deleted, a.body.failed, b.body.failed])) }

  // ── 7. every other way a file stops being used
  { const p = await post(T); const r = await T.c.from('media_posts').delete().eq('id', p.id)
    await runNow(); t('talent deletes a post: video and cover deleted', !r.error && !(await exists(p.p)) && !(await exists(p.c)), r.error?.message) }
  { const p = await post(T); const r = await A.rpc('admin_remove_post', { p_post: p.id, p_note: 'בדיקה' })
    await runNow(); t('admin removes a post: video and cover deleted', !r.error && !(await exists(p.p)) && !(await exists(p.c)), r.error?.message) }
  { const a1 = `${T.id}/i1.jpg`, a2 = `${T.id}/i2.jpg`, shared = `${T.id}/p.jpg`; await put(a1); await put(a2)
    const it = await T.c.from('catalog_items').insert({ talent_id: T.id, title: 'פריט', photos: [a1, shared] }).select('id').single()
    await T.c.from('catalog_items').update({ photos: [a2, shared] }).eq('id', it.data.id)
    await runNow(); t('catalog photo replaced: the old one deleted, the new one kept', !(await exists(a1)) && await exists(a2))
    await T.c.from('catalog_items').delete().eq('id', it.data.id)
    await runNow(); t('catalog item deleted: its photo deleted', !(await exists(a2)))
    t('a file still used elsewhere (profile photo) is never deleted', await exists(shared)) }
  { const v1 = `${T.id}/av1.jpg`, v2 = `${T.id}/av2.jpg`; await put(v1); await put(v2)
    // an old row from before 0028 (a full address), set directly as it was stored then
    await sql('set session_replication_role = replica'); await sql('update profiles set avatar_url = $2 where id = $1', [T.id, E.URL + '/storage/v1/object/public/media/' + v1]); await sql('set session_replication_role = origin')
    await T.c.from('profiles').update({ avatar_url: v2 }).eq('id', T.id)
    await runNow(); t('avatar replaced (old one stored as a full URL): old file deleted', !(await exists(v1)) && await exists(v2)) }
  // a profile photo must be the user's own file (0028)
  { const out = await T.c.from('profiles').update({ avatar_url: 'https://tracker.example/pixel.gif' }).eq('id', T.id)
    t('profile photo: an outside link is refused', !!out.error && /own file/.test(out.error.message), JSON.stringify(out.error))
    const other = await T.c.from('profiles').update({ avatar_url: `${AD.id}/x.jpg` }).eq('id', T.id)
    t('profile photo: a file in someone else\'s folder is refused', !!other.error)
    const up = await T.c.from('profiles').update({ avatar_url: `${T.id}/../x.jpg` }).eq('id', T.id)
    t('profile photo: a path that climbs out of the folder is refused', !!up.error)
    const mine = await T.c.from('profiles').update({ avatar_url: `${T.id}/av3.jpg` }).eq('id', T.id)
    t('profile photo: my own file is fine', !mine.error, JSON.stringify(mine.error)) }

  // ── 8. unused files (item 6): listed, deleted only when asked, and only if still unused
  { const o = `${T.id}/orphan.jpg`, u = `${T.id}/used-later.jpg`; await put(o); await put(u)
    const l = await call({ mode: 'orphans' }, { authorization: 'Bearer ' + AJWT })
    t('unused files: listed with size and date', l.status === 200 && l.body.files.some(f => f.path === o && f.size_bytes > 0 && f.created_at), JSON.stringify(l.body).slice(0, 200))
    t('unused files: nothing deleted by listing', await exists(o))
    await sql(`update talents set media = media || $2::jsonb where id = $1`, [T.id, JSON.stringify([{ path: u, type: 'image' }])])
    const q = await call({ mode: 'queue-orphans', files: [{ bucket: 'media', path: o }, { bucket: 'media', path: u }] }, { authorization: 'Bearer ' + AJWT })
    t('unused files: the approved one deleted, one that became used is kept', q.status === 200 && q.body.queued === 1 && !(await exists(o)) && await exists(u), JSON.stringify(q.body)) }

  // ── 9. who may call it
  { const r = await call({ mode: 'run' }, { 'x-cleanup-key': 'f'.repeat(64) }); t('wrong schedule key: refused', r.status === 401) }
  { const r = await call({ mode: 'dry' }, { authorization: 'Bearer ' + T.jwt }); t('a talent: refused', r.status === 403) }
  { const r = await call({ mode: 'orphans' }, { 'x-cleanup-key': KEY }); t('the schedule key only runs the cleanup', r.status === 403) }
  { const r = await T.c.rpc('cleanup_begin', { p_dry: false, p_by: 'x' }); t('users can\'t call the cleanup steps', !!r.error) }
  { const r = await T.c.from('storage_trash').select('id'); t('users can\'t read the file queue', !!r.error || (r.data || []).length === 0) }
  { const r = await T.c.from('cleanup_key').select('token'); t('users can\'t read the schedule key', !!r.error || (r.data || []).length === 0) }
  { const r = await sql(`select jobname, schedule from cron.job where jobname = 'content-cleanup'`); t('nightly schedule exists', r.length === 1, JSON.stringify(r)) }
  // the schedule's own path: pg_cron → pg_net → the function, with the key
  if (process.env.FUNCTIONS_URL_FROM_DB) {
    const p = await post(T); await setExpiry(p.id, "now() - interval '1 minute'")
    await sql(`update cleanup_key set functions_url = $1 where id = 1`, [process.env.FUNCTIONS_URL_FROM_DB])
    await sql('select public.cleanup_kick()')
    let gone = false; for (let i = 0; i < 30 && !gone; i++) { await new Promise(r => setTimeout(r, 1000)); gone = !(await alive(p.id)) }
    t('the schedule (database → function) deletes too', gone)
    await sql(`update cleanup_key set functions_url = null where id = 1`)
  }

  // ── 10. admin site: runs and costs
  { const r = await A.rpc('admin_cleanup_runs'); const last = (r.data || [])[0]
    t('admin sees runs: when, how much, space freed, failures', !r.error && last && 'bytes_freed' in last && 'failures' in last && last.finished_at, JSON.stringify(r.error || last)) }
  { const r = await A.rpc('admin_costs'); t('admin sees storage and the traffic estimate', !r.error && r.data.storage_gb >= 0 && 'egress_gb_30d_estimate' in r.data && 'extra_egress_usd' in r.data, JSON.stringify(r)) }
  { const r = await T.c.rpc('admin_costs'); t('a talent can\'t see the costs', !!r.error) }

  // ── 11. catalog: 4, 5 and 6 items, two adds at once, direct API
  const C = await talent('קטלוג'); const ph = `${C.id}/p.jpg`
  const add = (n = 1) => Promise.all(Array.from({ length: n }, (_, i) => C.c.from('catalog_items').insert({ talent_id: C.id, title: 'פריט ' + i, photos: [ph] })))
  for (let i = 0; i < 3; i++) await add()
  { const [r] = await add(); t('catalog: 4th item added', !r.error, r.error?.message) }
  { const r = await C.c.rpc('my_pro'); t('catalog: the talent sees 4 of 5', r.data?.catalog_used === 4 && r.data?.catalog_limit === 5, JSON.stringify(r.data)) }
  { const [a, b] = await add(2); const ok = [a, b].filter(r => !r.error).length
    t('catalog: two adds at once at 4 items: exactly one gets in', ok === 1 && [a, b].some(r => /catalog limit/.test(r.error?.message || '')), JSON.stringify([a.error, b.error]))
    t('catalog: 5 items now', (await sql('select count(*)::int n from catalog_items where talent_id = $1', [C.id]))[0].n === 5) }
  { const [r] = await add(); t('catalog: 6th item refused', /catalog limit/.test(r.error?.message || ''), JSON.stringify(r.error)) }
  { const r = await fetch(E.URL + '/rest/v1/catalog_items', { method: 'POST', headers: { apikey: E.ANON, authorization: 'Bearer ' + C.jwt, 'content-type': 'application/json' }, body: JSON.stringify({ talent_id: C.id, title: 'ישיר', photos: [ph] }) })
    t('catalog: a direct API call is refused too', r.status >= 400) }
  { const r = await C.c.from('catalog_items').update({ hidden_at: null, hidden_reason: null }).eq('talent_id', C.id).select('id'); const h = await C.c.from('catalog_items').update({ hidden_at: new Date().toISOString() }).eq('talent_id', C.id)
    t('catalog: the talent can\'t hide or unhide items directly', /hidden is fixed/.test(h.error?.message || ''), JSON.stringify(h.error)) }

  // ── 12. Pro: start, more items, keep reels, the end, the grace day, choosing 5, renewal
  { const r = await C.c.rpc('admin_pro_grant', { p_talent: C.id, p_until: '2099-01-01' }); t('Pro: only admins mark it', !!r.error) }
  const until = new Date(Date.now() + 30 * 86400e3).toISOString().slice(0, 10)
  { const r = await A.rpc('admin_pro_grant', { p_talent: C.id, p_until: until, p_note: 'בדיקה' }); t('Pro: admin marks it by hand', !r.error, r.error?.message) }
  { const r = await sql(`select action from admin_actions where target_id = $1 and action = 'pro_granted'`, [C.id]); t('Pro: in the admin log', r.length === 1) }
  { const [r] = await add(); t('Pro: 6th item allowed', !r.error, r.error?.message) }
  { await add(); const r = await C.c.rpc('my_pro'); t('Pro: no limit shown, 7 items', r.data?.pro === true && r.data?.catalog_limit === null && r.data?.catalog_used === 7, JSON.stringify(r.data)) }
  { const r = await A.rpc('admin_pro_payment', { p_talent: C.id, p_amount: 40, p_month: '2026-11-01', p_method: 'bit' })
    await A.rpc('admin_pro_payment', { p_talent: C.id, p_amount: 40, p_month: '2026-12-01', p_method: 'bit' })
    const l = await A.rpc('admin_pro_list'); const me = (l.data || []).find(x => x.talent_id === C.id)
    t('Pro: payments logged; admin sees paying, 2 months in a row, ₪80', !r.error && me?.state === 'paying' && me.months_in_row === 2 && Number(me.total_nis) === 80, JSON.stringify(l.error || me)) }
  // kept reels: up to 20
  const kept = []; for (let i = 0; i < 21; i++) kept.push(await post(C, 'reel', i < 3))
  { let ok = 0; for (const k of kept.slice(0, 20)) { const r = await C.c.rpc('keep_reel', { p_post: k.id, p_keep: true }); if (!r.error) ok++ }
    const r21 = await C.c.rpc('keep_reel', { p_post: kept[20].id, p_keep: true })
    t('Pro: 20 reels kept, the 21st refused', ok === 20 && /keep limit/.test(r21.error?.message || ''), `${ok} ${r21.error?.message}`) }
  // a kept reel past its 14 days stays (Pro talent)
  await setExpiry(kept[0].id, "now() - interval '1 minute'"); await runNow()
  t('Pro talent: a kept reel past 14 days is not deleted', await alive(kept[0].id))
  { const r = await S.c.from('media_posts').select('id').eq('id', kept[0].id); t('Pro talent: others still see the kept reel', (r.data || []).length === 1) }
  // notices before the end
  await sql(`update subscriptions set ends_at = now() + interval '5 days' where talent_id = $1 and canceled_at is null`, [C.id])
  { const r = await C.c.rpc('my_pro'); t('7 days before the end: notice', r.data?.notice === 'soon', JSON.stringify(r.data)) }
  await sql(`update subscriptions set ends_at = now() + interval '12 hours' where talent_id = $1 and canceled_at is null`, [C.id])
  { const r = await C.c.rpc('my_pro'); t('1 day before the end: last notice', r.data?.notice === 'last') }
  // the end: grace day first
  await sql(`update subscriptions set starts_at = now() - interval '40 days', ends_at = now() - interval '2 hours' where talent_id = $1`, [C.id])
  // reel uploaded 3 days before the end (recent) and one uploaded 20 days before (old)
  await backdate(kept[1].id, '3 days')
  await backdate(kept[2].id, '20 days')
  await runNow()
  { const r = await C.c.rpc('my_pro'); t('grace day: nothing hidden yet', r.data?.in_grace === true && r.data?.catalog_hidden === 0 && r.data?.reels_hidden === 0, JSON.stringify(r.data)) }
  { const [r] = await add(); t('grace day: still no limit', !r.error, r.error?.message) }
  // after the grace day
  await sql(`update subscriptions set ends_at = now() - interval '26 hours' where talent_id = $1`, [C.id])
  await runNow()
  { const r = await C.c.rpc('my_pro'); t('after grace: items over 5 hidden, not deleted', r.data?.catalog_used === 5 && r.data?.catalog_hidden === 3 && (await sql('select count(*)::int n from catalog_items where talent_id = $1', [C.id]))[0].n === 8, JSON.stringify(r.data)) }
  { const r = await S.c.from('catalog_items').select('id').eq('talent_id', C.id); t('after grace: others see 5 items', (r.data || []).length === 5) }
  { const [r] = await add(); t('after grace: 6th refused again', /catalog limit/.test(r.error?.message || '')) }
  t('after grace: old kept reel hidden', (await sql('select hidden_at from media_posts where id = $1', [kept[2].id]))[0].hidden_at !== null)
  t('after grace: reel from the last 14 days not hidden yet', (await sql('select hidden_at from media_posts where id = $1', [kept[1].id]))[0].hidden_at === null)
  { const r = await S.c.from('media_posts').select('id').eq('id', kept[2].id); t('after grace: others don\'t see the hidden reel', (r.data || []).length === 0) }
  { const r = await C.c.rpc('keep_reel', { p_post: kept[20].id, p_keep: true }); t('after Pro: keeping a reel refused', /pro only/.test(r.error?.message || '')) }
  // the talent picks which 5 stay
  { const all = (await sql('select id from catalog_items where talent_id = $1 order by created_at', [C.id])).map(x => x.id)
    const pick = all.slice(0, 5)
    const six = await C.c.rpc('choose_catalog_items', { p_keep: all.slice(0, 6) }); t('choose: more than 5 refused', /catalog limit/.test(six.error?.message || ''))
    const r = await C.c.rpc('choose_catalog_items', { p_keep: pick })
    const vis = (await sql('select id from catalog_items where talent_id = $1 and hidden_at is null', [C.id])).map(x => x.id).sort()
    t('choose: the talent\'s 5 are the visible ones', !r.error && JSON.stringify(vis) === JSON.stringify([...pick].sort()), r.error?.message) }
  // promotion bought during Pro runs to its end
  { const f = await sql(`insert into talent_features(talent_id, kind, cost, until) values ($1, 'boost', 0, now() + interval '2 days') returning id`, [C.id])
    await runNow(); t('a paid promotion runs to its end after Pro', (await sql('select 1 from talent_features where id = $1 and until > now()', [f[0].id])).length === 1) }
  // the recent reel is hidden 14 days after its upload
  await backdate(kept[1].id, '15 days')
  await runNow(); t('reel from the last 14 days: hidden 14 days after its upload', (await sql('select hidden_at from media_posts where id = $1', [kept[1].id]))[0].hidden_at !== null)
  // renewal within 30 days: everything back
  { const r = await A.rpc('admin_pro_grant', { p_talent: C.id, p_until: until })
    const m = await C.c.rpc('my_pro')
    t('renewal within 30 days: items and reels back', !r.error && m.data?.catalog_hidden === 0 && m.data?.reels_hidden === 0 && m.data?.catalog_used === 8, JSON.stringify(r.error || m.data)) }
  // Pro ends for good: hidden reels are deleted after 30 days
  { await A.rpc('admin_pro_end', { p_talent: C.id, p_note: 'בדיקה' })
    await sql(`update subscriptions set ends_at = least(ends_at, now() - interval '3 days'), canceled_at = now() - interval '3 days', starts_at = least(starts_at, now() - interval '40 days') where talent_id = $1`, [C.id])
    await runNow()
    await flags(`update media_posts set hidden_at = now() - interval '31 days' where id = '${kept[2].id}'`)
    await flags(`update media_posts set hidden_at = now() - interval '29 days' where id = '${kept[3].id}' and hidden_at is not null`)
    await runNow()
    t('hidden 31 days: deleted', !(await alive(kept[2].id)))
    t('hidden 29 days: still there', await alive(kept[3].id))
    const l = await A.rpc('admin_pro_list'); const me = (l.data || []).find(x => x.talent_id === C.id)
    t('admin sees who paid and stopped', me?.state === 'stopped' && me.pro === false, JSON.stringify(me)) }

  console.log(`\n${pass} passed, ${fail} failed`)
  await pg.end(); process.exit(fail ? 1 : 0)
})().catch(e => { console.error(e); process.exit(1) })
