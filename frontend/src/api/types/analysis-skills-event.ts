/* Generated from contracts/api/v1/analysis-skills-event.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface AnalysisSkillsEvent {
  event: Event
  measure: MeasureRef
  rows: SkillRow[]
}
export interface Event {
  circuit_id: string
  date: string
  event_key: string
  name: string
  round: number
  season: number
}
export interface MeasureRef {
  key: string
  title: string
}
export interface SkillRow {
  comparisons: number
  driver: DriverRef
  seen: boolean
  skill_pct: number | null
  skill_sd_pct: number | null
  team: TeamRef | null
  wet_adjustment_pct: number | null
  wet_adjustment_sd_pct: number | null
}
export interface DriverRef {
  id: string
  name: string
  segment?: string
}
export interface TeamRef {
  id: string
  name: string
}
