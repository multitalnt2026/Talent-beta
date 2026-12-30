// TEST project only: uploads the sample pictures used by supabase/staging/seed.sql to media/seed/<category>.jpg.
// It runs nowhere else: it refuses unless it is inside the test project. Pictures come from the public repository.
// After the one run it is replaced with a stub that answers 410.
import { createClient } from 'npm:@supabase/supabase-js@2'

const TEST_REF = 'zgerinmxpoifsvdujjdo'
const SRC = 'https://raw.githubusercontent.com/multitalnt2026/Talent-beta/staging/beta/supabase/staging/img/'
const CATS = ['crafts', 'beauty', 'lessons', 'sport', 'activity']

Deno.serve(async (req) => {
  const url = Deno.env.get('SUPABASE_URL') || ''
  if (!url.includes(TEST_REF)) return new Response('{"error":"test project only"}', { status: 403 })
  if (req.method !== 'POST') return new Response('{"error":"method"}', { status: 405 })
  const db = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
  const done: Record<string, string> = {}
  for (const c of CATS) {
    const r = await fetch(SRC + c + '.jpg')
    if (!r.ok) { done[c] = 'download ' + r.status; continue }
    const up = await db.storage.from('media').upload('seed/' + c + '.jpg', await r.arrayBuffer(), { contentType: 'image/jpeg', upsert: true })
    done[c] = up.error ? up.error.message : 'ok'
  }
  return new Response(JSON.stringify(done), { headers: { 'Content-Type': 'application/json' } })
})
