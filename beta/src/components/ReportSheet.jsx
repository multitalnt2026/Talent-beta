import { Sheet, Svg } from '../lib/ui.jsx'

const REASONS = ['התנהגות לא נאותה', 'תוכן לא מתאים', 'הונאה או ניסיון הונאה', 'הטרדה', 'אחר']
// a talent reporting a review on their own page
export const REVIEW_REASONS = ['ביקורת כוזבת: זה לא קרה כך', 'ביקורת על שירות שלא נתתי', 'פוגענית או לא מתאימה', 'חושפת פרטים אישיים', 'אחר']

export default function ReportSheet({ what, onPick, onClose, reasons = REASONS, note = 'הדיווח אנונימי. צוות הבטא בודק כל דיווח.' }) {
  return (
    <Sheet onClose={onClose} labelledBy="rp-t">
      <div className="grab" aria-hidden="true" />
      <div className="shead">
        <div className="tx"><b id="rp-t">דיווח על {what}</b><small style={{ display: 'block' }}>{note}</small></div>
        <button className="icon-btn" aria-label="סגירה" onClick={onClose}><Svg name="x" /></button>
      </div>
      <div className="sbody">
        <div className="set" style={{ margin: 0 }}>
          {reasons.map(r => <button key={r} onClick={() => onPick(r)}><span>{r}</span><span className="v">›</span></button>)}
        </div>
      </div>
    </Sheet>
  )
}
