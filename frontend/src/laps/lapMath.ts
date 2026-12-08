// Lap explorer maths: each explored lap on the session's reference distance, and where every lap is at a time into the lap.
import type { ExplorerLap, ExplorerTrace } from '../api/types/event-lap-explorer'

/** An explored lap: its trace every `step` metres, extended to the line (the trace ends up to one step short of it). */
export interface Lap {
  id: string
  info: ExplorerLap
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

export function makeLap(info: ExplorerLap, tr: ExplorerTrace, length: number, colour: string): Lap {
  const n = tr.speed.length
  const d = Array.from({ length: n }, (_, k) => k * tr.step_m)
  const t = tr.time_s.slice(0, n)
  const last = <T,>(v: T[]) => v[v.length - 1]
  const lineAt = Math.max(length, d[n - 1] + 1)
  return {
    id: tr.id, info, colour,
    d: [...d, lineAt], t: [...t, Math.max(info.lap_time_s, last(t))],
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

/** A lap's label: pole / P2 for quickest laps in qualifying, else the part and run. */
export function lapLabel(l: ExplorerLap): string {
  if (l.kind === 'best') return l.position === 1 ? 'Pole' : l.position ? `P${l.position}` : 'Quickest clean lap'
  return `${l.segment ?? 'Run'}${l.segment ? ' · run ' : ' '}${l.run}`
}
