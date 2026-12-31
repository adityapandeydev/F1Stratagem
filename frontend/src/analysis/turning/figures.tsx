import type { CSSProperties } from 'react'
import type { ChanceCheck, ChanceRun, Neutralisation, RaceChance, TurningPoint } from '../../api/types/turning-point'
import { colour } from '../../championship/standings'
import { shortName } from '../../seasons/shared'
import { inkOn } from '../../theme/teamColours'
import { and } from '../strike/figures'
import { ordinal } from '../Tyre'

/* What the cards about the chance of winning share: how a chance is written, how a turn and a run of laps are told, a driver's colours. */

export type Who = { driver: { id: string; name: string }; team: { name: string }; step: number }

/** A driver's colours, with the ink that can be read on them. */
export const paint = (w: Who, season: number) => ({ ...colour(w.team.name, season, w.step), '--ink-dark': inkOn(w.team.name, season, 'dark', w.step), '--ink-light': inkOn(w.team.name, season, 'light', w.step) }) as CSSProperties
export const INK = '[color:var(--ink-dark)] light:[color:var(--ink-light)] fill-(--ink-dark) light:fill-(--ink-light)'
export const THIN = 'font-[250] leading-none tracking-[-.045em] tabular-nums'
/** The picture of the race: dark in both themes, as the roads of the site are. */
export const NIGHT = 'bg-[#090b10] [&_text]:fill-[#b0b3bf]'

/** A driver standing alone has the colour of the team, not a teammate's shade of it. */
export const alone = <W extends Who>(w: W): W => ({ ...w, step: 0 })

/** A chance as it is read: finer near nought and near certain, never 100 % before the flag. */
export const pct = (v: number) => (v >= 1 ? '100' : v > .9 ? Math.min(99.9, v * 100).toFixed(1) : v <= 0 ? '0' : v < .0001 ? '<0.01' : v < .002 ? (v * 100).toFixed(2) : v < .095 ? (v * 100).toFixed(1) : String(Math.round(v * 100))) + ' %'
/** The same inside a sentence. */
export const said = (v: number) => pct(v).replace('<', 'under ')
export const points = (d: number) => { const a = Math.abs(d * 100), t = a < .95 ? a.toFixed(1) : String(Math.round(a)); return t === '0.0' ? '±0' : (d > 0 ? '+' : '−') + t }
export const when = (lap: number) => lap ? `after lap ${lap}` : 'at the start'
export const nth = (n: number) => ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'][n - 1] ?? ordinal(n)
export const race = (name: string, season?: number) => shortName(name) + (season ? ` ${season}` : '')
export const at = (d: RaceChance, lap: number) => d.chances[lap] ?? 0

type Names = Map<string, string>
const HOW: Record<string, string> = { sc: 'behind the safety car', vsc: 'under the virtual safety car', red: 'around the red flag', slow: 'while the field was slow' }

export function turnTitle(d: TurningPoint, names: Names): string {
  const w = names.get(d.winner), old = names.get(d.turn.from ?? ''), on = `The race turned on lap ${d.turn.lap}`
  const slow = d.neutral.find(n => n.from_lap != null && n.from_lap <= d.turn.lap && (n.to_lap ?? n.from_lap) >= d.turn.lap)?.kind
  switch (d.turn.cause) {
    case 'never': return `${w} was the favourite from the start to the flag`
    case 'out': return `${on}, when ${old} went out`
    case 'stop': return `${on}, when ${old} had to stop`
    case 'pass': return `${on}, when ${w} passed ${old}`
    case 'slow': return slow && slow !== 'slow' ? `${on}, ${HOW[slow]}` : `${on}, when the field slowed down`
    case 'own_stop': return `${on}, once ${w} had stopped`
    case 'stewards': return `The race turned after the flag, when the stewards took the win from ${old}`
    default: return `${on}, ${slow ? HOW[slow] : `from ${old} to ${w}`}`
  }
}

export const KIND: Record<string, string> = { sc: 'safety car', vsc: 'virtual safety car', red: 'red flag', slow: 'slow laps' }

/** What happened on the laps of a run, from the places, the stops and who went out. */
export function runSays(r: ChanceRun, neutral: Neutralisation[], names: Names): string {
  const me = names.get(r.driver), up = r.after > r.before, a = r.place_before, b = r.place_after, moved = a != null && b != null && a !== b
  const slow = r.slow ? neutral.find(n => n.from_lap != null && n.from_lap <= r.to && (n.to_lap ?? n.from_lap) >= r.from) : undefined, how = slow ? ' ' + HOW[slow.kind] : ''
  const out = r.out.filter(x => x !== r.driver).map(x => names.get(x) ?? x), gone = r.out.includes(r.driver)
  const places = moved ? `, ${ordinal(a)} to ${ordinal(b)}` : ''
  const own = gone ? `${me} out` : r.stops ? `${me} stops${r.stops > 1 ? ' twice' : ''}${how}${places}`
    : moved && up === b < a ? b === 1 ? `${me} takes the lead${how}` : `${me} ${up ? 'climbs' : 'falls'} from ${ordinal(a)} to ${ordinal(b)}${how}`
    : r.other_stops && r.other ? `${names.get(r.other)} stops${how}` : ''
  if (out.length) return `${and(out)} out${own && !gone ? `, ${own}` : ''}`
  return own || (how ? `The field closes up${how}` : up ? b === 1 ? `${me} pulls clear` : `${me} closes in` : `${me} loses ground`)
}
export const lapsOf = (r: { from: number; to: number }) => r.from === r.to ? `Lap ${r.from}` : `Laps ${r.from} to ${r.to}`

/** How the chances did on races they had not seen: of about 70 in 100, how many came true. */
export const trust = (checks: ChanceCheck[]) => checks.filter(c => c.said > .05)
export const near = (checks: ChanceCheck[], v: number) => checks.reduce<ChanceCheck | undefined>((a, c) => !a || Math.abs(c.said - v) < Math.abs(a.said - v) ? c : a, undefined)

/** A chequered strip in a drawing. */
export function Flag({ x, y, h, n = 3, s = 6 }: { x: number; y: number; h: number; n?: number; s?: number }) {
  return <g aria-hidden="true">{Array.from({ length: Math.floor(h / s) * n }, (_, i) => { const r = Math.floor(i / n), c = i % n
    return <rect key={i} x={x + c * s} y={y + r * s} width={s} height={s} fill={(r + c) % 2 ? '#f5f6f8' : '#0b0d12'} opacity=".92"/> })}</g>
}
