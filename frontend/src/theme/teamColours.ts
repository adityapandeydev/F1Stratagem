// Team colours: ONE palette for both modes = the light-mode team colours. In dark mode a
// colour that would read poorly on the dark cards (contrast under 3) is lifted in lightness just enough to reach 3, keeping
// its hue. Teammates use shades of the team colour: the first driver the colour itself, the next ones lighter (mixed
// with white), as the constructors bars split a team's points. The two special teammate colours in the data file are kept for
// the lab explorer, where they apply only when two chosen colours are too close.
import data from './team-colours.json'

export type Mode = 'dark' | 'light'
type Team = { id: string; name: string; light: string }
type Season = { teams: string[] }

const teams = data.teams as unknown as Team[]
const seasons = data.seasons as unknown as Record<string, Season>
const byId = new Map(teams.map(t => [t.id, t]))
const unknown = '#8a8f9c'
/** Dark-mode card, the darkest surface a team colour sits on, and the contrast a colour needs on it. */
const darkCard = '#1C1E24'
const minContrast = 3
/** How far each further teammate's shade is mixed towards white (first driver: the team colour). */
const shades = [0, .4, .62, .78]

type Lab = [number, number, number]
const toLinear = (c: number) => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4
const fromLinear = (c: number) => c <= .0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - .055
function rgb(hex: string): Lab {
  const h = hex.replace('#', '')
  return [0, 2, 4].map(i => toLinear(parseInt(h.slice(i, i + 2), 16) / 255)) as Lab
}
function hex([r, g, b]: Lab): string {
  return '#' + [r, g, b].map(c => Math.round(Math.max(0, Math.min(1, fromLinear(c))) * 255).toString(16).padStart(2, '0')).join('').toUpperCase()
}
function oklab([r, g, b]: Lab): Lab {
  const l = Math.cbrt(.4122214708 * r + .5363325363 * g + .0514459929 * b)
  const m = Math.cbrt(.2119034982 * r + .6806995451 * g + .1073969566 * b)
  const s = Math.cbrt(.0883024619 * r + .2817188376 * g + .6299787005 * b)
  return [.2104542553 * l + .793617785 * m - .0040720468 * s, 1.9779984951 * l - 2.428592205 * m + .4505937099 * s,
    .0259040371 * l + .7827717662 * m - .808675766 * s]
}
function linear([L, a, b]: Lab): Lab {
  const l = (L + .3963377774 * a + .2158037573 * b) ** 3
  const m = (L - .1055613458 * a - .0638541728 * b) ** 3
  const s = (L - .0894841775 * a - 1.291485548 * b) ** 3
  return [4.0767416621 * l - 3.3077115913 * m + .2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - .3413193965 * s,
    -.0041960863 * l - .7034186147 * m + 1.707614701 * s]
}
const luminance = ([r, g, b]: Lab) => .2126 * r + .7152 * g + .0722 * b
const contrast = (a: Lab, b: Lab) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + .05) / (y + .05) }
const inGamut = (c: Lab) => c.every(v => v >= -1e-6 && v <= 1 + 1e-6)

/** Lightness raised (hue kept, chroma reduced only to stay displayable) until the colour reaches the contrast on dark cards. */
function lift(base: string): string {
  const card = rgb(darkCard)
  if (contrast(rgb(base), card) >= minContrast) return base
  const [L0, a0, b0] = oklab(rgb(base))
  for (let L = L0; L <= 1; L += .005) {
    let k = 1
    let c = linear([L, a0 * k, b0 * k])
    while (!inGamut(c) && k > 0) { k -= .02; c = linear([L, a0 * k, b0 * k]) }
    if (contrast(c, card) >= minContrast) return hex(c)
  }
  return base
}

/** A shade of a colour: `step` 0 is the colour itself, each further step lighter (mixed with white in OKLab). */
function shade(colour: string, step: number): string {
  const t = shades[Math.max(0, Math.min(shades.length - 1, step))]
  if (!t) return colour
  const [L, a, b] = oklab(rgb(colour))
  return hex(linear([L + (1 - L) * t, a * (1 - t), b * (1 - t)]))
}

const lifted = new Map<string, string>()
function inMode(base: string, mode: Mode): string {
  if (mode === 'light' || base === unknown) return base
  let c = lifted.get(base)
  if (!c) { c = lift(base); lifted.set(base, c) }
  return c
}

const normal = (s: string) => s.toLowerCase().replace(/\b(f1 team|formula one team|team|scuderia)\b/g, '').replace(/[^a-z0-9]+/g, ' ').trim()

/** The season's team for a name as another source writes it (e.g. the results source's "Haas F1 Team"). */
const cands0 = (season: number) => (seasons[String(season)]?.teams ?? []).map(id => byId.get(id)).filter((t): t is Team => !!t)
function match(name: string, season: number): Team | undefined {
  // the results call the team RB F1 Team in every season; it became Racing Bulls in 2025
  if (name === 'RB F1 Team') name = season >= 2025 ? 'Racing Bulls' : 'RB'
  // and the Hinwil team Sauber, also in its seasons as BMW Sauber and Kick Sauber
  if (name === 'Sauber' && (season === 2024 || season === 2025)) name = 'Kick Sauber'
  if (name === 'Sauber' && season === 2010) name = 'BMW Sauber'
  if (name === 'Force India' && season === 2018) name = 'Racing Point Force India'
  if (name === 'Euro Brun') name = 'EuroBrun'
  const ids = seasons[String(season)]?.teams ?? []
  const short = cands0(season).find(t => shortName(t, season) === name)
  if (short) return short
  const want = normal(name)
  const cands = ids.map(id => byId.get(id)).filter((t): t is Team => !!t)
  return cands.find(t => normal(t.name) === want) ?? cands.find(t => normal(t.name).startsWith(want) || want.startsWith(normal(t.name)))
    ?? cands.find(t => normal(t.id.replace(/_/g, ' ')) === want)
}

/** The team colour for a team name as another source writes it, matched among the season's teams; grey when none
 *  matches. `step`: the driver's place among the team's drivers (0 = the team colour, then lighter shades). */
export function teamColourByName(name: string, season: number, mode: Mode = 'dark', step = 0): string {
  const t = match(name, season)
  return shade(inMode(t ? t.light : unknown, mode), step)
}

/** Black or white text on that colour, whichever reads better. */
export function inkOn(name: string, season: number, mode: Mode, step = 0): string {
  const fill = rgb(teamColourByName(name, season, mode, step))
  return contrast(fill, rgb('#FFFFFF')) >= contrast(fill, rgb('#0B0C10')) * .75 ? '#FFFFFF' : '#0B0C10'
}

/** Engine makers without a team of their own. */
const makers: Record<string, string> = { Ford: '#4A78E0', Climax: '#4F8F5B', Repco: '#C98A2C', Offenhauser: '#8C6D4F', 'Mugen-Honda': '#B4552D', Judd: '#7A8F2E', Peugeot: '#2F7F9E', Ilmor: '#7D5BA6', Cosworth: '#5E7FA8' }
const lastOf = new Map<string, string>()
for (const y of Object.keys(seasons).sort()) for (const id of seasons[y].teams) { const t = byId.get(id); if (t) lastOf.set(t.name, t.light) }
/** An engine maker's colour: that of the team with its name, in the last season there was one, or its own. */
export const engineColour = (name: string, mode: Mode): string => inMode(lastOf.get(name) ?? makers[name] ?? unknown, mode)

/** Short names (owner, 2026-12-09): the clear everyday name wherever a team is shown ("Red Bull", not "Red Bull Racing").
 *  Each stays unique among its season's teams. */
const shortNames: Record<string, string | ((season: number) => string)> = {
  red_bull: 'Red Bull', vcarb: 'RB', lotus_f1: 'Lotus', racing_point_force_india: 'RP Force India',
  lotus_racing: season => season <= 2010 ? 'Lotus Racing' : 'Team Lotus',
}
const shortName = (t: Team, season: number) => { const s = shortNames[t.id]; return s == null ? t.name : typeof s === 'string' ? s : s(season) }

/** The name shown for a team: the season's team name, short (e.g. "Haas" for "Haas F1 Team", "Red Bull" for "Red Bull
 *  Racing"); the source's name when unmatched. */
export function teamDisplayName(name: string, season: number): string {
  const t = match(name, season)
  return t ? shortName(t, season) : name
}

/** The page's colour mode (set by the theme switch). */
export const currentMode = (): Mode => document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'

/** OKLab distance under which two colours are too close to tell apart at a glance (the colour file's rules: 0.10). */
const tooClose = .1
const distance = (a: string, b: string) => { const [p, q] = [oklab(rgb(a)), oklab(rgb(b))]; return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) }

/** Colours of up to three laps compared in the lap explorer (`teams`: each lap's team name): each lap in its team colour, a
 *  second lap of the same team in the next shade; when a lap's colour is too close to an earlier one's, the season's special
 *  teammate colours (first, then second) take its place - the only place they are used (owner 2026-12-08). */
export function explorerColours(teams: string[], season: number, mode: Mode): string[] {
  const out: string[] = []
  const seen = new Map<string, number>()
  const special = (seasons[String(season)] as unknown as { teammate?: Record<Mode, string[]> })?.teammate?.[mode] ?? []
  let used = 0
  for (const name of teams) {
    const key = match(name, season)?.id ?? name
    const step = seen.get(key) ?? 0
    seen.set(key, step + 1)
    let c = teamColourByName(name, season, mode, step)
    if (out.some(o => distance(o, c) < tooClose) && used < special.length) c = special[used++]
    out.push(c)
  }
  return out
}

/** Colours of drivers shown together across eras (owner 2026-12-13): each driver in the colour of their last team, assigned from
 *  the driver whose last season is latest back to the oldest; a second driver of the same team takes the team's next shade, a
 *  third the newest season's first special teammate colour, and any colour too close to one already given takes the next special
 *  colour. `people`: each driver's last team name and last season; colours come back in the same order. */
export function driverColours(people: { team: string; season: number }[], mode: Mode): string[] {
  const latest = Math.max(...Object.keys(seasons).map(Number))
  const special = (seasons[String(latest)] as unknown as { teammate?: Record<Mode, string[]> })?.teammate?.[mode] ?? []
  const order = people.map((p, i) => ({ ...p, i })).sort((a, b) => b.season - a.season || a.i - b.i)
  const out: string[] = new Array(people.length)
  const given: string[] = []
  const seen = new Map<string, number>()
  let used = 0
  for (const p of order) {
    const key = match(p.team, p.season)?.id ?? p.team
    const step = seen.get(key) ?? 0
    seen.set(key, step + 1)
    let c = step < 2 ? teamColourByName(p.team, p.season, mode, step) : null
    if ((!c || given.some(o => distance(o, c!) < tooClose)) && used < special.length) c = special[used++]
    out[p.i] = c ?? teamColourByName(p.team, p.season, mode, step)
    given.push(out[p.i])
  }
  return out
}
