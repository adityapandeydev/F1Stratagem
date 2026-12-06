/* Generated from contracts/api/v1/analysis-pace-season.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface AnalysisPaceSeason {
  as_of: Event
  as_of_events: string[]
  card: Card
  measure: MeasureRef
  publication: Publication | null
  season: number
  views: PaceSeasonView[]
}
export interface Event {
  circuit_id: string
  date: string
  event_key: string
  name: string
  round: number
  season: number
}
export interface Card {
  created_at: string
  current: boolean
  key: string
  latest_version: number
  revises_version: number | null
  status: string
  version: number
  withdrawn: boolean
}
export interface MeasureRef {
  key: string
  title: string
}
export interface Publication {
  publishable: boolean
  published_team_events: number
  rule: string
  share: number | null
  team_events: number
  teams: number
  teams_published: number
}
export interface PaceSeasonView {
  rows: PaceSeasonRow[]
  view: string
}
export interface PaceSeasonRow {
  events: number
  events_in_view: number
  mean_pct: number | null
  mean_s: number | null
  median_pct: number | null
  median_s: number | null
  rebased_mean_pct: number | null
  rebased_mean_s: number | null
  rebased_median_pct: number | null
  rebased_median_s: number | null
  team: TeamRef
}
export interface TeamRef {
  id: string
  name: string
}
