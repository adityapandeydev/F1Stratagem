/* Generated from contracts/api/v1/teammate-graph.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface TeammateGraph {
  as_of_event: string
  drivers: GraphDriver[]
  qualifying: GraphKind
  race: GraphKind
}
export interface GraphDriver {
  driver: DriverRef
  first: number
  last: number
  starts: number
}
export interface DriverRef {
  id: string
  name: string
  segment?: string
}
export interface GraphKind {
  links: GraphLink[]
  skills: GraphSkill[]
}
export interface GraphLink {
  a: string
  b: string
  comparisons: number
  season: number
  team: TeamRef | null
  wet: number
}
export interface TeamRef {
  id: string
  name: string
}
export interface GraphSkill {
  comparisons: number
  driver: string
  mean_pct: number
  sd_pct: number
  season: number
}
