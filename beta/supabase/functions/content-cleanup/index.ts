// Content cleanup (0027). Deletes expired posts — files first, through the Storage API, then the record —
// and files that stopped being used (a deleted post, catalog item, replaced photo or avatar).
//   {mode:'run'}    the nightly schedule (pg_cron, with the database's own key) or an admin: deletes
//   {mode:'dry'}    an admin: only lists what a run would delete; nothing is touched
//   {mode:'orphans'}                 an admin: files no table uses (listed only)
//   {mode:'queue-orphans', files}    an admin: deletes the listed unused files that are still unused
// Safe to run twice at once or again after a stop: the database hands each post to one run only,
// a post stuck midway comes back after 15 minutes, and a file that is already gone counts as deleted.
import { asCaller, bearer, cors, reply, service } from '../_shared/common.ts'
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'

const BUDGET_MS = 100_000
type Removed = { name: string; metadata?: { size?: number } | null }

// delete files; ones that are already gone are fine. Returns how many were deleted and their size.
async function removeFiles(db: SupabaseClient, bucket: string, paths: string[]) {
  if (!paths.length) return { files: 0, bytes: 0 }
  const rm = await db.storage.from(bucket).remove(paths)
  if (rm.error) throw new Error('storage remove: ' + rm.error.message)
  const got = (rm.data || []) as Removed[]
  return { files: got.length, bytes: got.reduce((s, f) => s + Number(f.metadata?.size || 0), 0) }
}

async function sweep(db: SupabaseClient, dry: boolean, by: string) {
  const t0 = Date.now()
  const begin = await db.rpc('cleanup_begin', { p_dry: dry, p_by: by })
  if (begin.error) throw new Error('begin: ' + begin.error.message)
  const run = begin.data as number
  const seen = { posts: [] as unknown[], files: [] as unknown[] }
  let failed = 0

  // 1. expired posts
  for (let round = 0; round < 50 && Date.now() - t0 < BUDGET_MS; round++) {
    const c = await db.rpc('cleanup_claim', { p_run: run, p_limit: 20 })
    if (c.error) throw new Error('claim: ' + c.error.message)
    const list = (c.data || []) as { post_id: string; kind: string; paths: string[]; size_bytes: number; expires_at: string }[]
    if (!list.length) break
    if (dry) { seen.posts.push(...list.map(p => ({ id: p.post_id, kind: p.kind, files: p.paths, size: p.size_bytes, expired: p.expires_at }))); break }
    for (const p of list) {
      try {
        const r = await removeFiles(db, 'media', Array.from(new Set(p.paths)))
        const d = await db.rpc('cleanup_post_done', { p_run: run, p_post: p.post_id, p_ok: true, p_files: r.files, p_bytes: r.bytes, p_error: null })
        if (d.error) throw new Error('record: ' + d.error.message)
      } catch (e) {
        failed++
        await db.rpc('cleanup_post_done', { p_run: run, p_post: p.post_id, p_ok: false, p_files: 0, p_bytes: 0, p_error: String((e as Error).message) })
      }
    }
  }

  // 2. files nothing uses any more
  for (let round = 0; round < 50 && Date.now() - t0 < BUDGET_MS; round++) {
    const c = await db.rpc('cleanup_trash_claim', { p_run: run, p_limit: 50 })
    if (c.error) throw new Error('trash: ' + c.error.message)
    const list = (c.data || []) as { id: number; bucket: string; path: string; reason: string }[]
    if (!list.length) break
    if (dry) { seen.files.push(...list.map(f => ({ bucket: f.bucket, path: f.path, reason: f.reason }))); break }
    for (const f of list) {
      try {
        const r = await removeFiles(db, f.bucket, [f.path])
        await db.rpc('cleanup_trash_done', { p_run: run, p_id: f.id, p_ok: true, p_bytes: r.bytes, p_error: null })
      } catch (e) {
        failed++
        await db.rpc('cleanup_trash_done', { p_run: run, p_id: f.id, p_ok: false, p_bytes: 0, p_error: String((e as Error).message) })
      }
    }
  }

  const details = dry ? seen : { ms: Date.now() - t0, stopped_for_time: Date.now() - t0 >= BUDGET_MS }
  await db.rpc('cleanup_end', { p_run: run, p_details: details })
  const r = await db.from('cleanup_runs').select('id, dry_run, posts_deleted, files_deleted, bytes_freed, failures').eq('id', run).single()
  return { ...(r.data || { id: run }), failed, ...(dry ? seen : {}) }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors(req) })
  if (req.method !== 'POST') return reply(req, 405, { error: 'method' })
  const db = service()
  let body: { mode?: string; files?: unknown }
  try { body = await req.json() } catch { return reply(req, 400, { error: 'bad request' }) }

  // who is calling: the nightly schedule (the database's key) or an admin (two-step sign-in)
  let by = ''
  const key = req.headers.get('x-cleanup-key')
  if (key) {
    const ok = await db.rpc('cleanup_key_ok', { p_token: key })
    if (ok.error || ok.data !== true) return reply(req, 401, { error: 'not allowed' })
    by = 'schedule'
  } else {
    const jwt = bearer(req)
    if (!jwt) return reply(req, 401, { error: 'not signed in' })
    const adm = await asCaller(jwt).rpc('is_admin')
    if (adm.error || adm.data !== true) return reply(req, 403, { error: 'admins only' })
    by = 'admin'
  }
  const mode = body.mode || ''
  if (by === 'schedule' && mode !== 'run') return reply(req, 403, { error: 'not allowed' })

  try {
    if (mode === 'run' || mode === 'dry') return reply(req, 200, await sweep(db, mode === 'dry', by))
    if (mode === 'orphans') {
      const o = await db.rpc('cleanup_orphans')
      if (o.error) throw new Error(o.error.message)
      return reply(req, 200, { files: o.data })
    }
    if (mode === 'queue-orphans') {
      if (!Array.isArray(body.files) || body.files.length > 500) return reply(req, 400, { error: 'bad request' })
      const q = await db.rpc('cleanup_queue_orphans', { p_paths: body.files })
      if (q.error) throw new Error(q.error.message)
      const r = await sweep(db, false, 'admin')
      return reply(req, 200, { queued: q.data, ...r })
    }
    return reply(req, 400, { error: 'bad request' })
  } catch (e) {
    console.error('cleanup failed:', String((e as Error).message).slice(0, 200))
    return reply(req, 500, { error: 'failed' })
  }
})
