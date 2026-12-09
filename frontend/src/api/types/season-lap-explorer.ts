/* Generated from contracts/api/v1/season-lap-explorer.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface SeasonLapExplorer {
  season: number
  weekends: ExplorerWeekend[]
}
export interface ExplorerWeekend {
  event_key: string
  name: string
  round: number
  sessions: ExplorerSessionInfo[]
}
export interface ExplorerSessionInfo {
  available: boolean
  reason: string | null
  session: string
  wet: boolean
}
