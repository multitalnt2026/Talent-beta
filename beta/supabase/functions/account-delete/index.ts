// Account deletion (table of what is kept approved on 28.12.2026).
//   {action:'self'}                      the user deletes their own account. Needs a password sign-in from the last 5 minutes.
//   {action:'support', user_id, note}    an admin (two-step sign-in) deletes an account for a support request.
//   {action:'retry', request_id, note}   an admin retries a request that failed.
// Steps: checks (open deal, last admin) → database part (account_purge) → files through the Storage API
//        → the sign-in account (Auth API, soft delete: the user can't sign in, the number is freed, rows that
//          other people need — chats, deals, reviews — stay with an empty name) → every device signed out.
import { asCaller, bearer, claims, cors, reply, service } from '../_shared/common.ts'
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'

const FRESH_SECONDS = 300

async function removeFolder(db: SupabaseClient, bucket: string, folder: string) {
  // every file in the user's folder, page by page
  for (let i = 0; i < 50; i++) {
    const { data, error } = await db.storage.from(bucket).list(folder, { limit: 100 })
    if (error) throw new Error('storage list')
    const files = (data || []).filter(f => f.id).map(f => `${folder}/${f.name}`)
    if (!files.length) return
    const rm = await db.storage.from(bucket).remove(files)
    if (rm.error) throw new Error('storage remove')
  }
  throw new Error('storage too many')
}

async function run(db: SupabaseClient, reqId: string, uid: string) {
  const set = (v: Record<string, unknown>) => db.from('deletion_requests').update({ ...v, updated_at: new Date().toISOString() }).eq('id', reqId)
  const cur = await db.from('deletion_requests').select('tries, chat_paths').eq('id', reqId).single()
  await set({ status: 'running', tries: (cur.data?.tries || 0) + 1, reason: null })
  try {
    const block = await db.rpc('deletion_block', { p_user: uid })
    if (block.error) throw new Error('check')
    if (block.data) { await set({ status: 'blocked', reason: block.data }); return { status: 'blocked', reason: block.data } }

    const purge = await db.rpc('account_purge', { p_user: uid })
    if (purge.error) throw new Error('database')
    const chat = Array.from(new Set([...(cur.data?.chat_paths || []), ...((purge.data as string[]) || [])]))
    await set({ chat_paths: chat })

    await removeFolder(db, 'media', uid)
    // unfinished uploads: incoming/<user>/<upload id>/…
    const up = await db.storage.from('incoming').list(uid, { limit: 1000 })
    if (up.error) throw new Error('storage list')
    for (const f of up.data || []) if (!f.id) await removeFolder(db, 'incoming', `${uid}/${f.name}`)
    if (chat.length) {
      const rm = await db.storage.from('chat').remove(chat)
      if (rm.error) throw new Error('storage remove')
    }
    await set({ chat_paths: [] })

    const u = await db.auth.admin.getUserById(uid)
    if (u.data?.user) {
      const del = await db.auth.admin.deleteUser(uid, true)
      if (del.error) throw new Error('auth')
    }
    await db.rpc('revoke_user_sessions', { p_user: uid })
    await set({ status: 'done', done_at: new Date().toISOString() })
    return { status: 'done' }
  } catch (e) {
    const reason = e instanceof Error ? e.message : 'error'
    await set({ status: 'failed', reason })
    return { status: 'failed', reason }
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors(req) })
  if (req.method !== 'POST') return reply(req, 405, { error: 'method' })
  const jwt = bearer(req)
  if (!jwt) return reply(req, 401, { error: 'not signed in' })
  const db = service()
  const who = await db.auth.getUser(jwt)
  if (who.error || !who.data.user) return reply(req, 401, { error: 'not signed in' })
  const caller = who.data.user.id
  let body: { action?: string; user_id?: string; request_id?: string; note?: string }
  try { body = await req.json() } catch { return reply(req, 400, { error: 'bad request' }) }

  if (body.action === 'self') {
    // signed in with the password in the last few minutes (the app asks for it again right before)
    const amr = (claims(jwt).amr as { method: string; timestamp: number }[]) || []
    const pw = amr.filter(a => a.method === 'password').map(a => a.timestamp)
    if (!pw.length || Date.now() / 1000 - Math.max(...pw) > FRESH_SECONDS) return reply(req, 403, { error: 'reauth needed' })
    const block = await db.rpc('deletion_block', { p_user: caller })
    if (block.data) return reply(req, 409, { error: block.data })
    const r = await db.from('deletion_requests').insert({ user_id: caller, source: 'app', requested_by: caller }).select('id').single()
    if (r.error) return reply(req, 500, { error: 'failed' })
    const out = await run(db, r.data.id, caller)
    return reply(req, out.status === 'done' ? 200 : out.status === 'blocked' ? 409 : 500, out.status === 'done' ? { ok: true } : { error: out.reason })
  }

  // admin actions: a verified admin (two-step sign-in), checked by the database with the caller's own token
  const adm = await asCaller(jwt).rpc('is_admin')
  if (adm.error || adm.data !== true) return reply(req, 403, { error: 'admins only' })
  const note = (body.note || '').trim()
  if (note.length < 3) return reply(req, 400, { error: 'note needed' })

  if (body.action === 'support' && body.user_id) {
    if (body.user_id === caller) return reply(req, 400, { error: 'not yourself' })
    const r = await db.from('deletion_requests').insert({ user_id: body.user_id, source: 'support', requested_by: caller, note }).select('id').single()
    if (r.error) return reply(req, 500, { error: 'failed' })
    await db.rpc('admin_log_as', { p_admin: caller, p_action: 'deletion_support', p_type: 'user', p_id: body.user_id, p_note: note })
    const out = await run(db, r.data.id, body.user_id)
    return reply(req, 200, out)
  }
  if (body.action === 'retry' && body.request_id) {
    const r = await db.from('deletion_requests').select('id, user_id, status').eq('id', body.request_id).maybeSingle()
    if (!r.data) return reply(req, 404, { error: 'not found' })
    if (!['failed', 'blocked'].includes(r.data.status)) return reply(req, 409, { error: 'not retryable' })
    await db.rpc('admin_log_as', { p_admin: caller, p_action: 'deletion_retry', p_type: 'user', p_id: r.data.user_id, p_note: note })
    const out = await run(db, r.data.id, r.data.user_id)
    return reply(req, 200, out)
  }
  return reply(req, 400, { error: 'bad request' })
})
