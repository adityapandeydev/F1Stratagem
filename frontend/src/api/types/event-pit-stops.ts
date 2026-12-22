/* Generated from contracts/api/v1/event-pit-stops.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface EventPitStops {
  cars: CarStops[]
  crews: CrewLosses
  event: Event
  medians: PitMedian[]
  middle_s: number | null
  session: string
  stops: PitStop[]
  timing: StopTiming
}
export interface CarStops {
  driver: LapDriver
  finish: number | null
  loss_s: number | null
  measured: number
  stops: number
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
export interface CrewLosses {
  long: number
  neutral: number
  penalties: number
  teams: CrewLoss[]
  unmeasured: number
}
export interface CrewLoss {
  loss_s: number
  more_s: number
  stops: LossStop[]
  team: TeamRef
}
export interface LossStop {
  driver: string
  lap: number
  loss_s: number
}
export interface Event {
  circuit_id: string
  date: string
  event_key: string
  name: string
  round: number
  season: number
}
export interface PitMedian {
  condition: string
  loss_s: number | null
  pit_lane_s: number | null
  priced: number
  stops: number
}
export interface PitStop {
  compound_from: string | null
  compound_to: string | null
  condition: string
  driver: LapDriver
  fresh_tyre: boolean | null
  lap: number
  long: boolean
  loss_s: number | null
  note: string
  penalty: boolean
  pit_lane_s: number | null
  stop: number
}
export interface StopTiming {
  cars: number
  first: FirstStop
  least: number
  longest: FirstStop
  most: number
  neutral: StopsMade[]
  rounds: StopRound[]
}
export interface FirstStop {
  also: number
  driver: LapDriver
  from: string | null
  lap: number
  to: string | null
}
export interface StopsMade {
  from_lap: number
  kind: string
  stops: number
  to_lap: number
}
export interface StopRound {
  cars: number
  from_lap: number | null
  stop: number
  to_lap: number | null
}
