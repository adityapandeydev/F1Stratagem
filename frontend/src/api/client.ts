// The API client: one typed function per route of contracts/api/v1. Types are generated (bun run gen:api).
import type { AnalysisCardVersions } from './types/analysis-card-versions'
import type { AnalysisCatalog } from './types/analysis-catalog'
import type { AnalysisPaceEvent } from './types/analysis-pace-event'
import type { AnalysisPaceSeason } from './types/analysis-pace-season'
import type { AnalysisPaceSeasonEvents } from './types/analysis-pace-season-events'
import type { AnalysisSkillsDriver } from './types/analysis-skills-driver'
import type { AnalysisSkillsEvent } from './types/analysis-skills-event'
import type { EventLapSessions } from './types/event-lap-sessions'
import type { EventLaps } from './types/event-laps'
import type { Constructor } from './types/constructor'
import type { Driver } from './types/driver'
import type { Event } from './types/event'
import type { EventQualifying } from './types/event-qualifying'
import type { EventResults } from './types/event-results'
import type { Season } from './types/season'
import type { SeasonStandings } from './types/season-standings'
import type { SeasonStats } from './types/season-stats'
import type { Seasons } from './types/seasons'
import type { EventFastestLaps } from './types/event-fastest-laps'
import type { EventPitStops } from './types/event-pit-stops'
import type { EventTyreWear } from './types/event-tyre-wear'
import type { EventUndercuts } from './types/event-undercuts'
import type { EventTraffic } from './types/event-traffic'
import type { EventCorners } from './types/event-corners'
import type { SeasonCorners } from './types/season-corners'
import type { EventQualiRuns } from './types/event-quali-runs'
import type { EventLapTraces } from './types/event-lap-traces'
import type { EventTopSpeeds } from './types/event-top-speeds'
import type { SeasonTopSpeeds } from './types/season-top-speeds'
import type { EventEnvelope } from './types/event-envelope'
import type { SeasonEnvelope } from './types/season-envelope'
import type { SeasonEnvelopeRounds } from './types/season-envelope-rounds'
import type { EventCorneringStyle } from './types/event-cornering-style'
import type { SeasonCorneringStyle } from './types/season-cornering-style'
import type { SeasonCarUpdates } from './types/season-car-updates'
import type { EventCarUpdates } from './types/event-car-updates'
import type { EventRaceEvents } from './types/event-race-events'
import type { SeasonRaceEvents } from './types/season-race-events'
import type { SeasonSaturdaySunday } from './types/season-saturday-sunday'
import type { SeasonTraffic } from './types/season-traffic'
import type { SeasonUndercuts } from './types/season-undercuts'
import type { SeasonTyreWear } from './types/season-tyre-wear'
import type { SeasonPitStops } from './types/season-pit-stops'
import type { DriverSwapSeason } from './types/driver-swap-season'
import type { DriverSwap } from './types/driver-swap'
import type { DriverSwapMatrix } from './types/driver-swap-matrix'
import type { DriverSwapPeople } from './types/driver-swap-people'
import type { TeammateGraph } from './types/teammate-graph'
import type { Champions } from './types/champions'
import type { Career } from './types/career'
import type { TypicalCareer } from './types/typical-career'
import type { TeammatePairs } from './types/teammate-pairs'
import type { ClosestGrids } from './types/closest-grids'
import type { FastestDrivers } from './types/fastest-drivers'
import type { Rookies } from './types/rookies'
import type { ChampionDriver } from './types/champion-driver'
import type { DriverCompare } from './types/driver-compare'

/** The sessions the lap table holds (2018 on). */
export type LapSession = 'race' | 'sprint' | 'qualifying' | 'sprint_qualifying'

/** An error answered by the API ({"error": {"code", "message"}}), or a network failure (status 0). */
export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message) }
}

export async function getJson<T>(path: string, signal?: AbortSignal, headers?: Record<string, string>): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, { signal, headers: { Accept: 'application/json', ...headers }, credentials: 'same-origin' })
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e
    throw new ApiError(0, 'network', 'Could not reach the server.')
  }
  const body = await res.json().catch(() => null)
  if (!res.ok) {
    const err = body?.error
    throw new ApiError(res.status, err?.code ?? 'http_' + res.status, err?.message ?? res.statusText)
  }
  return body as T
}

const q = (params: Record<string, string | undefined>) => {
  const s = new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => !!e[1])).toString()
  return s ? '?' + s : ''
}

export type Championship = 'drivers' | 'constructors'

export const api = {
  seasons: (signal?: AbortSignal) => getJson<Seasons>('/api/v1/seasons', signal),
  season: (season: number, signal?: AbortSignal) => getJson<Season>(`/api/v1/seasons/${season}`, signal),
  standings: (season: number, championship: Championship, asOf?: string, signal?: AbortSignal) =>
    getJson<SeasonStandings>(`/api/v1/seasons/${season}/standings${q({ championship, as_of: asOf })}`, signal),
  stats: (season: number, entity: 'driver' | 'constructor', asOf?: string, signal?: AbortSignal) =>
    getJson<SeasonStats>(`/api/v1/seasons/${season}/stats${q({ entity, as_of: asOf })}`, signal),
  event: (event: string, signal?: AbortSignal) => getJson<Event>(`/api/v1/events/${event}`, signal),
  results: (event: string, signal?: AbortSignal) => getJson<EventResults>(`/api/v1/events/${event}/results`, signal),
  qualifying: (event: string, signal?: AbortSignal) => getJson<EventQualifying>(`/api/v1/events/${event}/qualifying`, signal),
  driver: (id: string, asOf?: string, signal?: AbortSignal) => getJson<Driver>(`/api/v1/drivers/${id}${q({ as_of: asOf })}`, signal),
  constructor: (id: string, asOf?: string, signal?: AbortSignal) => getJson<Constructor>(`/api/v1/constructors/${id}${q({ as_of: asOf })}`, signal),

  // analysis: the catalog lists every measure, its family and the routes it has (measure = the catalog key)
  catalog: (signal?: AbortSignal) => getJson<AnalysisCatalog>('/api/v1/analysis', signal),
  paceEvent: (measure: string, event: string, version?: number, signal?: AbortSignal) =>
    getJson<AnalysisPaceEvent>(`/api/v1/analysis/${measure}/events/${event}${q({ version: version?.toString() })}`, signal),
  cardVersions: (measure: string, event: string, signal?: AbortSignal) =>
    getJson<AnalysisCardVersions>(`/api/v1/analysis/${measure}/events/${event}/versions`, signal),
  paceSeason: (measure: string, season: number, asOf?: string, signal?: AbortSignal) =>
    getJson<AnalysisPaceSeason>(`/api/v1/analysis/${measure}/seasons/${season}${q({ as_of: asOf })}`, signal),
  paceSeasonEvents: (measure: string, season: number, signal?: AbortSignal) =>
    getJson<AnalysisPaceSeasonEvents>(`/api/v1/analysis/${measure}/seasons/${season}/events`, signal),
  skillsEvent: (measure: string, event: string, signal?: AbortSignal) =>
    getJson<AnalysisSkillsEvent>(`/api/v1/analysis/${measure}/events/${event}`, signal),
  skillsDriver: (measure: string, driver: string, season?: number, signal?: AbortSignal) =>
    getJson<AnalysisSkillsDriver>(`/api/v1/analysis/${measure}/drivers/${driver}${q({ season: season?.toString() })}`, signal),

  // laps (2018 on): the sessions with laps, then one session column by column
  lapSessions: (event: string, signal?: AbortSignal) => getJson<EventLapSessions>(`/api/v1/events/${event}/laps`, signal),
  laps: (event: string, session: LapSession, drivers: string[] = [], signal?: AbortSignal) =>
    getJson<EventLaps>(`/api/v1/events/${event}/laps${q({ session, drivers: drivers.join(',') || undefined })}`, signal),
  saturdaySunday: (season: number, asOf?: string, signal?: AbortSignal) =>
    getJson<SeasonSaturdaySunday>(`/api/v1/seasons/${season}/saturday-sunday${q({ as_of: asOf })}`, signal),
  corners: (event: string, session: 'qualifying' | 'sprint_qualifying', signal?: AbortSignal) =>
    getJson<EventCorners>(`/api/v1/events/${event}/corners${q({ session })}`, signal),
  seasonCorners: (season: number, signal?: AbortSignal) => getJson<SeasonCorners>(`/api/v1/seasons/${season}/corners`, signal),
  lapTraces: (event: string, session: 'qualifying' | 'sprint_qualifying', drivers: string[], signal?: AbortSignal) =>
    getJson<EventLapTraces>(`/api/v1/events/${event}/lap-traces${q({ session, drivers: drivers.join(',') || undefined })}`, signal),
  qualiRuns: (event: string, session: 'qualifying' | 'sprint_qualifying', driver: string, signal?: AbortSignal) =>
    getJson<EventQualiRuns>(`/api/v1/events/${event}/quali-runs${q({ session, driver: driver || undefined })}`, signal),
  topSpeeds: (event: string, session: LapSession, signal?: AbortSignal) =>
    getJson<EventTopSpeeds>(`/api/v1/events/${event}/top-speeds${q({ session })}`, signal),
  seasonTopSpeeds: (season: number, signal?: AbortSignal) => getJson<SeasonTopSpeeds>(`/api/v1/seasons/${season}/top-speeds`, signal),
  envelope: (event: string, session: 'qualifying' | 'sprint_qualifying', signal?: AbortSignal) =>
    getJson<EventEnvelope>(`/api/v1/events/${event}/envelope${q({ session })}`, signal),
  seasonEnvelope: (season: number, signal?: AbortSignal) => getJson<SeasonEnvelope>(`/api/v1/seasons/${season}/envelope`, signal),
  seasonEnvelopeRounds: (season: number, signal?: AbortSignal) => getJson<SeasonEnvelopeRounds>(`/api/v1/seasons/${season}/envelope/rounds`, signal),
  seasonCarUpdates: (season: number, signal?: AbortSignal) => getJson<SeasonCarUpdates>(`/api/v1/seasons/${season}/car-updates`, signal),
  eventCarUpdates: (event: string, signal?: AbortSignal) => getJson<EventCarUpdates>(`/api/v1/events/${event}/car-updates`, signal),
  corneringStyle: (event: string, session: 'qualifying' | 'sprint_qualifying', signal?: AbortSignal) =>
    getJson<EventCorneringStyle>(`/api/v1/events/${event}/cornering-style${q({ session })}`, signal),
  seasonCorneringStyle: (season: number, signal?: AbortSignal) => getJson<SeasonCorneringStyle>(`/api/v1/seasons/${season}/cornering-style`, signal),
  raceEvents: (event: string, session: 'race' | 'sprint', signal?: AbortSignal) =>
    getJson<EventRaceEvents>(`/api/v1/events/${event}/race-events${q({ session })}`, signal),
  seasonRaceEvents: (season: number, signal?: AbortSignal) => getJson<SeasonRaceEvents>(`/api/v1/seasons/${season}/race-events`, signal),
  traffic: (event: string, session: 'race' | 'sprint', signal?: AbortSignal) =>
    getJson<EventTraffic>(`/api/v1/events/${event}/traffic${q({ session })}`, signal),
  seasonTraffic: (season: number, signal?: AbortSignal) => getJson<SeasonTraffic>(`/api/v1/seasons/${season}/traffic`, signal),
  undercuts: (event: string, session: 'race' | 'sprint', signal?: AbortSignal) =>
    getJson<EventUndercuts>(`/api/v1/events/${event}/undercuts${q({ session })}`, signal),
  seasonUndercuts: (season: number, signal?: AbortSignal) => getJson<SeasonUndercuts>(`/api/v1/seasons/${season}/undercuts`, signal),
  tyreWear: (event: string, session: 'race' | 'sprint', signal?: AbortSignal) =>
    getJson<EventTyreWear>(`/api/v1/events/${event}/tyre-wear${q({ session })}`, signal),
  seasonTyreWear: (season: number, signal?: AbortSignal) => getJson<SeasonTyreWear>(`/api/v1/seasons/${season}/tyre-wear`, signal),
  pitStops: (event: string, session: 'race' | 'sprint', signal?: AbortSignal) =>
    getJson<EventPitStops>(`/api/v1/events/${event}/pit-stops${q({ session })}`, signal),
  seasonPitStops: (season: number, signal?: AbortSignal) => getJson<SeasonPitStops>(`/api/v1/seasons/${season}/pit-stops`, signal),
  fastestLaps: (event: string, session: LapSession, signal?: AbortSignal) =>
    getJson<EventFastestLaps>(`/api/v1/events/${event}/fastest-laps${q({ session })}`, signal),

  // driver swap and driver comparison (any driver-season in any car-season; `race` = one race of the car's season)
  swapSeason: (season: number, signal?: AbortSignal) => getJson<DriverSwapSeason>(`/api/v1/driver-swap/seasons/${season}`, signal),
  swap: (p: { season: number; car: string; driver: string; from: number; replacing?: string; race?: number }, signal?: AbortSignal) =>
    getJson<DriverSwap>(`/api/v1/driver-swap${q({ season: String(p.season), car: p.car, driver: p.driver, from: String(p.from),
      replacing: p.replacing, race: p.race?.toString() })}`, signal),
  // `driver` from season `from`: a driver-season of another season added as the first row (each car's lead driver sits out)
  swapMatrix: (season: number, race?: number, visitor?: { driver: string; from: number }, signal?: AbortSignal) =>
    getJson<DriverSwapMatrix>(`/api/v1/driver-swap/matrix${q({ season: String(season), race: race?.toString(), driver: visitor?.driver,
      from: visitor ? String(visitor.from) : undefined })}`, signal),
  // every driver and car of the measured seasons (the swap's pickers)
  swapPeople: (signal?: AbortSignal) => getJson<DriverSwapPeople>('/api/v1/driver-swap/people', signal),
  // every driver-season skill and teammate pairing, 1996 on
  teammateGraph: (signal?: AbortSignal) => getJson<TeammateGraph>('/api/v1/teammate-graph', signal),
  // every driver ranked by speed against teammates (qualifying from 1950, race from 1996), and one step in each era
  fastestDrivers: (session: 'qualifying' | 'race', signal?: AbortSignal) => getJson<FastestDrivers>(`/api/v1/fastest-drivers${q({ session })}`, signal),
  // one driver's speed in every season, with a typical career beside it
  career: (id: string, session: 'qualifying' | 'race', signal?: AbortSignal) => getJson<Career>(`/api/v1/careers/${encodeURIComponent(id)}${q({ session })}`, signal),
  // a typical driver by year in F1 and by age
  typicalCareer: (session: 'qualifying' | 'race', signal?: AbortSignal) => getJson<TypicalCareer>(`/api/v1/typical-career${q({ session })}`, signal),
  // teammates with 15 sessions together or more, from level to one-sided
  teammatePairs: (session: 'qualifying' | 'race', signal?: AbortSignal) => getJson<TeammatePairs>(`/api/v1/teammate-pairs${q({ session })}`, signal),
  // every season ranked by how close its teams were
  closestGrids: (session: 'qualifying' | 'race', signal?: AbortSignal) => getJson<ClosestGrids>(`/api/v1/closest-grids${q({ session })}`, signal),
  // every driver's first season: since 1996 (qualifying or race, against the average driver or the teammate) or 1980-1995
  rookies: (from: 1996 | 1980, session: 'qualifying' | 'race', against: 'average' | 'teammate', signal?: AbortSignal) =>
    getJson<Rookies>(`/api/v1/rookies${q({ from: String(from), session, against })}`, signal),
  // every season's field, every title and its car, 1950 on
  champions: (session: 'qualifying' | 'race', basis: 'car' | 'team', signal?: AbortSignal) =>
    getJson<Champions>(`/api/v1/champions${q({ session, basis })}`, signal),
  // one driver's seasons, cars and figures over four spans
  championDriver: (id: string, session: 'qualifying' | 'race', basis: 'car' | 'team', signal?: AbortSignal) =>
    getJson<ChampionDriver>(`/api/v1/champions/drivers/${encodeURIComponent(id)}${q({ session, basis })}`, signal),
  driverCompare: (a: string, aSeason: number, b: string, bSeason: number, signal?: AbortSignal) =>
    getJson<DriverCompare>(`/api/v1/driver-compare${q({ a, a_season: String(aSeason), b, b_season: String(bSeason) })}`, signal),
}
