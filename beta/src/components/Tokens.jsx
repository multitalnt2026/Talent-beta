import { useEffect, useState } from 'react'
import { api } from '../lib/api.js'
import { Sheet, Svg, useToast } from '../lib/ui.jsx'
import { loadPosts } from '../lib/posts.js'
import { loadTalents } from '../lib/talents.js'

const fdate = d => d ? new Date(d).toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric', year: '2-digit' }) : ''
const fwhen = d => d ? new Date(d).toLocaleString('he-IL', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''
const KIND = { talent_deal: 'עסקה', scout_deal: 'עסקה', scout_review: 'ביקורת', spend: 'קנייה', admin: 'עדכון' }

// Scout badges: from 10 tokens "סקאוטר מקצוען", from 30 "סקאוטר מוביל"
export const LEVELS = { pro: { at: 10, name: 'סקאוטר מקצוען', e: '🥈' }, leading: { at: 30, name: 'סקאוטר מוביל', e: '🥇' } }
export function ScoutBadge({ level, small }) {
  const L = LEVELS[level]; if (!L) return null
  return <span className={`sbadge ${level}${small ? ' sm' : ''}`}>{L.e} {L.name}</span>
}

// The talent's tokens: balance, how they are earned, history and the feature store
export function TalentTokens({ me, approved }) {
  const toast = useToast()
  const [d, setD] = useState(null)
  const [shop, setShop] = useState([])
  const [all, setAll] = useState(false)
  const [buying, setBuying] = useState(null)
  const load = () => Promise.all([api.myTokens(), api.tokenFeatures()]).then(([t, f]) => { setD(t); setShop(f) }).catch(x => toast(x.message))
  useEffect(() => { load() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  if (!d) return <div className="box"><h3>🪙 טוקנים</h3><p className="hint" aria-busy="true">טוען…</p></div>
  const hist = (d.history || []).filter(h => !h.kind.startsWith('scout'))
  const live = d.features || []
  const name = k => shop.find(f => f.kind === k)?.title || k
  return (
    <div className="box tokbox">
      <div className="hrow"><h3>🪙 טוקנים</h3><b className="tokbal" aria-label={`יתרה: ${d.balance} טוקנים`}>{d.balance} 🪙</b></div>
      <p className="hint" style={{ marginTop: '.2rem' }}>
        על כל עסקה שהושלמה (אישרתם ביצוע והסקאוט אישר/ה קבלה): טוקן על כל ₪20, לפחות 3 ועד 25. לקוח חוזר בחודשיים האחרונים: פי 2.
        {d.next_expiry && <> הטוקנים הראשונים יפוגו ב־{fdate(d.next_expiry)} (חצי שנה אחרי העסקה).</>}
      </p>
      {!hist.length && <p className="empty" style={{ padding: '.6rem 0' }}>עוד אין טוקנים. הם יופיעו כאן אחרי העסקה הראשונה שתושלם.</p>}
      {hist.slice(0, all ? 50 : 4).map((h, k) => (
        <div key={k} className="cpl">
          <div className="tx"><span>{KIND[h.kind] || h.kind}{h.with ? ` · ${h.with}` : ''}</span><small>{fwhen(h.at)}{h.reason && h.reason !== KIND[h.kind] && h.reason !== 'עסקה' ? ` · ${h.reason}` : ''}</small></div>
          <b className="tokn" aria-label={`${h.delta} טוקנים`}>{h.delta > 0 ? '+' : ''}{h.delta} 🪙</b>
        </div>
      ))}
      {hist.length > 4 && <button className="btn soft" style={{ width: '100%', marginTop: '.4rem' }} onClick={() => setAll(!all)}>{all ? 'פחות' : `כל התנועות (${hist.length})`}</button>}

      <h3 style={{ marginTop: '1rem' }}>🛒 חנות פיצ׳רים</h3>
      <p className="hint" style={{ marginTop: 0 }}>קונים בטוקנים מהיתרה.</p>
      {live.map((f, k) => <div key={k} className="cpl act"><div className="tx"><span>✓ {name(f.kind)}</span><small>פעיל עד {fwhen(f.until)}</small></div></div>)}
      {shop.map(f => (
        <div key={f.kind} className="fs">
          <div className="tx"><b>{f.title}</b><small>{f.details}</small></div>
          <button className="btn soft mini" disabled={!approved || d.balance < f.cost} title={d.balance < f.cost ? 'אין מספיק טוקנים' : undefined}
            aria-label={`קנייה: ${f.title}, ${f.cost} טוקנים`} onClick={() => setBuying(f)}>{f.cost} 🪙</button>
        </div>
      ))}
      {!approved && <p className="hint">החנות נפתחת אחרי שהכישרון שלכם מאושר.</p>}
      {buying && <BuySheet f={buying} me={me} balance={d.balance} onClose={() => setBuying(null)} onDone={async () => { setBuying(null); await load(); loadTalents(true); loadPosts(true) }} />}
    </div>
  )
}

function BuySheet({ f, me, balance, onClose, onDone }) {
  const toast = useToast()
  const [reels, setReels] = useState(null)
  const [pick, setPick] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (f.kind === 'reel') api.myPosts(me.id).then(l => setReels(l.filter(p => p.kind === 'reel'))).catch(() => setReels([])) }, [f.kind, me.id])
  const buy = async () => {
    setBusy(true)
    try { await api.buyFeature(f.kind, pick || null); toast(`✓ ${f.title} פעיל`); onDone() }
    catch (x) { toast(/not enough/.test(x.message) ? 'אין מספיק טוקנים' : /live reels/.test(x.message) ? 'בחרו רילס שעדיין באוויר' : x.message) }
    finally { setBusy(false) }
  }
  const need = f.kind === 'reel'
  return (
    <Sheet onClose={onClose} labelledBy="buy-t">
      <div className="grab" aria-hidden="true" />
      <div className="shead"><div className="tx"><b id="buy-t">קנייה בטוקנים</b><small style={{ display: 'block' }}>{f.title}</small></div>
        <button className="icon-btn" aria-label="סגירה" onClick={onClose}><Svg name="x" /></button></div>
      <div className="sbody">
        <div className="rcpt">
          <div className="kv"><span>פיצ׳ר</span><b>{f.title}</b></div>
          <div className="kv"><span>מה מקבלים</span><b style={{ fontWeight: 400, textAlign: 'end' }}>{f.details}</b></div>
          <div className="kv"><span>מחיר</span><b>{f.cost} 🪙</b></div>
          <div className="kv"><span>יתרה אחרי הקנייה</span><b>{balance - f.cost} 🪙</b></div>
        </div>
        {need && <>
          <h3 style={{ margin: '1rem 0 .4rem' }}>איזה רילס לשמור?</h3>
          {!reels && <p className="hint" aria-busy="true">טוען…</p>}
          {reels?.length === 0 && <p className="hint">אין לכם רילס באוויר. העלו רילס ואז חזרו לכאן.</p>}
          <div className="set" style={{ margin: 0 }}>
            {(reels || []).map(r => <button key={r.id} type="button" aria-pressed={pick === r.id} onClick={() => setPick(r.id)}>
              <span>{pick === r.id ? '✓ ' : ''}{r.caption || 'רילס בלי כיתוב'}</span><span className="v">{fdate(r.created_at)}</span></button>)}
          </div>
        </>}
        <button className="btn big" style={{ width: '100%', marginTop: '1rem' }} disabled={busy || (need && !pick)} onClick={buy}>אישור קנייה</button>
      </div>
    </Sheet>
  )
}

// The scout's tokens: never spent, they rank the scout and give a badge
export function ScoutRank() {
  const [d, setD] = useState(null)
  useEffect(() => { api.myTokens().then(setD).catch(() => setD({ scout_tokens: 0 })) }, [])
  if (!d) return null
  const n = d.scout_tokens || 0
  const next = n < LEVELS.pro.at ? LEVELS.pro : n < LEVELS.leading.at ? LEVELS.leading : null
  const from = next === LEVELS.leading ? LEVELS.pro.at : 0
  const pct = next ? Math.round((n - from) / (next.at - from) * 100) : 100
  return (
    <div className="box tokbox">
      <div className="hrow"><h3>🏅 הדירוג שלכם</h3><b className="tokbal" aria-label={`${n} טוקנים`}>{n} 🪙</b></div>
      {d.scout_level ? <p style={{ margin: '.3rem 0' }}><ScoutBadge level={d.scout_level} /></p> : null}
      {d.scout_rank && <p style={{ margin: '.2rem 0' }}>מקום {d.scout_rank} מתוך {d.scouts_ranked} סקאוטים בטאלנט</p>}
      {next && <>
        <div className="tbar" role="progressbar" aria-valuemin={from} aria-valuemax={next.at} aria-valuenow={n} aria-label={`עד ${next.name}`}><i style={{ width: `${pct}%` }} /></div>
        <p className="hint" style={{ marginTop: '.3rem' }}>עוד {next.at - n} טוקנים ל{next.e} {next.name}</p>
      </>}
      <p className="hint">טוקן על כל עסקה שהושלמה (2 אם סגרתם עם אותו כישרון בחודשיים האחרונים), ועוד טוקן על כל ביקורת. הטוקנים לא נגמרים: הם מקדמים אתכם בדירוג.</p>
    </div>
  )
}
