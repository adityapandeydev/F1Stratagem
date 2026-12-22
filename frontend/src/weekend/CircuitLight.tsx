import { useEffect, useMemo, useRef } from 'react'
import { tilt } from '../components/circuit'

type RGB = readonly [number, number, number]
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
const css = (c: RGB, a = 1) => `rgb(${c.map(Math.round).join(' ')} / ${a})`
/** The road's own colour, and the light's from its end to its head, for a dark and a light page. */
const DARK = { road: [148, 157, 240], wall: [111, 125, 255], heat: [[111, 125, 255], [255, 90, 44], [255, 176, 102], [255, 255, 255]], glow: 'lighter' } as const
const LIGHT = { road: [104, 114, 214], wall: [111, 125, 255], heat: [[104, 114, 214], [255, 90, 44], [255, 138, 58], [255, 196, 130]], glow: 'source-over' } as const
/** How much of the lap the light trails. */
const TAIL = .226
const STEPS = 48

/** The circuit as a tilted ribbon with a light that laps it once a minute: it crosses the line as the minute turns. */
export function CircuitLight({ points, rotation, label }: { points: number[][]; rotation: number; label: string }) {
  const canvas = useRef<HTMLCanvasElement>(null), glow = useRef<SVGPathElement>(null)
  const track = useMemo(() => points as [number, number, number][], [points])
  useEffect(() => {
    const el = canvas.current!, g = el.getContext('2d')!, still = matchMedia('(prefers-reduced-motion: reduce)').matches
    const n = track.length, tail = Math.round(n * TAIL), born = performance.now()
    let P: [number, number, number][] = [], order: number[] = [], lift = 0, size = 1, frame = 0, shown = -1
    const lay = () => {
      const w = el.clientWidth, h = el.clientHeight, dpr = Math.min(devicePixelRatio || 1, 2)
      if (!w || !h) return
      el.width = w * dpr; el.height = h * dpr; g.setTransform(dpr, 0, 0, dpr, 0, 0)
      size = Math.min(1, Math.max(.6, w / 760))
      const m = Math.max(Math.min(w, h) * .09, 58 * size), t = tilt(track, rotation, { x: m, y: m, w: w - 2 * m, h: h - 2.4 * m })
      P = track.map(p => t.at(p[0], p[1])); lift = t.lift
      order = P.map((_, i) => i).sort((a, b) => P[a][1] - P[b][1])
      glow.current!.setAttribute('d', 'M' + P.map(p => `${p[0].toFixed(1)} ${(p[1] + lift * 1.35).toFixed(1)}`).join('L') + 'Z')
      glow.current!.style.strokeWidth = String(34 * size)
      shown = -1
    }
    const draw = (now: number) => {
      const at = Date.now() % 60_000 / 60_000 * n, up = still ? 1 : 1 - (1 - Math.min(1, (now - born) / 1100)) ** 4
      const c = document.documentElement.dataset.theme === 'light' ? LIGHT : DARK
      const hot = (t: number) => t > .7 ? mix(c.heat[2], c.heat[3], (t - .7) / .3) : t > .3 ? mix(c.heat[1], c.heat[2], (t - .3) / .4) : mix(c.heat[0], c.heat[1], t / .3)
      const heats = Array.from({ length: STEPS + 1 }, (_, i) => hot(i / STEPS))
      g.clearRect(0, 0, el.clientWidth, el.clientHeight)
      g.lineCap = 'round'
      for (const wall of [true, false]) for (const i of order) {
        const a = P[i], b = P[(i + 1) % n], back = (at - i + n) % n, t = back < tail ? 1 - back / tail : 0, colour = t ? heats[Math.round(t * STEPS)] : null
        if (wall) {
          g.fillStyle = css(colour ?? c.wall, .13 + t * .4)
          g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.lineTo(b[0], b[1] + lift * b[2] * up); g.lineTo(a[0], a[1] + lift * a[2] * up); g.fill()
        } else {
          g.strokeStyle = css(colour ?? c.road); g.lineWidth = (t ? 4 + t * 4 : 3) * a[2] * size
          g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke()
        }
      }
      // the light: a glow along its tail, and its head
      const i = Math.floor(at), f = at - i, a = P[i % n], b = P[(i + 1) % n], x = a[0] + (b[0] - a[0]) * f, y = a[1] + (b[1] - a[1]) * f
      g.globalCompositeOperation = c.glow
      for (const [w, o] of [[48, .025], [40, .03], [33, .035], [26, .045], [20, .055], [14, .07]] as const) {
        g.strokeStyle = css([255, 122, 58], o); g.lineWidth = w * size; g.lineJoin = 'round'
        g.beginPath(); for (let k = Math.round(tail * .72); k >= 0; k--) { const p = P[(i - k + n) % n]; g.lineTo(p[0], p[1]) } g.lineTo(x, y); g.stroke()
      }
      const r = 58 * size, halo = g.createRadialGradient(x, y, 0, x, y, r)
      halo.addColorStop(0, '#fff'); halo.addColorStop(.25, css(c.heat[2], .8)); halo.addColorStop(1, css(c.heat[1], 0))
      g.fillStyle = halo; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill()
      g.globalCompositeOperation = 'source-over'
    }
    const tick = (now: number) => {
      // 30 pictures a second are enough for one lap a minute; standing still it moves once a second
      const turn = Math.floor(now / (still ? 1000 : 32))
      if (turn !== shown && P.length) { shown = turn; draw(now) }
      frame = requestAnimationFrame(tick)
    }
    lay()
    const ro = new ResizeObserver(lay)
    ro.observe(el); frame = requestAnimationFrame(tick)
    return () => { ro.disconnect(); cancelAnimationFrame(frame) }
  }, [track, rotation])
  return <div className="absolute inset-0" role="img" aria-label={label} data-own-motion="">
    <svg className="absolute inset-0 size-full overflow-visible blur-[26px] opacity-50 light:opacity-20" aria-hidden="true"><path ref={glow} fill="none" stroke="#4456ff"/></svg>
    <canvas ref={canvas} className="absolute inset-0 size-full"/>
  </div>
}
