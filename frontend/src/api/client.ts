// The API client: one typed function per route of contracts/api/v1. Types are generated (bun run gen:api).
import type { TitleChances } from './types/title-chances'
import type { AnalysisCatalog } from './types/analysis-catalog'
import type { AnalysisPaceEvent } from './types/analysis-pace-event'
import type { AnalysisPaceSeason } from './types/analysis-pace-season'
import type { AnalysisPaceSeasonEvents } from './types/analysis-pace-season-events'
import type { EventLaps } from './types/event-laps'
import type { EventResults } from './types/event-results'
import type { SeasonStats } from './types/season-stats'
import type { EventFastestLaps } from './types/event-fastest-laps'
import type { EventPitStops } from './types/event-pit-stops'
import type { EventTyreWear } from './types/event-tyre-wear'
import type { EventUndercuts } from './types/event-undercuts'
import type { EventTraffic } from './types/event-traffic'
import type { EventCorners } from './types/event-corners'
import type { SeasonCorners } from './types/season-corners'
import type { SeasonCornerSpeeds } from './types/season-corner-speeds'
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
import type { EventRaceSummary } from './types/event-race-summary'
import type { SeasonRaceEvents } from './types/season-race-events'
import type { SeasonSaturdaySunday } from './types/season-saturday-sunday'
import type { SeasonTraffic } from './types/season-traffic'
import type { SeasonUndercuts } from './types/season-undercuts'
import type { SeasonTyreWear } from './types/season-tyre-wear'
import type { SeasonPitStops } from './types/season-pit-stops'
import type { SeasonFastestLaps } from './types/season-fastest-laps'
import type { DriverSwapSeason } from './types/driver-swap-season'
import type { DriverSwap } from './types/driver-swap'
import type { DriverSwapMatrix } from './types/driver-swap-matrix'
import type { DriverSwapSimulation } from './types/driver-swap-simulation'
import type { DriverSwapSimulationAll } from './types/driver-swap-simulation-all'
import type { DriverSwapAsked } from './types/driver-swap-asked'
import type { DriverSwapPeople } from './types/driver-swap-people'
import type { TeammateGraph } from './types/teammate-graph'
import type { Champions } from './types/champions'
import type { Comebacks } from './types/comebacks'
import type { Rewatch } from './types/rewatch'
import type { SameCar } from './types/same-car'
import type { WithoutLuck } from './types/without-luck'
import type { WithoutLuckTitles } from './types/without-luck-titles'
import type { HeldOffRace } from './types/held-off-race'
import type { HeldOffSeason } from './types/held-off-season'
import type { TenthRace } from './types/tenth-race'
import type { TenthSeason } from './types/tenth-season'
import type { TurningPoint } from './types/turning-point'
import type { TurningPointSeason } from './types/turning-point-season'
import type { DominantCars } from './types/dominant-cars'
import type { SeasonDominantCar } from './types/season-dominant-car'
import type { Career } from './types/career'
import type { TypicalCareer } from './types/typical-career'
import type { TeammatePairs } from './types/teammate-pairs'
import type { ClosestGrids } from './types/closest-grids'
import type { CarAndDrivers } from './types/car-and-drivers'
import type { FastestDrivers } from './types/fastest-drivers'
import type { RatingsAllTime } from './types/ratings-all-time'
import type { Rookies } from './types/rookies'
import type { StrikeCareer } from './types/strike-career'
import type { StrikeRate } from './types/strike-rate'
import type { DriverStarts } from './types/driver-starts'
import type { Records } from './types/records'
import type { Record as RecordDetail } from './types/record'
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
  return answer<T>(res)
}

async function answer<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => null)
  if (!res.ok) {
    const err = body?.error
    throw new ApiError(res.status, err?.code ?? 'http_' + res.status, err?.message ?? res.statusText)
  }
  return body as T
}

async function postJson<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, { method: 'POST', signal, body: JSON.stringify(body), headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, credentials: 'same-origin' })
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e
    throw new ApiError(0, 'network', 'Could not reach the server.')
  }
  return answer<T>(res)
}

const q = (params: Record<string, string | undefined>) => {
  const s = new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => !!e[1])).toString()
  return s ? '?' + s : ''
}

/** A swap to simulate: a seat, or without car and replacing a driver of another season in every car. */
export type SwapAsk = { season: number; driver: string; from: number; car?: string; replacing?: string }

export const api = {
  stats: (season: number, entity: 'driver' | 'constructor', asOf?: string, signal?: AbortSignal) =>
    getJson<SeasonStats>(`/api/v1/seasons/${season}/stats${q({ entity, as_of: asOf })}`, signal),
  results: (event: string, signal?: AbortSignal) => getJson<EventResults>(`/api/v1/events/${event}/results`, signal),

  // analysis: the catalog lists every measure, its family and the routes it has (measure = the catalog key)
  catalog: (signal?: AbortSignal) => getJson<AnalysisCatalog>('/api/v1/analysis', signal),
  paceEvent: (measure: string, event: string, signal?: AbortSignal) =>
    getJson<AnalysisPaceEvent>(`/api/v1/analysis/${measure}/events/${event}`, signal),
  paceSeason: (measure: string, season: number, asOf?: string, signal?: AbortSignal) =>
    getJson<AnalysisPaceSeason>(`/api/v1/analysis/${measure}/seasons/${season}${q({ as_of: asOf })}`, signal),
  paceSeasonEvents: (measure: string, season: number, signal?: AbortSignal) =>
    getJson<AnalysisPaceSeasonEvents>(`/api/v1/analysis/${measure}/seasons/${season}/events`, signal),

  // laps (2018 on): the sessions with laps, then one session column by column
  laps: (event: string, session: LapSession, drivers: string[] = [], signal?: AbortSignal) =>
    getJson<EventLaps>(`/api/v1/events/${event}/laps${q({ session, drivers: drivers.join(',') || undefined })}`, signal),
  saturdaySunday: (season: number, asOf?: string, signal?: AbortSignal) =>
    getJson<SeasonSaturdaySunday>(`/api/v1/seasons/${season}/saturday-sunday${q({ as_of: asOf })}`, signal),
  corners: (event: string, session: 'qualifying' | 'sprint_qualifying', signal?: AbortSignal) =>
    getJson<EventCorners>(`/api/v1/events/${event}/corners${q({ session })}`, signal),
  cornerSpeeds: (season: number, signal?: AbortSignal) => getJson<SeasonCornerSpeeds>(`/api/v1/seasons/${season}/corner-speeds`, signal),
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
  raceSummary: (event: string, session: 'race' | 'sprint', signal?: AbortSignal) =>
    getJson<EventRaceSummary>(`/api/v1/events/${event}/race-summary${q({ session })}`, signal),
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
  seasonFastestLaps: (season: number, session: 'qualifying' | 'race', signal?: AbortSignal) => getJson<SeasonFastestLaps>(`/api/v1/seasons/${season}/fastest-laps${q({ session })}`, signal),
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
  // the season simulated lap by lap with the driver in the car, and every driver in every car; a swap that is not there yet is asked for
  swapSimulation: (a: SwapAsk, race?: number, signal?: AbortSignal) =>
    getJson<DriverSwapSimulation>(`/api/v1/driver-swap/simulation${q({ season: String(a.season), car: a.car, replacing: a.replacing, driver: a.driver,
      from: String(a.from), race: race?.toString() })}`, signal),
  swapSimulationAll: (season: number, race?: number, visitor?: { driver: string; from: number }, signal?: AbortSignal) =>
    getJson<DriverSwapSimulationAll>(`/api/v1/driver-swap/simulation/matrix${q({ season: String(season), race: race?.toString(), driver: visitor?.driver,
      from: visitor ? String(visitor.from) : undefined })}`, signal),
  askSwap: (a: SwapAsk, signal?: AbortSignal) => postJson<DriverSwapAsked>('/api/v1/driver-swap/simulation', a, signal),
  // every driver and car of the measured seasons (the swap's pickers)
  swapPeople: (signal?: AbortSignal) => getJson<DriverSwapPeople>('/api/v1/driver-swap/people', signal),
  // every driver-season skill and teammate pairing, 1996 on
  teammateGraph: (signal?: AbortSignal) => getJson<TeammateGraph>('/api/v1/teammate-graph', signal),
  // every driver ranked by speed against teammates (qualifying from 1950, race from 1996), and one step in each era
  carAndDrivers: (season: number, session: 'qualifying' | 'race', event?: string, signal?: AbortSignal) => getJson<CarAndDrivers>(`/api/v1/seasons/${season}/car-and-drivers${q({ session, event })}`, signal),
  fastestDrivers: (session: 'qualifying' | 'race', signal?: AbortSignal) => getJson<FastestDrivers>(`/api/v1/fastest-drivers${q({ session })}`, signal),
  // every driver's rating over the whole career: its peak and the one after the latest race
  ratingsAllTime: (signal?: AbortSignal) => getJson<RatingsAllTime>('/api/v1/ratings/all-time', signal),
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
  // the best car of every season since 1950, its drivers taken out, and how far ahead it was
  // the chance of winning after every lap: one race, a season's races, and the comebacks and lost wins since 1996
  turningPoint: (event: string, signal?: AbortSignal) => getJson<TurningPoint>(`/api/v1/events/${encodeURIComponent(event)}/turning-point`, signal),
  turningPoints: (season: number, signal?: AbortSignal) => getJson<TurningPointSeason>(`/api/v1/seasons/${season}/turning-points`, signal),
  // who held others off on track: the passes that were likely against those that happened, since 2018
  heldOffRace: (event: string, signal?: AbortSignal) => getJson<HeldOffRace>(`/api/v1/events/${encodeURIComponent(event)}/held-off`, signal),
  heldOffSeason: (season: number, signal?: AbortSignal) => getJson<HeldOffSeason>(`/api/v1/seasons/${season}/held-off`, signal),
  // the places a tenth of a second was worth in qualifying, since 1996
  tenthRace: (event: string, signal?: AbortSignal) => getJson<TenthRace>(`/api/v1/events/${encodeURIComponent(event)}/tenth`, signal),
  tenthSeason: (season: number, signal?: AbortSignal) => getJson<TenthSeason>(`/api/v1/seasons/${season}/tenth`, signal),
  comebacks: (signal?: AbortSignal) => getJson<Comebacks>('/api/v1/comebacks', signal),
  // how much every race since 1996 is worth watching again
  sameCar: (signal?: AbortSignal) => getJson<SameCar>('/api/v1/same-car', signal),
  withoutLuck: (season: number, signal?: AbortSignal) => getJson<WithoutLuck>(`/api/v1/seasons/${season}/without-luck`, signal),
  withoutLuckTitles: (signal?: AbortSignal) => getJson<WithoutLuckTitles>('/api/v1/without-luck', signal),
  rewatch: (signal?: AbortSignal) => getJson<Rewatch>('/api/v1/rewatch', signal),
  dominantCars: (signal?: AbortSignal) => getJson<DominantCars>('/api/v1/dominant-cars', signal),
  // one season's cars race by race, behind the best one
  dominantSeason: (season: number, session: 'both' | 'qualifying' | 'race', signal?: AbortSignal) =>
    getJson<SeasonDominantCar>(`/api/v1/seasons/${season}/dominant-car${q({ session })}`, signal),
  // every season's field, every title and its car, 1950 on
  champions: (session: 'qualifying' | 'race', basis: 'car' | 'team', signal?: AbortSignal) =>
    getJson<Champions>(`/api/v1/champions${q({ session, basis })}`, signal),
  // one driver's seasons, cars and figures over four spans
  championDriver: (id: string, session: 'qualifying' | 'race', basis: 'car' | 'team', signal?: AbortSignal) =>
    getJson<ChampionDriver>(`/api/v1/champions/drivers/${encodeURIComponent(id)}${q({ session, basis })}`, signal),
  // every Grand Prix a driver started
  driverStarts: (id: string, signal?: AbortSignal) => getJson<DriverStarts>(`/api/v1/history/drivers/${encodeURIComponent(id)}/starts`, signal),
  // how often it was done per start, for every driver, and one career start by start
  strikeRate: (count: string, signal?: AbortSignal) => getJson<StrikeRate>(`/api/v1/history/strike-rate${q({ count })}`, signal),
  strikeCareer: (driver: string, signal?: AbortSignal) => getJson<StrikeCareer>(`/api/v1/history/strike-rate/${encodeURIComponent(driver)}`, signal),
  // the records since 1950, and one of them with the careers behind it
  records: (kind: string, signal?: AbortSignal) => getJson<Records>(`/api/v1/records/${kind}`, signal),
  record: (kind: string, id: string, signal?: AbortSignal) => getJson<RecordDetail>(`/api/v1/records/${kind}/${id}`, signal),
  driverCompare: (a: string, aSeason: number, b: string, bSeason: number, signal?: AbortSignal) =>
    getJson<DriverCompare>(`/api/v1/driver-compare${q({ a, a_season: String(aSeason), b, b_season: String(bSeason) })}`, signal),
}

/** The title chances after a race; null when none were worked out then. */
export const titleChances = (season: number, asOf: string, signal?: AbortSignal): Promise<TitleChances | null> =>
  getJson<TitleChances>(`/api/v1/seasons/${season}/title-chances?as_of=${asOf}`, signal).catch(e => { if (e instanceof ApiError && e.status === 404) return null; throw e })
