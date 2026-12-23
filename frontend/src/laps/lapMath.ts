// Lap explorer maths: each explored lap on the first lap's reference distance, and where every lap is at a time into the lap.
import type { ExplorerDriver, ExplorerLap, ExplorerTrace } from '../api/types/event-lap-explorer'

/** An explored lap: its trace every `step` metres, extended to the line (the trace ends up to one step short of it). */
export interface Lap {
  id: string
  info: ExplorerLap
  who: ExplorerDriver
  colour: string
  /** distance (m) of each sample, the last = the line */
  d: number[]
  /** time from the line (s), the last = the official lap time; steady (see `steady`) */
  t: number[]
  /** the speed the lap is played at (m/s) at each sample */
  v: number[]
  speed: number[]
  throttle: number[]
  brake: (number | null)[]
  gear: (number | null)[]
  height: (number | null)[]
}

/** A lap on `length` metres: a lap of another session (its own reference `tr.length_m` long) is scaled to it. */
export function makeLap(info: ExplorerLap, who: ExplorerDriver, tr: ExplorerTrace, length: number, colour: string): Lap {
  const scale = tr.length_m > 0 ? length / tr.length_m : 1, last = <T,>(v: T[]) => v[v.length - 1]
  const { d, t, v } = alongLap(tr.speed.map((_, k) => k * tr.step_m * scale), tr.time_s, tr.speed, length, info.lap_time_s), throttle = [...tr.throttle, last(tr.throttle)]
  return {
    id: tr.id, info, who, colour,
    d, t, v, speed: [...tr.speed, last(tr.speed)], throttle,
    brake: held([...tr.brake, last(tr.brake) ?? null], throttle), gear: [...tr.gear, last(tr.gear) ?? null], height: [...tr.height_m, last(tr.height_m) ?? null],
  }
}

/** The points of a lap (m) with the line added, and its steady time at each. */
export function alongLap(points: number[], times: number[], speed: number[], length: number, lapTime: number): { d: number[]; t: number[]; v: number[] } {
  const n = points.length, t = times.slice(0, n), lineAt = Math.max(length, points[n - 1] + 1)
  // the last few metres at the last speed; the official lap time when it agrees (a race's first lap is timed from before
  // the line, so its official time is not stretched over the last metres)
  const carried = t[n - 1] + (lineAt - points[n - 1]) / Math.max(speed[n - 1] / 3.6, 1)
  const end = Math.abs(lapTime - carried) < .3 ? Math.max(lapTime, t[n - 1]) : carried, d = [...points, lineAt]
  return { d, ...steady(d, [...t, end], [...speed, speed[n - 1]]) }
}
/** How stiff the correction by the positions is (m), and the speed (km/h) under which a car's speed says too little. */
const STIFF = 250, CRAWL = 40
/** The times of a lap without the unevenness of the position feed, and the speed (m/s) at each point. A car's position comes about
 *  four times a second and not evenly: read as it is, a car at a steady 110 km/h moves at 75, then 160, then 80. Its measured speed is
 *  even, but adds up to a slightly wrong lap. So the lap runs at the measured speed, and the positions only bend it: by the smoothest
 *  curve through their differences. The first and the last time stay, and the speed never jumps. */
function steady(d: number[], t: number[], speed: number[]): { t: number[]; v: number[] } {
  const n = d.length, m = speed.map((x, k) => Math.max(CRAWL, ((speed[k - 1] ?? x) + 2 * x + (speed[k + 1] ?? x)) / 4) / 3.6), own = [t[0]]
  for (let k = 1; k < n; k++) { const h = d[k] - d[k - 1], crawl = (speed[k] + speed[k - 1]) / 2 < CRAWL; own.push(own[k - 1] + Math.max(crawl ? t[k] - t[k - 1] : 0, h * (1 / m[k] + 1 / m[k - 1]) / 2)) }
  const off = bend(t.map((x, k) => x - own[k]), (STIFF / (d[1] || 10)) ** 4), out = own.map((x, k) => x + off[k])
  for (let k = 1; k < n; k++) out[k] = Math.max(out[k], out[k - 1] + 1e-4)
  const v = m.map((x, k) => { const a = Math.max(0, k - 1), b = Math.min(n - 1, k + 1); return 1 / Math.max(.004, 1 / x + (off[b] - off[a]) / (d[b] - d[a])) })
  return { t: out, v }
}
/** The smoothest curve along `y`: near its values, with as little change of slope as `stiff` asks for, its first and last value kept. */
export function bend(y: number[], stiff: number): number[] {
  const n = y.length; if (n < 5) return [...y]
  // (W + stiff D'D) x = W y with D the second differences; the ends weigh so much that they stay. Five diagonals, solved in one pass
  const a = new Float64Array(n), b = new Float64Array(n), c = new Float64Array(n), r = new Float64Array(n), w = (k: number) => k === 0 || k === n - 1 ? 1e9 : 1
  for (let k = 0; k < n; k++) { a[k] = w(k); r[k] = w(k) * y[k] }
  for (let k = 0; k + 2 < n; k++) { a[k] += stiff; a[k + 1] += 4 * stiff; a[k + 2] += stiff; b[k] -= 2 * stiff; b[k + 1] -= 2 * stiff; c[k] += stiff }
  for (let k = 0; k < n; k++) {
    if (k + 1 < n) { const f = b[k] / a[k]; a[k + 1] -= f * b[k]; if (k + 2 < n) b[k + 1] -= f * c[k]; r[k + 1] -= f * r[k] }
    if (k + 2 < n) { const f = c[k] / a[k]; a[k + 2] -= f * c[k]; r[k + 2] -= f * r[k] }
  }
  const x = Array<number>(n)
  for (let k = n - 1; k >= 0; k--) x[k] = (r[k] - (k + 1 < n ? b[k] * x[k + 1] : 0) - (k + 2 < n ? c[k] * x[k + 2] : 0)) / a[k]
  return x
}
/** The brake, on or off, without the short moments in which the feed loses it: off for up to 30 m between two points where it is
 *  on, and not back on the throttle, is one braking. */
function held(brake: (number | null)[], throttle: number[]): (number | null)[] {
  const out = [...brake]; let last = -9
  for (let k = 0; k < out.length; k++) {
    if (!((brake[k] ?? 0) > .5)) continue
    if (k - last > 1 && k - last <= 4 && throttle.slice(last + 1, k).every(v => v < 60)) out.fill(1, last + 1, k)
    last = k
  }
  return out
}

/** Linear interpolation of ys at x on increasing xs (clamped). */
export function interp(x: number, xs: number[], ys: number[]): number {
  const n = xs.length
  if (x <= xs[0]) return ys[0]
  if (x >= xs[n - 1]) return ys[n - 1]
  let lo = 0, hi = n - 1
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (xs[m] <= x) lo = m; else hi = m }
  const f = (x - xs[lo]) / (xs[hi] - xs[lo] || 1)
  return ys[lo] + (ys[hi] - ys[lo]) * f
}

/** The sample index nearest a distance. */
export function indexAt(lap: Lap, d: number): number {
  const k = Math.max(0, Math.min(lap.d.length - 1, Math.floor(d / (lap.d[1] || 10))))
  return k + 1 < lap.d.length && lap.d[k + 1] - d <= d - lap.d[k] ? k + 1 : k
}

/** Where a lap is (m) at a time into the lap; at the line once its lap is over. Between two points the car's speed changes evenly. */
export function distAt(lap: Lap, time: number): number {
  const { t, d } = lap, n = t.length
  if (time <= t[0]) return d[0]
  if (time >= t[n - 1]) return d[n - 1]
  let lo = 0, hi = n - 1
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (t[m] <= time) lo = m; else hi = m }
  return along(lap, lo, time)
}
function along({ t, d, v }: Lap, k: number, time: number): number {
  const h = t[k + 1] - t[k], s = d[k + 1] - d[k], f = (time - t[k]) / h, most = 3 * s / h, a = Math.min(v[k], most) * h, b = Math.min(v[k + 1], most) * h
  return d[k] + f * (a + f * (3 * s - 2 * a - b + f * (a + b - 2 * s)))
}
/** When a lap reached a distance (s): the same curve, read the other way. */
export function timeAt(lap: Lap, m: number): number {
  const { t, d } = lap, n = d.length
  if (m <= d[0]) return t[0]
  if (m >= d[n - 1]) return t[n - 1]
  let k = Math.min(n - 2, Math.floor(m / (d[1] || 10))); while (k > 0 && d[k] > m) k--; while (k < n - 2 && d[k + 1] < m) k++
  let lo = t[k], hi = t[k + 1]
  for (let i = 0; i < 24; i++) { const x = (lo + hi) / 2; if (along(lap, k, x) < m) lo = x; else hi = x }
  return (lo + hi) / 2
}

/** Sector times of a lap from its trace at the sector lines (the last sector ends at the official lap time). */
export function sectorTimes(lap: Lap, lines: number[]): number[] {
  const cuts = [0, ...lines]
  return cuts.map((c, k) => (k + 1 < cuts.length ? timeAt(lap, cuts[k + 1]) : lap.t[lap.t.length - 1]) - timeAt(lap, c))
}

/** m:ss.sss */
export function lapClock(s: number): string {
  const m = Math.floor(s / 60)
  return `${m}:${(s - m * 60).toFixed(3).padStart(6, '0')}`
}

export const SESSION_NAMES: Record<string, string> = { qualifying: 'Qualifying', sprint_qualifying: 'Sprint qualifying', sprint: 'Sprint', race: 'Race' }

/** A lap's label: pole / P2 for quickest laps in qualifying, the part and run, or the race lap. */
export function lapLabel(l: ExplorerLap): string {
  const sq = l.session === 'sprint_qualifying' ? 'Sprint quali · ' : ''
  if (l.kind === 'race') return `${SESSION_NAMES[l.session]} · lap ${l.lap}`
  if (l.kind === 'best') return sq + (l.position === 1 ? 'Pole' : l.position ? `P${l.position}` : 'Quickest clean lap')
  return `${l.segment ?? sq + 'Run'}${l.segment ? ' · run ' : ' '}${l.run}`
}

/** What happened on a race lap: pit, out lap, red flag, safety car, virtual safety car, yellow. */
export function lapFlags(l: ExplorerLap): string[] {
  const s = l.track_status ?? '', out: string[] = []
  if (l.pit_out) out.push('OUT')
  if (l.pit_in) out.push('PIT')
  if (s.includes('5')) out.push('RED')
  else if (s.includes('4')) out.push('SC')
  else if (/[67]/.test(s)) out.push('VSC')
  else if (s.includes('2')) out.push('YEL')
  return out
}

export const FLAG_NAMES: Record<string, string> = { OUT: 'out lap from the pits', PIT: 'into the pits at the end', RED: 'red flag', SC: 'safety car',
  VSC: 'virtual safety car', YEL: 'yellow flag' }
