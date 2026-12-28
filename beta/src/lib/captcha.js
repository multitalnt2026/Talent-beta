// Cloudflare Turnstile, enforced by Supabase Auth on sign-up, sign-in and password reset.
// Invisible for most people; a box to tick only when Cloudflare is unsure.
// No site key (local, demo) = no captcha. The site key is public; the secret lives only in Supabase.
const SITE = (import.meta.env.VITE_TURNSTILE_SITE_KEY || '').trim()
export const CAPTCHA = !!SITE
let ready = null
function load() {
  if (ready) return ready
  ready = new Promise((res, rej) => {
    if (window.turnstile) return res(window.turnstile)
    const s = document.createElement('script')
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
    s.async = true
    s.onload = () => res(window.turnstile)
    s.onerror = () => { ready = null; rej(new Error('captcha')) }
    document.head.appendChild(s)
  })
  return ready
}
// a fresh one-time token (each token works once)
export async function captchaToken() {
  if (!SITE) return undefined
  const ts = await load().catch(() => null)
  if (!ts) throw new Error('לא הצלחנו לטעון את בדיקת האבטחה. בדקו את החיבור ונסו שוב.')
  let box = document.getElementById('cf-box')
  if (!box) { box = document.createElement('div'); box.id = 'cf-box'; box.className = 'cf-box'; document.body.appendChild(box) }
  return new Promise((res, rej) => {
    box.innerHTML = ''
    const id = ts.render(box, {
      sitekey: SITE, appearance: 'interaction-only', language: 'he',
      callback: t => { res(t); setTimeout(() => { try { ts.remove(id) } catch { /* gone */ } box.innerHTML = '' }, 0) },
      'error-callback': () => rej(new Error('לא הצלחנו לוודא שאתם לא רובוט. נסו שוב.')),
      'timeout-callback': () => rej(new Error('לא הצלחנו לוודא שאתם לא רובוט. נסו שוב.'))
    })
  })
}
