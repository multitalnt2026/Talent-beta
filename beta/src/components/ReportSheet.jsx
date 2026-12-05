import { Sheet, Svg } from '../lib/ui.jsx'

const REASONS = ['התנהגות לא נאותה', 'תוכן לא מתאים', 'הונאה או ניסיון הונאה', 'הטרדה', 'אחר']

export default function ReportSheet({ what, onPick, onClose }) {
  return (
    <Sheet onClose={onClose} labelledBy="rp-t">
      <div className="grab" aria-hidden="true" />
      <div className="shead">
        <div className="tx"><b id="rp-t">דיווח על {what}</b><small style={{ display: 'block' }}>הדיווח אנונימי. צוות הבטא בודק כל דיווח.</small></div>
        <button className="icon-btn" aria-label="סגירה" onClick={onClose}><Svg name="x" /></button>
      </div>
      <div className="sbody">
        <div className="set" style={{ margin: 0 }}>
          {REASONS.map(r => <button key={r} onClick={() => onPick(r)}><span>{r}</span><span className="v">›</span></button>)}
        </div>
      </div>
    </Sheet>
  )
}
