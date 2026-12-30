import type { CSSProperties } from 'react'
import type { Counts } from '../api/types/season-stats'
import type { ResultRow } from '../api/types/event-results'
import { engineColour, teamColourByName, teamDisplayName } from '../theme/teamColours'
import { teamCode } from '../theme/teamCodes'
import type { Round } from './season'

export const divisions = ['Drivers', 'Constructors', 'Engines', 'Nations', 'Teammates'] as const
export type Division = typeof divisions[number]
export interface Entry {
  id: string
  name: string
  label: string
  /** The name on its own in a narrow place: a driver's family name. */
  short: string
  /** The team as the results source names it (matches the colour palette). */
  team?: string
  /** The team's display name (drivers). */
  teamName?: string
  country?: string
  number?: string
  position: number | null
  positionText: string
  points: number
  wins: number | null
  stats?: Counts
  contributions?: { id: string; name: string; points: number }[]
  /** the place in every race so far (the best car of a team, a nation or an engine maker); null: did not race */
  finishes: (string | null)[]
  average: number | null
  /** after each round; `gross` counts every result, also those a season's dropped-scores rule leaves out (not known for engines) */
  series: ({ points: number; gross?: number; position: number | null; gap: number } | null)[]
}
const numberFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })
export const fmt = (n: number) => numberFormat.format(n)

/** A chance of the title; `step`: the driver's shade of the team's colour. */
export type Odds = { id: string; label: string; team: string; percent: number; seasons: number; step: number; /** as it is read: "46", "99.8", "<0.1" */ text: string }
/** Whether nobody else can reach the leader on points any more. */
export const titleDecided = (side: { can_win: boolean }[]) => side.filter(d => d.can_win).length === 1
/** Above this chance one driver is far ahead: bars would show little but one colour. */
export const FAR_AHEAD = .95
/** A title chance in percent, without the sign: "46", with one decimal near nought and near a hundred; never 100 before the title is decided. */
export const titlePercent = (p: number, can: boolean, decided: boolean, fine = p < .01 || p > FAR_AHEAD) => decided ? String(Math.round(p * 100)) : !can && p === 0 ? '0' : p < (fine ? .0005 : .005) ? fine ? '<0.1' : '<1'
  : p >= (fine ? .9995 : .995) ? fine ? '>99.9' : '>99' : (p * 100).toFixed(fine ? 1 : 0)
/** The season the site's own title forecasts begin with. */
export const FIRST_FORECASTS = 2026

/** Engine manufacturers' standings; each engine takes the colour of its best-scoring team (Honda in 2026: Aston Martin). */
export function engineStandings(rounds: Round[]): Entry[] {
  const history = rounds.map(r => [...r.engines].sort((a,b) => b.points-a.points))
  const current = history.at(-1) ?? []
  return current.map(engine => {
    const position = current.findIndex(e => e.points === engine.points) + 1
    const members = [...engine.members].sort((a,b) => b.points-a.points)
    return { id: engine.id, name: engine.name, short: engine.name, label: teamCode(engine.name), team: members[0]?.name, points: engine.points,
      position, positionText: String(position), wins: engine.wins, average: null,
      finishes: rounds.map(r => { const best = r.results.find(row => r.engines.find(e => e.id === engine.id)?.members.some(m => m.id === row.constructor.id)); return best ? finished(best) : null }),
      contributions: members.map(m => ({ id: m.id, name: teamDisplayName(m.name, rounds.at(-1)!.event.season), points: m.points })),
      series: history.map(rows => {
        const row = rows.find(e=>e.id === engine.id)
        return row ? { points: row.points, position: rows.findIndex(e=>e.points === row.points)+1, gap: row.points-rows[0].points } : null
      }),
    }
  })
}

/** A team's colour as CSS variables for both modes; `step` is the driver's place among the team's drivers (0 = the team
 *  colour, then lighter shades). */
export function colour(team: string | undefined, year: number, step = 0): CSSProperties {
  const tint = (mode: 'light' | 'dark') => team ? teamColourByName(team, year, mode, step) : 'var(--status-swept)'
  return { '--team-dark': tint('dark'), '--team-light': tint('light') } as CSSProperties
}
/** The same for an engine maker. */
export const engineTint = (name: string) => ({ '--team-dark': engineColour(name, 'dark'), '--team-light': engineColour(name, 'light') }) as CSSProperties

/** Whom a row is about, for the marks of My garage (garage/Marks). */
export const about = (division: Division, id: string) => division === 'Drivers' || division === 'Teammates' ? { 'data-driver': id } : division === 'Constructors' ? { 'data-team': id } : {}

/** Each entry's place among the entries of its team (in standings order), for its shade of the team colour. */
export function teammateSteps(entries: Entry[]): Map<string, number> {
  const seen = new Map<string, number>()
  const steps = new Map<string, number>()
  for (const e of entries) {
    if (!e.team) continue
    const n = seen.get(e.team) ?? 0
    steps.set(e.id, n)
    seen.set(e.team, n + 1)
  }
  return steps
}

function finished(row: ResultRow) {
  return row.position_text || (row.position === null ? '–' : String(row.position))
}

export function makeStandings(rounds: Round[], division: Division, constructorId?: string): Entry[] {
  if (!rounds.length || division === 'Engines') return []
  const profiles = new Map<string, ResultRow>()
  const histories = rounds.map(round => {
    for (const r of round.results) profiles.set(r.driver.id, r)
    if (division === 'Nations') {
      const nations = new Map<string, { id: string; name: string; points: number; gross_points: number; wins: number }>()
      for (const driver of round.drivers) {
        const nation = profiles.get(driver.id)?.driver.nationality
        if (!nation) continue
        const entry = nations.get(nation) ?? { id: nation, name: nation, points: 0, gross_points: 0, wins: 0 }
        entry.points += driver.points
        entry.gross_points += driver.gross_points
        entry.wins += driver.wins
        nations.set(nation, entry)
      }
      const ordered = [...nations.values()].sort((a, b) => b.points - a.points)
      return ordered.map(r => {
        const position = ordered.findIndex(n => n.points === r.points) + 1
        return { ...r, position, position_text: String(position) }
      })
    }
    if (division === 'Teammates') return round.drivers.filter(r => profiles.get(r.id)?.constructor.id === constructorId)
    return division === 'Constructors' ? round.constructors : round.drivers
  })
  const driverView = division === 'Drivers' || division === 'Teammates'
  return histories[histories.length - 1].map(r => {
    const driver = driverView ? profiles.get(r.id) : undefined
    const results = rounds.map(round => round.results.filter(result => driverView ? result.driver.id === r.id :
      division === 'Constructors' ? result.constructor.id === r.id : result.driver.nationality === r.id))
    const contributions = new Map<string, { id: string; name: string; points: number }>()
    if (division === 'Constructors') {
      for (const round of rounds) {
        for (const row of [...round.results, ...round.sprintResults]) {
          if (row.constructor.id !== r.id || row.points == null || row.points <= 0) continue
          const driver = row.driver
          const member = contributions.get(driver.id) ?? {
            id: driver.id, name: driver.given_name + ' ' + driver.family_name, points: 0,
          }
          member.points += row.points
          contributions.set(driver.id, member)
        }
      }
    }
    const classified = results.flat().flatMap(row => row.position !== null && /^\d+$/.test(finished(row)) ? [row.position] : [])
    return {
      id: r.id, name: division === 'Constructors' ? teamDisplayName(r.name, rounds.at(-1)!.event.season) : r.name,
      short: driver?.driver.family_name ?? (division === 'Constructors' ? teamDisplayName(r.name, rounds.at(-1)!.event.season) : r.name),
      // chart label: the driver's code, the team's code
      label: driver?.driver.code || (division === 'Constructors' ? teamCode(teamDisplayName(r.name, rounds.at(-1)!.event.season)) : r.name),
      team: driver?.constructor.name ?? (division === 'Constructors' ? r.name : undefined),
      teamName: driver ? teamDisplayName(driver.constructor.name, rounds.at(-1)!.event.season)
        : division === 'Constructors' ? teamDisplayName(r.name, rounds.at(-1)!.event.season) : undefined,
      country: driver?.driver.nationality ?? undefined, number: driver?.driver.number ?? undefined,
      position: r.position, positionText: r.position_text, points: r.points, wins: r.wins,
      contributions: division === 'Constructors' ? [...contributions.values()].sort((a,b) => b.points-a.points) : undefined,
      finishes: results.map(([best]) => best ? finished(best) : null),
      average: classified.length ? classified.reduce((a, b) => a + b, 0) / classified.length : null,
      series: histories.map(rows => {
        const standing = rows.find(row => row.id === r.id)
        return standing ? { points: standing.points, gross: standing.gross_points, position: standing.position, gap: standing.points - rows[0].points } : null
      }),
    }
  })
}
