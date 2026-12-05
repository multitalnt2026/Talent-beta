import { useNavigate } from 'react-router-dom'

// Reels and stories are part of the beta, in the next build stage
export default function Reels() {
  const nav = useNavigate()
  return (
    <section id="reels" className="view on" aria-label="רילס">
      <div className="scroll hide-sb" style={{ display: 'grid', placeItems: 'center', textAlign: 'center', padding: '2rem 1.5rem 7.5rem' }}>
        <div>
          <div style={{ fontSize: '3.5rem' }} aria-hidden="true">🎬</div>
          <h1 style={{ margin: '.5rem 0 .3rem', fontSize: '1.5rem', color: '#fff' }}>רילס וסטוריז בדרך</h1>
          <p style={{ color: 'rgba(255,255,255,.75)', margin: '0 0 1.2rem' }}>כישרונות יעלו כאן סרטונים קצרים. זה השלב הבא בבנייה של הבטא.</p>
          <button className="btn" onClick={() => nav('/')}>בינתיים, לגילוי</button>
        </div>
      </div>
    </section>
  )
}
