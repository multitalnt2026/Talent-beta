// The LOCAL test stack only (`supabase start`). Never production: the URL must be 127.0.0.1.
// Keys come from `supabase status -o env` (CI) or the CLI's fixed local defaults.
const URL = process.env.API_URL || 'http://127.0.0.1:54321'
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(URL)) throw new Error('tests run only against the local stack')
module.exports = {
  URL,
  ANON: process.env.PUBLISHABLE_KEY || process.env.ANON_KEY,
  SVC: process.env.SECRET_KEY || process.env.SERVICE_ROLE_KEY,
  DB: process.env.DB_URL || 'postgresql://postgres:postgres@127.0.0.1:54322/postgres',
  MAIL: process.env.INBUCKET_URL || process.env.MAILPIT_URL || 'http://127.0.0.1:54324'
}
if (!module.exports.ANON || !module.exports.SVC) throw new Error('run: eval "$(npx supabase status -o env)" first')
