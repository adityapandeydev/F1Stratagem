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
  /** time from the line (s), the last = the official lap time */
  t: number[]
  speed: number[]
  throttle: number[]
  brake: (number | null)[]
  gear: (number | null)[]
  height: (number | null)[]
}

export const MINI = 25

/** A lap on `length` metres: a lap of another session (its own reference `tr.length_m` long) is scaled to it. */
export function makeLap(info: ExplorerLap, who: ExplorerDriver, tr: ExplorerTrace, length: number, colour: string): Lap {
  const n = tr.speed.length
  const scale = tr.length_m > 0 ? length / tr.length_m : 1
  const d = Array.from({ length: n }, (_, k) => k * tr.step_m * scale)
  const t = tr.time_s.slice(0, n)
  const last = <T,>(v: T[]) => v[v.length - 1]
  const lineAt = Math.max(length, d[n - 1] + 1)
  // the last few metres at the last speed; the official lap time when it agrees (a race's first lap is timed from before
  // the line, so its official time is not stretched over the last metres)
  const carried = last(t) + (lineAt - d[n - 1]) / Math.max(last(tr.speed) / 3.6, 1)
  const end = Math.abs(info.lap_time_s - carried) < 0.3 ? Math.max(info.lap_time_s, last(t)) : carried
  return {
    id: tr.id, info, who, colour,
    d: [...d, lineAt], t: [...t, end],
    speed: [...tr.speed, last(tr.speed)], throttle: [...tr.throttle, last(tr.throttle)],
    brake: [...tr.brake, last(tr.brake) ?? null], gear: [...tr.gear, last(tr.gear) ?? null], height: [...tr.height_m, last(tr.height_m) ?? null],
  }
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
export const indexAt = (lap: Lap, d: number) => Math.max(0, Math.min(lap.d.length - 1, Math.round(interp(d, lap.d, lap.d.map((_, k) => k)))))

/** Where a lap is (m) at a time into the lap; at the line once its lap is over. */
export const distAt = (lap: Lap, t: number) => interp(t, lap.t, lap.d)
/** When a lap reached a distance (s). */
export const timeAt = (lap: Lap, d: number) => interp(d, lap.d, lap.t)

/** The value of a channel at a distance: nearest sample for stepped channels (gear, brake), else linear. */
export function valueAt(lap: Lap, key: 'speed' | 'throttle' | 'brake' | 'gear' | 'height', d: number): number | null {
  if (key === 'gear' || key === 'brake') return lap[key][indexAt(lap, d)]
  if (key === 'height') {
    const v = lap.height[indexAt(lap, d)]
    return v
  }
  return interp(d, lap.d, lap[key])
}

/** Who was quickest through each of MINI equal stretches of the lap (index into laps) and by how much over the next. */
export function miniSectors(laps: Lap[], length: number): { who: number; margin: number }[] {
  return Array.from({ length: MINI }, (_, k) => {
    const [a, b] = [k / MINI * length, (k + 1) / MINI * length]
    const times = laps.map(l => timeAt(l, b) - timeAt(l, a))
    const order = times.map((v, i) => [v, i]).sort((x, y) => x[0] - y[0])
    return { who: order[0][1], margin: order.length > 1 ? order[1][0] - order[0][0] : 0 }
  })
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
