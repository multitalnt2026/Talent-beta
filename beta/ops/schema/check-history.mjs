// Compares production's migration list (Supabase "list_migrations", as JSON [{version, name}]) with the files.
//   node check-history.mjs <prod-list.json>
// Prints what is missing, extra or named differently, and a PROPOSED fix (SQL) — it never runs anything.
// The fix only changes the list (supabase_migrations.schema_migrations), not the structure; it is applied
// only with the owner's approval, after the structure comparison (fingerprint.sql + compare.mjs) shows no difference.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const MIG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'supabase', 'migrations')
const files = fs.readdirSync(MIG).filter(f => /^\d{4}_.+\.sql$/.test(f)).sort().map(f => ({ num: f.slice(0, 4), name: f.slice(5, -4), full: f.slice(0, -4) }))
const prod = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
const byName = n => files.find(f => f.full === n || f.name === n)
let n = 0
const say = s => { n++; console.log(s) }
const seen = new Set()
for (const p of prod) {
  const f = byName(p.name)
  if (!f) { say(`extra in production (no file): ${p.version} ${p.name}`); continue }
  seen.add(f.num)
  if (p.name !== f.full) say(`named differently: ${p.version} "${p.name}" → file ${f.full}.sql`)
}
// files after the last one production has are simply not applied yet (normal, not a mismatch)
const last = [...seen].sort().pop() || '0000'
const pending = files.filter(f => f.num > last)
for (const f of files) if (!seen.has(f.num) && f.num < last) say(`missing in production's list: ${f.full}.sql`)
if (pending.length) console.log(`not applied in production yet: ${pending.map(f => f.full).join(', ')}`)
const order = prod.map(p => byName(p.name)?.num).filter(Boolean)
for (let i = 1; i < order.length; i++) if (order[i] < order[i - 1]) say(`out of order in production: ${order[i - 1]} was recorded before ${order[i]}`)
console.log(n ? `\n${n} differences` : 'production list matches the files')
if (n) {
  console.log('\n-- PROPOSED fix (not run). Only the list; first check the structure is the same.')
  console.log('begin;')
  console.log(`delete from supabase_migrations.schema_migrations where version in (${prod.map(p => `'${p.version}'`).join(', ')});`)
  console.log('insert into supabase_migrations.schema_migrations(version, name) values')
  console.log(files.filter(f => f.num <= last).map(f => `  ('${f.num}', '${f.name}')`).join(',\n') + ';')
  console.log('commit;')
}
process.exit(n ? 1 : 0)
