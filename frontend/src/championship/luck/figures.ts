import type { LuckMoment, LuckySeason, WithoutLuck } from '../../api/types/without-luck'
import { nth, race } from '../../analysis/turning/figures'
import { shorts } from '../../analysis/strike/figures'
import { INSIDE } from '../../ui/CarTop'
import { teamCode } from '../../theme/teamCodes'
import { teamDisplayName } from '../../theme/teamColours'

/* What the four cards share: the kinds of luck as the API numbers them, the rows of the championship shown, and how a piece of luck is told. */

export const BROKE = 1, QUALIFYING = 2, STOP = 4, NEUTRAL = 8
export const KINDS = [
  { id: BROKE, label: 'Breakdowns', sign: 'broke down', none: '' },
  { id: QUALIFYING, label: 'Qualifying', sign: 'qualifying spoiled by the car', none: 'No source names the qualifyings a car spoiled in this season.' },
  { id: STOP, label: 'Slow stops', sign: 'slow stop', none: 'Pit stops are measured from 2018.' },
  { id: NEUTRAL, label: 'Safety cars', sign: 'moved by a safety car', none: 'Safety cars are measured from 2018.' },
] as const
export const ALL_KINDS = 15
export const SIDES = ['Drivers', 'Constructors'] as const
export type Side = typeof SIDES[number]

export type Row = { id: string; name: string; full: string; code: string; team: string; step: number; real: number; was: number | null; now: number; mean: number; low: number; high: number; title: number; races: number[] }

export const whole = (v: number) => Math.round(v)
export const signed = (v: number) => { const n = Math.round(v); return n ? (n > 0 ? '+' : '−') + Math.abs(n) : '±0' }

/** The championship with these kinds undone, in its new order; with none of them, as it was. */
export function rowsOf(d: WithoutLuck, side: Side, undone: number): Row[] {
  const set = d.sets.find(s => s.undone === undone), luck = new Map<string, LuckySeason>((side === 'Drivers' ? set?.drivers : set?.teams)?.map(r => [r.id, r]))
  const names = shorts(d.drivers.map(x => x.driver))
  const people = side === 'Drivers'
    ? d.drivers.map(x => ({ id: x.driver.id, name: names.get(x.driver.id)!, full: x.driver.name, code: x.code, team: x.team.name, step: x.step, real: x.points, was: x.place }))
    : d.teams.map(x => { const name = teamDisplayName(x.team.name, d.season); return { id: x.team.id, name, full: name, code: teamCode(name), team: x.team.name, step: 0, real: x.points, was: x.place } })
  const order = [...luck.keys()]
  return people.map(p => { const x = luck.get(p.id); return { ...p, now: 0, mean: x?.points ?? p.real, low: x?.low ?? p.real, high: x?.high ?? p.real, title: x?.title ?? Number(p.was === 1), races: x?.races ?? d.rounds.map(() => 0) } })
    .sort((a, b) => order.length ? order.indexOf(a.id) - order.indexOf(b.id) : (a.was ?? 999) - (b.was ?? 999)).map((r, i) => ({ ...r, now: i + 1 }))
}

/** The card's title: who is champion now, and by how much. */
export function verdict(rows: Row[], over: boolean): string {
  const [a, b] = rows, champion = rows.find(r => r.was === 1), second = rows.filter(r => r !== champion).reduce<Row | undefined>((x, r) => !x || r.real > x.real ? r : x, undefined)
  if (!a || !b || !champion || !second) return 'The championship without luck'
  const lead = whole(a.mean) - whole(b.mean), was = champion.real - second.real, by = (n: number) => n < 1 ? 'level on points' : `${n} ${n === 1 ? 'point' : 'points'} ahead`
  if (a === champion) return `${a.name} stays ${over ? 'champion' : 'in the lead'}, ${by(lead)}${Math.round(was) === lead ? ' as it was' : ` instead of ${was}`}`
  return `${a.name} would be ${over ? 'champion' : 'in the lead'}, ${by(lead)}${lead < 1 ? ' with' : ' of'} ${champion.name === b.name ? champion.name : b.name}`
}

/** The place on the car of what failed; none when the source only says that the car did. */
const AT: Record<string, string> = { Tyre: 'wheels', 'Rear wing': 'wings', 'Engine braking': 'engine', 'Water leak': 'cooling', 'Water pressure': 'cooling', 'Rear axle locked': 'brakes' }
export const zoneOf = (what: string) => INSIDE.find(z => z.id === AT[what] || z.parts.includes(what))
const FAILED: Record<string, string> = {
  Engine: 'engine failed', Turbo: 'turbo failed', Gearbox: 'gearbox gave up', Clutch: 'clutch failed', Driveshaft: 'driveshaft broke', Hydraulics: 'hydraulics failed', Electrical: 'electrics failed', Hybrid: 'hybrid system failed', 'Power loss': 'car lost power',
  Oil: 'oil system failed', Cooling: 'cooling failed', Tyre: 'tyre failed', Brakes: 'brakes failed', Suspension: 'suspension broke', Wheels: 'wheel failed', Wings: 'wing broke', 'Rear wing': 'rear wing failed', 'Fuel system': 'fuel system failed',
  Exhaust: 'exhaust failed', Floor: 'floor broke', Steering: 'steering failed', Ignition: 'ignition failed', Injection: 'injection failed', Pneumatics: 'valve air ran out', 'Engine braking': 'engine braking failed',
}
const place = (n: number | null) => n === 1 ? 'in the lead' : n ? `in ${nth(n)}` : ''
const NEUTRALS: Record<string, string> = { sc: 'safety car', vsc: 'virtual safety car', red: 'red flag' }
export const neutral = (what: string) => NEUTRALS[what.split(':')[0]] ?? 'safety car'

export type Told = { where: string; head: string; text: string }
export function tell(m: LuckMoment, d: WithoutLuck, name: string): Told {
  const at = race(d.rounds.find(r => r.event_key === m.event_key)?.name ?? ''), left = m.laps - m.lap
  const cap = (s: string) => s && s[0].toUpperCase() + s.slice(1)
  switch (m.kind) {
    case BROKE: {
      const failed = `${name}’s ${FAILED[m.what] ?? 'car broke down'}`, start = m.grid ? `${m.grid === 1 ? 'Started from pole' : `Started ${nth(m.grid)}`}` : 'Started from the back'
      if (m.lap < 1) return { where: `${at}, lap 1`, head: `${failed} on lap 1`, text: m.grid ? `${cap(nth(m.grid))} on the grid.` : 'Before it could race.' }
      return { where: `${at}, lap ${Math.min(m.laps, m.lap + 1)}`, head: `${failed} ${place(m.before)}`.trim(), text: `${start}, ${left < 1 ? 'on the last lap' : `${left} ${left === 1 ? 'lap' : 'laps'} from the end`}.` }
    }
    case QUALIFYING: return { where: `${at}, qualifying`, head: `${name}’s car failed in qualifying`, text: `${m.what}. Started ${m.grid ? nth(m.grid) : 'from the pit lane'}.` }
    case STOP: return { where: `${at}, lap ${m.lap}`, head: `${name}’s stop took ${m.seconds?.toFixed(0)} s too long`, text: `${cap(nth(m.before ?? 1))} without it, ${nth(m.after ?? 1)} after it.` }
    default: {
      const won = (m.after ?? 1) < (m.before ?? 1), what = neutral(m.what), under = m.what.endsWith(':under')
      return { where: `${at}, lap ${m.lap}`, head: won ? `The ${what} put ${name} ${nth(m.after ?? 1)}` : `The ${what} cost ${name} ${(m.before ?? 1) - (m.after ?? 1) === -1 ? 'a place' : `${(m.after ?? 1) - (m.before ?? 1)} places`}`,
        text: `${cap(nth(m.before ?? 1))} before it, ${nth(m.after ?? 1)} after ${won && under ? 'a cheap stop under it' : 'it'}.` }
    }
  }
}
