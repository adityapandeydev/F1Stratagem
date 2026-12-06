/* Generated from contracts/api/v1/analysis-card-versions.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface AnalysisCardVersions {
  card_key: string
  measure: MeasureRef
  versions: CardVersion[]
}
export interface MeasureRef {
  key: string
  title: string
}
export interface CardVersion {
  created_at: string
  published_rows: number
  revises_version: number | null
  version: number
}
