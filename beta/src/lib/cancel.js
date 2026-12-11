// Cancellation policies (11א). The server (0015) computes the real refund; this is for showing the rules.
export const POLICIES = {
  flexible: { name: 'גמישה', short: 'החזר מלא עד 24 שעות לפני', rules: ['עד 24 שעות לפני: החזר מלא', 'פחות מ־24 שעות: החזר של 50%'] },
  moderate: { name: 'בינונית', short: 'החזר מלא עד 3 ימים לפני', rules: ['עד 3 ימים לפני: החזר מלא', 'עד 24 שעות לפני: החזר של 50%', 'פחות מ־24 שעות: בלי החזר'] },
  strict: { name: 'קפדנית', short: 'החזר מלא עד 7 ימים לפני', rules: ['עד 7 ימים לפני: החזר מלא', 'עד 3 ימים לפני: החזר של 50%', 'פחות מ־3 ימים: בלי החזר'] }
}
export const policyName = p => POLICIES[p]?.name || ''

// Same table as refund_pct() in the database
export function refundPct(policy, hours) {
  if (hours == null || !policy) return 100
  if (policy === 'flexible') return hours >= 24 ? 100 : 50
  if (policy === 'moderate') return hours >= 72 ? 100 : hours >= 24 ? 50 : 0
  if (policy === 'strict') return hours >= 168 ? 100 : hours >= 72 ? 50 : 0
  return 100
}

export const FREQ = { once: 'חד־פעמי', weekly: 'שבועי', monthly: 'חודשי', flexible: 'לפי תיאום' }
