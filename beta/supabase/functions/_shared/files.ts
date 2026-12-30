// The file layer of the server functions. Every function reads, writes, lists and deletes files only
// through here, so the file provider can change without touching them (docs/provider-migration.md).
//   FILE_PROVIDER unset or 'supabase'  Supabase Storage (today)
//   FILE_PROVIDER = 's3'               any S3-compatible storage (Cloudflare R2, AWS S3, Supabase's own S3 door):
//     FILES_S3_ENDPOINT   e.g. https://<account>.r2.cloudflarestorage.com
//     FILES_S3_REGION     e.g. auto (R2) or eu-central-1
//     FILES_S3_KEY_ID, FILES_S3_SECRET   a key for those buckets only (a secret of the functions, never in the repo)
//     FILES_S3_BUCKET_PREFIX             optional: bucket names become <prefix><bucket>, e.g. talent-media
// The database stores paths only (bucket + path), never a full address, so moving files needs no data change.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { AwsClient } from 'npm:aws4fetch@1.0.20'

export type Stored = { path: string; size: number }
export type Entry = { name: string; size: number; folder: boolean }
export interface Files {
  readonly provider: string
  // files and sub-folders directly in a folder (not deeper)
  list(bucket: string, folder: string, limit?: number): Promise<Entry[]>
  // a file's bytes, or null if it isn't there
  get(bucket: string, path: string): Promise<Uint8Array | null>
  put(bucket: string, path: string, body: Uint8Array, contentType: string): Promise<void>
  // deletes; a file that is already gone is fine. Returns what was really deleted, with sizes.
  remove(bucket: string, paths: string[]): Promise<Stored[]>
}

class SupabaseFiles implements Files {
  readonly provider = 'supabase'
  constructor(private db: SupabaseClient) {}
  async list(bucket: string, folder: string, limit = 1000) {
    const { data, error } = await this.db.storage.from(bucket).list(folder, { limit })
    if (error) throw new Error('storage list')
    return (data || []).map(f => ({ name: f.name, size: Number((f.metadata as { size?: number } | null)?.size || 0), folder: !f.id }))
  }
  async get(bucket: string, path: string) {
    const r = await this.db.storage.from(bucket).download(path)
    return r.error || !r.data ? null : new Uint8Array(await r.data.arrayBuffer())
  }
  async put(bucket: string, path: string, body: Uint8Array, contentType: string) {
    const r = await this.db.storage.from(bucket).upload(path, body, { contentType, upsert: true, cacheControl: '31536000' })
    if (r.error) throw new Error('storage')
  }
  async remove(bucket: string, paths: string[]) {
    if (!paths.length) return []
    const rm = await this.db.storage.from(bucket).remove(paths)
    if (rm.error) throw new Error('storage remove: ' + rm.error.message)
    return ((rm.data || []) as { name: string; metadata?: { size?: number } | null }[]).map(f => ({ path: f.name, size: Number(f.metadata?.size || 0) }))
  }
}

const xml = (s: string, tag: string) => [...s.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'g'))].map(m => m[1])
const unxml = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
const enc = (p: string) => p.split('/').map(encodeURIComponent).join('/')

class S3Files implements Files {
  readonly provider = 's3'
  private aws: AwsClient
  private base: string
  private prefix: string
  constructor() {
    const need = (k: string) => { const v = Deno.env.get(k); if (!v) throw new Error('files config: ' + k); return v }
    this.base = need('FILES_S3_ENDPOINT').replace(/\/+$/, '')
    this.prefix = Deno.env.get('FILES_S3_BUCKET_PREFIX') || ''
    this.aws = new AwsClient({ accessKeyId: need('FILES_S3_KEY_ID'), secretAccessKey: need('FILES_S3_SECRET'), region: Deno.env.get('FILES_S3_REGION') || 'auto', service: 's3' })
  }
  private url(bucket: string, path = '') { return `${this.base}/${this.prefix}${bucket}${path ? '/' + enc(path) : ''}` }
  async list(bucket: string, folder: string, limit = 1000) {
    const pre = folder ? folder.replace(/\/+$/, '') + '/' : ''
    const r = await this.aws.fetch(`${this.url(bucket)}?list-type=2&delimiter=%2F&max-keys=${limit}&prefix=${encodeURIComponent(pre)}`)
    if (!r.ok) throw new Error('storage list')
    const s = await r.text()
    const files = xml(s, 'Contents').map(c => ({ name: unxml(xml(c, 'Key')[0] || '').slice(pre.length), size: Number(xml(c, 'Size')[0] || 0), folder: false }))
    const dirs = xml(s, 'CommonPrefixes').map(c => ({ name: unxml(xml(c, 'Prefix')[0] || '').slice(pre.length).replace(/\/$/, ''), size: 0, folder: true }))
    return [...dirs, ...files].filter(e => e.name)
  }
  async get(bucket: string, path: string) {
    const r = await this.aws.fetch(this.url(bucket, path))
    if (r.status === 404) return null
    if (!r.ok) throw new Error('storage')
    return new Uint8Array(await r.arrayBuffer())
  }
  async put(bucket: string, path: string, body: Uint8Array, contentType: string) {
    const r = await this.aws.fetch(this.url(bucket, path), { method: 'PUT', body, headers: { 'content-type': contentType, 'cache-control': 'max-age=31536000' } })
    if (!r.ok) throw new Error('storage')
  }
  async remove(bucket: string, paths: string[]) {
    const out: Stored[] = []
    for (const path of paths) {
      const h = await this.aws.fetch(this.url(bucket, path), { method: 'HEAD' })
      if (h.status === 404) continue
      if (!h.ok) throw new Error('storage remove: head ' + h.status)
      const d = await this.aws.fetch(this.url(bucket, path), { method: 'DELETE' })
      if (!d.ok && d.status !== 404) throw new Error('storage remove: ' + d.status)
      out.push({ path, size: Number(h.headers.get('content-length') || 0) })
    }
    return out
  }
}

export function files(db: SupabaseClient): Files {
  return (Deno.env.get('FILE_PROVIDER') || 'supabase') === 's3' ? new S3Files() : new SupabaseFiles(db)
}
