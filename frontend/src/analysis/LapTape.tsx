import { tip } from '../ui/tip'
import type { Neutralisation } from '../api/types/event-race-events'

/* What the lap by lap cards share: the colours of a neutralised race, its bands and the axis of laps. */

export const TONES = '[--blue:#6f7dff] light:[--blue:#4453e0] [--sc:#f2c200] light:[--sc:#d9a400] [--vsc:#ff8f1f] light:[--vsc:#e2720a] [--red:#ff4a5c] light:[--red:#dc2f45]'
export const NEUTRAL: Record<string, string> = { sc: 'Safety car', vsc: 'Virtual safety car', red: 'Red flag' }
/** The laps axis of a lap: where it starts, in % of the race. */
export const lapAt = (lap: number, laps: number) => (lap - 1) / laps * 100
export const bandFill = (kind: string) => `color-mix(in srgb, var(--${kind}) 18%, transparent)`

type Band = { kind: string; from: number; to: number }
export const bandsOf = (neutral: Neutralisation[]): Band[] => neutral.filter(n => n.from_lap != null).map(n => ({ kind: n.kind, from: n.from_lap!, to: n.to_lap ?? n.from_lap! }))

/** The laps behind a safety car, a virtual safety car or a red flag, from the top of the lane to its foot. */
export function NeutralBands({ bands, laps, why }: { bands: Band[]; laps: number; why?: string }) {
  return bands.map((b, i) => <i key={i} className="absolute inset-y-0" style={{ left: `${lapAt(b.from, laps)}%`, width: `${(b.to - b.from + 1) / laps * 100}%`, background: bandFill(b.kind) }}
    {...tip(why ? { who: NEUTRAL[b.kind], side: b.from === b.to ? `lap ${b.from}` : `laps ${b.from} to ${b.to}`, text: why } : undefined)}/>)
}

/** The bands' names on a line of their own; one that would run into the name before it is left to the legend. */
export function BandNames({ bands, laps }: { bands: Band[]; laps: number }) {
  let end = -1
  return <div className="relative h-5 text-[11.5px] font-[650] text-muted upto-700:hidden" aria-hidden="true">{bands.map((b, i) => {
    const left = lapAt(b.from, laps), wide = NEUTRAL[b.kind].length * .72 // a name in % of a lane as wide as the page
    if (left < end || left + wide > 100) return null
    end = left + wide
    return <span key={i} className="absolute whitespace-nowrap" style={{ left: `${left}%` }}>{NEUTRAL[b.kind].toLowerCase()}</span> })}</div>
}

/** The laps written under a lane, each under the middle of its place. */
export function LapAxis({ laps, className = '' }: { laps: number; className?: string }) {
  const step = laps > 40 ? 10 : 5, ticks = [1, ...Array.from({ length: Math.floor(laps / step) }, (_, i) => (i + 1) * step)]
  return <div className={`relative h-5 text-[12px] text-muted tabular-nums ${className}`} aria-hidden="true">{ticks.map(l =>
    <span key={l} className={`absolute whitespace-nowrap ${l === 1 ? '' : '-translate-x-1/2'}`} style={{ left: l === 1 ? 0 : `${lapAt(l + .5, laps)}%` }}>{l === 1 ? 'lap 1' : l}</span>)}</div>
}
