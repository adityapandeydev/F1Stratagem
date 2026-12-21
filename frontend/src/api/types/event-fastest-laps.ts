/* Generated from contracts/api/v1/event-fastest-laps.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface EventFastestLaps {
  best: FastBest
  disqualified: DisqualifiedBest | null
  drivers: FastLapDriver[]
  event: Event
  parts: string[]
  session: string
  weather: SessionWeather | null
}
export interface FastBest {
  fl: number | null
  i1: number | null
  i2: number | null
  ideal: number | null
  lap: number | null
  s1: number | null
  s2: number | null
  s3: number | null
  st: number | null
}
export interface DisqualifiedBest {
  driver: LapDriver
  official: LapDriver
  official_s: number
  time_s: number
}
export interface LapDriver {
  code: string
  id: string
  number: string
  team: TeamRef
}
export interface TeamRef {
  id: string
  name: string
}
export interface FastLapDriver {
  best: FastLap | null
  deleted: number
  driver: LapDriver
  fl: number | null
  i1: number | null
  i2: number | null
  ideal: number | null
  laps: number
  note: string
  parts: PartBest[]
  s1: number | null
  s2: number | null
  s3: number | null
  st: number | null
}
export interface FastLap {
  compound: string | null
  fresh_tyre: boolean | null
  lap: number
  part: string | null
  s1: number | null
  s2: number | null
  s3: number | null
  st: number | null
  time_s: number
  track_c: number | null
  tyre_age: number | null
}
export interface PartBest {
  lap: number
  part: string
  time_s: number
}
export interface Event {
  circuit_id: string
  date: string
  event_key: string
  name: string
  round: number
  season: number
}
export interface SessionWeather {
  air_max: number | null
  air_min: number | null
  rain: boolean
  track_max: number | null
  track_min: number | null
}
