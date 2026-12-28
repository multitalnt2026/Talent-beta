// Forgot password, manual path: an admin approved the request, and the phone that asked holds its secret token.
// Sets the new password through the official Supabase Auth API and signs the user out of every device.
import { reply, service, strongPassword, cors } from '../_shared/common.ts'

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors(req) })
  if (req.method !== 'POST') return reply(req, 405, { error: 'method' })
  let body: { id?: string; token?: string; password?: string }
  try { body = await req.json() } catch { return reply(req, 400, { error: 'bad request' }) }
  const { id, token, password } = body
  if (!id || !token || typeof password !== 'string') return reply(req, 400, { error: 'bad request' })
  const db = service()

  // check the password before the request is used up, against the phone the request was made for
  const peek = await db.from('password_resets').select('phone').eq('id', id).maybeSingle()
  if (peek.error || !peek.data) return reply(req, 400, { error: 'reset not approved' })
  if (!strongPassword(password, peek.data.phone)) return reply(req, 400, { error: 'weak password' })

  const claim = await db.rpc('reset_claim', { p_id: id, p_token: token })
  if (claim.error || !claim.data?.length) return reply(req, 400, { error: 'reset not approved' })
  const uid = claim.data[0].user_id as string

  const u = await db.auth.admin.getUserById(uid)
  if (u.error || !u.data.user) return reply(req, 400, { error: 'reset not approved' })
  const meta = { ...(u.data.user.user_metadata || {}), pin_set: true }
  const up = await db.auth.admin.updateUserById(uid, { password, user_metadata: meta })
  if (up.error) return reply(req, 400, { error: /weak|pwned|leak/i.test(up.error.message) ? 'weak password' : 'reset failed' })
  await db.rpc('revoke_user_sessions', { p_user: uid })
  return reply(req, 200, { ok: true })
})
