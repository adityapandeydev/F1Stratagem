import { useEffect, useRef, useState } from 'react'
import world from './world-dots.json'
import { greatCircle } from './geo'
import { tip } from '../ui/tip'

const globeZoomButton = 'size-8.5 rounded-circle border border-line bg-surface text-ink text-[17px] cursor-pointer grid items-center justify-items-center transition-[background] enabled:cursor-pointer disabled:opacity-35 [&&]:disabled:cursor-default [&:not(:disabled)]:hover:bg-surface-hover'
const calTip = 'px-3.5 py-2.5 gap-0.5 rounded-xl border border-line absolute transform-[translate(14px,14px)] min-w-52.5 bg-[color:var(--canvas,var(--surface))] shadow-(--card-shadow) pointer-events-none grid text-[13px] z-2'

export type GlobeVenue = { id: string; name: string; country: string; lon: number; lat: number; code: string; recent: boolean; last: number;
  /** permanent, rotation (with its slot number) or not chosen */
  role: 'permanent' | 'rotation' | 'none'; slot?: number
  /** a season's round: drawn as a numbered ring in this colour (hollow and crossed when cancelled), with its own tooltip */
  mark?: { colour: string; label: string; cancelled?: boolean; tip: [string, string]; /** filled instead of a ring, the label in this ink ('text' and 'canvas' are the page's own two) */ ink?: string; /** written beside it */ name?: string } }

const rad = (d: number) => d * Math.PI / 180
const VIOLET = [139, 124, 246], ORANGE = [240, 138, 75]
const mix = (t: number) => `rgb(${VIOLET.map((v, i) => Math.round(v + (ORANGE[i] - v) * t)).join(',')})`

/** A revolving globe of every venue: drag to turn it, hover for the venue, click to pick it. Draws the route (in order) when
 * given. Turns to the points in `look` when they change, as close as shows them all; without them the whole globe is in view. */
export function Globe({ venues, route, picked, look, onPick, legColours, label, glow, ideas }: {
  venues: GlobeVenue[]; route: [number, number][]; picked: string | null; look?: [number, number][] | null; onPick: (id: string) => void
  /** a colour per leg of the route (else violet to orange along it) */
  legColours?: string[]
  label?: string
  /** trips that could follow, dashed */
  ideas?: [[number, number], [number, number]][]
  /** a navy sphere in a blue halo, the land as a brighter dot matrix (the season page) */
  glow?: boolean
}) {
  const wrap = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null)
  const view = useRef({ lon: -10, lat: 25, zoom: 1, spin: true, drag: null as null | { x: number; y: number; lon: number; lat: number; moved: boolean }, idle: 0,
    pinch: null as null | { d: number; zoom: number }, pointers: new Map<number, [number, number]>(),
    tween: null as null | { from: [number, number, number]; to: [number, number, number]; t0: number } })
  const props = useRef({ venues, route, picked, legColours, glow, ideas })
  props.current = { venues, route, picked, legColours, glow, ideas }
  const [hover, setHover] = useState<{ v: GlobeVenue; x: number; y: number } | null>(null)
  const hoverRef = useRef<string | null>(null)
  const onPickRef = useRef(onPick)
  onPickRef.current = onPick
  const [zoom, setZoom] = useState(1)
  // the finer land dots, loaded the first time the globe is zoomed in
  const fine = useRef<number[] | null>(null)
  useEffect(() => { if (zoom >= 1.8 && !fine.current) import('./world-dots-fine.json').then(m => { fine.current = (m.default as { dots: number[] }).dots }) }, [zoom])
  const zoomRef = useRef<(z: number) => void>(() => {})

  const where = JSON.stringify(look?.length ? look : null), looking = useRef(false)
  useEffect(() => {
    const s = view.current, points = JSON.parse(where) as [number, number][] | null
    if (!points && !looking.current) return
    looking.current = !!points
    let to: [number, number, number] = [s.lon, s.lat, 1]
    if (points) {
      const xyz = points.map(([lon, lat]) => [Math.cos(rad(lat)) * Math.cos(rad(lon)), Math.cos(rad(lat)) * Math.sin(rad(lon)), Math.sin(rad(lat))])
      const sum = [0, 1, 2].map(k => xyz.reduce((t, p) => t + p[k], 0)), long = Math.hypot(...sum) || 1, mid = sum.map(x => x / long)
      const far = Math.max(...xyz.map(p => Math.acos(Math.min(1, Math.max(-1, p[0] * mid[0] + p[1] * mid[1] + p[2] * mid[2])))))
      to = [Math.atan2(mid[1], mid[0]) * 180 / Math.PI, Math.max(-50, Math.min(50, Math.asin(mid[2]) * 180 / Math.PI)), far > 1.2 ? 1 : Math.max(1, Math.min(4.5, .8 / Math.sin(Math.max(.01, far))))]
    }
    s.tween = { from: [s.lon, s.lat, s.zoom], to, t0: performance.now() }
    setZoom(to[2])
  }, [where])

  useEffect(() => {
    const cv = canvas.current!, ctx = cv.getContext('2d')!
    let size = 0, raf = 0
    const resize = () => {
      if (!wrap.current) return
      size = Math.min(wrap.current.clientWidth, 640)
      const dpr = window.devicePixelRatio || 1
      cv.width = cv.height = size * dpr
      cv.style.width = cv.style.height = size + 'px'
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    const ro = new ResizeObserver(resize)
    ro.observe(wrap.current!)
    resize()
    const css = getComputedStyle(cv)
    const col = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback
    const frame = (now: number) => {
      const s = view.current
      if (s.tween) {
        const k = Math.min(1, (now - s.tween.t0) / 700), e = k < .5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2
        let d = s.tween.to[0] - s.tween.from[0]
        d = ((d + 540) % 360) - 180
        s.lon = s.tween.from[0] + d * e
        s.lat = s.tween.from[1] + (s.tween.to[1] - s.tween.from[1]) * e
        s.zoom = s.tween.from[2] + (s.tween.to[2] - s.tween.from[2]) * e
        if (k >= 1) { s.tween = null; s.idle = now }
      // it keeps turning; a click, drag or zoom stops it for 10 s, then it turns on from that view (at that zoom, slower when
      // closer so the ground moves at the same pace)
      } else if (s.spin && !looking.current && !s.drag && !s.pinch && !hoverRef.current && now - s.idle > 10_000) s.lon += 0.06 / s.zoom
      const halo = props.current.glow
      const R = (size / 2 - 6) * s.zoom / (halo ? 1.14 : 1), cx = size / 2, cy = size / 2
      const l0 = rad(s.lon), p0 = rad(s.lat), sp0 = Math.sin(p0), cp0 = Math.cos(p0)
      let facing = 0
      const proj = (lon: number, lat: number): [number, number, boolean] => {
        const l = rad(lon) - l0, p = rad(lat), cp = Math.cos(p), sp = Math.sin(p), cl = Math.cos(l)
        facing = sp0 * sp + cp0 * cp * cl
        return [cx + R * cp * Math.sin(l), cy - R * (cp0 * sp - sp0 * cp * cl), facing > 0]
      }
      const light = col('--canvas', '#000').toLowerCase().startsWith('#fff')
      ctx.clearRect(0, 0, size, size)
      // everything inside the round frame (the globe seen through a lens when zoomed)
      const lens = size / 2 - 6
      ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, lens, 0, 2 * Math.PI); ctx.clip()
      // sphere
      if (halo) {
        const h = ctx.createRadialGradient(cx, cy, R * .94, cx, cy, R * 1.14)
        h.addColorStop(0, 'rgba(90,120,255,0)'); h.addColorStop(.35, light ? 'rgba(90,120,255,.22)' : 'rgba(90,120,255,.32)'); h.addColorStop(1, 'rgba(90,120,255,0)')
        ctx.beginPath(); ctx.arc(cx, cy, R * 1.14, 0, 2 * Math.PI); ctx.fillStyle = h; ctx.fill()
      }
      const g = ctx.createRadialGradient(cx - R * .3, cy - R * .35, R * .1, cx, cy, R)
      if (halo) { for (const [o, c] of (light ? [[0, '#f1f4ff'], [.7, '#dbe2fb'], [1, '#c8d2f3']] : [[0, '#1a2140'], [.7, '#0c1020'], [1, '#070910']]) as [number, string][]) g.addColorStop(o, c) }
      else { g.addColorStop(0, col('--surface', '#fff')); g.addColorStop(1, col('--canvas', '#f4f4f6')) }
      ctx.beginPath(); ctx.arc(cx, cy, R, 0, 2 * Math.PI); ctx.fillStyle = g; ctx.fill()
      ctx.lineWidth = 1; ctx.strokeStyle = halo ? 'rgba(140,160,255,.35)' : col('--line', '#ddd'); ctx.stroke()
      if (halo) {
        // meridians every 30 degrees, faint
        ctx.strokeStyle = light ? 'rgba(40,60,140,.07)' : 'rgba(255,255,255,.05)'
        for (let lo = -180; lo < 180; lo += 30) { ctx.beginPath(); let pen = false
          for (let la = -90; la <= 90; la += 3) { const [x, y, vis] = proj(lo, la); if (!vis) { pen = false; continue } if (pen) ctx.lineTo(x, y); else { ctx.moveTo(x, y); pen = true } }
          ctx.stroke() }
      }
      // land
      ctx.fillStyle = col('--line', '#ccc')
      const useFine = s.zoom >= 1.8 && fine.current
      const d = useFine ? fine.current! : (world as { dots: number[] }).dots
      const dot = useFine ? Math.max(1.6, Math.min(4, R * rad(0.75) * .5)) : Math.min(3, 1.8 * Math.sqrt(s.zoom))
      for (let i = 0; i < d.length; i += 2) {
        const [x, y, vis] = proj(d[i], d[i + 1])
        if (!vis || x < -4 || y < -4 || x > size + 4 || y > size + 4) continue
        if (halo) {
          // brighter toward the middle of the visible face, like light on a sphere
          ctx.fillStyle = light ? `rgba(50,70,150,${(.16 + .45 * facing).toFixed(3)})` : `rgba(200,210,255,${(.14 + .45 * facing).toFixed(3)})`
          const r = dot * (.75 + .35 * facing)
          ctx.beginPath(); ctx.arc(x, y, r / 1.6, 0, 2 * Math.PI); ctx.fill()
        } else ctx.fillRect(x - dot / 2, y - dot / 2, dot, dot)
      }
      // route
      const { venues: vs, route: rt, picked: pk, legColours: lc, ideas: may } = props.current
      ctx.lineWidth = 2.2; ctx.lineCap = 'round'
      for (let i = 1; i < rt.length; i++) {
        ctx.strokeStyle = lc?.[i - 1] ?? mix(rt.length > 2 ? (i - 1) / (rt.length - 2) : 0)
        for (const part of greatCircle(rt[i - 1], rt[i], 40)) {
          ctx.beginPath()
          let pen = false
          for (const [lon, lat] of part) {
            const [x, y, vis] = proj(lon, lat)
            if (!vis) { pen = false; continue }
            if (pen) ctx.lineTo(x, y); else { ctx.moveTo(x, y); pen = true }
          }
          ctx.stroke()
        }
      }
      if (may?.length) { ctx.lineWidth = 1.5; ctx.setLineDash([5, 5]); ctx.strokeStyle = light ? 'rgba(20,24,50,.55)' : 'rgba(255,255,255,.6)'
        for (const [a, b] of may) for (const part of greatCircle(a, b, 30)) { ctx.beginPath(); let pen = false
          for (const [lon, lat] of part) { const [x, y, vis] = proj(lon, lat); if (!vis) { pen = false; continue } if (pen) ctx.lineTo(x, y); else { ctx.moveTo(x, y); pen = true } }
          ctx.stroke() }
        ctx.setLineDash([]) }
      // venues: unchosen first, chosen on top
      const muted = col('--muted', '#888'), text = col('--text', '#111'), surface = col('--surface', '#fff')
      const order = [...vs].sort((a, b) => (a.role === 'none' ? 0 : 1) - (b.role === 'none' ? 0 : 1))
      ctx.font = '600 11px system-ui, sans-serif'
      // labels: the hovered and picked venue first, then the chosen ones, each only where it overlaps none drawn
      const labels: { x: number; y: number; t: string; c: string }[] = [], boxes: number[][] = []
      const label = (x: number, y: number, t: string, c: string, force: boolean) => {
        const w = ctx.measureText(t).width, b = [x + 7, y - 16, x + 9 + w, y - 3]
        if (!force && boxes.some(o => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1])) return
        boxes.push(b); labels.push({ x: x + 8, y: y - 6, t, c })
      }
      for (const v of order) {
        const [x, y, vis] = proj(v.lon, v.lat)
        if (!vis) continue
        if (v.mark) {
          const paint = (c: string) => c === 'text' ? text : c === 'canvas' ? col('--canvas', '#000') : c
          const m = { ...v.mark, colour: paint(v.mark.colour), ink: v.mark.ink && paint(v.mark.ink) }, hot = v.id === pk || v.id === hoverRef.current
          ctx.beginPath(); ctx.arc(x, y, hot ? 12 : m.ink ? 10 : 8.5, 0, 2 * Math.PI)
          ctx.fillStyle = m.ink ? m.colour : col('--canvas', '#000'); ctx.fill()
          ctx.lineWidth = 2; ctx.strokeStyle = m.ink ? col('--canvas', '#000') : m.colour
          if (m.cancelled) ctx.setLineDash([2.5, 2.5])
          ctx.stroke(); ctx.setLineDash([])
          ctx.fillStyle = m.ink ?? (m.cancelled ? m.colour : text); ctx.font = m.ink ? '700 10.5px system-ui, sans-serif' : '700 9.5px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
          ctx.fillText(m.cancelled ? '×' : m.label, x, y + .5)
          ctx.textAlign = 'start'; ctx.textBaseline = 'alphabetic'; ctx.font = '600 11px system-ui, sans-serif'
          if (m.name) label(x + 6, y - 6, m.name, text, hot)
          continue
        }
        const on = v.role !== 'none', hot = v.id === pk || v.id === hoverRef.current
        ctx.beginPath(); ctx.arc(x, y, on ? 5.5 : hot ? 5 : v.recent ? 3.6 : 2.6, 0, 2 * Math.PI)
        if (on) {
          ctx.fillStyle = v.role === 'permanent' ? mix(0) : mix(1); ctx.fill()
          ctx.lineWidth = 2; ctx.strokeStyle = surface; ctx.stroke()
        } else {
          ctx.lineWidth = 1.6; ctx.strokeStyle = v.recent ? text : muted; ctx.stroke()
        }
        if (hot) { ctx.beginPath(); ctx.arc(x, y, 9, 0, 2 * Math.PI); ctx.lineWidth = 2; ctx.strokeStyle = text; ctx.stroke() }
      }
      const all = s.zoom >= 2.2
      for (const pass of [0, 1, 2]) for (const v of order) {
        const on = v.role !== 'none', hot = v.id === pk || v.id === hoverRef.current
        if (pass === 0 ? !hot : pass === 1 ? !on || hot || !!v.mark : on || hot || !all) continue
        const force = pass === 0
        const [x, y, vis] = proj(v.lon, v.lat)
        if (vis && Math.hypot(x - cx, y - cy) < lens - 4) label(x, y, v.code + (v.role === 'rotation' ? ` R${v.slot}` : ''), on || hot ? text : muted, force)
      }
      for (const l of labels) { ctx.fillStyle = l.c; ctx.fillText(l.t, l.x, l.y) }
      ctx.restore()
      if (s.zoom > 1) { ctx.beginPath(); ctx.arc(cx, cy, lens, 0, 2 * Math.PI); ctx.lineWidth = 1; ctx.strokeStyle = col('--line', '#ddd'); ctx.stroke() }
      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    const at = (e: PointerEvent | MouseEvent) => {
      const r = cv.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top
      const s = view.current, R = (size / 2 - 6) * s.zoom / (props.current.glow ? 1.14 : 1), l0 = rad(s.lon), p0 = rad(s.lat)
      let best: GlobeVenue | null = null, bd = 12
      for (const v of props.current.venues) {
        const l = rad(v.lon) - l0, p = rad(v.lat)
        if (Math.sin(p0) * Math.sin(p) + Math.cos(p0) * Math.cos(p) * Math.cos(l) <= 0) continue
        const x = size / 2 + R * Math.cos(p) * Math.sin(l), y = size / 2 - R * (Math.cos(p0) * Math.sin(p) - Math.sin(p0) * Math.cos(p) * Math.cos(l))
        const dd = Math.hypot(x - mx, y - my)
        if (dd < bd && Math.hypot(x - size / 2, y - size / 2) < size / 2 - 6) { bd = dd; best = v }
      }
      return { best, mx, my }
    }
    // the point of the globe under (mx, my), if on it
    const under = (mx: number, my: number): [number, number] | null => {
      const s = view.current, R = (size / 2 - 6) * s.zoom / (props.current.glow ? 1.14 : 1)
      const x = (mx - size / 2) / R, y = (size / 2 - my) / R, rho = Math.hypot(x, y)
      if (rho > 1) return null
      if (rho < 1e-9) return [s.lon, s.lat]
      const c = Math.asin(rho), p0 = rad(s.lat)
      const lat = Math.asin(Math.cos(c) * Math.sin(p0) + y * Math.sin(c) * Math.cos(p0) / rho)
      const lon = rad(s.lon) + Math.atan2(x * Math.sin(c), rho * Math.cos(c) * Math.cos(p0) - y * Math.sin(c) * Math.sin(p0))
      return [lon * 180 / Math.PI, lat * 180 / Math.PI]
    }
    // zoom to z, moving the centre toward the point under the cursor so it stays near the cursor
    const zoomTo = (z: number, mx = size / 2, my = size / 2) => {
      const s = view.current, z0 = s.zoom, z1 = Math.max(1, Math.min(8, z))
      if (z1 === z0) return
      const pt = under(mx, my)
      if (pt) {
        const t = 1 - z0 / z1
        const dl = ((pt[0] - s.lon + 540) % 360) - 180
        s.lon += t * dl
        s.lat = Math.max(-70, Math.min(70, s.lat + t * (pt[1] - s.lat)))
      }
      s.zoom = z1
      s.tween = null
      s.idle = performance.now()
      setZoom(z1)
    }
    zoomRef.current = zoomTo
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = cv.getBoundingClientRect()
      zoomTo(view.current.zoom * Math.exp(-e.deltaY * 0.0018), e.clientX - r.left, e.clientY - r.top)
    }
    const dbl = (e: MouseEvent) => { const r = cv.getBoundingClientRect(); zoomTo(view.current.zoom * 2, e.clientX - r.left, e.clientY - r.top) }
    const down = (e: PointerEvent) => {
      const s = view.current
      s.pointers.set(e.pointerId, [e.clientX, e.clientY])
      if (s.pointers.size === 2) {
        const [a, b] = [...s.pointers.values()]
        s.pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), zoom: s.zoom }
        s.drag = null
        return
      }
      s.drag = { x: e.clientX, y: e.clientY, lon: s.lon, lat: s.lat, moved: false }
      s.tween = null
      s.idle = performance.now()
      cv.setPointerCapture(e.pointerId)
    }
    const move = (e: PointerEvent) => {
      const s = view.current
      if (s.pointers.has(e.pointerId)) s.pointers.set(e.pointerId, [e.clientX, e.clientY])
      if (s.pinch && s.pointers.size === 2) {
        const [a, b] = [...s.pointers.values()], r = cv.getBoundingClientRect()
        zoomTo(s.pinch.zoom * Math.hypot(a[0] - b[0], a[1] - b[1]) / s.pinch.d, (a[0] + b[0]) / 2 - r.left, (a[1] + b[1]) / 2 - r.top)
        return
      }
      if (s.drag) {
        const dx = e.clientX - s.drag.x, dy = e.clientY - s.drag.y
        if (Math.abs(dx) + Math.abs(dy) > 3) s.drag.moved = true
        const k = 180 / ((size || 1) * s.zoom)
        s.lon = s.drag.lon - dx * k
        s.lat = Math.max(-70, Math.min(70, s.drag.lat + dy * k))
        return
      }
      const { best, mx, my } = at(e)
      hoverRef.current = best?.id ?? null
      cv.style.cursor = best ? 'pointer' : 'grab'
      setHover(best ? { v: best, x: mx, y: my } : null)
    }
    const up = (e: PointerEvent) => {
      const s = view.current
      s.pointers.delete(e.pointerId)
      if (s.pinch) { if (s.pointers.size < 2) s.pinch = null; s.drag = null; return }
      const d = s.drag
      s.drag = null
      s.idle = performance.now()
      if (d && !d.moved) {
        const { best } = at(e)
        if (best) onPickRef.current(best.id)
      }
    }
    const leave = () => { hoverRef.current = null; setHover(null) }
    cv.addEventListener('pointerdown', down)
    cv.addEventListener('pointermove', move)
    cv.addEventListener('pointerup', up)
    cv.addEventListener('pointerleave', leave)
    cv.addEventListener('pointercancel', up)
    cv.addEventListener('wheel', wheel, { passive: false })
    cv.addEventListener('dblclick', dbl)
    return () => {
      cv.removeEventListener('pointercancel', up); cv.removeEventListener('wheel', wheel); cv.removeEventListener('dblclick', dbl)
      cancelAnimationFrame(raf); ro.disconnect()
      cv.removeEventListener('pointerdown', down); cv.removeEventListener('pointermove', move)
      cv.removeEventListener('pointerup', up); cv.removeEventListener('pointerleave', leave)
    }
  }, [])
  return <div className="globe relative grid items-center justify-items-center [touch-action:none] select-none" ref={wrap}>
    <div className="right-1 top-1 gap-1.5 absolute z-2 grid" role="group" aria-label="Zoom">
      <button className={globeZoomButton} type="button" aria-label="Zoom in" disabled={zoom >= 8} {...tip(zoom >= 8 && { who: 'Zoom in', why: 'This is as close as it goes.' })} onClick={() => zoomRef.current(zoom * 1.6)}>+</button>
      <button className={globeZoomButton} type="button" aria-label="Zoom out" disabled={zoom <= 1} {...tip(zoom <= 1 && { who: 'Zoom out', why: 'The whole globe is in view.' })} onClick={() => zoomRef.current(zoom / 1.6)}>−</button>
      {zoom > 1 && <button className={globeZoomButton} type="button" aria-label="Whole globe" {...tip('Whole globe')} onClick={() => zoomRef.current(1)}>⤢</button>}
    </div>
    <canvas className="cursor-grab [touch-action:none]" ref={canvas} role="img" aria-label={label ?? 'Globe of every Formula One venue: drag to turn it, scroll or pinch to zoom, click a venue to pick it. Every venue is also in the list.'} />
    {hover && hover.v.mark ? <div className={calTip} style={{ left: hover.x, top: hover.y }}>
      <b>{hover.v.name}</b><span className="text-muted">{hover.v.mark.tip[0]}</span><small className="text-muted">{hover.v.mark.tip[1]}</small>
    </div> : hover && <div className={calTip} style={{ left: hover.x, top: hover.y }}>
      <b>{hover.v.name}</b>
      <span className="text-muted">{hover.v.country} · last raced {hover.v.last}</span>
      <small className="text-muted">{hover.v.recent ? 'Raced in the last 20 years' : 'Historic venue'}{hover.v.role === 'permanent' ? ' · permanent' : hover.v.role === 'rotation' ? ` · rotation ${hover.v.slot}` : ''}</small>
    </div>}
  </div>
}
