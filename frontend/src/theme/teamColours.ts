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

const normal = (s: string) => s.toLowerCase().replace(/\b(f1 team|formula one team|team|scuderia)\b/g, '').replace(/[^a-z0-9]+/g, ' ').trim()

/** The team colour for a team name as another source writes it (e.g. the timing feed's "Haas F1 Team"), matched among the
 *  season's teams; grey when no team matches. */
export function teamColourByName(name: string, season: number, mode: Mode = 'dark'): string {
  const ids = seasons[String(season)]?.teams ?? []
  const want = normal(name)
  const cands = ids.map(id => byId.get(id)).filter((t): t is Team => !!t)
  const t = cands.find(t => normal(t.name) === want) ?? cands.find(t => normal(t.name).startsWith(want) || want.startsWith(normal(t.name)))
    ?? cands.find(t => normal(t.id.replace(/_/g, ' ')) === want)
  return t ? t[mode] : unknown
}

/** The page's colour mode (set by the theme switch). */
export const currentMode = (): Mode => document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'
