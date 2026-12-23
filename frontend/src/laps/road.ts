// The lap as a road: the circuit's measured outline in metres with its height, and what every explored lap does along it. Both
// drawings of the lap explorer (3D and 2D), the strip of turns and the comparison cards read it.
import type { CircuitMap } from '../api/types/circuit-map'
import { bend, distAt, interp, timeAt, type Lap } from './lapMath'

export type V3 = [number, number, number]
export const add = (a: V3, b: V3, k = 1): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k]
export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
export const norm = (a: V3): V3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l] }
/** A place on the road: its point, forwards, to the right, and up. */
export type Frame = { p: V3; f: V3; r: V3; u: V3 }

export type Mode = 'faster' | 'speed' | 'gear' | 'braking'
export type Turn = {
  name: string
  /** its place on the lap, and the stretch that counts for it: half way to its neighbours (m) */
  d: number; from: number; to: number
  /** the lap that was quickest through the stretch, and by how much over the next (s) */
  who: number; margin: number
  /** for every lap: where its braking starts before the turn (m on the lap; null: it does not brake for it), its slowest point and
   *  speed, and where it is back on the throttle (flat: it never leaves it) */
  laps: { brake: number | null; slowAt: number; slow: number; throttle: number | null; flat: boolean; time: number }[]
}

const G = 2  // metres between two points of the road
const hex = (h: string): V3 => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255) as V3
export const rgb = (colour: string): V3 => {
  if (colour.startsWith('#')) return hex(colour.length === 4 ? '#' + [...colour.slice(1)].map(c => c + c).join('') : colour)
  const n = colour.match(/[\d.]+/g)?.map(Number) ?? [255, 255, 255]
  return [n[0] / 255, n[1] / 255, n[2] / 255]
}
/** Sequential ramp (slow or low gear to fast or high gear): one hue, dim to bright. */
export const RAMP = ['#2a2f6e', '#3646a8', '#4a66e0', '#6f8cff', '#9fb3ff', '#d2dcff']
export const ramp = (f: number): V3 => { const x = Math.max(0, Math.min(1, f)) * (RAMP.length - 1), i = Math.min(RAMP.length - 2, Math.floor(x)), a = hex(RAMP[i]), b = hex(RAMP[i + 1]); return a.map((v, k) => v + (b[k] - v) * (x - i)) as V3 }

/** Where along the outline (in its points) every place of the road is, so that a metre driven is a metre of road: in points
 *  of the outline, and as a share of its length. The outline has a
 *  point for every 10 m of the measured lap, but the position feed puts them 6 to 16 m apart: taken as they are, the road would run
 *  forwards and backwards under a car at a steady speed. Its real length between the points counts, and only over a few hundred
 *  metres does it follow them, so that every turn stays at its place on the lap. */
function even(raw: number[][], n: number): { place: Float64Array; share: Float64Array } {
  const m = raw.length, round = Math.min(60, m - 1), far = [0]
  for (let i = 0; i < m; i++) { const a = raw[i], b = raw[(i + 1) % m]; far.push(far[i] + Math.hypot(b[0] - a[0], b[1] - a[1])) }
  const all = far[m], mean = all / m, off = Array.from({ length: m + 2 * round + 1 }, (_, j) => { const i = j - round, k = ((i % m) + m) % m; return far[k] - k * mean })
  const calm = bend(off, (250 / mean) ** 4), out = new Float64Array(n), share = new Float64Array(n)
  let k = 0
  for (let i = 0; i < n; i++) {
    const f = i / n * m + round, j = Math.floor(f), at = i / n * all + calm[j] + (calm[j + 1] - calm[j]) * (f - j), s = Math.max(0, Math.min(all - 1e-6, at))
    while (k < m - 1 && far[k + 1] <= s) k++
    share[i] = s / all; out[i] = k + (s - far[k]) / (far[k + 1] - far[k] || 1)
  }
  return { place: out, share }
}

export class Road {
  readonly L: number
  readonly laps: Lap[]
  readonly turns: Turn[]
  /** metres of height between the lowest and the highest point (0: not measured) */
  readonly climb: number
  /** the middle of the circuit and how far its farthest point is from it */
  readonly mid: [number, number]
  readonly size: number
  /** +1: the road runs clockwise seen from above, so its outside is on the left */
  readonly outside: 1 | -1
  readonly low: number
  /** the direction the circuit is longest in (radians), and how wide it is across that against along it */
  readonly long: number
  readonly slim: number
  /** the radius of the tightest turn (m) */
  readonly tight: number
  private xy: Float64Array
  private z: Float64Array
  private n: number
  private slowest: number
  private shares: Float64Array
  private fastest: number

  constructor(map: CircuitMap, laps: Lap[], length: number) {
    const a = map.rotation * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), n0 = map.points.length
    this.L = length; this.laps = laps
    const raw = map.points.map(([x, y]) => [(x * c - y * s) / 10, (x * s + y * c) / 10])
    const src = laps.find(l => l.height.filter(h => h != null).length > l.height.length * .8)
    const known = src ? src.height.flatMap((v, k) => v == null ? [] : [[src.d[k], v]]) : []
    const kd = known.map(p => p[0]), kh = known.map(p => p[1])
    const h0 = raw.map((_, i) => known.length ? interp(i / n0 * length, kd, kh) : map.heights_m?.[i] ?? 0)
    // one point every two metres: a smooth curve through the outline, then the mean over 10 m (the height over 40 m)
    this.n = Math.round(length / G)
    const m = (i: number) => ((i % n0) + n0) % n0
    const { place, share } = even(raw, this.n); this.shares = share
    const curve = (v: (i: number) => number, i: number) => { const f = place[i], k = Math.floor(f), t = f - k, [p, q, r, u] = [v(m(k - 1)), v(m(k)), v(m(k + 1)), v(m(k + 2))]
      return .5 * (2 * q + (r - p) * t + (2 * p - 5 * q + 4 * r - u) * t * t + (3 * q - p - 3 * r + u) * t * t * t) }
    const smooth = (v: Float64Array, w: number) => { const N = v.length, out = new Float64Array(N)
      for (let i = 0; i < N; i++) { let t = 0, q = 0; for (let d = -w; d <= w; d++) { const g = 1 - Math.abs(d) / (w + 1); t += v[(i + d + N) % N] * g; q += g } out[i] = t / q }
      return out }
    // the curve first, then its points moved along it to where they belong
    const cx = smooth(Float64Array.from({ length: this.n }, (_, i) => curve(k => raw[k][0], i)), 6), cy = smooth(Float64Array.from({ length: this.n }, (_, i) => curve(k => raw[k][1], i)), 6)
    const x = new Float64Array(this.n), y = new Float64Array(this.n), N = this.n, far = [0]; for (let i = 0; i < N; i++) far.push(far[i] + Math.hypot(cx[(i + 1) % N] - cx[i], cy[(i + 1) % N] - cy[i]))
    for (let i = 0, k = 0; i < N; i++) { const s = share[i] * far[N]; while (k < N - 1 && far[k + 1] <= s) k++; const f = (s - far[k]) / (far[k + 1] - far[k] || 1), q = (k + 1) % N; x[i] = cx[k] + (cx[q] - cx[k]) * f; y[i] = cy[k] + (cy[q] - cy[k]) * f }
    this.xy = new Float64Array(this.n * 2); for (let i = 0; i < this.n; i++) { this.xy[2 * i] = x[i]; this.xy[2 * i + 1] = y[i] }
    this.z = smooth(Float64Array.from({ length: this.n }, (_, i) => curve(k => h0[k], i)), 20)
    this.low = Math.min(...this.z); for (let i = 0; i < this.n; i++) this.z[i] -= this.low
    this.climb = Math.max(...this.z); if (this.climb < .5) this.climb = 0
    this.mid = [(Math.min(...x) + Math.max(...x)) / 2, (Math.min(...y) + Math.max(...y)) / 2]
    this.size = Math.max(...Array.from(x, (v, i) => Math.hypot(v - this.mid[0], y[i] - this.mid[1])))
    let xx = 0, yy = 0, xq = 0; for (let i = 0; i < this.n; i++) { const a = x[i] - this.mid[0], b = y[i] - this.mid[1]; xx += a * a; yy += b * b; xq += a * b }
    this.long = Math.atan2(2 * xq, xx - yy) / 2
    const spread = (a: number) => { const q = Array.from(x, (v, i) => v * Math.cos(a) + y[i] * Math.sin(a)); return Math.max(...q) - Math.min(...q) }; this.slim = spread(this.long + Math.PI / 2) / spread(this.long)
    let bend = 0; for (let s = 0; s < length; s += 4) { const a = this.at(s - 6).f, b = this.at(s + 6).f; bend = Math.max(bend, Math.abs(Math.asin(Math.max(-1, Math.min(1, a[0] * b[1] - a[1] * b[0]))))) }
    this.tight = 12 / Math.max(bend, .01)
    let area = 0; for (let i = 0; i < this.n; i++) { const j = (i + 1) % this.n; area += x[i] * y[j] - x[j] * y[i] }
    this.outside = area < 0 ? 1 : -1
    this.slowest = Math.min(...laps.flatMap(l => l.speed)); this.fastest = Math.max(...laps.flatMap(l => l.speed))
    this.turns = this.compare(map)
  }

  /** The turns with what every lap did in them. */
  private compare(map: CircuitMap): Turn[] {
    const L = this.L, at = map.corners.map(c => ({ name: `${c.number}${c.letter}`, d: c.distance_m / (map.length_m || 1) * L })).sort((a, b) => a.d - b.d)
    return at.map((c, i) => {
      const from = i ? (at[i - 1].d + c.d) / 2 : 0, to = i + 1 < at.length ? (c.d + at[i + 1].d) / 2 : L
      const laps = this.laps.map(l => {
        const step = l.d[1] || 10, ix = (d: number) => Math.max(0, Math.min(l.d.length - 1, Math.round(d / step)))
        let slowAt = ix(c.d); for (let k = ix(Math.max(from, c.d - 60)); k <= ix(Math.min(to, c.d + 60)); k++) if (l.speed[k] < l.speed[slowAt]) slowAt = k
        // the braking the turn is reached with: the last one between the turn before and its slowest point, back to where it starts
        const before = ix(i ? at[i - 1].d : 0); let k = slowAt
        while (k > before && !((l.brake[k] ?? 0) > .5)) k--
        let brake: number | null = null
        if ((l.brake[k] ?? 0) > .5 && k >= before) { while (k > 0 && (l.brake[k - 1] ?? 0) > .5) k--; brake = l.d[k] }
        let q = slowAt; const lifts = (j: number) => l.throttle[j] < 60, begin = ix(Math.max(from, c.d - 150)); while (q > begin && !lifts(q)) q--
        const flat = !lifts(q); while (q < l.d.length - 1 && lifts(q) && l.d[q] < to + 150) q++
        return { brake, slowAt: l.d[slowAt], slow: l.speed[slowAt], throttle: flat || lifts(q) ? null : l.d[q], flat, time: timeAt(l, to) - timeAt(l, from) }
      })
      const order = laps.map((v, k) => [v.time, k]).sort((a, b) => a[0] - b[0])
      return { ...c, from, to, who: order[0][1], margin: order.length > 1 ? order[1][0] - order[0][0] : 0, laps }
    })
  }

  private ix(s: number) { const f = (((s % this.L) + this.L) % this.L) / this.L * this.n, i = Math.floor(f) % this.n; return [i, (i + 1) % this.n, f - Math.floor(f)] as const }
  /** The point of the road's middle, `side` metres to the right and `up` above it, its height drawn `exag` times. */
  at(s: number, side = 0, up = 0, exag = 1): Frame {
    const P = (q: number): V3 => { const [i, j, t] = this.ix(q); return [this.xy[2 * i] + (this.xy[2 * j] - this.xy[2 * i]) * t, this.xy[2 * i + 1] + (this.xy[2 * j + 1] - this.xy[2 * i + 1]) * t, (this.z[i] + (this.z[j] - this.z[i]) * t) * exag] }
    const p = P(s), f = norm(sub(P(s + 4), P(s - 4))), r = norm(cross(f, [0, 0, 1])), u = cross(r, f)
    return { p: [p[0] + r[0] * side + u[0] * up, p[1] + r[1] * side + u[1] * up, p[2] + r[2] * side + u[2] * up], f, r, u }
  }
  /** How much of the measured outline (0 to 1) lies before a place of the lap. */
  share(s: number) { const [i, j, t] = this.ix(s), a = this.shares[i]; return a + ((j ? this.shares[j] : 1) - a) * t }
  height(s: number) { const [i, j, t] = this.ix(s); return this.z[i] + (this.z[j] - this.z[i]) * t }
  private read(l: Lap, v: (number | null)[], s: number) { const f = Math.max(0, Math.min(l.d.length - 1.001, (((s % this.L) + this.L) % this.L) / (l.d[1] || 10))), i = Math.floor(f), a = v[i] ?? 0; return a + ((v[i + 1] ?? a) - a) * (f - i) }
  speed(k: number, s: number) { return this.read(this.laps[k], this.laps[k].speed, s) }
  throttle(k: number, s: number) { return this.read(this.laps[k], this.laps[k].throttle, s) }
  brake(k: number, s: number) { return this.read(this.laps[k], this.laps[k].brake, s) }
  gear(k: number, s: number) { const l = this.laps[k]; return l.gear[Math.max(0, Math.min(l.gear.length - 1, Math.round(s / (l.d[1] || 10))))] }
  turnOf(s: number) { const q = ((s % this.L) + this.L) % this.L; const i = this.turns.findIndex(t => q >= t.from && q < t.to); return i < 0 ? this.turns.length - 1 : i }
  /** The lap whose light and road a stretch has: the quicker one, of the first two when a wall is needed. */
  won(s: number) { return this.turns.length ? this.turns[this.turnOf(s)].who : 0 }
  /** The colour of half `k` of the road (0: the first lap's, 1: the second's) and how strong it is. */
  paint(k: number, s: number, mode: Mode, colours: V3[]): [V3, number] {
    if (mode === 'faster') { const t = this.turns[this.turnOf(s)]; return t ? [colours[t.who], .45 + .55 * Math.min(1, t.margin / .06)] : [colours[0], .5] }
    if (mode === 'braking') return this.brake(k, s) > .5 ? [RED, 1] : [[.55, .6, .75], .3]
    if (mode === 'gear') { const g = this.gear(k, s); return g ? [ramp((g - 1) / 7), 1] : [[.55, .6, .75], .3] }
    return [ramp((this.speed(k, s) - this.slowest) / (this.fastest - this.slowest || 1)), 1]
  }
  /** brake, throttle or neither, for the road of a frozen corner */
  pedal(k: number, s: number): [V3, number] { return this.brake(k, s) > .5 ? [RED, .55] : this.throttle(k, s) >= 60 ? [GREEN, .24] : [[.5, .55, .7], .12] }
  /** Where every lap is in a frozen corner at a time of the first lap: all of them come into the turn's stretch at the same moment, so
   *  the distance between them on the way out is what this turn alone gave. */
  together(i: number, t: number): number[] { const { from } = this.turns[i], t0 = timeAt(this.laps[0], from); return this.laps.map(l => distAt(l, timeAt(l, from) + t - t0)) }
  /** How much of the road a frozen corner shows: from before the first braking to back on the throttle. */
  corner(i: number): { from: number; to: number } {
    const t = this.turns[i], first = Math.min(...t.laps.map(l => l.brake ?? t.d - 60), t.d - 60), last = Math.max(...t.laps.map(l => l.throttle ?? t.d + 60), t.d + 60)
    return { from: Math.max(t.d - 260, first - 45), to: Math.min(t.d + 220, last + 70) }
  }
}
export const RED: V3 = hex('#ff2d3f'), GREEN: V3 = hex('#1fe08a')
/** What a wall of light is painted in: the lap's colour, red where it brakes. */
export const wallColour = (road: Road, k: number, s: number, c: V3): V3 => { const b = Math.min(1, Math.max(0, road.brake(k, s))); return c.map((v, i) => v + (RED[i] - v) * b) as V3 }

/** Why the quicker lap won a turn, in words after its driver's name. */
export function reason(t: Turn): string {
  const w = t.laps[t.who], others = t.laps.filter((_, k) => k !== t.who), next = others.reduce((a, b) => b.time < a.time ? b : a)
  if (w.flat && !next.flat) return 'stays on the throttle'
  const later = w.brake != null && next.brake != null ? Math.round((w.brake - next.brake) / 10) * 10 : 0, faster = Math.round(w.slow - next.slow)
  if (w.brake == null && next.brake != null) return 'does not brake for it'
  if (later >= 10 && later <= 80) return `brakes about ${later} m later`
  if (faster >= 1) return `is ${faster} km/h faster at the slowest point`
  if (w.throttle != null && next.throttle != null && next.throttle - w.throttle >= 10) return `is back on the throttle about ${Math.round((next.throttle - w.throttle) / 10) * 10} m earlier`
  return 'is quicker through the stretch'
}
