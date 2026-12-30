// Provider-ready (item 10): screens talk to the server only through src/lib/api.js,
// and every address and key comes from src/lib/config.js. Fails on a direct Supabase call from a screen.
// No test stack needed: it reads the source files.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const API = 'src/lib/api.js', CONFIG = 'src/lib/config.js'
const RULES = [
  // [name, pattern, files allowed to have it]
  ['the Supabase client is made only in api.js', /@supabase\/supabase-js|\bcreateClient\s*\(/, [API]],
  ['settings (import.meta.env) are read only in config.js', /import\.meta\.env/, [CONFIG]],
  ['server addresses only in config.js', /\/(rest|auth|storage|functions|realtime)\/v1\b/, [CONFIG]],
  ['Supabase domain only in config/api', /supabase\.(co|in)\b/, [CONFIG, API]],
  ['no network calls outside the data layer', /\bfetch\s*\(|\bXMLHttpRequest\b|\bnew\s+WebSocket\b|\bnew\s+EventSource\b/, [API]],
  ['no direct table, function or file calls outside api.js', /\.(from|rpc)\(\s*['"`]|\.storage\.from\(|\.auth\.(sign|get|update|mfa|reset|verify)/, [API]],
]
// code outside the screens that may hold a transport (upload over tus) — it gets its address from api.js
const TRANSPORT = { 'src/lib/media.js': ['no network calls outside the data layer'] }

function check(files) {
  const out = []
  for (const [rel, src] of files) {
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1') // comments don't count
    for (const [name, re, allowed] of RULES) {
      if (allowed.includes(rel) || (TRANSPORT[rel] || []).includes(name)) continue
      const m = code.match(re)
      if (m) out.push(`${rel}: ${name} (found "${m[0]}")`)
    }
  }
  return out
}

function walk(dir) {
  const out = []
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = path.posix.join(dir, e.name)
    if (e.isDirectory()) out.push(...walk(rel))
    else if (/\.(js|jsx|mjs|ts|tsx)$/.test(e.name)) out.push([rel, fs.readFileSync(path.join(ROOT, rel), 'utf8')])
  }
  return out
}

let pass = 0, fail = 0
const t = (name, ok, info = '') => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok || !info ? '' : ' :: ' + info)) }

// the checker itself catches what it should (a screen that calls Supabase directly)
t('a screen with a direct table call is caught', check([['src/screens/X.jsx', "await sb.from('talents').select('*')"]]).length === 1)
t('a screen with fetch to a function is caught', check([['src/screens/X.jsx', "fetch(URL + '/functions/v1/x')"]]).length === 2)
t('a component reading a key is caught', check([['src/components/X.jsx', 'const k = import.meta.env.VITE_SUPABASE_ANON_KEY']]).length === 1)
t('the admin site making its own client is caught', check([['admin/X.jsx', "import { createClient } from '@supabase/supabase-js'"]]).length === 1)
t('comments are ignored', check([['src/screens/X.jsx', '// we used fetch( here once']]).length === 0)

// the real code
const files = [...walk('src'), ...walk('admin')]
t('files found', files.length > 20 && files.some(([f]) => f === API) && files.some(([f]) => f === CONFIG))
const bad = check(files)
t('screens, components and the admin site use only api.js and config.js', bad.length === 0, '\n  ' + bad.join('\n  '))

// the server functions: files only through supabase/functions/_shared/files.ts (item 11)
const fnFiles = walk('supabase/functions')
const direct = fnFiles.filter(([f, src]) => f !== 'supabase/functions/_shared/files.ts' && /\.storage\s*\.|\/storage\/v1\//.test(src.replace(/\/\/.*$/gm, ''))).map(([f]) => f)
t('server functions use files only through _shared/files.ts', fnFiles.length > 3 && direct.length === 0, direct.join(', '))
const sites = fnFiles.filter(([f, src]) => f !== 'supabase/functions/_shared/config.ts' && /https:\/\/[a-z0-9.-]+\.(github\.io|resend\.com|supabase\.co)/.test(src.replace(/\/\/ .*$/gm, ''))).map(([f]) => f)
t('server functions take site and service addresses only from _shared/config.ts', sites.length === 0, sites.join(', '))
t('a function calling storage directly is caught', /\.storage\s*\./.test("await db.storage.from('media').remove([p])"))

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
