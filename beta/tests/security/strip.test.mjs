// Hidden data in videos: GPS boxes are blanked, the video itself is untouched (beta/src/lib/strip.js)
import { stripVideo } from '../../src/lib/strip.js'
const box = (type, body) => { const b = Buffer.alloc(8 + body.length); b.writeUInt32BE(8 + body.length); b.write(type, 4, 'latin1'); body.copy(b, 8); return b }
const gps = Buffer.from('\xa9xyz+32.0853+034.7818/', 'latin1')
const ftyp = box('ftyp', Buffer.from('isom\0\0\0\0isommp41', 'latin1'))
const moov = box('moov', Buffer.concat([box('mvhd', Buffer.alloc(100)), box('trak', Buffer.concat([box('tkhd', Buffer.alloc(84)), box('udta', box('\xa9xyz', gps))])), box('udta', box('meta', gps)), box('meta', gps)]))
const mdat = box('mdat', Buffer.from('VIDEODATA'))
const src = Buffer.concat([ftyp, moov, mdat])
const out = Buffer.from(await (await stripVideo(new File([src], 'v.mp4', { type: 'video/mp4' }))).arrayBuffer())
let ok = 0, bad = 0; const t = (n, c) => { c ? ok++ : bad++; console.log((c ? 'PASS ' : 'FAIL ') + n) }
t('same size (offsets stay valid)', out.length === src.length)
t('no GPS text left', !out.toString('latin1').includes('+32.0853'))
t('video data untouched', out.toString('latin1').includes('VIDEODATA') && out.indexOf('mdat') === src.indexOf('mdat'))
t('no udta or meta box left', !/udta|meta/.test(out.toString('latin1')))
t('ftyp and moov kept', out.toString('latin1', 4, 8) === 'ftyp' && out.includes(Buffer.from('mvhd')))
try { await stripVideo(new File([Buffer.from('not a video at all')], 'x.mp4')); t('non-MP4 refused', false) } catch { t('non-MP4 refused', true) }
console.log(`${ok} passed, ${bad} failed`)
if (bad) process.exit(1)
