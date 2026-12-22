// A fan calendar as the builder holds it: weekends with one circuit that races every year, or two or three that take turns.
// The API applies the same rules (it decides what may be published); here they answer while the reader is dragging.
import type { Rules } from '../api/types/calendar-venues'
import type { SeasonCalendar } from '../api/types/season-calendar'
import { WEEKENDS, inSummer, lineCount, turn, weekendClimate, type CalendarDocument, type Venue } from './builderApi'
import { ZONES, zone, type Zone } from './CalendarViews'
import { distanceKm } from './geo'

export type Race = { circuit: string; weekend: number }
export type Slot = { circuits: string[]; weekend: number }
export type Plan = { title: string; philosophy: string; races: number; slots: Slot[] }
export type Venues = Map<string, Venue>

export const emptyPlan = (races = 20): Plan => ({ title: '', philosophy: '', races, slots: [] })
export const inOrder = (slots: Slot[]) => [...slots].sort((a, b) => a.weekend - b.weekend)
/** The years a calendar shows: as many as its fullest weekend. */
export const yearsOf = (slots: Slot[]) => Array.from({ length: lineCount(slots.map(s => s.circuits)) }, (_, k) => k + 1)
/** The circuit of a weekend in a year. */
export const racing = (s: Slot, year: number) => s.circuits[turn(year, s.circuits.length)]
export const yearRaces = (slots: Slot[], year: number): Race[] => inOrder(slots).map(s => ({ circuit: racing(s, year), weekend: s.weekend }))
/** Weekends that may be shared in a season of so many races: at most half, rounded down. */
export const maxShared = (races: number, rules: Rules) => Math.floor(races * rules.max_rotation_slot_share)
export const sharedCount = (slots: Slot[]) => slots.filter(s => s.circuits.length > 1).length

/** The plan as it is saved: races not placed yet are kept as empty places, so the number of races stays. */
export function toDocument(p: Plan): CalendarDocument {
  const slots = inOrder(p.slots)
  return { title: p.title, philosophy: p.philosophy,
    permanent: [...slots.filter(s => s.circuits.length === 1).map(s => s.circuits[0]), ...Array<string>(Math.max(0, p.races - slots.length)).fill('')],
    rotations: slots.filter(s => s.circuits.length > 1).map(s => s.circuits), seasons: yearsOf(slots).map(year => ({ year, races: yearRaces(slots, year) })) }
}

/** A saved calendar as a plan. Every race keeps one weekend: that of the first year it runs (`moved`: another year had another
 *  one). `loose`: its circuits without any weekend. */
export function fromDocument(d: CalendarDocument): { plan: Plan; moved: boolean; loose: string[][] } {
  const slots: Slot[] = [], loose: string[][] = [], taken = new Set<number>()
  let moved = false
  for (const circuits of [...d.rotations.map(r => r.filter(Boolean)), ...d.permanent.filter(Boolean).map(id => [id])]) {
    if (!circuits.length) continue
    const at = [...d.seasons].sort((a, b) => a.year - b.year).flatMap(s => s.races.filter(r => circuits.includes(r.circuit)).map(r => r.weekend))
    const weekend = at.find(w => WEEKENDS.includes(w) && !taken.has(w))
    if (weekend == null) { loose.push(circuits); continue }
    moved ||= at.some(w => w !== weekend)
    taken.add(weekend); slots.push({ circuits, weekend })
  }
  return { plan: { title: d.title, philosophy: d.philosophy, races: d.permanent.length + d.rotations.length, slots: inOrder(slots) }, moved, loose }
}

/** A real season as a plan: every race that ran or is planned, on the weekend its date falls on. */
export function fromSeason(cal: SeasonCalendar, venues: Venues, rules: Rules): Plan {
  const slots: Slot[] = [], seen = new Set<string>()
  for (const w of [...cal.weekends].filter(w => w.status !== 'cancelled').sort((a, b) => a.date.localeCompare(b.date))) {
    const d = new Date(w.date + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + (7 - d.getUTCDay()) % 7)
    let weekend = Math.floor(((d.getTime() - Date.UTC(d.getUTCFullYear(), 2, 1)) / 86_400_000 + 3) / 7) + 1
    if (seen.has(w.circuit.id) || !venues.has(w.circuit.id) || slots.length >= rules.max_races) continue
    while (slots.some(s => s.weekend === weekend)) weekend++
    if (!WEEKENDS.includes(weekend)) continue
    seen.add(w.circuit.id); slots.push({ circuits: [w.circuit.id], weekend })
  }
  return { ...emptyPlan(Math.min(rules.max_races, Math.max(rules.min_races, slots.length))), slots }
}

// ---- distances: a season is the mean of the years until the turns repeat

const point = (v?: Venue): [number, number] | null => v?.latitude != null && v.longitude != null ? [v.longitude, v.latitude] : null
export const legKm = (a: string, b: string, venues: Venues) => { const p = point(venues.get(a)), q = point(venues.get(b)); return p && q ? distanceKm(p, q) : 0 }
const gcd = (a: number, b: number): number => b ? gcd(b, a % b) : a
export function meanLeg(a: string[], b: string[], venues: Venues) {
  const years = a.length / gcd(a.length, b.length) * b.length
  let t = 0
  for (let y = 0; y < years; y++) t += legKm(a[y % a.length], b[y % b.length], venues)
  return t / years
}
export const seasonKm = (slots: Slot[], venues: Venues) => inOrder(slots).reduce((t, s, k, all) => k ? t + meanLeg(all[k - 1].circuits, s.circuits, venues) : 0, 0)
export const raceKm = (races: Race[], venues: Venues) => races.reduce((t, r, k) => k ? t + legKm(races[k - 1].circuit, r.circuit, venues) : 0, 0)

// ---- the rules

/** Runs of consecutive race weekends, and the longest free run in July and August. */
export function shape(weeks: number[]) {
  const runs: number[][] = []
  for (const w of [...weeks].sort((a, b) => a - b)) { const last = runs.at(-1); if (last && w === last.at(-1)! + 1) last.push(w); else runs.push([w]) }
  const taken = new Set(weeks)
  let rest: number[] = [], cur: number[] = []
  for (const w of WEEKENDS) { if (inSummer(w) && !taken.has(w)) cur.push(w); else cur = []; if (cur.length > rest.length) rest = [...cur] }
  return { runs, rest }
}
export type Why = 'row' | 'triple' | 'summer' | 'cold'
export const WHY: Record<Why, string> = { row: 'a fourth race in a row', triple: 'a triple-header needs two free weekends after it', summer: 'the summer break needs four free weekends in July and August', cold: 'snow or frost there on this weekend' }
export function brokenBy(weeks: number[], rules: Rules): Why[] {
  const { runs, rest } = shape(weeks), out: Why[] = []
  if (runs.some(r => r.length > rules.max_in_a_row)) out.push('row')
  if (runs.some((r, i) => r.length >= rules.max_in_a_row && runs[i + 1] && runs[i + 1][0] - r.at(-1)! - 1 < rules.rest_after_triple)) out.push('triple')
  if (rest.length < rules.summer_break_weekends) out.push('summer')
  return out
}
const cold = (circuits: string[], w: number, venues: Venues) => circuits.some(id => weekendClimate(venues.get(id), w)?.status === 'blocked')

export type Fit = { weekend: number; taken: boolean; why: Why[]; add: number | null }
/** What some circuits on one more weekend would do, on each of the 42: the rule it breaks, or the kilometres it adds. A rule that
 *  was broken before counts against no weekend. */
export function fits(circuits: string[], slots: Slot[], venues: Venues, rules: Rules): Fit[] {
  const weeks = slots.map(s => s.weekend), was = brokenBy(weeks, rules), base = seasonKm(slots, venues)
  return WEEKENDS.map(weekend => {
    if (weeks.includes(weekend)) return { weekend, taken: true, why: [], add: null }
    const why: Why[] = brokenBy([...weeks, weekend], rules).filter(x => !was.includes(x))
    if (cold(circuits, weekend, venues)) why.push('cold')
    return { weekend, taken: false, why, add: why.length || !circuits.length ? null : seasonKm([...slots, { circuits, weekend }], venues) - base }
  })
}

/** The best place in each gap between two races, the shortest first; beside a race where the rules leave that. */
export function bestFits(all: Fit[], slots: Slot[]): (Fit & { before?: Slot; after?: Slot })[] {
  const row = inOrder(slots), out = new Map<number, Fit & { before?: Slot; after?: Slot }>()
  for (const f of all) {
    if (f.add == null) continue
    const k = row.filter(s => s.weekend < f.weekend).length, before = row[k - 1], after = row[k], old = out.get(k)
    const near = (x: number) => Math.min(before ? x - before.weekend : 99, after ? after.weekend - x : 99)
    if (!old || near(f.weekend) < near(old.weekend)) out.set(k, { ...f, before, after })
  }
  return [...out.values()].sort((a, b) => a.add! - b.add!)
}

/** Weekends a circuit could share, the shortest first: room on it, no frost there then, and what sharing changes in kilometres. */
export function shares(id: string, slots: Slot[], races: number, venues: Venues, rules: Rules): { slot: Slot; add: number }[] {
  const base = seasonKm(slots, venues), full = sharedCount(slots) >= maxShared(races, rules)
  return slots.filter(s => s.circuits.length < rules.max_rotation && !(full && s.circuits.length === 1) && !cold([id], s.weekend, venues))
    .map(slot => ({ slot, add: seasonKm(slots.map(s => s === slot ? { ...s, circuits: [...s.circuits, id] } : s), venues) - base })).sort((a, b) => a.add - b.add)
}

/** Everything a plan breaks on its own weekends. */
export const planBroken = (slots: Slot[], venues: Venues, rules: Rules): Why[] =>
  [...brokenBy(slots.map(s => s.weekend), rules), ...(slots.some(s => cold(s.circuits, s.weekend, venues)) ? ['cold' as const] : [])]

// ---- filling

/** Races for each part of the world, in the shares of a real season. */
export function regionShares(total: number, cal: SeasonCalendar | null): Record<Zone, number> {
  const real = ZONES.map(z => cal ? cal.weekends.filter(w => w.status !== 'cancelled' && zone(w.circuit.country) === z).length : 1), all = real.reduce((a, b) => a + b, 0) || 1
  const exact = real.map(x => x / all * total), out = exact.map(Math.floor)
  const left = exact.map((x, k) => [x - out[k], k]).sort((a, b) => b[0] - a[0])
  for (let k = 0; out.reduce((a, b) => a + b, 0) < total; k++) out[left[k % left.length][1]]++
  return Object.fromEntries(ZONES.map((z, k) => [z, out[k]])) as Record<Zone, number>
}
/** The circuits that raced last, for each part of the world; what one part cannot give is taken from all the others. */
export function circuitsFor(want: Record<Zone, number>, venues: Venues, used: Set<string>): string[] {
  const free = [...venues.values()].filter(v => !used.has(v.id) && !v.unavailable && v.latitude != null).sort((a, b) => b.last_season - a.last_season || b.races - a.races || a.id.localeCompare(b.id))
  const total = ZONES.reduce((t, z) => t + want[z], 0), out = ZONES.flatMap(z => free.filter(v => zone(v.country) === z).slice(0, want[z]).map(v => v.id))
  return [...out, ...free.filter(v => !out.includes(v.id)).map(v => v.id)].slice(0, total)
}
