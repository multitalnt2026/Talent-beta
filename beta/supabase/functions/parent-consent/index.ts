// Parent approval for a talent aged 16–17 (owner's decision 30.12.2026: by e-mail only).
// The signed-in minor talent gives a parent's e-mail address. The database makes a one-time link (only its hash is kept)
// and this function e-mails it to the parent through Resend. The talent never sees the link, so they can't approve themselves.
// Settings (Supabase → Edge Functions → Secrets): RESEND_API_KEY (required), PARENT_MAIL_FROM, APP_URL, MAIL_ALLOW (test site only).
import { bearer, reply, service, cors, mailAllowed } from '../_shared/common.ts'

const FROM = Deno.env.get('PARENT_MAIL_FROM') || 'Talent <no-reply@mail.talentmarketplaceapp.com>'
const APP = (Deno.env.get('APP_URL') || 'https://multitalnt2026.github.io/Talent-beta/').replace(/\/?$/, '/')
const API = Deno.env.get('RESEND_API_URL') || 'https://api.resend.com/emails' // a local stub in tests

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))

function mail(child: string, link: string) {
  const name = esc(child || 'הילד/ה שלכם')
  return `<div dir="rtl" style="font-family:Arial,sans-serif;font-size:16px;line-height:1.6;color:#10242a;max-width:520px">
<p>שלום,</p>
<p>${name} נרשם/ה ל־Talent כדי להציע שירותים בקהילה. מתחת לגיל 18 צריך אישור של הורה או אפוטרופוס לפני שהפרופיל מתפרסם.</p>
<p><a href="${link}" style="display:inline-block;background:#ff6b4a;color:#10242a;padding:12px 22px;border-radius:12px;text-decoration:none;font-weight:bold">לקריאה ולאישור</a></p>
<p>הקישור בתוקף 7 ימים. דרכו אפשר גם לבטל את האישור בכל זמן.</p>
<p style="color:#5b6b70;font-size:14px">אם לא ציפיתם למייל הזה, אפשר להתעלם ממנו. שום דבר לא יאושר בלי לחיצה שלכם.</p></div>`
}

const CODES = ['not a minor', 'talents only', 'already approved', 'bad email', 'own email', 'too many']

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors(req) })
  if (req.method !== 'POST') return reply(req, 405, { error: 'method' })
  const jwt = bearer(req)
  if (!jwt) return reply(req, 401, { error: 'not signed in' })
  const db = service()
  const who = await db.auth.getUser(jwt)
  if (who.error || !who.data.user) return reply(req, 401, { error: 'not signed in' })
  let body: { email?: string }
  try { body = await req.json() } catch { return reply(req, 400, { error: 'bad request' }) }
  const key = Deno.env.get('RESEND_API_KEY')
  if (!key) return reply(req, 503, { error: 'mail off' })
  // test site: only approved addresses get mail
  if (!mailAllowed(body.email || '')) return reply(req, 403, { error: 'not on test list' })

  const made = await db.rpc('parent_consent_create', { p_user: who.data.user.id, p_email: body.email || '' })
  if (made.error) {
    const code = CODES.find(c => made.error!.message.includes(c))
    return reply(req, code ? 400 : 500, { error: code || 'failed' })
  }
  const { id, token, email, child } = made.data as { id: string; token: string; email: string; child: string }
  const link = `${APP}#/parent/${token}`
  const sent = await fetch(API, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: FROM, to: [email], subject: 'Talent: בקשת אישור הורה', html: mail(child, link) }),
  }).catch(() => null)
  if (!sent || !sent.ok) {
    // not sent: the request is removed, so it doesn't count toward the daily limit
    await db.from('parent_consent_requests').delete().eq('id', id)
    return reply(req, 502, { error: 'mail failed' })
  }
  return reply(req, 200, { ok: true })
})
