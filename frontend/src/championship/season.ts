import { useEffect, useState } from 'react'
import { api, ApiError, getJson } from '../api/client'
import type { SeasonEvent } from '../api/types/season'
import type { EventResults, ResultRow } from '../api/types/event-results'
import type { Standing } from '../api/types/season-standings'

export interface Round {
  event: SeasonEvent
  drivers: Standing[]
  constructors: Standing[]
  sprintResults: ResultRow[]
  results: ResultRow[]
}

type SeasonState = {
  status: 'loading' | 'ready' | 'empty' | 'error'
  rounds: Round[]
  historyLoading: boolean
  error?: string
}

async function published<T>(request: Promise<T>, fallback: T): Promise<T> {
  try { return await request }
  catch (error) {
    if (error instanceof ApiError && error.status === 404) return fallback
    throw error
  }
}

async function readRound(event: SeasonEvent, signal: AbortSignal, knownDrivers?: Standing[]): Promise<Round> {
  const standings = (group: 'drivers' | 'constructors') =>
    published(api.standings(event.season, group, event.event_key, signal).then(r => r.standings), [])
  const [drivers, constructors, results, sprintResults] = await Promise.all([
    knownDrivers ?? standings('drivers'), standings('constructors'),
    published(api.results(event.event_key, signal).then(r => r.results), []),
    event.has_sprint ? published(getJson<EventResults>(
      '/api/v1/events/' + encodeURIComponent(event.event_key) + '/results?session=sprint', signal,
    ).then(r => r.results), []) : [],
  ])
  return { event, drivers, constructors, results, sprintResults }
}

/** Show the latest published standings first, then fill in the season history two rounds at a time. */
export function useChampionshipSeason(year: number, attempt: number) {
  const [state, setState] = useState<SeasonState>({ status: 'loading', rounds: [], historyLoading: false })
  useEffect(() => {
    const controller = new AbortController()
    const signal = controller.signal
    setState({ status: 'loading', rounds: [], historyLoading: false })
    async function load() {
      const [season, latest] = await Promise.all([api.season(year, signal), api.standings(year, 'drivers', undefined, signal)])
      const events = season.events.filter(e => e.round <= latest.as_of.round).sort((a, b) => a.round - b.round)
      const last = events.pop()
      if (!last) {
        if (!signal.aborted) setState({ status: 'empty', rounds: [], historyLoading: false })
        return
      }
      const current = await readRound(last, signal, last.event_key === latest.as_of.event_key ? latest.standings : undefined)
      if (signal.aborted) return
      setState({ status: 'ready', rounds: [current], historyLoading: !!events.length })
      const earlier: Round[] = []
      for (let i = 0; i < events.length; i += 2) {
        earlier.push(...await Promise.all(events.slice(i, i + 2).map(e => readRound(e, signal))))
        if (signal.aborted) return
      }
      setState({ status: 'ready', rounds: [...earlier, current], historyLoading: false })
    }
    load().catch(error => {
      if (signal.aborted) return
      setState(previous => {
        if (previous.rounds.length) return { ...previous, historyLoading: false, error: 'Season history could not be loaded.' }
        return { status: error instanceof ApiError && error.status === 404 ? 'empty' : 'error',
          rounds: [], historyLoading: false, error: 'Could not load the championship.' }
      })
    })
    return () => controller.abort()
  }, [year, attempt])
  return state
}
