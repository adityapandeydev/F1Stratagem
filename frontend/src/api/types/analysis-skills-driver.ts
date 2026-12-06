/* Generated from contracts/api/v1/analysis-skills-driver.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface AnalysisSkillsDriver {
  driver: DriverRef
  measure: MeasureRef
  points: SkillPoint[]
}
export interface DriverRef {
  id: string
  name: string
  segment?: string
}
export interface MeasureRef {
  key: string
  title: string
}
export interface SkillPoint {
  comparisons: number
  event_key: string
  season: number
  seen: boolean
  skill_pct: number | null
  skill_sd_pct: number | null
  team: TeamRef | null
  wet_adjustment_pct: number | null
  wet_adjustment_sd_pct: number | null
}
export interface TeamRef {
  id: string
  name: string
}
