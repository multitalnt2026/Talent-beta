// Find a settlement on the map from what people typed ("מושב נהלל", "נהלל", "תל אביב")
import { PLACES } from './geo.js'

const norm = s => String(s || '').trim()
  .replace(/^(מושב|קיבוץ|היישוב|ישוב|יישוב|המושב|הקיבוץ)\s+/, '')
  .replace(/[\s\-־"״'׳()]/g, '')

const index = new Map()
for (const p of PLACES) {
  const k = norm(p[0]); if (!index.has(k)) index.set(k, p)
  const first = norm(p[0].split(/[-(]/)[0]); if (first && !index.has(first)) index.set(first, p)
}

export const findPlace = name => (name ? index.get(norm(name)) || null : null)
export const PLACE_NAMES = PLACES.map(p => p[0])
