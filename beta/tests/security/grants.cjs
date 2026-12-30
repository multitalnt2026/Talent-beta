// Server rights as in the LIVE database.
// The live database gives the server role (service_role) no rights on new tables and functions by default;
// the local stack gives it everything, so the other tests can't see a missing grant (uploads failed on 30.12.2026).
// This test, inside one transaction that is rolled back:
//   1. takes away every right service_role has on public tables and functions (as in the live database),
//   2. replays every `grant ... to service_role` written in supabase/migrations,
//   3. checks that every table and function the server functions use with the server key has the right it needs.
// A new server call without its grant in a migration fails here.
const fs = require('fs')
const path = require('path')
const { Client } = require('pg')
const { DB } = require('./env.cjs')

const ROOT = path.join(__dirname, '..', '..', 'supabase')
let pass = 0, fail = 0
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m) } }

// what the server functions do with the server client (`db`); `caller` / `asCaller(...)` run as the user
function needs() {
  const out = []
  const dir = path.join(ROOT, 'functions')
  for (const fn of fs.readdirSync(dir)) {
    const f = path.join(dir, fn, 'index.ts')
    if (!fs.existsSync(f)) continue
    const src = fs.readFileSync(f, 'utf8')
    for (const m of src.matchAll(/\bdb\.rpc\('([a-z_]+)'/g)) out.push({ fn, kind: 'function', name: m[1], right: 'execute' })
    for (const m of src.matchAll(/\bdb\.from\('([a-z_]+)'\)\s*\.(select|insert|update|delete|upsert)\(([^)]*)\)([^\n]*)/g)) {
      const [, name, op, , rest] = m
      const rights = op === 'upsert' ? ['insert', 'update'] : [op]
      // a filter (.eq …) or a returned row (.select()) also needs select
      if (op !== 'select' && /\.(eq|neq|in|lt|gt|lte|gte|is|match|select)\(/.test(rest)) rights.push('select')
      for (const right of rights) out.push({ fn, kind: 'table', name, right })
    }
  }
  // server-only tools that no function calls (run by hand with the server key, e.g. after a migration)
  for (const name of ['paths_check']) out.push({ fn: '(by hand)', kind: 'function', name, right: 'execute' })
  return out
}

// every `grant … to … service_role …;` in the migrations, in order (function bodies taken out first)
function grants() {
  const files = fs.readdirSync(path.join(ROOT, 'migrations')).filter(f => f.endsWith('.sql')).sort()
  const out = []
  for (const f of files) {
    const sql = fs.readFileSync(path.join(ROOT, 'migrations', f), 'utf8')
      .replace(/\$([a-z_]*)\$[\s\S]*?\$\1\$/gi, "''").replace(/--[^\n]*/g, '')
    for (const st of sql.split(';')) if (/^\s*grant\b[\s\S]*\bto\b[\s\S]*\bservice_role\b/i.test(st)) out.push({ f, st: st.trim() })
  }
  return out
}

;(async () => {
  const db = new Client({ connectionString: DB }); await db.connect()
  const list = needs()
  ok(list.length > 20, `found the server calls (${list.length})`)
  await db.query('begin')
  try {
    // 1. as in the live database
    const tabs = (await db.query(`select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','v','p')`)).rows
    for (const t of tabs) await db.query(`revoke select, insert, update, delete on public."${t.relname}" from service_role`)
    const fns = (await db.query(`select p.oid::regprocedure::text sig from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'`)).rows
    for (const f of fns) await db.query(`revoke execute on function ${f.sig} from service_role`)
    // 2. what the migrations give
    for (const g of grants()) await db.query(g.st).catch(e => ok(false, `${g.f}: grant does not run: ${e.message}`))
    // 3. what the server functions need
    const seen = new Set()
    for (const n of list) {
      const key = `${n.fn} ${n.kind} ${n.name} ${n.right}`
      if (seen.has(key)) continue
      seen.add(key)
      const r = n.kind === 'table'
        ? (await db.query(`select has_table_privilege('service_role', $1, $2) v`, [`public.${n.name}`, n.right])).rows[0]
        : (await db.query(`select coalesce(bool_or(has_function_privilege('service_role', p.oid, 'execute')), false) v
                           from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = $1`, [n.name])).rows[0]
      ok(r.v, `${n.fn}: the server can't ${n.right} ${n.kind} ${n.name}: add a grant to service_role in a migration`)
    }
  } finally {
    await db.query('rollback'); await db.end()
  }
  console.log(`\n${pass} passed, ${fail} failed`)
  process.exit(fail ? 1 : 0)
})().catch(e => { console.log('CRASH', e.message); process.exit(1) })
