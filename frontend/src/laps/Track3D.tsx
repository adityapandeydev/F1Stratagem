// The lap explorer's track: drawn from the layout's measured outline, flat (seen from above) or in 3D with the height of
// the track from the cars' position feed (exaggerated so a climb shows), with the explored cars moving along it.
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import type { CircuitMap } from '../api/types/circuit-map'
import { distAt, interp, MINI, miniSectors, type Lap } from './lapMath'

export type TrackMode = 'faster' | 'speed' | 'gear' | 'braking'

/** Sequential ramp (slow/low gear -> fast/high gear): one hue, dim to bright. */
export const RAMP = ['#2a2f6e', '#3646a8', '#4a66e0', '#6f8cff', '#9fb3ff', '#d2dcff']
export const rampColour = (f: number) => {
  const x = Math.max(0, Math.min(1, f)) * (RAMP.length - 1), i = Math.min(RAMP.length - 2, Math.floor(x)), u = x - i
  const p = (h: string) => [1, 3, 5].map(k => parseInt(h.slice(k, k + 2), 16))
  const [a, b] = [p(RAMP[i]), p(RAMP[i + 1])]
  return `rgb(${a.map((v, k) => Math.round(v + (b[k] - v) * u)).join(',')})`
}
const BRAKE = '#ff453a'

const css = (name: string, fallback: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback

interface Props {
  map: CircuitMap
  laps: Lap[]
  length: number
  t: number
  mode: TrackMode
  view: '2d' | '3d'
  follow: boolean
  onScrub: (d: number) => void
}

export function Track3D({ map, laps, length, t, mode, view, follow, onScrub }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null)
  // camera: yaw and pitch (degrees; pitch 90 = straight down), zoom and centre (follow), eased towards the target
  const cam = useRef({ yaw: 0, pitch: 90, zoom: 1, cx: 0, cy: 0, ty: 0, tp: 90, tz: 1, dirty: true })
  const props = useRef({ laps, t, mode, follow, length })
  props.current = { laps, t, mode, follow, length }
  cam.current.dirty = true
  // a new colouring crossfades from the last frame drawn
  const fade = useRef<{ img: HTMLCanvasElement; t0: number } | null>(null)
  const firstMode = useRef(true)
  useLayoutEffect(() => {
    if (firstMode.current) { firstMode.current = false; return }
    const cv = canvas.current
    if (!cv || !cv.width || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const img = document.createElement('canvas')
    img.width = cv.width; img.height = cv.height
    img.getContext('2d')!.drawImage(cv, 0, 0)
    fade.current = { img, t0: performance.now() }
  }, [mode])

  // the outline in a centred, unit-size frame, with height per point (m) from the first lap that has heights
  const geo = useMemo(() => {
    const a = map.rotation * Math.PI / 180, c = Math.cos(a), s = Math.sin(a)
    const raw = map.points.map(([x, y]) => [x * c - y * s, x * s + y * c])
    const xs = raw.map(p => p[0]), ys = raw.map(p => p[1])
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
    const span = Math.max(x1 - x0, y1 - y0) || 1
    const pts = raw.map(([x, y]) => [(x - (x0 + x1) / 2) / span, (y - (y0 + y1) / 2) / span])
    const n = pts.length
    // height: the first lap with heights, by fraction of the lap; gaps filled linearly, smoothed over about 50 m
    const src = laps.find(l => l.height.filter(h => h != null).length > l.height.length * .8)
    let h: number[] = new Array(n).fill(0)
    let range = 0
    if (src) {
      const known = src.height.map((v, k) => [src.d[k], v] as const).filter((p): p is readonly [number, number] => p[1] != null)
      const kd = known.map(p => p[0]), kh = known.map(p => p[1])
      h = pts.map((_, i) => interp(i / n * length, kd, kh))
      const w = 3
      h = h.map((_, i) => { let sum = 0; for (let j = -w; j <= w; j++) sum += h[(i + j + n) % n]; return sum / (2 * w + 1) })
      const lo = Math.min(...h)
      h = h.map(v => v - lo)
      range = Math.max(...h)
    }
    // metres per unit of the frame; heights exaggerated so the full climb is about 12 % of the circuit's size (at most 8x)
    const metres = span / 10
    const exag = range > 0.5 ? Math.max(1, Math.min(8, .12 * metres / range)) : 1
    const z = h.map(v => v / metres * exag)
    const corners = map.corners.map(cn => ({ name: `${cn.number}${cn.letter}`, i: Math.round(cn.distance_m / (map.length_m || 1) * n) % n }))
    // where the outline crosses itself: the higher stretch (by the measured height; else the later one) passes over
    const over: number[][] = []
    const cross = (a: number[], b: number[], c: number[], d: number[]) => {
      const o = (p: number[], q: number[], r: number[]) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]))
      return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0
    }
    for (let i = 0; i < n; i++) for (let j = i + 6; j < n - (i < 6 ? 6 - i : 0); j++) {
      if (cross(pts[i], pts[(i + 1) % n], pts[j], pts[(j + 1) % n])) {
        const top = z[j] > z[i] + 1e-6 ? j : z[i] > z[j] + 1e-6 ? i : j
        over.push(Array.from({ length: 13 }, (_, k) => (top - 6 + k + n) % n))
      }
    }
    return { pts, z, n, range, exag: Math.round(exag * 10) / 10, corners, hasHeight: !!src, over }
  }, [map, laps, length])

  // camera targets from the view
  useEffect(() => {
    const c = cam.current
    if (view === '3d') { c.tp = 34; c.ty = c.ty === 0 && c.yaw === 0 ? -28 : c.ty } else { c.tp = 90; c.ty = 0 }
    c.dirty = true
  }, [view])
  useEffect(() => { cam.current.tz = follow ? 2.6 : 1; cam.current.dirty = true }, [follow])
  // redraw when the theme changes: the colours come from CSS variables
  useEffect(() => {
    const watch = new MutationObserver(() => { cam.current.dirty = true })
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] })
    return () => watch.disconnect()
  }, [])

  useEffect(() => {
    const cv = canvas.current!
    const ctx = cv.getContext('2d')!
    let raf = 0, size = { w: 0, h: 0 }
    const ro = new ResizeObserver(() => {
      const r = cv.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1)
      size = { w: r.width, h: r.height }
      cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      cam.current.dirty = true
    })
    ro.observe(cv)
    // project a frame point (u, v, z) for the camera: screen x, y and depth (bigger = nearer)
    const project = (u: number, v: number, z: number) => {
      const c = cam.current, ya = c.yaw * Math.PI / 180, pa = c.pitch * Math.PI / 180
      const x = u * Math.cos(ya) - v * Math.sin(ya), y = u * Math.sin(ya) + v * Math.cos(ya)
      const up = y * Math.sin(pa) + z * Math.cos(pa)
      const depth = -y * Math.cos(pa) + z * Math.sin(pa)
      return [x, -up, depth] as const
    }
    const draw = () => {
      const c = cam.current
      const ease = (a: number, b: number, k = .14) => Math.abs(b - a) < .01 ? b : a + (b - a) * k
      const moving = Math.abs(c.pitch - c.tp) > .01 || Math.abs(c.yaw - c.ty) > .01 || Math.abs(c.zoom - c.tz) > .001
      c.pitch = ease(c.pitch, c.tp); c.yaw = ease(c.yaw, c.ty); c.zoom = ease(c.zoom, c.tz, .1)
      const { laps, t, mode, follow, length } = props.current
      const { pts, z, n, corners } = geo
      const P = pts.map((p, i) => project(p[0], p[1], z[i]))
      const G = pts.map(p => project(p[0], p[1], 0))
      // fit: the whole outline (and its ground) in the canvas, or zoomed around the first car when following
      const all = [...P, ...G]
      const [minX, maxX] = [Math.min(...all.map(p => p[0])), Math.max(...all.map(p => p[0]))]
      const [minY, maxY] = [Math.min(...all.map(p => p[1])), Math.max(...all.map(p => p[1]))]
      const pad = 46
      const k0 = Math.min((size.w - 2 * pad) / (maxX - minX || 1), (size.h - 2 * pad) / (maxY - minY || 1))
      const k = k0 * c.zoom
      const lead = laps[0]
      const at = (lap: Lap) => { const f = distAt(lap, t) / length * n; const i = Math.floor(f) % n, j = (i + 1) % n, u = f - Math.floor(f)
        return [P[i][0] + (P[j][0] - P[i][0]) * u, P[i][1] + (P[j][1] - P[i][1]) * u, P[i][2] + (P[j][2] - P[i][2]) * u] as const }
      let fx = (minX + maxX) / 2, fy = (minY + maxY) / 2
      if (follow && lead) { const p = at(lead); fx = p[0]; fy = p[1] }
      c.cx = ease(c.cx || fx, fx, .18); c.cy = ease(c.cy || fy, fy, .18)
      const cx = c.zoom > 1.01 ? c.cx : (minX + maxX) / 2, cy = c.zoom > 1.01 ? c.cy : (minY + maxY) / 2
      const X = (p: readonly [number, number, number]) => size.w / 2 + (p[0] - cx) * k
      const Y = (p: readonly [number, number, number]) => size.h / 2 + (p[1] - cy) * k
      ctx.clearRect(0, 0, size.w, size.h)
      const flat = c.pitch > 88
      const lw = Math.max(5, Math.min(11, k * .011)) * (c.zoom > 1.5 ? 1.3 : 1)
      // the ground: the outline's shadow on the flat, and posts up to the track every few metres of the climb
      if (!flat) {
        ctx.beginPath(); G.forEach((p, i) => i ? ctx.lineTo(X(p), Y(p)) : ctx.moveTo(X(p), Y(p))); ctx.closePath()
        ctx.strokeStyle = css('--lx-shadow', 'rgba(0,0,0,.45)'); ctx.lineWidth = lw * 1.6; ctx.lineJoin = 'round'; ctx.stroke()
        ctx.strokeStyle = css('--map-line', 'rgba(255,255,255,.06)'); ctx.lineWidth = 1; ctx.stroke()
        ctx.strokeStyle = css('--lx-post', 'rgba(159,176,255,.16)'); ctx.lineWidth = 1
        for (let i = 0; i < n; i += 4) { ctx.beginPath(); ctx.moveTo(X(G[i]), Y(G[i])); ctx.lineTo(X(P[i]), Y(P[i])); ctx.stroke() }
      }
      // glow under the whole track
      ctx.beginPath(); P.forEach((p, i) => i ? ctx.lineTo(X(p), Y(p)) : ctx.moveTo(X(p), Y(p))); ctx.closePath()
      ctx.save(); ctx.strokeStyle = css('--road-glow', 'rgba(124,140,255,.25)'); ctx.lineWidth = lw * 2.4; ctx.filter = 'blur(6px)'; ctx.stroke(); ctx.restore()
      // segment colours
      const mini = laps.length >= 2 ? miniSectors(laps, length) : null
      const lo = lead ? Math.min(...lead.speed) : 0, hi = lead ? Math.max(...lead.speed) : 1
      const colourOf = (i: number) => {
        const dm = i / n * length
        if (!lead) return css('--road-plain', '#868b9d')
        if (mode === 'faster' && mini) return laps[mini[Math.min(MINI - 1, Math.floor(dm / length * MINI))].who].colour
        if (mode === 'speed' || (mode === 'faster' && !mini)) return rampColour((interp(dm, lead.d, lead.speed) - lo) / (hi - lo || 1))
        if (mode === 'gear') { const g = lead.gear[Math.min(lead.gear.length - 1, Math.round(dm / (lead.d[1] || 10)))]; return g ? rampColour((g - 1) / 7) : css('--road-plain', '#868b9d') }
        const b = lead.brake[Math.min(lead.brake.length - 1, Math.round(dm / (lead.d[1] || 10)))]
        return b ? BRAKE : css('--road-plain', '#868b9d')
      }
      // the track: every edge, then every colour (runs of one colour as one path); then the stretches that pass over
      // another part of the track (a bridge, as at Suzuka) drawn again on top
      ctx.lineCap = 'round'; ctx.lineJoin = 'round'
      const edge = css('--road-edge', '#282b35')
      const stroke = (segs: number[], colour: (i: number) => string, width: number) => {
        const byColour = new Map<string, number[]>()
        for (const i of segs) { const c = colour(i); const v = byColour.get(c); if (v) v.push(i); else byColour.set(c, [i]) }
        for (const [c, list] of byColour) {
          ctx.beginPath()
          for (const i of list) { const j = (i + 1) % n; ctx.moveTo(X(P[i]), Y(P[i])); ctx.lineTo(X(P[j]), Y(P[j])) }
          ctx.strokeStyle = c; ctx.lineWidth = width; ctx.stroke()
        }
      }
      const every = Array.from({ length: n }, (_, i) => i)
      stroke(every, () => edge, lw + 5)
      stroke(every, colourOf, lw)
      for (const over of geo.over) { stroke(over, () => edge, lw + 5); stroke(over, colourOf, lw) }
      // the second lap's braking, as a thin line on the track
      if (mode === 'braking' && laps[1]) {
        const l = laps[1]
        ctx.strokeStyle = l.colour; ctx.lineWidth = Math.max(2, lw * .32)
        for (let i = 0; i < n; i++) {
          const b = l.brake[Math.min(l.brake.length - 1, Math.round(i / n * length / (l.d[1] || 10)))]
          if (!b) continue
          const j = (i + 1) % n
          ctx.beginPath(); ctx.moveTo(X(P[i]), Y(P[i])); ctx.lineTo(X(P[j]), Y(P[j])); ctx.stroke()
        }
      }
      // start and finish line
      {
        const a0 = P[0], a1 = P[1 % n], dx = X(a1) - X(a0), dy = Y(a1) - Y(a0), m = Math.hypot(dx, dy) || 1
        const [nx, ny] = [-dy / m, dx / m], L = lw * 1.1
        for (let q = -2; q < 2; q++) for (let r = 0; r < 2; r++) {
          ctx.fillStyle = (q + r) % 2 ? '#fff' : '#111'
          const bx = X(a0) + nx * (q * L / 2) + dx / m * (r * 3 - 3), by = Y(a0) + ny * (q * L / 2) + dy / m * (r * 3 - 3)
          ctx.fillRect(bx - 1.5, by - 1.5, 3.2, 3.2)
        }
      }
      // turn numbers, outside the track
      ctx.font = '700 10px Inter, system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
      const mid = [(minX + maxX) / 2, (minY + maxY) / 2]
      for (const cn of corners) {
        const p = P[cn.i]
        let ox = p[0] - mid[0], oy = p[1] - mid[1]; const m = Math.hypot(ox, oy) || 1; ox /= m; oy /= m
        const bx = X(p) + ox * (lw + 13), by = Y(p) + oy * (lw + 13)
        if (bx < 0 || by < 0 || bx > size.w || by > size.h) continue
        ctx.beginPath(); ctx.arc(bx, by, 9, 0, 2 * Math.PI)
        ctx.fillStyle = css('--turn-bg', '#101219'); ctx.fill(); ctx.strokeStyle = css('--turn-stroke', '#444754'); ctx.lineWidth = 1; ctx.stroke()
        ctx.fillStyle = css('--turn-text', '#c8cbd3'); ctx.fillText(cn.name, bx, by + .5)
      }
      // the cars: the first lap's on top
      const cars = laps.map((l, i) => ({ l, i, p: at(l) })).reverse()
      const placed: [number, number][] = []
      for (const { l, i, p } of cars) {
        const x = X(p), y = Y(p)
        ctx.beginPath(); ctx.arc(x, y, i === 0 ? 8 : 7, 0, 2 * Math.PI)
        ctx.fillStyle = l.colour; ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = css('--car-ring', '#0a0b0e'); ctx.stroke()
        ctx.beginPath(); ctx.arc(x, y, i === 0 ? 13 : 11, 0, 2 * Math.PI); ctx.strokeStyle = l.colour + '66'; ctx.lineWidth = 2; ctx.stroke()
        // label clear of the other labels
        let ly = y - 22
        for (const q of placed) if (Math.abs(q[0] - x) < 52 && Math.abs(q[1] - ly) < 20) ly = q[1] + 22
        placed.push([x, ly])
        const label = l.who.driver.code + (laps.filter(o => o.who.driver.code === l.who.driver.code).length > 1 ? ` ${i + 1}` : '')
        ctx.font = '750 11px Inter, system-ui, sans-serif'
        const w = ctx.measureText(label).width + 16
        ctx.beginPath(); ctx.roundRect(x + 14, ly - 10, w, 20, 10)
        ctx.fillStyle = css('--label-bg', '#0b0d13'); ctx.fill(); ctx.strokeStyle = l.colour; ctx.lineWidth = 1.4; ctx.stroke()
        ctx.fillStyle = css('--label-text', '#fff'); ctx.textAlign = 'left'; ctx.fillText(label, x + 22, ly + .5); ctx.textAlign = 'center'
      }
      const f = fade.current
      if (f) {
        const k = (performance.now() - f.t0) / 280
        if (k >= 1) fade.current = null
        else { ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1 - k * k; ctx.drawImage(f.img, 0, 0); ctx.restore() }
      }
      c.dirty = moving || !!fade.current || (follow && c.zoom > 1.01 && (Math.abs(c.cx - fx) > .0005 || Math.abs(c.cy - fy) > .0005))
    }
    const loop = () => { if (cam.current.dirty) draw(); raf = requestAnimationFrame(loop) }
    raf = requestAnimationFrame(loop)
    return () => { cancelAnimationFrame(raf); ro.disconnect() }
  }, [geo])

  // pointer: near the track = scrub to that point of the lap; elsewhere in 3D = turn and tilt the view
  useEffect(() => {
    const cv = canvas.current!
    let drag: null | { x: number; y: number; yaw: number; pitch: number; scrub: boolean } = null
    const nearest = (e: PointerEvent) => {
      // re-project with the current camera, as drawn
      const r = cv.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top
      const c = cam.current, ya = c.yaw * Math.PI / 180, pa = c.pitch * Math.PI / 180
      const P = geo.pts.map((p, i) => { const x = p[0] * Math.cos(ya) - p[1] * Math.sin(ya), y = p[0] * Math.sin(ya) + p[1] * Math.cos(ya)
        return [x, -(y * Math.sin(pa) + geo.z[i] * Math.cos(pa))] })
      const G = geo.pts.map(p => { const x = p[0] * Math.cos(ya) - p[1] * Math.sin(ya), y = p[0] * Math.sin(ya) + p[1] * Math.cos(ya); return [x, -(y * Math.sin(pa))] })
      const all = [...P, ...G]
      const [minX, maxX] = [Math.min(...all.map(p => p[0])), Math.max(...all.map(p => p[0]))]
      const [minY, maxY] = [Math.min(...all.map(p => p[1])), Math.max(...all.map(p => p[1]))]
      const k = Math.min((r.width - 92) / (maxX - minX || 1), (r.height - 92) / (maxY - minY || 1)) * c.zoom
      const cx = c.zoom > 1.01 ? c.cx : (minX + maxX) / 2, cy = c.zoom > 1.01 ? c.cy : (minY + maxY) / 2
      let best = -1, bd = 22
      P.forEach((p, i) => { const dd = Math.hypot(r.width / 2 + (p[0] - cx) * k - mx, r.height / 2 + (p[1] - cy) * k - my); if (dd < bd) { bd = dd; best = i } })
      return best
    }
    const down = (e: PointerEvent) => {
      const i = nearest(e)
      drag = { x: e.clientX, y: e.clientY, yaw: cam.current.ty, pitch: cam.current.tp, scrub: i >= 0 }
      if (i >= 0) onScrubRef.current(i / geo.n * props.current.length)
      cv.setPointerCapture(e.pointerId)
    }
    const move = (e: PointerEvent) => {
      if (!drag) { cv.style.cursor = nearest(e) >= 0 ? 'pointer' : cam.current.tp < 89 ? 'grab' : 'default'; return }
      if (drag.scrub) { const i = nearest(e); if (i >= 0) onScrubRef.current(i / geo.n * props.current.length); return }
      if (cam.current.tp > 89) return
      const c = cam.current
      c.ty = drag.yaw + (e.clientX - drag.x) * .35
      c.tp = Math.max(14, Math.min(80, drag.pitch + (e.clientY - drag.y) * .25))
      c.yaw = c.ty; c.pitch = c.tp; c.dirty = true
    }
    const up = () => { drag = null }
    cv.addEventListener('pointerdown', down); cv.addEventListener('pointermove', move); cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up)
    return () => { cv.removeEventListener('pointerdown', down); cv.removeEventListener('pointermove', move); cv.removeEventListener('pointerup', up); cv.removeEventListener('pointercancel', up) }
  }, [geo])
  const onScrubRef = useRef(onScrub)
  onScrubRef.current = onScrub

  return <div className="flex-1 relative min-h-[470px]">
    <canvas className="inset-0 size-full absolute [touch-action:none]" ref={canvas} role="img" aria-label={`Track map${view === '3d' ? ' in 3D with the height of the track' : ''}: click or drag along the track to move both laps to that point.`}/>
    {view === '3d' && <p className="left-1 bottom-1.5 absolute text-[12px] text-quiet pointer-events-none">{geo.hasHeight && geo.range > .5
      ? <>Height range {Math.round(geo.range)} m, drawn ×{geo.exag} · drag to turn the view</>
      : <>No height data for this lap · drag to turn the view</>}</p>}
  </div>
}
