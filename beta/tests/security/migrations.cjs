// Migrations (item 12): the files, the database's history and the structure agree.
//  1. file names: NNNN_name.sql, numbers unique and without gaps
//  2. the test database's history (supabase_migrations) lists exactly the files, same numbers and names
//  3. the structure (ops/schema/fingerprint.sql) equals the snapshot in supabase/schema.json,
//     which is what production is compared with (ops/schema/README.md).
//     After a new migration: node migrations.cjs --write, and commit supabase/schema.json.
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')
const { Client } = require('pg')
const { DB } = require('./env.cjs')

const ROOT = path.join(__dirname, '..', '..')
const MIG = path.join(ROOT, 'supabase', 'migrations')
const SNAP = path.join(ROOT, 'supabase', 'schema.json')
let pass = 0, fail = 0
const t = (name, ok, info = '') => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok || !info ? '' : ' :: ' + info)) }

;(async () => {
  const files = fs.readdirSync(MIG).filter(f => f.endsWith('.sql')).sort()
  const parsed = files.map(f => /^(\d{4})_([a-z0-9_]+)\.sql$/.exec(f))
  t('every file is named NNNN_name.sql', parsed.every(Boolean), files.filter((f, i) => !parsed[i]).join(', '))
  const nums = parsed.filter(Boolean).map(m => +m[1])
  t('numbers are unique', new Set(nums).size === nums.length)
  t('numbers have no gaps (1, 2, 3 …)', nums.every((n, i) => n === i + 1), nums.join(','))

  const db = new Client({ connectionString: DB }); await db.connect()
  const hist = (await db.query('select version, name from supabase_migrations.schema_migrations order by version')).rows
  const want = parsed.filter(Boolean).map(m => `${m[1]} ${m[2]}`), got = hist.map(r => `${r.version} ${r.name}`)
  const missing = want.filter(x => !got.includes(x)), extra = got.filter(x => !want.includes(x))
  t('the database history lists exactly the files', !missing.length && !extra.length, `missing: ${missing.join(', ') || '-'} · extra: ${extra.join(', ') || '-'}`)

  const fp = (await db.query(fs.readFileSync(path.join(ROOT, 'ops', 'schema', 'fingerprint.sql'), 'utf8'))).rows[0].fingerprint
  await db.end()
  if (process.argv.includes('--write')) { fs.writeFileSync(SNAP, JSON.stringify(fp, null, 1) + '\n'); console.log('wrote supabase/schema.json') }
  const tmp = path.join(require('os').tmpdir(), `fp-${process.pid}.json`); fs.writeFileSync(tmp, JSON.stringify(fp))
  let diff = ''
  try { execFileSync('node', [path.join(ROOT, 'ops', 'schema', 'compare.mjs'), SNAP, tmp, '--names', 'schema.json,database'], { encoding: 'utf8' }) }
  catch (e) { diff = (e.stdout || String(e)).trim() }
  fs.unlinkSync(tmp)
  t('the structure equals supabase/schema.json (run with --write after a new migration)', !diff, '\n' + diff.split('\n').slice(0, 30).join('\n'))

  console.log(`\n${pass} passed, ${fail} failed`)
  process.exit(fail ? 1 : 0)
})().catch(e => { console.error(e); process.exit(1) })
