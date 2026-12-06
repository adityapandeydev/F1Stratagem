// Team colours v2 (approved 2026-12-03/04), copied unchanged from the colour selector. A change makes a new version.
// Driver 1 of a team uses the team colour. In a comparison, driver 2 of the first team uses the season's teammate colour 1
// and driver 2 of the second team uses teammate colour 2.
import data from './team-colours-v2.json'

export type Mode = 'dark' | 'light'
type Team = { id: string; name: string; dark: string; light: string }
type Season = { teams: string[]; teammate: Record<Mode, [string, string]> }

const teams = data.teams as unknown as Team[]
const seasons = data.seasons as unknown as Record<string, Season>
const byId = new Map(teams.map(t => [t.id, t]))
const byName = new Map(teams.map(t => [t.name.toLowerCase(), t]))
const unknown = '#8a8f9c'

/** The colour of a team (by id, or by name) in a mode; grey when the team is unknown. */
export function teamColour(team: string, mode: Mode = 'dark'): string {
  const t = byId.get(team) ?? byName.get(team.toLowerCase())
  return t ? t[mode] : unknown
}

/** The season's two teammate colours, for the second driver of the first and second team in a comparison. */
export function teammateColours(season: number, mode: Mode = 'dark'): [string, string] {
  return seasons[String(season)]?.teammate[mode] ?? [unknown, unknown]
}
