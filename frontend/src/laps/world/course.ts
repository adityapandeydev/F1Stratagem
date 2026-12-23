// Where things are in the world: the road's middle with its measured height, the way the cars drive on it, and the height of the land,
// brought to the road's own height beside it.
import { bend } from '../lapMath'
import { cross, norm, sub, type Frame, type Road, type V3 } from '../road'
import type { Place } from './place'

const smooth = (a: number, b: number, v: number) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a || 1))); return t * t * (3 - 2 * t) }

/** A closed way round the circuit on which a metre driven is a metre of picture. */
export class Way {
  private p: Float64Array; private far: Float64Array; private m: number; private to: Float64Array; private k: number
  constructor(private c: Course, private road: Road, share: number) {
    const { n } = c, S = 16, m = this.m = n * S, p = this.p = new Float64Array(m * 3), side = (i: number) => c.off[((i % n) + n) % n] * share
    // a curve without a kink in its direction or its bend: a car that follows straight pieces or kinks is seen to tremble
    const curve = (w: number, x: number, y: number, z: number, t: number) => ((1 - t) ** 3 * w + (3 * t ** 3 - 6 * t * t + 4) * x + (-3 * t ** 3 + 3 * t * t + 3 * t + 1) * y + t ** 3 * z) / 6, up = (i: number) => c.mid[3 * (((i % n) + n) % n) + 2]
    const at = (i: number, a: 0 | 1) => { const j = ((i % n) + n) % n; return c.mid[3 * j + a] - c.right[2 * j + a] * side(j) }
    for (let i = 0; i < n; i++) for (let q = 0; q < S; q++) { const t = q / S, o = 3 * (i * S + q)
      for (const a of [0, 1] as const) { const [w, x, y, z] = [at(i - 1, a), at(i, a), at(i + 1, a), at(i + 2, a)]; p[o + a] = curve(w, x, y, z, t) }
      p[o + 2] = curve(up(i - 1), up(i), up(i + 1), up(i + 2), t) }
    const far = this.far = new Float64Array(m + 1); for (let i = 0; i < m; i++) { const j = (i + 1) % m; far[i + 1] = far[i] + Math.hypot(p[3 * j] - p[3 * i], p[3 * j + 1] - p[3 * i + 1]) }
    // as in `road.ts`: every place of the lap keeps its place on the circuit, but only over a few hundred metres
    const k = this.k = Math.round(road.L / 2), all = far[m], round = 200, off: number[] = []
    for (let j = -round; j <= k + round; j++) { const i = ((j % k) + k) % k, f = road.share(i / k * road.L) * m, a = Math.min(m - 1, Math.floor(f)); off.push(far[a] + (far[a + 1] - far[a]) * (f - a) - i / k * all) }
    const calm = bend(off, 125 ** 4); this.to = Float64Array.from({ length: k + 1 }, (_, i) => i / k * all + calm[i + round])
  }
  point(s: number, more = 0): V3 {
    const { p, far, m, to, k } = this, L = this.road.L, f = (((s % L) + L) % L) / L * k, i = Math.min(k - 1, Math.floor(f)), all = far[m], g = (((to[i] + (to[i + 1] - to[i]) * (f - i) + more) % all) + all) % all
    let lo = 0, hi = m; while (hi - lo > 1) { const q = (lo + hi) >> 1; if (far[q] <= g) lo = q; else hi = q }
    const t = (g - far[lo]) / (far[lo + 1] - far[lo] || 1), a = 3 * lo, b = 3 * ((lo + 1) % m)
    return [p[a] + (p[b] - p[a]) * t, p[a + 1] + (p[b + 1] - p[a + 1]) * t, p[a + 2] + (p[b + 2] - p[a + 2]) * t]
  }
  /** The frame of a car `s` metres into the lap, `side` metres to the right of the way. */
  at(s: number, side = 0, up = 0): Frame {
    const q = this.point(s), f = norm(sub(this.point(s, 3), this.point(s, -3))), r = norm(cross(f, [0, 0, 1])), u = cross(r, f)
    return { p: [q[0] + r[0] * side + u[0] * up, q[1] + r[1] * side + u[1] * up, q[2] + r[2] * side + u[2] * up], f, r, u }
  }
  /** How much it bends (1/m, + to the left). */
  bend(s: number) { const a = norm(sub(this.point(s, 0), this.point(s, -6))), b = norm(sub(this.point(s, 6), this.point(s, 0))); return Math.asin(Math.max(-1, Math.min(1, a[0] * b[1] - a[1] * b[0]))) / 6 }
}

export class Course {
  readonly n: number
  /** x, y, z of the road's middle, and its right-hand side */
  readonly mid: Float64Array; readonly right: Float64Array
  readonly half: number[]; readonly off: number[]; readonly curve: Float64Array
  /** [left, right]: how far the ground beside a point belongs to it (m from the middle) */
  readonly reach: number[][]
  /** the cars' one line, and a calmer one with room for cars side by side */
  readonly line: Way; readonly calm: Way
  readonly box: { x0: number; y0: number; x1: number; y1: number }
  /** where the lap crosses itself: the point of the upper and of the lower road, and how far the deck reaches along the upper one (m) */
  readonly bridges: { up: number; low: number; span: number }[] = []
  private over: Uint8Array
  private bins = new Map<number, number[]>()
  private land: Place['land'] | null

  constructor(readonly road: Road, readonly place: Place | null) {
    const n = this.n = place ? place.middle.length / 2 : Math.round(road.L / 5), plain = (i: number) => road.at(i / n * road.L).p
    // where on the lap each point of the middle is
    const lapAt = new Float64Array(n); for (let i = 0, s = 0; i < n; i++) { while (s < road.L - 1 && road.share(s + 1) * n < i) s++; const a = road.share(s) * n, b = road.share(Math.min(road.L - .01, s + 1)) * n; lapAt[i] = s + Math.max(0, Math.min(1, (i - a) / (b - a || 1))) }
    this.lapAt = lapAt
    this.mid = new Float64Array(n * 3); this.right = new Float64Array(n * 2); this.curve = new Float64Array(n)
    for (let i = 0; i < n; i++) { const p = place ? [place.middle[2 * i], place.middle[2 * i + 1]] : plain(i); this.mid[3 * i] = p[0]; this.mid[3 * i + 1] = p[1]; this.mid[3 * i + 2] = road.height(lapAt[i]) }
    const m = this.mid, w = (i: number) => ((i % n) + n) % n * 3
    for (let i = 0; i < n; i++) { const dx = m[w(i + 1)] - m[w(i - 1)], dy = m[w(i + 1) + 1] - m[w(i - 1) + 1], l = Math.hypot(dx, dy) || 1; this.right[2 * i] = dy / l; this.right[2 * i + 1] = -dx / l }
    for (let i = 0; i < n; i++) { const a = w(i - 2), b = w(i), c = w(i + 2), ux = m[b] - m[a], uy = m[b + 1] - m[a + 1], vx = m[c] - m[b], vy = m[c + 1] - m[b + 1]; this.curve[i] = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy) / 10 }
    this.half = place ? place.width.map(v => v / 2) : Array(n).fill(6.2); this.off = place ? place.line : Array(n).fill(0); this.reach = place ? place.reach.map(r => [...r]) : [Array(n).fill(20), Array(n).fill(20)]; this.over = new Uint8Array(n)
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (let i = 0; i < n; i++) { x0 = Math.min(x0, m[3 * i]); x1 = Math.max(x1, m[3 * i]); y0 = Math.min(y0, m[3 * i + 1]); y1 = Math.max(y1, m[3 * i + 1]); const k = this.key(m[3 * i], m[3 * i + 1]), b = this.bins.get(k); if (b) b.push(i); else this.bins.set(k, [i]) }
    this.box = { x0, y0, x1, y1 }
    this.cross()
    this.land = place ? { ...place.land, h: this.fitted(place.land) } : null
    this.line = new Way(this, road, 1); this.calm = new Way(this, road, .5)
  }
  /** metres into the lap of every point of the middle */
  readonly lapAt: Float64Array
  private key(x: number, y: number) { return Math.floor(x / 40) * 4096 + Math.floor(y / 40) }
  /** The heights of the land, moved so that the road's own measured height fits into it. */
  private fitted(l: Place['land']): Float32Array {
    const { mid, n } = this, raw = (x: number, y: number) => this.sample(l, x, y), pts: number[] = [], c = l.back(1, 0), h = new Float32Array(l.h.length)
    for (let i = 0; i < n; i += 6) pts.push(mid[3 * i], mid[3 * i + 1], mid[3 * i + 2] - raw(mid[3 * i], mid[3 * i + 1]))
    for (let j = 0; j < l.ny; j++) for (let i = 0; i < l.nx; i++) { const u = l.x + i * l.step, v = l.y + j * l.step, x = u * c[0] + v * c[1], y = v * c[0] - u * c[1]; let q = 0, t = 0
      for (let k = 0; k < pts.length; k += 3) { const d = (pts[k] - x) ** 2 + (pts[k + 1] - y) ** 2 + 1600, w = 1 / (d * d); q += w; t += w * pts[k + 2] }
      h[j * l.nx + i] = l.h[j * l.nx + i] + t / q }
    return h
  }
  private sample(l: Place['land'], x: number, y: number) {
    const [u, v] = l.back(x, y), f = Math.max(0, Math.min(l.nx - 1.001, (u - l.x) / l.step)), g = Math.max(0, Math.min(l.ny - 1.001, (v - l.y) / l.step)), i = Math.floor(f), j = Math.floor(g), a = f - i, b = g - j, k = j * l.nx + i
    return (l.h[k] * (1 - a) + l.h[k + 1] * a) * (1 - b) + (l.h[k + l.nx] * (1 - a) + l.h[k + l.nx + 1] * a) * b
  }
  /** The nearest point of the road's middle within 40 m: its index with the share to the next one, its distance and side (+ right). */
  near(x: number, y: number): { i: number; t: number; d: number; side: number } | null {
    const { mid, n } = this; let best = 1e9, i = -1
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const k of this.bins.get(this.key(x + a * 40, y + b * 40)) ?? []) { const d = (mid[3 * k] - x) ** 2 + (mid[3 * k + 1] - y) ** 2; if (d < best && !this.over[k]) { best = d; i = k } }
    if (i < 0) return null
    const on = (k: number) => { const j = (k + 1) % n, dx = mid[3 * j] - mid[3 * k], dy = mid[3 * j + 1] - mid[3 * k + 1], t = Math.max(0, Math.min(1, ((x - mid[3 * k]) * dx + (y - mid[3 * k + 1]) * dy) / (dx * dx + dy * dy || 1))), px = mid[3 * k] + dx * t - x, py = mid[3 * k + 1] + dy * t - y; return { i: k, t, d: Math.hypot(px, py), side: -(px * this.right[2 * k] + py * this.right[2 * k + 1]) } }
    const a = on(i), b = on((i - 1 + n) % n); return a.d <= b.d ? a : b
  }
  /** Finds where the lap crosses itself. There the ground belongs to the lower road, and the upper one is a bridge. */
  private cross() {
    const { mid: m, n, half, reach } = this, at = (i: number, k: number) => m[3 * (((i % n) + n) % n) + k]
    for (let i = 0; i < n; i++) for (let j = i + 12; j < n && j < i + n - 12; j++) {
      if (Math.abs(at(i, 0) - at(j, 0)) > 6 || Math.abs(at(i, 1) - at(j, 1)) > 6) continue
      const rx = at(i + 1, 0) - at(i, 0), ry = at(i + 1, 1) - at(i, 1), sx = at(j + 1, 0) - at(j, 0), sy = at(j + 1, 1) - at(j, 1), D = rx * sy - ry * sx, dx = at(j, 0) - at(i, 0), dy = at(j, 1) - at(i, 1), t = (dx * sy - dy * sx) / D, u = (dx * ry - dy * rx) / D
      if (!(t >= 0 && t < 1 && u >= 0 && u < 1) || Math.abs(at(i, 2) - at(j, 2)) < 3) continue
      const [up, low] = at(i, 2) > at(j, 2) ? [i, j] : [j, i], sin = Math.abs(D) / Math.hypot(rx, ry) / Math.hypot(sx, sy), cos = Math.sqrt(1 - sin * sin), span = (half[low] + 4 + half[up] * cos) / sin
      this.bridges.push({ up, low, span })
      for (let k = -14; k <= 14; k++) { const a = (up + k + n) % n, b = (low + k + n) % n; if (Math.abs(k) * 5 <= span) this.over[a] = 1
        if (Math.abs(k) * 5 <= span + 26) for (const r of reach) r[a] = half[a] + 1.4
        if (Math.abs(k) * 5 <= (half[up] + 4) / sin + 5) for (const r of reach) r[b] = Math.max(r[b], half[b] + 4.2) }
    }
  }
  /** The height of the lower road where a point lies beside it and close to a bridge, else null. */
  cutting(x: number, y: number): number | null {
    for (const b of this.bridges) for (let k = -8; k <= 8; k++) { const i = (b.low + k + this.n) % this.n; if (Math.hypot(this.mid[3 * i] - x, this.mid[3 * i + 1] - y) < this.half[i] + 13) return this.mid[3 * i + 2] }
    return null
  }
  /** Whether a point lies in the sea. */
  sea(x: number, y: number) { const l = this.place?.land; return !!l && l.sea != null && this.sample(l, x, y) < l.sea + .5 }
  /** The height of the land by itself. */
  far(x: number, y: number) { return this.land ? this.sample(this.land, x, y) : 0 }
  /** The height of the ground: level with the road beside it, then running out into the land. */
  height(x: number, y: number, q = this.near(x, y)): number {
    if (!q || q.d > 34) return this.far(x, y)
    const { i, t } = q, j = (i + 1) % this.n, z = this.mid[3 * i + 2] + (this.mid[3 * j + 2] - this.mid[3 * i + 2]) * t, half = this.half[i], reach = this.reach[q.side > 0 ? 1 : 0][i], end = Math.max(half + 5, Math.min(reach, 30))
    // inside a hairpin the ground from all round it meets: there it takes the height of the whole bend, or it would stand in steps
    const inner = (q.side > 0 ? -1 : 1) * this.curve[i]; let level = z
    if (inner > .05 && q.d > half) { let w = 0, h = 0; for (let k = i - 9; k <= i + 9; k++) { const o = 3 * (((k % this.n) + this.n) % this.n), v = Math.exp(q.d - Math.hypot(this.mid[o] - x, this.mid[o + 1] - y)); w += v; h += v * this.mid[o + 2] } level += (h / w - z) * smooth(half, reach, q.d) }
    return level + (this.far(x, y) - level) * smooth(half + 2.5, end, q.d) - Math.min(.12, Math.max(0, q.d - half - 1.6) * .03)
  }
}
