import { arm } from '../motion/engine'
import { useEffect, useState } from 'react'
import { ApiError, getJson } from '../api/client'
import type { SeasonEvent } from '../api/types/season'
import type { ResultRow } from '../api/types/event-results'
import type { ComingRace, GroupStanding, SeasonProgression, TitleRace } from '../api/types/season-progression'
import type { Standing } from '../api/types/season-standings'

export interface Round {
  event: SeasonEvent
  drivers: Standing[]
  constructors: Standing[]
  sprintResults: ResultRow[]
  results: ResultRow[]
  /** engine manufacturers after the round, with each team's share */
  engines: GroupStanding[]
  /** what was still open after the round; null before 1991, when not every race counted */
  titleDrivers: TitleRace | null
  titleConstructors: TitleRace | null
}
export type { ComingRace }

export type SeasonState = {
  year: number
  status: 'loading' | 'ready' | 'empty' | 'error'
  rounds: Round[]
  /** the season's races after the latest published one */
  coming: ComingRace[]
  error?: string
}

/** The season round by round up to its latest published event, in one request. */
export function useChampionshipSeason(year: number, attempt: number) {
  const [state, setState] = useState<SeasonState>({ year, status: 'loading', rounds: [], coming: [] })
  useEffect(() => {
    const controller = new AbortController()
    const signal = controller.signal
    setState({ year, status: 'loading', rounds: [], coming: [] })
    getJson<SeasonProgression>('/api/v1/seasons/' + year + '/progression', signal).then(p => {
      if (signal.aborted) return
      const rounds: Round[] = p.rounds.map(r => ({ event: r.event, drivers: r.drivers, constructors: r.constructors,
        results: r.results, sprintResults: r.sprint_results, engines: r.engines, titleDrivers: r.title_drivers, titleConstructors: r.title_constructors }))
      arm()
      setState({ year, status: rounds.length ? 'ready' : 'empty', rounds, coming: p.to_come })
    }, error => {
      if (signal.aborted) return
      setState({ year, status: error instanceof ApiError && error.status === 404 ? 'empty' : 'error',
        rounds: [], coming: [], error: 'Could not load the championship.' })
    })
    return () => controller.abort()
  }, [year, attempt])
  // the first render of another year still holds the year before
  return state.year === year ? state : { year, status: 'loading', rounds: [], coming: [] } satisfies SeasonState
}

/** A round's label: its circuit's three-letter code (SIL, MON, LVG); the full name shows on hover and in the round picker. */
export function raceCode(event: { circuit_code?: string; name: string }): string {
  return event.circuit_code || event.name.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase()
}
