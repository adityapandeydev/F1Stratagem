/* Generated from contracts/api/v1/season-following.schema.json by scripts/gen-api-types.mjs. Do not edit. */

export interface SeasonFollowing {
  change: number | null
  change_s: number | null
  clear: boolean
  close_from: number
  close_to: number
  curves: FollowingCurve[]
  no_loss_from: number | null
  parts: FollowingPart[]
  rounds: number[]
  rules: FollowingRules[]
  season: number
  seasons: FollowingSeason[]
  unmeasured: FollowingUnmeasured[]
  untraced: FollowingUnmeasured[]
}
export interface FollowingCurve {
  bands: FollowingBand[]
  from: number
  label: string
  picked: boolean
  to: number
}
export interface FollowingBand {
  from: number
  hi: number | null
  hi_s: number | null
  laps: number
  lo: number | null
  lo_s: number | null
  pct: number | null
  races: number
  reason: string
  s: number | null
  to: number
}
export interface FollowingPart {
  before: FollowingPartValue | null
  part: string
  this: FollowingPartValue
  unit: string
}
export interface FollowingPartValue {
  hi: number | null
  laps: number
  lo: number | null
  races: number
  reason: string
  season: number
  value: number | null
}
export interface FollowingRules {
  from: number
  label: string
  to: number
}
export interface FollowingSeason {
  held: number
  hi: number | null
  hi_s: number | null
  laps: number
  lo: number | null
  lo_s: number | null
  pct: number | null
  races: number
  reason: string
  s: number | null
  season: number
}
export interface FollowingUnmeasured {
  event_key: string
  reason: string
  round: number
}
