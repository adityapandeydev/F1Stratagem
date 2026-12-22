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
  speed: number[]
  throttle: number[]
  brake: (number | null)[]
  gear: (number | null)[]
  height: (number | null)[]
}

/** A lap on `length` metres: a lap of another session (its own reference `tr.length_m` long) is scaled to it. */
export function makeLap(info: ExplorerLap, who: ExplorerDriver, tr: ExplorerTrace, length: number, colour: string): Lap {
  const scale = tr.length_m > 0 ? length / tr.length_m : 1, last = <T,>(v: T[]) => v[v.length - 1]
  const { d, t } = alongLap(tr.speed.map((_, k) => k * tr.step_m * scale), tr.time_s, tr.speed, length, info.lap_time_s), throttle = [...tr.throttle, last(tr.throttle)]
  return {
    id: tr.id, info, who, colour,
    d, t, speed: [...tr.speed, last(tr.speed)], throttle,
    brake: held([...tr.brake, last(tr.brake) ?? null], throttle), gear: [...tr.gear, last(tr.gear) ?? null], height: [...tr.height_m, last(tr.height_m) ?? null],
  }
}

/** The points of a lap (m) with the line added, and its steady time at each. */
export function alongLap(points: number[], times: number[], speed: number[], length: number, lapTime: number): { d: number[]; t: number[] } {
  const n = points.length, t = times.slice(0, n), lineAt = Math.max(length, points[n - 1] + 1)
  // the last few metres at the last speed; the official lap time when it agrees (a race's first lap is timed from before
  // the line, so its official time is not stretched over the last metres)
  const carried = t[n - 1] + (lineAt - points[n - 1]) / Math.max(speed[n - 1] / 3.6, 1)
  const end = Math.abs(lapTime - carried) < .3 ? Math.max(lapTime, t[n - 1]) : carried, d = [...points, lineAt]
  return { d, t: steady(d, [...t, end], [...speed, speed[n - 1]]) }
}
/** How far around a point (m) its time is taken from, and the speed (km/h) under which a car's speed says too little. */
const AROUND = 300, CRAWL = 40
/** The times of a lap without the unevenness of the position feed. A car's position comes about four times a second and not evenly:
 *  read as it is, a car at a steady 110 km/h moves at 75, then 160, then 80. Its measured speed is even, but adds up to a slightly
 *  wrong lap. So the lap runs at the measured speed, and the positions only correct it slowly: by the mean difference within 300 m.
 *  The first and the last time stay. */
function steady(d: number[], t: number[], speed: number[]): number[] {
  const n = d.length, own = [t[0]]
  for (let k = 1; k < n; k++) { const v = (speed[k] + speed[k - 1]) / 2, m = d[k] - d[k - 1]; own.push(own[k - 1] + (v < CRAWL ? Math.max(t[k] - t[k - 1], m / (CRAWL / 3.6)) : m / (v / 3.6))) }
  const off = t.map((v, k) => v - own[k]), w = Math.max(1, Math.round(AROUND / (d[1] || 10)))
  // past an end the differences go on turned over, so the end itself keeps its time
  const at = (k: number) => k < 0 ? 2 * off[0] - off[Math.min(n - 1, -k)] : k >= n ? 2 * off[n - 1] - off[Math.max(0, 2 * (n - 1) - k)] : off[k]
  const out: number[] = []
  for (let k = 0; k < n; k++) {
    let sum = 0, all = 0
    for (let j = -w; j <= w; j++) { const g = 1 - Math.abs(j) / (w + 1); sum += at(k + j) * g; all += g }
    out.push(k ? Math.max(out[k - 1] + 1e-4, own[k] + sum / all) : t[0])
  }
  return out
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

/** Where a lap is (m) at a time into the lap; at the line once its lap is over. */
export const distAt = (lap: Lap, t: number) => interp(t, lap.t, lap.d)
/** When a lap reached a distance (s). */
export const timeAt = (lap: Lap, d: number) => interp(d, lap.d, lap.t)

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
