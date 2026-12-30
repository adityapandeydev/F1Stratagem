/* Generated from contracts/api/v1/strike-rate.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface StrikeRate {
  as_of: Event
  count: string
  drivers: StrikeSide[]
  from: number
  leaders: StrikeLeader[]
  lines: StrikeLine[]
  ranking: StrikePlace[]
}
export interface Event {
  circuit_id: string
  date: string
  event_key: string
  name: string
  round: number
  season: number
}
export interface StrikeSide {
  first: number
  last: number
  person: RecordPerson
  starts: number
  totals: StrikeCounts
}
export interface RecordPerson {
  id: string
  name: string
  racing: boolean
  season: number
  team: Ref | null
}
export interface Ref {
  id: string
  name: string
}
export interface StrikeCounts {
  podiums: number
  points: number
  poles: number
  wins: number
}
export interface StrikeLeader {
  from: number
  id: string
  to: number
}
export interface StrikeLine {
  at: number[]
  id: string
}
export interface StrikePlace {
  id: string
  place: number
  share: number
}
