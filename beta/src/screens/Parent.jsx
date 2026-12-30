// The parent's page: opened from the e-mail link (#/parent/<token>), no sign-in.
// The parent reads what they approve, writes their name, ticks the box and confirms. The same link revokes later.
// PARENT_TEXT_VERSION is stored with the approval, so a new wording (e.g. after the lawyer's review) is a new version.
import { useEffect, useState } from 'react'
import { api } from '../lib/api.js'
import { TERMS } from '../lib/terms.js'
import { splashReady } from '../lib/splash.js'

export const PARENT_TEXT_VERSION = 'p1-draft'

export default function Parent({ token }) {
  const [info, setInfo] = useState(null)
  const [name, setName] = useState('')
  const [agree, setAgree] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [done, setDone] = useState(null) // approved | revoked
  useEffect(() => { splashReady(); api.parentInfo(token).then(setInfo).catch(() => setInfo({ state: 'error' })) }, [token])

  const act = fn => async e => {
    e.preventDefault(); setErr(''); setBusy(true)
    try { await fn() } catch (x) { setErr(x.message || 'משהו השתבש. נסו שוב.') } finally { setBusy(false) }
  }
  const confirm = act(async () => { await api.parentConfirm(token, name.trim(), agree, PARENT_TEXT_VERSION); setDone('approved') })
  const revoke = act(async () => { await api.parentRevoke(token, reason.trim()); setDone('revoked') })

  const child = info?.child || 'הילד/ה שלכם'
  const state = done || info?.state
  return (
    <div id="app" data-view="home">
      <div className="gate"><section className="gs on parent" aria-labelledby="pa-h" aria-busy={!info}>
        <p className="logo">Talent<i /></p>
        {!info && <p className="lede">טוען…</p>}
        {state === 'open' && <form onSubmit={confirm}>
          <h1 id="pa-h">אישור הורה עבור {child}</h1>
          <p className="lede">Talent היא קהילה שבה אנשים מהאזור מציעים שירותים: עבודות יד, שיעורים, ספורט ועוד. {child} מתחת לגיל 18, ולכן הפרופיל יתפרסם רק אחרי האישור שלכם.</p>
          <div className="terms" tabIndex={0}>
            <h3>מה אתם מאשרים</h3>
            <p>ש־{child} יפרסם/תפרסם פרופיל, תמונות וסרטונים, יתכתב/תתכתב עם לקוחות באפליקציה, ישלח/תשלח הצעות מחיר ויסגור/תסגור עסקאות. התשלום עובר ישירות בין הצדדים, מחוץ לאפליקציה.</p>
            <h3>מה אנחנו שומרים</h3>
            <p>את השם שתכתבו, כתובת המייל שאליה נשלח הקישור, ומועד האישור. רק צוות Talent רואה אותם, והם נמחקים יחד עם החשבון של {child}.</p>
            <h3>ביטול</h3>
            <p>אפשר לבטל בכל זמן דרך אותו קישור. אחרי ביטול הפרופיל נעלם, ועסקאות פתוחות שלא שולמו מתבטלות.</p>
            <h3>תנאי הבטא</h3>
            {TERMS.map(([h, p]) => <p key={h}><b>{h}:</b> {p}</p>)}
          </div>
          <label className="field"><span>השם המלא שלכם</span><input value={name} onChange={e => setName(e.target.value)} autoComplete="name" required minLength={2} maxLength={80} /></label>
          <label className="check"><input type="checkbox" checked={agree} onChange={e => setAgree(e.target.checked)} />
            <span>אני ההורה או האפוטרופוס של {child}, קראתי את מה שכתוב כאן ואני מאשר/ת.</span></label>
          {err && <p className="err" role="alert">{err}</p>}
          <button className="btn big" disabled={busy || name.trim().length < 2 || !agree}>אישור</button>
        </form>}
        {state === 'approved' && <form onSubmit={revoke}>
          <h1 id="pa-h">{done ? 'תודה, האישור נשמר' : `אישרתם את ${child}`}</h1>
          <p className="lede">{done ? `הפרופיל של ${child} יתפרסם אחרי בדיקה של צוות Talent. ` : ''}שמרו את המייל: דרך אותו קישור אפשר לבטל בכל זמן.</p>
          <details><summary>ביטול האישור</summary>
            <label className="field"><span>סיבה (לא חובה)</span><input value={reason} onChange={e => setReason(e.target.value)} maxLength={300} /></label>
            {err && <p className="err" role="alert">{err}</p>}
            <button className="btn soft" disabled={busy}>ביטול האישור</button>
          </details>
        </form>}
        {state === 'revoked' && <><h1 id="pa-h">האישור בוטל</h1><p className="lede">הפרופיל של {child} לא מוצג, ואי אפשר לפתוח עסקאות חדשות. כדי לאשר שוב, {child} ישלח/תשלח בקשה חדשה מהאפליקציה.</p></>}
        {state === 'expired' && <><h1 id="pa-h">פג תוקף הקישור</h1><p className="lede">הקישור היה בתוקף 7 ימים. אפשר לבקש מ־{child} לשלוח בקשה חדשה מהאפליקציה.</p></>}
        {state === 'adult' && <><h1 id="pa-h">אין צורך באישור</h1><p className="lede">{child} כבר בן/בת 18.</p></>}
        {(state === 'invalid' || state === 'error') && <><h1 id="pa-h">הקישור לא תקין</h1><p className="lede">בדקו שהעתקתם את כל הקישור מהמייל.</p></>}
      </section></div>
    </div>
  )
}
