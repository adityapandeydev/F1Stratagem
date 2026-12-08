import { useEffect, useRef, useState } from 'react'
import world from './world-dots.json'
import { greatCircle } from './geo'

export type GlobeVenue = { id: string; name: string; country: string; lon: number; lat: number; code: string; recent: boolean; last: number;
  /** permanent, rotation (with its slot number) or not chosen */
  role: 'permanent' | 'rotation' | 'none'; slot?: number }

const rad = (d: number) => d * Math.PI / 180
const VIOLET = [139, 124, 246], ORANGE = [240, 138, 75]
const mix = (t: number) => `rgb(${VIOLET.map((v, i) => Math.round(v + (ORANGE[i] - v) * t)).join(',')})`

/** A revolving globe of every venue: drag to turn it, hover for the venue, click to pick it. Draws the route (in order) when
 * given. Turns to `focus` when it changes. */
export function Globe({ venues, route, picked, focus, onPick }: {
  venues: GlobeVenue[]; route: [number, number][]; picked: string | null; focus: { id: string; n: number } | null; onPick: (id: string) => void
}) {
  const wrap = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null)
  const view = useRef({ lon: -10, lat: 25, spin: true, drag: null as null | { x: number; y: number; lon: number; lat: number; moved: boolean }, idle: 0,
    tween: null as null | { from: [number, number]; to: [number, number]; t0: number } })
  const props = useRef({ venues, route, picked })
  props.current = { venues, route, picked }
  const [hover, setHover] = useState<{ v: GlobeVenue; x: number; y: number } | null>(null)
  const hoverRef = useRef<string | null>(null)
  const onPickRef = useRef(onPick)
  onPickRef.current = onPick

  useEffect(() => {
    if (!focus) return
    const v = props.current.venues.find(x => x.id === focus.id)
    if (!v) return
    const s = view.current
    s.tween = { from: [s.lon, s.lat], to: [v.lon, Math.max(-50, Math.min(50, v.lat))], t0: performance.now() }
  }, [focus])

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
        if (k >= 1) { s.tween = null; s.idle = now }
      } else if (s.spin && !s.drag && !hoverRef.current && now - s.idle > 4000) s.lon += 0.06
      const R = size / 2 - 6, cx = size / 2, cy = size / 2
      const l0 = rad(s.lon), p0 = rad(s.lat), sp0 = Math.sin(p0), cp0 = Math.cos(p0)
      const proj = (lon: number, lat: number): [number, number, boolean] => {
        const l = rad(lon) - l0, p = rad(lat), cp = Math.cos(p), sp = Math.sin(p), cl = Math.cos(l)
        return [cx + R * cp * Math.sin(l), cy - R * (cp0 * sp - sp0 * cp * cl), sp0 * sp + cp0 * cp * cl > 0]
      }
      ctx.clearRect(0, 0, size, size)
      // sphere
      const g = ctx.createRadialGradient(cx - R * .3, cy - R * .35, R * .1, cx, cy, R)
      g.addColorStop(0, col('--surface', '#fff'))
      g.addColorStop(1, col('--canvas', '#f4f4f6'))
      ctx.beginPath(); ctx.arc(cx, cy, R, 0, 2 * Math.PI); ctx.fillStyle = g; ctx.fill()
      ctx.lineWidth = 1; ctx.strokeStyle = col('--line', '#ddd'); ctx.stroke()
      // land
      ctx.fillStyle = col('--line', '#ccc')
      const d = (world as { dots: number[] }).dots
      for (let i = 0; i < d.length; i += 2) {
        const [x, y, vis] = proj(d[i], d[i + 1])
        if (vis) ctx.fillRect(x - .9, y - .9, 1.8, 1.8)
      }
      // route
      const { venues: vs, route: rt, picked: pk } = props.current
      ctx.lineWidth = 2.2; ctx.lineCap = 'round'
      for (let i = 1; i < rt.length; i++) {
        ctx.strokeStyle = mix(rt.length > 2 ? (i - 1) / (rt.length - 2) : 0)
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
      for (const force of [true, false]) for (const v of order) {
        const on = v.role !== 'none', hot = v.id === pk || v.id === hoverRef.current
        if (force ? !hot : !on || hot) continue
        const [x, y, vis] = proj(v.lon, v.lat)
        if (vis) label(x, y, v.code + (v.role === 'rotation' ? ` R${v.slot}` : ''), on ? text : muted, force)
      }
      for (const l of labels) { ctx.fillStyle = l.c; ctx.fillText(l.t, l.x, l.y) }
      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    const at = (e: PointerEvent | MouseEvent) => {
      const r = cv.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top
      const s = view.current, R = size / 2 - 6, l0 = rad(s.lon), p0 = rad(s.lat)
      let best: GlobeVenue | null = null, bd = 12
      for (const v of props.current.venues) {
        const l = rad(v.lon) - l0, p = rad(v.lat)
        if (Math.sin(p0) * Math.sin(p) + Math.cos(p0) * Math.cos(p) * Math.cos(l) <= 0) continue
        const x = size / 2 + R * Math.cos(p) * Math.sin(l), y = size / 2 - R * (Math.cos(p0) * Math.sin(p) - Math.sin(p0) * Math.cos(p) * Math.cos(l))
        const dd = Math.hypot(x - mx, y - my)
        if (dd < bd) { bd = dd; best = v }
      }
      return { best, mx, my }
    }
    const down = (e: PointerEvent) => {
      const s = view.current
      s.drag = { x: e.clientX, y: e.clientY, lon: s.lon, lat: s.lat, moved: false }
      s.tween = null
      cv.setPointerCapture(e.pointerId)
    }
    const move = (e: PointerEvent) => {
      const s = view.current
      if (s.drag) {
        const dx = e.clientX - s.drag.x, dy = e.clientY - s.drag.y
        if (Math.abs(dx) + Math.abs(dy) > 3) s.drag.moved = true
        const k = 180 / (size || 1)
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
    return () => {
      cancelAnimationFrame(raf); ro.disconnect()
      cv.removeEventListener('pointerdown', down); cv.removeEventListener('pointermove', move)
      cv.removeEventListener('pointerup', up); cv.removeEventListener('pointerleave', leave)
    }
  }, [])
  return <div className="globe" ref={wrap}>
    <canvas ref={canvas} role="img" aria-label="Globe of every Formula One venue: drag to turn it, click a venue to pick it. Every venue is also in the list." />
    {hover && <div className="cal-tip" style={{ left: hover.x, top: hover.y }}>
      <b>{hover.v.name}</b>
      <span>{hover.v.country} · last raced {hover.v.last}</span>
      <small>{hover.v.recent ? 'Raced in the last 20 years' : 'Historic venue'}{hover.v.role === 'permanent' ? ' · permanent' : hover.v.role === 'rotation' ? ` · rotation ${hover.v.slot}` : ''}</small>
    </div>}
  </div>
}
