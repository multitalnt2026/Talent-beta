import { Component } from 'react'

// Shown instead of a blank page when something breaks.
export class ErrorBoundary extends Component {
  state = { err: null }
  static getDerivedStateFromError(err) { return { err } }
  render() {
    if (!this.state.err) return this.props.children
    return (
      <div className="page center problem" role="alert">
        <div className="logo big">טאלנט</div>
        <h1>משהו השתבש</h1>
        <p className="muted">נסו לרענן. אם זה חוזר, שלחו צילום מסך של המסך הזה.</p>
        <pre dir="ltr">{String(this.state.err?.message || this.state.err).slice(0, 300)}</pre>
        <button className="cta" onClick={() => location.reload()}>רענון</button>
      </div>
    )
  }
}

export function ConfigProblem({ msg }) {
  return (
    <div className="page center problem" role="alert">
      <div className="logo big">טאלנט</div>
      <h1>צריך לתקן הגדרה ב־Netlify</h1>
      <p>{msg}</p>
      <p className="muted">ב־Netlify: Site configuration ← Environment variables. אחרי התיקון: Deploys ← Trigger deploy.</p>
    </div>
  )
}
