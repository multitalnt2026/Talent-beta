// Every address and public key the app and the admin site use, in one place.
// Changing a provider (docs/provider-migration.md) changes the values here, not the screens.
// Only public values: the publishable key and the Turnstile site key are meant to be in the browser.
const env = import.meta.env
const clean = v => String(v || '').trim().replace(/\/+$/, '')

export const SUPABASE_URL = clean(env.VITE_SUPABASE_URL)
export const SUPABASE_KEY = clean(env.VITE_SUPABASE_ANON_KEY)
// the local test stack only (http://127.0.0.1)
export const SUPABASE_LOCAL = env.VITE_SUPABASE_LOCAL === '1'
// the server functions (account deletion, upload check, cleanup…)
export const FUNCTIONS_URL = SUPABASE_URL && `${SUPABASE_URL}/functions/v1`
// where uploads go (resumable, tus)
export const UPLOAD_URL = SUPABASE_URL && `${SUPABASE_URL}/storage/v1/upload/resumable`
// where public photos and videos are read from: the "media" bucket. Empty = Supabase Storage's public address.
// With another file provider or a CDN, set VITE_MEDIA_BASE_URL; the database keeps paths only.
export const MEDIA_BASE_URL = clean(env.VITE_MEDIA_BASE_URL)
// the test site (separate Supabase project, fake data), see docs/staging.md
export const STAGING = env.VITE_STAGING === '1'
// Cloudflare Turnstile site key (public); empty = no captcha (local, demo)
export const TURNSTILE_SITE_KEY = clean(env.VITE_TURNSTILE_SITE_KEY)
// e-mail recovery screens (on in production)
export const EMAIL_RECOVERY = env.VITE_EMAIL_RECOVERY === '1'
