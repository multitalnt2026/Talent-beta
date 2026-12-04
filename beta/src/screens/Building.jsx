export default function Building({ title, text }) {
  return (
    <div className="page center">
      <h1>{title}</h1>
      <p className="muted">{text}</p>
    </div>
  )
}
