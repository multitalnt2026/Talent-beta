// Remove hidden data (GPS location, device, dates) from videos before upload.
// MP4 / MOV keep it in "udta" and "meta" boxes inside "moov". We overwrite those boxes with "free" boxes of the
// same size, so every offset in the file stays valid and the video plays exactly as before.
// Photos don't need this: they are redrawn on a canvas before upload, which keeps only the pixels.
const t4 = (b, o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3])
const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts', 'dinf'])
function walk(b, dv, start, end, inMoov, stats) {
  let o = start
  while (o + 8 <= end) {
    let size = dv.getUint32(o); const type = t4(b, o + 4); let head = 8
    if (size === 1) { size = Number(dv.getBigUint64(o + 8)); head = 16 } else if (size === 0) size = end - o
    if (size < head || o + size > end) break
    if (inMoov && (type === 'udta' || type === 'meta' || type === 'Xtra')) {
      // keep the size, rename to "free", zero the contents
      b[o + 4] = 0x66; b[o + 5] = 0x72; b[o + 6] = 0x65; b[o + 7] = 0x65
      b.fill(0, o + head, o + size); stats.n++
    } else if (type === 'moov' || (inMoov && CONTAINERS.has(type))) {
      walk(b, dv, o + head, o + size, true, stats)
    } else if (!inMoov && (type === 'udta' || type === 'meta')) {
      b[o + 4] = 0x66; b[o + 5] = 0x72; b[o + 6] = 0x65; b[o + 7] = 0x65; b.fill(0, o + head, o + size); stats.n++
    }
    o += size
  }
}
export async function stripVideo(file) {
  const buf = new Uint8Array(await file.arrayBuffer())
  if (buf.length < 12 || t4(buf, 4) !== 'ftyp') throw new Error('אפשר להעלות סרטון MP4 או MOV')
  const stats = { n: 0 }
  walk(buf, new DataView(buf.buffer), 0, buf.length, false, stats)
  return new File([buf], file.name, { type: file.type || 'video/mp4' })
}
