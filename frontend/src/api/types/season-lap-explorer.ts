/* Generated from contracts/api/v1/season-lap-explorer.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface SeasonLapExplorer {
  season: number
  sessions: ExplorerSessionInfo[]
}
export interface ExplorerSessionInfo {
  event_key: string
  measured: boolean
  name: string
  reason: string | null
  round: number
  session: string
}
