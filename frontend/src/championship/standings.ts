import type { CSSProperties } from 'react'
import type { Counts } from '../api/types/season-stats'
import type { ResultRow } from '../api/types/event-results'
import { teamColourByName, teammateColours } from '../theme/teamColours'
import type { Round } from './season'

export const divisions = ['Drivers', 'Constructors', 'Engines', 'Nations', 'Teammates'] as const
export type Division = typeof divisions[number]
export interface Entry {
  id: string
  name: string
  label: string
  team?: string
  country?: string
  number?: string
  position: number | null
  positionText: string
  points: number
  wins: number | null
  stats?: Counts
  contributions?: { id: string; name: string; points: number }[]
  finishes: (string | null)[]
  average: number | null
  series: ({ points: number; position: number | null; gap: number } | null)[]
}
const numberFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })
export const fmt = (n: number) => numberFormat.format(n)

// Optional published fields for the two mockup panels outside the current read API.
export interface RoundExtras {
  engines?: { id: string; name: string; points: number; teams: { name: string; points: number }[] }[]
  titleProbability?: Partial<Record<'Drivers' | 'Constructors', { label: string; team: string; percent: number }[]>>
}

export function engineStandings(rounds: Round[], extras?: Readonly<Record<string, RoundExtras>>): Entry[] {
  const history = rounds.map(r => [...(extras?.[r.event.event_key]?.engines ?? [])].sort((a,b) => b.points-a.points))
  const current = history.at(-1) ?? []
  return current.map(engine => {
    const position = current.findIndex(e => e.points === engine.points) + 1
    return { id: engine.id, name: engine.name, label: engine.name, points: engine.points,
      position, positionText: String(position), wins: null, average: null, finishes: [],
      series: history.map(rows => {
        const row = rows.find(e=>e.id === engine.id)
        return row ? { points: row.points, position: rows.findIndex(e=>e.points === row.points)+1, gap: row.points-rows[0].points } : null
      }),
    }
  })
}

export function colour(team: string | undefined, year: number, teammate?: 0 | 1): CSSProperties {
  // Historical results retain the RB name after the entrant was renamed.
  const name = team === 'RB F1 Team' && year >= 2025 ? 'Racing Bulls' : team
  const tint = (mode: 'light' | 'dark') => teammate !== undefined ? teammateColours(year, mode)[teammate] :
    name ? teamColourByName(name, year, mode) : 'var(--status-swept)'
  return { '--team-dark': tint('dark'), '--team-light': tint('light') } as CSSProperties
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
      const nations = new Map<string, { id: string; name: string; points: number; wins: number }>()
      for (const driver of round.drivers) {
        const nation = profiles.get(driver.id)?.driver.nationality
        if (!nation) continue
        const entry = nations.get(nation) ?? { id: nation, name: nation, points: 0, wins: 0 }
        entry.points += driver.points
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
      division === 'Constructors' && result.constructor.id === r.id))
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
      id: r.id, name: r.name, label: driver?.driver.code || r.name,
      team: driver?.constructor.name ?? (division === 'Constructors' ? r.name : undefined),
      country: driver?.driver.nationality ?? undefined, number: driver?.driver.number ?? undefined,
      position: r.position, positionText: r.position_text, points: r.points, wins: r.wins,
      contributions: division === 'Constructors' ? [...contributions.values()].sort((a,b) => b.points-a.points) : undefined,
      finishes: results.slice(-5).map(([best]) => best ? finished(best) : null),
      average: classified.length ? classified.reduce((a, b) => a + b, 0) / classified.length : null,
      series: histories.map(rows => {
        const standing = rows.find(row => row.id === r.id)
        return standing ? { points: standing.points, position: standing.position, gap: standing.points - rows[0].points } : null
      }),
    }
  })
}
