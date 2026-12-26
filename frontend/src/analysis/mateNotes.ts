import type { PairGap, PairRace, TeammatePair } from '../api/types/season-teammates'
import type { RaceSummary } from '../api/types/season-races'
import { teamDisplayName } from '../theme/teamColours'
import type { Note } from '../ui/Method'
import { value, type Unit } from './TeammatesViews'

/* The sessions two teammates are compared in, and why one has no gap. */

type Session = 'qualifying' | 'sprint_qualifying' | 'sprint' | 'race'
const SESSIONS: { id: Session; label: string }[] = [
  { id: 'qualifying', label: 'Qualifying' },
  { id: 'sprint_qualifying', label: 'Sprint qualifying' },
  { id: 'sprint', label: 'Sprint' },
  { id: 'race', label: 'Race' },
]
/** The sessions a table shows: the sprint pair only when some pair has a sprint gap. */
export const sessionsFor = (gaps: PairGap[]) => {
  const sprint = gaps.some(g => g.session === 'sprint' || g.session === 'sprint_qualifying')
  return SESSIONS.filter(s => sprint || (s.id !== 'sprint' && s.id !== 'sprint_qualifying'))
}

/** Why a session of a pair has no gap. */
export const reason = (r: PairRace, s: Session) => r.gap_reasons[s] ?? (s === 'sprint' ? 'Not measured: a sprint is short. Both drivers need 5 clean laps, and few stops leave car and tyre hard to tell apart.'
  : s === 'sprint_qualifying' ? 'No comparable sprint qualifying times for both drivers.' : 'Not measured.')

type Missing = { session: string; who: string; why: string }
const WET = 'A wet or mixed session: hidden by Dry only.'

/** The dashes of the one-race table: which pair, which session, why. */
export function raceMissing(year: number, pairs: TeammatePair[], round: number, unit: Unit, keep: (g: PairGap) => boolean): Note[] {
  const here = pairs.flatMap(p => { const r = p.races.find(x => x.round === round); return r ? [{ p, r }] : [] })
  const sessions = sessionsFor(here.flatMap(({ r }) => r.gaps))
  return missingNotes(here.flatMap(({ p, r }) => sessions.flatMap((s): Missing[] => {
    const g = r.gaps.find(x => x.session === s.id), who = teamDisplayName(p.constructor.name, year)
    return g && keep(g) && value(g, unit) != null ? [] : [{ session: s.label, who, why: g ? WET : reason(r, s.id) }]
  })))
}

/** The races of a pair that a session has no gap for. */
export function pairMissing(p: TeammatePair, races: RaceSummary[], unit: Unit, keep: (g: PairGap) => boolean): Note[] {
  const sessions = sessionsFor(p.races.flatMap(r => r.gaps))
  return missingNotes(p.races.flatMap(r => sessions.flatMap((s): Missing[] => {
    const g = r.gaps.find(x => x.session === s.id), hasSprint = races.find(x => x.event.round === r.round)?.event.has_sprint
    if ((s.id === 'sprint' || s.id === 'sprint_qualifying') && !hasSprint) return []
    return g && keep(g) && value(g, unit) != null ? [] : [{ session: s.label, who: 'R' + r.round, why: g ? WET : reason(r, s.id) }]
  })))
}

/** One note per kind of reason and session: the drivers a reason names are listed in it, not repeated as a note each. */
function missingNotes(items: Missing[]): Note[] {
  const by = new Map<string, { title: string; rest: string; who: string[] }>()
  for (const { session, who, why } of items) {
    const m = why.match(/^(.+) (had fewer than 5 green-flag laps|drove in traffic for most of the race|set no valid qualifying time)(?: \((.+)\))?$/)
    const unmeasured = why.match(/^Not measured: (.)(.*)$/)
    const title = `${session}: ${m ? m[2].replace(/^had /, '').replace(/^set /, '') : unmeasured ? 'not measured' : why.charAt(0).toLowerCase() + why.slice(1).replace(/\.$/, '')}`
    const e = by.get(title) ?? { title, rest: m?.[3] ? `${m[3].charAt(0).toUpperCase()}${m[3].slice(1)}.` : unmeasured ? unmeasured[1].toUpperCase() + unmeasured[2] : '', who: [] }
    e.who.push(m ? `${m[1]} (${who})` : who)
    by.set(title, e)
  }
  return [...by.values()].map(e => [e.title, `${e.who.join(', ')}.${e.rest ? ' ' + e.rest : ''}`] as const)
}
