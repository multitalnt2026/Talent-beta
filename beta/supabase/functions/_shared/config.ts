// The server functions' addresses, in one place. Each can be changed per project in Supabase
// (Edge Functions → Secrets) without a code change: the test project and a future domain set their own.
const env = (k: string) => (Deno.env.get(k) || '').trim()

// the site people use (links in e-mails, e.g. a parent's approval link)
export const APP_URL = (env('APP_URL') || 'https://multitalnt2026.github.io/Talent-beta/').replace(/\/?$/, '/')
// sites allowed to call the functions from a browser (comma-separated origins)
export const ORIGINS = (env('SITE_ORIGINS') || 'https://multitalnt2026.github.io')
  .split(',').map(s => s.trim()).filter(Boolean)
  .concat(['http://localhost:5173', 'http://localhost:4173', 'http://localhost:4174', 'http://127.0.0.1:4173', 'http://127.0.0.1:4174'])
// the e-mail service (a local stub in tests)
export const MAIL_API_URL = env('RESEND_API_URL') || 'https://api.resend.com/emails'
