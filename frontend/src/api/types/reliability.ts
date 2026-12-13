/* Generated from contracts/api/v1/reliability.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface Reliability {
  makers: EngineHistory[]
  runs: EngineRun[]
  seasons: ReliabilitySeason[]
}
export interface EngineHistory {
  active: boolean
  count: ReliabilityCount
  engine: Ref
  seasons: ReliabilitySeason[]
}
export interface ReliabilityCount {
  broke: number
  chassis: number
  drive: number
  engine: number
  no_cause: number
  starts: number
  systems: number
  unnamed: number
}
export interface Ref {
  id: string
  name: string
}
export interface ReliabilitySeason {
  count: ReliabilityCount
  season: number
}
export interface EngineRun {
  current: boolean
  engine: Ref
  from: EventRef
  starts: number
  to: EventRef
}
export interface EventRef {
  name: string
  round: number
  season: number
}
