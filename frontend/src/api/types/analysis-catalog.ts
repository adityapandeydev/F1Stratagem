/* Generated from contracts/api/v1/analysis-catalog.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface AnalysisCatalog {
  measures: CatalogMeasure[]
  notes: {
    [k: string]: string
  }
  statuses: {
    [k: string]: string
  }
}
export interface CatalogMeasure {
  family: string
  first_season: number
  group: string
  key: string
  routes: string[]
  session: string
  text: {
    [k: string]: string
  }
  title: string
}
