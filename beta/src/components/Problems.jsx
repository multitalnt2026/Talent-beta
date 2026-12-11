import { Component } from 'react'

const Shell = ({ children }) => (
  <div id="app" data-view="home"><div className="gate"><section className="gs on problem" role="alert">
    <p className="logo" style={{ fontSize: '2.3rem', marginTop: '2rem' }}>Talent<i /></p>{children}
  </section></div></div>
)

// Shown instead of a blank page when something breaks.
export class ErrorBoundary extends Component {
  state = { err: null }
  static getDerivedStateFromError(err) { return { err } }
  render() {
    if (!this.state.err) return this.props.children
    return (
      <Shell>
        <h1>משהו השתבש</h1>
        <p className="lede">נסו לרענן. אם זה חוזר, שלחו צילום מסך של המסך הזה.</p>
        <pre dir="ltr">{String(this.state.err?.message || this.state.err).slice(0, 300)}</pre>
        <div className="gfoot"><button className="btn big" onClick={() => location.reload()}>רענון</button></div>
      </Shell>
    )
  }
}

export function ConfigProblem({ msg }) {
  return (
    <Shell>
      <h1>צריך לתקן את הגדרות Supabase</h1>
      <p>{msg}</p>
      <p className="lede">ההגדרות נמצאות בקובץ הפרסום ל־GitHub Pages (‎.github/workflows‎), במשתנים VITE_SUPABASE_URL ו־VITE_SUPABASE_ANON_KEY. אחרי התיקון, כל דחיפה מפרסמת מחדש.</p>
    </Shell>
  )
}
