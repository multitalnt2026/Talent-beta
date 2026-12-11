import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CATEGORIES } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'
import { useTalents } from '../lib/talents.js'
import { Art, Sheet, Svg, catEmoji, cover, nis } from '../lib/ui.jsx'
import { OUT, SEA, REDSEA, DEADSEA, JORDAN, GREEN, ROADS, PLACES, px, py, KINNERET, HULA, NEGEV, CRATER, GREEN2, ROADS2, REGIONS, WATERS } from '../lib/geo.js'
import { findPlace } from '../lib/places.js'

// The prototype's drawn map, with every settlement in Israel.
// Pinch / drag / wheel / buttons to zoom. Talents show at settlement level only.
const VB0 = { x: -10, y: 0, w: 240, h: 470 }
const MINW = VB0.w / 40
const NS = 'http://www.w3.org/2000/svg'

export default function MapSheet({ onClose }) {
  const { me } = useAuth()
  const { list } = useTalents()
  const nav = useNavigate()
  const svg = useRef(null)
  const vb = useRef({ ...VB0 })
  const [cat, setCat] = useState(null)
  const [sel, setSel] = useState(null) // selected place name
  const [, force] = useState(0)

  // talents grouped by their settlement's map point
  const groups = useMemo(() => {
    const g = {}
    ;(list || []).filter(t => !cat || t.category_id === cat).forEach(t => {
      const p = findPlace(t.settlement); if (!p) return
      ;(g[p[0]] ||= { p, items: [] }).items.push(t)
    })
    return Object.values(g)
  }, [list, cat])
  const unplaced = (list || []).filter(t => (!cat || t.category_id === cat) && !findPlace(t.settlement)).length
  const mine = findPlace(me?.settlement)

  const draw = () => {
    const s = svg.current; if (!s) return
    const v = vb.current, k = v.w / VB0.w
    s.setAttribute('viewBox', [v.x, v.y, v.w, v.h].join(' '))
    s.replaceChildren()
    const mk = (t, a, txt) => { const e = document.createElementNS(NS, t); for (const q in a) e.setAttribute(q, a[q]); if (txt != null) e.textContent = txt; return e }
    const ptsLL = l => l.map(p => px(p[0]) + ',' + py(p[1])).join(' ') // [lon,lat]
    const pts = l => l.map(p => px(p[1]) + ',' + py(p[0])).join(' ') // [lat,lon]
    const lin = l => 'M' + l.map(p => px(p[1]) + ',' + py(p[0])).join('L')
    s.append(mk('polygon', { class: 'water', points: ptsLL(SEA) }), mk('polygon', { class: 'water', points: ptsLL(REDSEA) }))
    const ell = (cls, [la, lo, rla, rlo]) => mk('ellipse', { class: cls, cx: px(lo), cy: py(la), rx: rlo / 1.75 * 200, ry: rla / 3.9 * 440 })
    // green areas fade out at the edges (no hard blobs when zoomed in)
    const defs = mk('defs'), gr = mk('radialGradient', { id: 'gfade' })
    ;[['0%', 1], ['55%', .9], ['100%', 0]].forEach(([o, op]) => gr.append(mk('stop', { offset: o, style: `stop-color:var(--green);stop-opacity:${op}` })))
    defs.append(gr); s.append(defs)
    s.append(mk('polygon', { class: 'coast', points: ptsLL(OUT) }), mk('polygon', { class: 'land', points: ptsLL(OUT) }))
    s.append(mk('polygon', { class: 'desert', points: pts(NEGEV) }), ell('crater', CRATER))
    ;[...GREEN, ...GREEN2].forEach(g => s.append(ell('green', g)))
    s.append(mk('polygon', { class: 'water lake', points: pts(KINNERET) }), mk('polygon', { class: 'water lake', points: pts(HULA) }), mk('polygon', { class: 'water lake', points: pts(DEADSEA) }))
    JORDAN.forEach(l => s.append(mk('path', { class: 'river', d: lin(l) })))
    // region names when zoomed out, under everything else
    if (k > .35) REGIONS.forEach(([n, la, lo]) => s.append(mk('text', { class: 'region', x: px(lo), y: py(la), 'font-size': 8 * k, 'text-anchor': 'middle' }, n)))
    s.append(mk('text', { class: 'sea', x: px(34.35), y: py(32.3), 'font-size': 9 * k, 'text-anchor': 'middle' }, 'הים התיכון'))
    WATERS.forEach(([n, la, lo]) => s.append(mk('text', { class: 'sea sm', x: px(lo), y: py(la), 'font-size': 5.2 * k, 'text-anchor': 'middle' }, n)))
    ROADS2.forEach(([, l]) => s.append(mk('path', { class: 'rd minor', d: lin(l) })))
    ROADS.forEach(([hw, l]) => { if (hw) s.append(mk('path', { class: 'rdc', d: lin(l) })); s.append(mk('path', { class: 'rd' + (hw ? ' hw' : ''), d: lin(l) })) })

    // Settlement names: big places first, then the rest as you zoom in.
    // A name is skipped when it would overlap one already drawn, so it stays readable.
    const minRank = k > .6 ? 2 : k > .3 ? 1 : 0
    const fs = 7.4 * k, boxes = []
    const inView = (x, y) => x > v.x - 5 * k && x < v.x + v.w + 5 * k && y > v.y - 5 * k && y < v.y + v.h + 5 * k
    const order = [...PLACES].sort((a, b) => b[3] - a[3])
    const dotR = (k < .3 ? 1.1 : 1.4) * k
    for (const [n, la, lo, r] of order) {
      const x = px(lo), y = py(la)
      if (!inView(x, y)) continue
      if (k < .45 || r >= 1) s.append(mk('circle', { class: 'tdot', cx: x, cy: y, r: dotR }))
      if (r < minRank) continue
      const f = r === 2 ? fs * 1.2 : fs, w = [...n].length * f * .52, b = [x - w - 3 * k, y - f * .75, x + 1 * k, y + f * .45]
      if (boxes.some(q => b[0] < q[2] && b[2] > q[0] && b[1] < q[3] && b[3] > q[1])) continue
      boxes.push(b)
      s.append(mk('text', { class: 'town' + (r === 2 ? ' big' : ''), x: x - 2.6 * k, y: y + f * .35, 'font-size': f, 'text-anchor': 'end', style: `stroke-width:${(f * .28).toFixed(3)}px` }, n))
    }

    // Pins: one per settlement with talents, close ones grouped by screen distance
    const cl = []
    groups.forEach(gr => {
      const x0 = px(gr.p[2]), y0 = py(gr.p[1]), c = cl.find(c => Math.hypot(c.x - x0, c.y - y0) < 26 * k)
      if (c) { c.names.push(gr.p[0]); c.items.push(...gr.items); c.x = (c.x + x0) / 2; c.y = (c.y + y0) / 2 } else cl.push({ names: [gr.p[0]], items: [...gr.items], x: x0, y: y0 })
    })
    cl.forEach(c => {
      const n = c.items.length, R = (n > 1 ? 10.5 : 9) * k, hx = c.x, hy = c.y - 16 * k, isSel = c.names.includes(sel)
      const name = c.names.join(', ')
      const g = mk('g', { class: 'pg' + (isSel ? ' sel' : ''), role: 'button', tabindex: '0', 'aria-label': `${name}: ${n} ${n > 1 ? 'כישרונות' : 'כישרון'}${c.names.length > 1 ? '. לחיצה מגדילה' : ''}` })
      g.append(mk('circle', { class: 'hit', cx: hx, cy: hy, r: 19 * k }),
        mk('path', { class: 'pin', d: `M${hx},${c.y}L${hx - R * .72},${hy + R * .68}A${R},${R} 0 1 1 ${hx + R * .72},${hy + R * .68}Z` }))
      if (n > 1) g.append(mk('text', { class: 'cnt', x: hx, y: hy + 3.4 * k, 'text-anchor': 'middle', 'font-size': (n > 9 ? 8 : 9) * k }, n))
      else g.append(mk('text', { x: hx, y: hy + 3.6 * k, 'text-anchor': 'middle', 'font-size': 9 * k }, catEmoji(c.items[0].category_id)))
      const pick = () => { if (c.names.length > 1 && v.w > MINW * 1.5) { zoomAt(.4, { x: c.x, y: c.y }); return } setSel(c.names[0]) }
      g.addEventListener('click', pick)
      g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick() } })
      s.append(g)
    })
    if (mine) {
      const ux = px(mine[2]), uy = py(mine[1])
      s.append(mk('circle', { class: 'acc', cx: ux, cy: uy, r: 12 * k }), mk('circle', { class: 'me', cx: ux, cy: uy, r: 4 * k }))
    }
  }

  const clamp = () => { const v = vb.current; v.x = Math.min(Math.max(v.x, VB0.x - v.w * .3), VB0.x + VB0.w - v.w * .7); v.y = Math.min(Math.max(v.y, VB0.y - v.h * .3), VB0.y + VB0.h - v.h * .7) }
  const zoomVB = (f, pt) => { const v = vb.current, nw = Math.min(VB0.w, Math.max(MINW, v.w * f)), r = nw / v.w; v.x = pt.x - (pt.x - v.x) * r; v.y = pt.y - (pt.y - v.y) * r; v.w = nw; v.h = VB0.h * nw / VB0.w; clamp() }
  const zoomAt = (f, pt) => { zoomVB(f, pt); draw() }
  const mid = () => ({ x: vb.current.x + vb.current.w / 2, y: vb.current.y + vb.current.h / 2 })
  const centerOn = p => { const w = 34, v = vb.current; v.w = w; v.h = VB0.h * w / VB0.w; v.x = px(p[2]) - w / 2; v.y = py(p[1]) - v.h / 2; clamp(); draw() }

  useEffect(draw)
  // Start near the user's own settlement
  useEffect(() => { if (mine) centerOn(mine) }, [])

  // Touch, mouse and wheel gestures (same feel as the prototype)
  useEffect(() => {
    const s = svg.current; if (!s) return
    const pt = (cx, cy) => { const p = s.createSVGPoint(); p.x = cx; p.y = cy; return p.matrixTransform(s.getScreenCTM().inverse()) }
    const setVB = () => { const v = vb.current; s.setAttribute('viewBox', [v.x, v.y, v.w, v.h].join(' ')) }
    const pan = (dx, dy) => { const a = s.getScreenCTM().a, v = vb.current; v.x -= dx / a; v.y -= dy / a; clamp(); setVB() }
    let moved = false, last = null, pd = 0, pm = null, dirty = false, md = null
    const tp = e => [...e.touches].map(t => ({ x: t.clientX, y: t.clientY }))
    const ts = e => { const p = tp(e); if (p.length === 1) { last = { ...p[0], x0: p[0].x, y0: p[0].y }; moved = false } if (p.length === 2) { pd = Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y); pm = { x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2 }; moved = true } }
    const tm = e => {
      if (e.cancelable) e.preventDefault()
      const p = tp(e)
      if (p.length === 1 && last) { if (!moved && Math.hypot(p[0].x - last.x0, p[0].y - last.y0) < 6) return; moved = true; pan(p[0].x - last.x, p[0].y - last.y); last = { ...last, x: p[0].x, y: p[0].y } }
      else if (p.length === 2) { const d = Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y), m = { x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2 }; if (pd && d) { zoomVB(pd / d, pt(m.x, m.y)); setVB(); dirty = true } if (pm) pan(m.x - pm.x, m.y - pm.y); pd = d; pm = m }
    }
    const te = e => { const p = tp(e); if (p.length < 2) { pd = 0; pm = null } if (p.length === 1) last = { ...p[0], x0: -999, y0: -999 }; if (!p.length) { last = null; if (dirty || moved) { dirty = false; draw() } } }
    const pdn = e => { if (e.pointerType !== 'mouse') return; md = { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY }; moved = false }
    const pmv = e => { if (e.pointerType !== 'mouse' || !md) return; if (!moved && Math.hypot(e.clientX - md.x0, e.clientY - md.y0) < 6) return; moved = true; pan(e.clientX - md.x, e.clientY - md.y); md.x = e.clientX; md.y = e.clientY }
    const pup = e => { if (e.pointerType === 'mouse' && md) { md = null; if (moved) draw() } }
    const clk = e => { if (moved) { e.stopPropagation(); e.preventDefault(); moved = false } }
    const wh = e => { e.preventDefault(); zoomAt(e.deltaY > 0 ? 1.18 : 1 / 1.18, pt(e.clientX, e.clientY)) }
    const dbl = e => zoomAt(.6, pt(e.clientX, e.clientY))
    s.addEventListener('touchstart', ts, { passive: true }); s.addEventListener('touchmove', tm, { passive: false }); s.addEventListener('touchend', te, { passive: true })
    s.addEventListener('pointerdown', pdn); window.addEventListener('pointermove', pmv); window.addEventListener('pointerup', pup)
    s.addEventListener('click', clk, true); s.addEventListener('wheel', wh, { passive: false }); s.addEventListener('dblclick', dbl)
    return () => {
      s.removeEventListener('touchstart', ts); s.removeEventListener('touchmove', tm); s.removeEventListener('touchend', te)
      s.removeEventListener('pointerdown', pdn); window.removeEventListener('pointermove', pmv); window.removeEventListener('pointerup', pup)
      s.removeEventListener('click', clk, true); s.removeEventListener('wheel', wh); s.removeEventListener('dblclick', dbl)
    }
  })

  const selGroup = sel && groups.find(g => g.p[0] === sel)
  const open = t => { onClose(); nav(`/t/${t.id}`) }
  const total = groups.reduce((a, g) => a + g.items.length, 0)

  return (
    <Sheet cls="full" label="מפה" onClose={onClose}>
      <div className="mapwrap">
        <div className="mtop">
          <div className="r"><h2>מה קורה סביבכם</h2><button className="fab fabx" aria-label="סגירה" onClick={onClose}><Svg name="x" /></button></div>
          <div className="chips hide-sb" role="group" aria-label="סינון לפי קטגוריה">
            <button className="chip" aria-pressed={!cat} onClick={() => { setCat(null); setSel(null) }}>הכל</button>
            {CATEGORIES.map(c => <button key={c.id} className="chip" aria-pressed={cat === c.id} onClick={() => { setCat(c.id); setSel(null) }}>{catEmoji(c.id)} {c.name}</button>)}
          </div>
        </div>
        <div className="mctl">
          <button aria-label="הגדלה" onClick={() => zoomAt(.7, mid())}>+</button>
          <button aria-label="הקטנה" onClick={() => zoomAt(1 / .7, mid())}>−</button>
          {mine && <button className="mme on" aria-label="ליישוב שלי" onClick={() => centerOn(mine)}><Svg name="loc" />אני</button>}
        </div>
        <svg ref={svg} className="map" role="img" aria-label="מפת ישראל עם הכישרונות לפי יישוב" />
        <div className="mcard">
          {selGroup ? <>
            <div className="mh"><b>📍 {sel}</b><small>{selGroup.items.length} {selGroup.items.length > 1 ? 'כישרונות' : 'כישרון'}</small></div>
            <div className="mrow hide-sb">
              {selGroup.items.map(t => (
                <button key={t.id} className="mi" onClick={() => open(t)}>
                  <div className="th">{(() => { const c = cover(t); return <Art cat={t.category_id} src={c?.url} video={c?.type === 'video'} /> })()}</div>
                  <div className="tx"><b>{t.headline || t.display_name}</b><small>{t.display_name}{t.rating ? ` · ★ ${Number(t.rating).toFixed(1)}` : ''}</small>{t.min_price != null && <small>החל מ־{nis(t.min_price)}</small>}</div>
                </button>
              ))}
            </div>
          </> : <div className="hint">{total} כישרונות ב־{groups.length} יישובים{unplaced ? ` (ועוד ${unplaced} בלי יישוב מוכר)` : ''}. כישרונות מופיעים לפי יישוב בלבד, בלי כתובת. צבטו להגדלה, גררו להזזה.</div>}
        </div>
      </div>
    </Sheet>
  )
}
