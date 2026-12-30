// Compares two schema fingerprints (fingerprint.sql) and lists every difference.
//   node compare.mjs <a.json> <b.json> [--names a,b]
// Exit code 1 when they differ. Prints only names and short definitions, never user data (there is none).
import fs from 'node:fs'
const [, , A, B, ...rest] = process.argv
const names = (rest.join(' ').match(/--names\s+(\S+)/)?.[1] || 'a,b').split(',')
const load = f => { const j = JSON.parse(fs.readFileSync(f, 'utf8')); return j.fingerprint || j[0]?.fingerprint || j }
const a = load(A), b = load(B)
const short = v => { const s = typeof v === 'string' ? v : JSON.stringify(v); return s.length > 160 ? s.slice(0, 157) + '…' : s }
let n = 0
for (const sec of Array.from(new Set([...Object.keys(a), ...Object.keys(b)])).sort()) {
  const x = a[sec] || {}, y = b[sec] || {}
  if (Array.isArray(x) || Array.isArray(y)) {
    const xs = new Set(x || []), ys = new Set(y || [])
    for (const k of xs) if (!ys.has(k)) { n++; console.log(`${sec}: only in ${names[0]}: ${k}`) }
    for (const k of ys) if (!xs.has(k)) { n++; console.log(`${sec}: only in ${names[1]}: ${k}`) }
    continue
  }
  for (const k of Array.from(new Set([...Object.keys(x), ...Object.keys(y)])).sort()) {
    if (!(k in y)) { n++; console.log(`${sec}: only in ${names[0]}: ${k}`) }
    else if (!(k in x)) { n++; console.log(`${sec}: only in ${names[1]}: ${k}`) }
    else if (JSON.stringify(x[k]) !== JSON.stringify(y[k])) { n++; console.log(`${sec}: differs: ${k}\n    ${names[0]}: ${short(x[k])}\n    ${names[1]}: ${short(y[k])}`) }
  }
}
console.log(n ? `\n${n} differences` : 'same structure')
process.exit(n ? 1 : 0)
