// How a circuit is drawn: the flat map in its official orientation, and the tilted one seen from the stands.
import type { CircuitMap } from '../api/types/circuit-map'

export const W = 878, H = 475, PAD = 46

/** Where the map comes from, stated on the card. */
export function mapNote(m: CircuitMap) {
  if (m.kind === 'outline') return 'Outline only, from bacinger/f1-circuits: redrawn from timing data after the first session here'
  const session = ({ Q: 'qualifying', SQ: 'sprint qualifying' } as Record<string, string>)[m.source_kind] ?? m.source_kind
  return `Drawn from the quickest laps of ${m.source_event.slice(0, 4)} round ${Number(m.source_event.slice(5))} ${session}` +
    (m.match === 'newest' ? ' (the newest map of this circuit)' : '')
}

/** Sample indices along a zone (points every 10 m), across the line when it ends before it starts. */
export function zoneIndices(z: { start_m: number; end_m: number }, n: number) {
  const a = Math.round(z.start_m / 10) % n, b = Math.round(z.end_m / 10) % n
  const out: number[] = []
  for (let i = a; i !== b && out.length <= n; i = (i + 1) % n) out.push(i)
  out.push(b)
  return out
}

const stops = [
  [0, 150, 80, 255], [.25, 80, 110, 255], [.45, 40, 200, 255],
  [.65, 50, 230, 140], [.82, 255, 214, 10], [1, 255, 120, 40],
]
export function speedColor(speed: number) {
  const t = Math.min(1, Math.max(0, (speed - 80) / 250))
  const index = stops.findIndex(([end], i) => i > 0 && t <= end)
  const a = stops[index - 1], b = stops[index]
  const fraction = (t - a[0]) / (b[0] - a[0])
  return 'rgb(' + [1, 2, 3].map(i => Math.round(a[i] + fraction * (b[i] - a[i]))).join(',') + ')'
}

/** Rotation to the circuit's map orientation, then a fit into the card. */
export function projector(rotation: number, xs: number[], ys: number[]) {
  const a = rotation * Math.PI / 180, c = Math.cos(a), s = Math.sin(a)
  const rot = (x: number, y: number): [number, number] => [x * c - y * s, x * s + y * c]
  const r = xs.map((x, i) => rot(x, ys[i]))
  const minX = Math.min(...r.map(p => p[0])), maxX = Math.max(...r.map(p => p[0]))
  const minY = Math.min(...r.map(p => p[1])), maxY = Math.max(...r.map(p => p[1]))
  const k = Math.min((W - 2 * PAD) / Math.max(maxX - minX, 1), (H - 2 * PAD) / Math.max(maxY - minY, 1))
  const ox = (W - (maxX - minX) * k) / 2, oy = (H - (maxY - minY) * k) / 2
  return (x: number, y: number): [number, number] => { const [u, v] = rot(x, y); return [ox + (u - minX) * k, oy + (maxY - v) * k] }
}

type Box = { x: number; y: number; w: number; h: number }
/** Where a point of the circuit is on screen, and how near it is (1 in the middle, more in front). */
export type Tilt = { at: (x: number, y: number) => [number, number, number]; lift: number }

/** The circuit on a tilted plane with height, fitted into a box. It is turned to where it fills the box best, near its official
 *  orientation when two turns are about as good. `depth`: how strong the perspective is; `squash`: how flat it lies;
 *  `height`: of the road over the ground, in parts of the circuit's half width. `lift`: that height on screen. */
export function tilt(points: readonly (readonly [number, number, ...number[]])[], rotation: number, box: Box, { depth = .23, squash = .53, height = .12 } = {}): Tilt {
  const mid = (k: 0 | 1) => { const v = points.map(p => p[k]); return (Math.min(...v) + Math.max(...v)) / 2 }
  const mx = mid(0), my = mid(1), r = Math.max(...points.map(p => Math.hypot(p[0] - mx, p[1] - my)), 1)
  const flat = (x: number, y: number, c: number, s: number): [number, number, number] => {
    const u = (x - mx) / r, v = (y - my) / r, across = u * c - v * s, towards = -(u * s + v * c), d = 1 / (1 - depth * towards)
    return [across * d, towards * squash * d, d]
  }
  const few = points.filter((_, i) => i % Math.ceil(points.length / 90) === 0)
  const look = (deg: number, all: typeof points) => {
    const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), p = all.map(q => flat(q[0], q[1], c, s))
    const x0 = Math.min(...p.map(q => q[0])), x1 = Math.max(...p.map(q => q[0])), y0 = Math.min(...p.map(q => q[1])), y1 = Math.max(...p.map(q => q[1] + height * q[2]))
    return { c, s, x0, x1, y0, y1, k: Math.min(box.w / (x1 - x0), box.h / (y1 - y0)) }
  }
  let turn = rotation, best = 0
  for (let off = 0; off < 360; off += 6) {
    const away = Math.min(off, 360 - off) / 180, score = look(rotation + off, few).k * (1 - .14 * away)
    if (score > best) { best = score; turn = rotation + off }
  }
  const { c, s, x0, x1, y0, y1, k } = look(turn, points)
  const ox = box.x + (box.w - (x1 - x0) * k) / 2 - x0 * k, oy = box.y + (box.h - (y1 - y0) * k) / 2 - y0 * k
  return { lift: height * k, at: (x, y) => { const [u, v, d] = flat(x, y, c, s); return [ox + u * k, oy + v * k, d] } }
}
