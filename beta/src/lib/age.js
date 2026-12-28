// Age rules shown in the app. The server checks the same rules (min_age() = 16, Israel time).
export const MIN_AGE = 16

// today's date in Israel, as YYYY-MM-DD
export function ilToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
}

// full years on Israel's date; null when the date is missing or not real / in the future
export function ageFrom(birth) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birth || '')) return null
  const [y, m, d] = birth.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d || y < 1900) return null
  const today = ilToday()
  if (birth > today) return null
  const [ty, tm, td] = today.split('-').map(Number)
  return ty - y - (tm < m || (tm === m && td < d) ? 1 : 0)
}
