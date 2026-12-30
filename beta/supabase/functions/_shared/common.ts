// Shared by the Talent server functions. They run inside Supabase: the service key comes from
// Supabase's own environment and never reaches the site, the repository or a log.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'

const ORIGINS = ['https://multitalnt2026.github.io', 'http://localhost:5173', 'http://localhost:4173', 'http://localhost:4174', 'http://127.0.0.1:4173', 'http://127.0.0.1:4174']

export function cors(req: Request): Record<string, string> {
  const o = req.headers.get('origin') || ''
  return {
    'Access-Control-Allow-Origin': ORIGINS.includes(o) ? o : ORIGINS[0],
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  }
}

// answers carry a short code the app turns into Hebrew; never personal data
export function reply(req: Request, status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors(req), 'Content-Type': 'application/json' } })
}

export function service(): SupabaseClient {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

// a client that acts as the caller (their own token), for checks such as is_admin()
export function asCaller(jwt: string): SupabaseClient {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${jwt}` } },
  })
}

// The test site sets MAIL_ALLOW (addresses or @domains, comma separated): mail goes only to those.
// Production leaves it unset, so nothing changes there.
export function mailAllowed(addr: string): boolean {
  const list = (Deno.env.get('MAIL_ALLOW') || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
  if (!list.length) return true
  const a = (addr || '').trim().toLowerCase()
  return list.some(x => x.startsWith('@') ? a.endsWith(x) : a === x)
}

export function bearer(req: Request): string | null {
  const h = req.headers.get('authorization') || ''
  return /^Bearer\s+(.+)$/i.exec(h)?.[1] || null
}

// claims of a token that Supabase Auth already verified (getUser); used only to read the sign-in time
export function claims(jwt: string): Record<string, unknown> {
  try {
    const p = jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    return JSON.parse(atob(p + '='.repeat((4 - p.length % 4) % 4)))
  } catch { return {} }
}

// the same rules as the sign-up screen: 8+ characters, a letter and a digit, not the phone number
export function strongPassword(pw: string, phoneDigits: string): boolean {
  if (typeof pw !== 'string' || pw.length < 8 || pw.length > 72) return false
  if (!/[A-Za-z\u0590-\u05FF]/.test(pw) || !/\d/.test(pw)) return false
  const d = phoneDigits.replace(/\D/g, '')
  const local = d.startsWith('972') ? '0' + d.slice(3) : d
  const digits = pw.replace(/\D/g, '')
  return ![d.slice(-7), local].some(p => p.length >= 7 && digits.includes(p))
}
