import { groups, views, type View } from '../analysis/views'
import { viewPath } from '../nav/places'
import type { SearchCircuit, SearchDriver, SearchIndex, SearchRace, SearchTeam } from '../api/types/search-index'
import { BY_AREA } from '../methods'
import { teamDisplayName } from '../theme/teamColours'
import { best, slips, wordsOf } from './words'

/** Laps, telemetry and ratings begin here. */
const MEASURED = 2018, GRAPH = 1996, CHANCES = 1996

export type Page = { label: string; to: string }
/** The small picture before a result. */
export type Tile = { number: string; team?: string; season: number } | { drawing: string | null } | { icon: View['icon'] | 'method' }
export type Hit = { id: string; group: string; tag: string; name: string; sub: string; tile: Tile; pages: Page[]; score: number
  about: { title: string; text: string; figures?: [number, string][] } }

const span = (a: number, b: number) => a === b ? String(a) : `${a} to ${b}`
const family = (d: SearchDriver) => d.family || d.name
const plural = (n: number, one: string, many = one + 's') => n === 1 ? one : many
const seasonPage = (y: number, now: number) => y === now ? '/championship' : `/history/seasons/${y}`
/** Words that say nothing about which one is meant. */
const EMPTY = new Set(['gp', 'grand', 'prix', 'the', 'in', 'at', 'of', 'f1', 'vs', 'v', 'and', 'against'])
const COUNTRY: Record<string, string> = { UK: 'britain england', USA: 'america us states', UAE: 'emirates' }
/** Other words people use for a page. */
const ALSO: Record<string, string> = {
  tyres: 'tyre wear deg', strategies: 'strategy pit stops stints tyre', 'race-story': 'gaps positions lap times stints turning point win probability chances favourite', 'top-speed': 'trap tow drs', overtaking: 'overtakes passes held off defence defending holding up', 'qualifying-pace': 'tenth knockout pole q1 q2 q3', teammates: 'teammate head',
  'driver-swap': 'swap car', drivers: 'compare', champions: 'champion titles same car average driver wins added car or driver', 'dominant-cars': 'dominance fastest car greatest best car ever', reliability: 'breakdowns failures retirements', 'circuit-fit': 'tracks suit', 'car-profile': 'corners straights', 'fastest-laps': 'sectors', rookies: 'rookie debut', comebacks: 'comeback lost wins turning point chance of winning surprise underdog from last win probability', 'strike-rate': 'careers compare percentage share wins podiums poles per start win rate',
}
const SITE: { id: string; name: string; sub: string; icon: View['icon']; to: string; also?: string }[] = [
  { id: 'championship', name: 'Championship', sub: 'The standings, race by race', icon: 'line', to: '/championship', also: 'points standings' },
  { id: 'without-luck', name: 'Without luck', sub: 'The title, had nothing gone wrong', icon: 'line', to: '/season/without-luck', also: 'unlucky lucky misfortune breakdown breakdowns retirement dnf slow stop safety car what if champion' },
  { id: 'races', name: 'Race by race', sub: 'Every result of the season', icon: 'columns', to: '/season/races', also: 'results winners' },
  { id: 'calendar', name: 'Calendar', sub: 'The season, weekend by weekend', icon: 'dots', to: '/calendar', also: 'schedule next race' },
  { id: 'build', name: 'Build a season', sub: 'A calendar of your own', icon: 'dots', to: '/calendar/build', also: 'calendar builder' },
  { id: 'laps', name: 'Lap explorer', sub: 'Any two laps, corner by corner', icon: 'line', to: '/laps', also: 'telemetry compare' },
  { id: 'garage', name: 'My garage', sub: 'Your driver and your team', icon: 'line', to: '/garage', also: 'favourite favorite' },
  { id: 'community', name: 'Community', sub: 'News, car updates and fan calendars', icon: 'bars', to: '/community', also: 'upgrades' },
  { id: 'ratings', name: 'Ratings', sub: 'What each driver did with their car', icon: 'columns', to: '/ratings', also: 'driver rating' },
  { id: 'all-time', name: 'Ratings: all time', sub: 'Every driver since 1950', icon: 'columns', to: '/ratings/all-time', also: 'greatest elo goat' },
  { id: 'seasons', name: 'Seasons', sub: 'Every championship since 1950', icon: 'columns', to: '/history/seasons', also: 'history' },
  { id: 'engines', name: 'Engines', sub: 'Every engine maker since 1950', icon: 'bars', to: '/history/engines', also: 'power history' },
  { id: 'nations', name: 'Nations', sub: 'Every nationality on the grid', icon: 'bars', to: '/history/nations', also: 'countries history' },
  { id: 'records', name: 'Records', sub: 'Who holds what, and since when', icon: 'line', to: '/history/records/drivers', also: 'record most youngest oldest streak fewest history' },
  { id: 'rewatch', name: 'Rewatch', sub: 'The races worth watching again', icon: 'line', to: '/history/records/rewatch', also: 'best races exciting thriller masterclass comeback rain classic spoiler watch history' },
  { id: 'methods', name: 'How we measure', sub: 'Every method, and the words we use', icon: 'bars', to: '/methods', also: 'methods glossary' },
]

/** The index with every name cut into words, once. */
export function prepare(d: SearchIndex) {
  const now = d.season, people = new Map(d.drivers.map(x => [x.id, x])), places = new Map(d.circuits.map(c => [c.id, c]))
  const drivers = d.drivers.map(x => ({ x, words: [...wordsOf(x.name), ...(x.code ? [x.code.toLowerCase()] : [])] }))
  const teams = d.teams.map(x => { const name = teamDisplayName(x.name, x.last_season); return { x, name, words: wordsOf(name + ' ' + x.name).filter(w => w !== 'team') } })
  const circuits = d.circuits.map(x => ({ x, words: wordsOf([x.name, x.code, x.locality, x.country, COUNTRY[x.country] ?? '', x.id, x.id === 'americas' ? 'cota' : ''].join(' ')).filter(w => w !== 'circuit') }))
  // a race is found by where it is, not by the person its circuit is named after
  const place = new Map(d.circuits.map(c => [c.id, wordsOf([c.id, c.id === 'americas' ? 'cota' : '', c.code, c.locality, c.country, COUNTRY[c.country] ?? ''].join(' '))]))
  const races = d.races.map(x => ({ x, words: [...wordsOf(x.name), ...(place.get(x.circuit_id) ?? [])].filter(w => !EMPTY.has(w)) }))
  const latest = d.races.reduce((a, b) => b.season > a.season || b.season === a.season && b.round > a.round ? b : a)
  const methods = BY_AREA.flatMap(a => a.methods).filter(m => !views.some(v => v.label === m.card) && !SITE.some(s => s.name === m.card)).map(m => ({ m, words: wordsOf(m.card) }))
  const pages = views.map(v => ({ v, label: wordsOf(v.label), also: wordsOf(ALSO[v.id] ?? '') }))
  const site = SITE.map(s => ({ s, words: wordsOf(s.name), also: wordsOf(s.also ?? '') }))
  const known = new Map<string, number>()
  const know = (words: string[], weight: number) => { for (const w of words) if (w.length > 2) known.set(w, Math.max(known.get(w) ?? 0, weight)) }
  drivers.forEach(k => know(k.words, k.x.starts)); teams.forEach(k => know(k.words, k.x.starts)); circuits.forEach(k => know(k.words, k.x.races * 8)); races.forEach(k => know(k.words, 50))
  pages.forEach(k => know([...k.label, ...k.also], 200)); site.forEach(k => know([...k.words, ...k.also], 200)); methods.forEach(k => know(k.words, 20))
  return { d, now, people, places, drivers, teams, circuits, races, latest, methods, pages, site, known }
}
export type Prepared = ReturnType<typeof prepare>
type Found = { hits: Hit[]; typed: string[]; meant?: string }

export function find(p: Prepared, text: string): Found {
  const all = wordsOf(text), useful = all.filter(w => !EMPTY.has(w)), typed = useful.length ? useful : all
  if (!typed.length) return { hits: [], typed }
  const hits = search(p, typed)
  if (hits.length) return { hits, typed }
  // a word that begins nothing we know is a slip of the keyboard: the nearest known one, the more common first
  const mended = typed.map(t => {
    if (/^\d+$/.test(t) || t.length < 4 || [...p.known.keys()].some(w => w.startsWith(t))) return t
    const most = t.length < 6 ? 1 : 2
    return [...p.known].map(([w, n]) => ({ w, n, k: slips(t, w, most) })).filter(c => c.k <= most).sort((a, b) => a.k - b.k || b.n - a.n)[0]?.w ?? t
  })
  if (mended.some((t, i) => t !== typed[i])) return { hits: search(p, mended), typed: mended, meant: mended.join(' ') }
  // "senna 2024": the year is the part that does not fit
  const plain = typed.filter(t => !/^(19|20)\d\d$/.test(t))
  return plain.length && plain.length < typed.length ? { hits: search(p, plain), typed: plain, meant: plain.join(' ') } : { hits, typed }
}

function search(p: Prepared, typed: string[]): Hit[] {
  const { d, now } = p, out: Hit[] = []
  const year = typed.map(Number).find(n => d.seasons.some(s => s.season === n)), rest = typed.filter(t => Number(t) !== year)
  const every = (words: string[]) => { let sum = 0; for (const t of rest) { const f = best(t, words); if (!f) return 0; sum += f } return rest.length ? sum / rest.length : 0 }

  const drivers = p.drivers.flatMap(({ x, words }) => { const f = every(words); return f && (!year || year >= x.first_season && year <= x.last_season) ? [{ x, score: f + .6 * +(x.last_season === now) + Math.min(x.wins, 50) / 100 + Math.min(x.titles, 1) * .3 + x.starts / 2000 }] : [] }).sort((a, b) => b.score - a.score)
  const teams = p.teams.flatMap(({ x, name, words }) => { const f = every(words); return f && (!year || year >= x.first_season && year <= x.last_season) ? [{ x, name, score: f + .5 + .4 * +(x.last_season === now) + Math.min(x.wins, 50) / 100 }] : [] }).sort((a, b) => b.score - a.score)
  const circuits = p.circuits.flatMap(({ x, words }) => { const f = every(words); return f ? [{ x, score: f + .6 + Math.min(x.races, 60) / 100 - (year ? 1.2 : 0) }] : [] }).sort((a, b) => b.score - a.score)
  out.push(...drivers.slice(0, 4).map(k => driverHit(k.x, now, k.score)), ...teams.slice(0, 3).map(k => teamHit(k.x, k.name, now, k.score)), ...circuits.slice(0, 3).map(k => circuitHit(k.x, p, k.score)))

  // a race fits by its name, place, country and winner; a driver who was racing that season also finds it, further down
  const named = rest.map(t => new Set(p.drivers.filter(k => best(t, k.words)).map(k => k.x.id))), top = drivers[0]
  const races = rest.length ? p.races.flatMap(({ x, words }) => {
    if (year && x.season !== year) return []
    let sum = 0, there = 0
    for (let i = 0; i < rest.length; i++) {
      const f = best(rest[i], words)
      if (f) { sum += f; there++ } else if (x.winners.some(w => named[i].has(w))) sum += 2.4
      else if ([...named[i]].some(w => { const k = p.people.get(w)!; return x.season >= k.first_season && x.season <= k.last_season })) sum += .6
      else return []
    }
    return there ? [{ x, score: sum / rest.length + (year ? 1.4 : 0) + (x.season - 1950) / 2000 + x.round / 1e5 }] : []
  }).sort((a, b) => b.score - a.score) : []
  out.push(...races.slice(0, year ? 5 : 4).map(k => raceHit(k.x, p, 'Races', k.score)))

  // around the best driver: this season, a title, the latest wins
  const lead = out.length ? out.reduce((a, b) => b.score > a.score ? b : a) : undefined
  if (top && lead?.id === 'd:' + top.x.id) {
    const x = top.x, name = family(x), titles = d.seasons.filter(s => s.champion?.id === x.id).sort((a, b) => b.season - a.season)
    const inSeason = (y: number, sub: string, score: number) => out.push(seasonHit(y, p, score, { id: `ds:${x.id}:${y}`, name: `${name} in ${y}`, sub }))
    if (year) { if (!races.length) inSeason(year, titles.some(s => s.season === year) ? 'World champion' : `The ${year} season`, top.score - .1) }
    else {
      if (x.position && x.last_season === now) {
        inSeason(now, `P${x.position} in the championship`, 1.9)
        const mates = d.drivers.filter(m => m !== x && m.position && m.last_season === now && m.team && m.team.id === x.team?.id)
        if (mates.length === 1) out.push({ ...pageHit(p.pages.find(k => k.v.id === 'teammates')!.v, p, 1.89, now), id: 'mate', group: 'In the seasons', name: `${name} against ${family(mates[0])}`, sub: `Teammates in ${now}` })
      }
      titles.filter(s => s.season !== now).slice(0, x.last_season === now ? 1 : 2).forEach((s, i) => inSeason(s.season, 'World champion', 1.8 - i / 100))
      const won = d.races.filter(r => r.winners.includes(x.id)).sort((a, b) => b.season - a.season || b.round - a.round).slice(0, 3)
      if (!races.length) won.forEach((r, i) => out.push(raceHit(r, p, 'Latest wins', 1.5 - i / 100)))
    }
  }
  if (year && teams.length && !races.length) { const t = teams[0]; out.push(seasonHit(year, p, t.score + .3, { id: `ts:${t.x.id}:${year}`, name: `${t.name} in ${year}`, sub: `The ${year} season` })) }

  // around the best race: its circuit, its season, the same race a year either side
  if (year && races.length && (!lead || lead.id.startsWith('r:'))) {
    const r = races[0].x, c = p.places.get(r.circuit_id)!
    if (!out.some(h => h.id === 'c:' + c.id)) out.push(circuitHit(c, p, 1.6))
    out.push(seasonHit(year, p, 1.5))
    for (const y of [year + 1, year - 1]) { const same = d.races.find(q => q.season === y && q.circuit_id === r.circuit_id && q.name === r.name); if (same) out.push(raceHit(same, p, 'Races', 1.4)) }
  }
  if (year && !rest.length) { out.push(seasonHit(year, p, 4.2)); const c = d.seasons.find(s => s.season === year)?.champion, x = c && p.people.get(c.id); if (x) out.push({ ...driverHit(x, now, 3), sub: `World champion in ${year}` }) }
  else if (!year && typed.length === 1 && /^\d{2,3}$/.test(typed[0])) d.seasons.filter(s => String(s.season).startsWith(typed[0])).sort((a, b) => b.season - a.season).slice(0, 10).forEach(s => out.push(seasonHit(s.season, p, 2 + s.season / 1e4)))

  // the site's own pages, alone, in a year, or for a race ("strategies monza 2024")
  for (const { v, label, also } of p.pages) {
    const fits = rest.map(t => Math.max(best(t, label), best(t, also) * .8)), sum = fits.reduce((a, b) => a + b, 0)
    if (rest.length && fits.every(Boolean)) { if (!year || v.since || year >= MEASURED) out.push(pageHit(v, p, sum / rest.length + .3 + rest.length / 10, v.since ? undefined : year)) }
    else if (!v.since && rest.some((t, i) => fits[i] && t.length > 3)) {
      const other = rest.filter((t, i) => !(fits[i] && t.length > 3))
      p.races.filter(({ x, words }) => x.season >= MEASURED && (!year || x.season === year) && other.every(t => best(t, words) || x.winners.some(w => best(t, wordsOf(p.people.get(w)?.name ?? '')))))
        .sort((a, b) => b.x.season - a.x.season || b.x.round - a.x.round).slice(0, 2).forEach(({ x }, i) => out.push({ ...pageHit(v, p, 3 + sum / 10 - i / 100, x.season, x), group: 'Pages' }))
    }
  }
  if (rest.length) {
    if (!year) for (const { s, words, also } of p.site) { const f = every([...words, ...also]); if (f) out.push({ id: 's:' + s.id, group: 'Pages', tag: 'Page', name: s.name, sub: s.sub, tile: { icon: s.icon }, pages: [{ label: 'Open', to: s.to }], score: (every(words) || f * .8) + .3, about: { title: s.name, text: s.sub } }) }
    if (!year) p.methods.flatMap(k => { const f = every(k.words); return f ? [{ k, f }] : [] }).sort((a, b) => b.f - a.f).slice(0, 3).forEach(({ k: { m }, f }) => out.push({ id: 'm:' + m.id, group: 'Cards', tag: m.area, name: m.card, sub: `${m.area === 'History' || m.area === 'Ratings' || m.area === 'Calendar' || m.area === 'Weekend' ? '' : 'Analysis, '}${m.area}`, tile: { icon: 'method' }, score: f - .2 + rest.length / 10,
      pages: [{ label: 'The card', to: m.at }, { label: 'How we measure it', to: '/methods#' + m.id }], about: { title: m.card, text: m.area } }))
  }
  const seen = new Set<string>(), many = new Map<string, number>()
  return out.sort((a, b) => b.score - a.score).filter(h => { const n = many.get(h.group) ?? 0; if (seen.has(h.id) || n >= (h.group === 'Seasons' ? 10 : 5)) return false; seen.add(h.id); many.set(h.group, n + 1); return true })
}

function driverHit(x: SearchDriver, now: number, score: number): Hit {
  const team = x.team && teamDisplayName(x.team.name, x.last_season), y = x.last_season, on = y === now, seasons = y - x.first_season + 1
  return { id: 'd:' + x.id, group: 'Drivers', tag: 'Driver', name: x.name, sub: `${on && team ? team + ' · ' : ''}${span(x.first_season, y)}`, tile: { number: x.number ?? x.name[0], team: x.team?.name, season: y }, score,
    about: { title: x.name, text: [x.nationality, on ? `since ${x.first_season}` : span(x.first_season, y), team].filter(Boolean).join(' · '), figures: x.wins || x.poles || x.titles ? [[x.titles, plural(x.titles, 'title')], [x.wins, plural(x.wins, 'win')], [x.poles, plural(x.poles, 'pole')]] : [[x.starts, plural(x.starts, 'start')], [seasons, plural(seasons, 'season') + (seasons > 1 ? ' from first to last' : '')]] },
    pages: [{ label: 'Career', to: '/history/drivers/' + x.id }, { label: `${y} season`, to: seasonPage(y, now) },
      ...(y >= MEASURED ? [{ label: 'Against teammates', to: `/analysis/${y}/teammates` }, { label: 'In another car', to: `/analysis/${y}/driver-swap?driver=${x.id}` }] : y >= GRAPH ? [{ label: 'Across eras', to: `/history/across-eras?a=${x.id}` }] : [])] }
}
function teamHit(x: SearchTeam, name: string, now: number, score: number): Hit {
  const y = x.last_season
  return { id: 't:' + x.id, group: 'Teams', tag: 'Team', name, sub: span(x.first_season, y), tile: { number: name[0], team: x.name, season: y }, score,
    about: { title: name, text: `${y === now ? `Since ${x.first_season}` : span(x.first_season, y)} · ${x.starts} ${plural(x.starts, 'start')}`, figures: [[x.titles, plural(x.titles, 'title')], [x.wins, plural(x.wins, 'win')], [x.poles, plural(x.poles, 'pole')]] },
    pages: [{ label: 'Among all constructors', to: '/history/constructors?q=' + encodeURIComponent(x.name) }, { label: `${y} season`, to: seasonPage(y, now) },
      ...(y >= MEASURED ? [{ label: 'Race pace', to: `/analysis/${y}/race-pace` }, { label: 'Car profile', to: `/analysis/${y}/car-profile` }] : [])] }
}
function circuitHit(x: SearchCircuit, p: Prepared, score: number): Hit {
  const last = p.d.races.filter(r => r.circuit_id === x.id).sort((a, b) => b.season - a.season || b.round - a.round)[0], where = [x.locality, x.country].filter(w => w && !x.name.includes(w)).join(', ')
  return { id: 'c:' + x.id, group: 'Circuits', tag: 'Circuit', name: x.name, sub: `${where ? where + ' · ' : ''}${x.races} ${plural(x.races, 'race')}`, tile: { drawing: x.drawing }, score,
    about: { title: x.name, text: `${x.races} ${plural(x.races, 'race')}${x.first_season && x.last_season ? `, ${span(x.first_season, x.last_season)}` : ''}` },
    pages: [{ label: 'The circuit', to: '/history/circuits/' + x.id }, ...(last ? [{ label: `${last.name.replace('Grand Prix', 'GP')} ${last.season}`, to: `/history/seasons/${last.season}/${last.round}` }] : []),
      ...(last && last.season >= MEASURED ? [{ label: 'What it asks for', to: `/analysis/${last.season}/car-profile` }, { label: 'Which cars it suits', to: `/analysis/${last.season}/circuit-fit` }] : [])] }
}
function raceHit(x: SearchRace, p: Prepared, group: string, score: number): Hit {
  const called = (id: string) => { const d = p.people.get(id); return d ? family(d) : id }
  const who = x.winners.map(called).join(' and '), second = x.second && called(x.second), gap = x.margin && /^\+?[\d.:]+$/.test(x.margin) ? x.margin.replace(/^\+/, '').replace(/^(\d+\.\d{3})$/, '$1 s') : null
  const date = new Date(x.date + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }), y = x.season
  return { id: `r:${y}:${x.round}`, group, tag: 'Race', name: `${x.name} ${y}`, sub: who ? `Won by ${who}` : `Round ${x.round}`, tile: { drawing: p.places.get(x.circuit_id)?.drawing ?? null }, score,
    about: { title: `${x.name.replace('Grand Prix', 'GP')} ${y}`, text: `Round ${x.round} · ${date}${who ? `. Won by ${who}${second && gap ? `, ${gap} from ${second}` : ''}` : ''}` },
    pages: [{ label: 'Result', to: `/history/seasons/${y}/${x.round}` }, ...(y >= MEASURED ? [['Race story', 'race-story'], ['Strategies', 'strategies'], ['Race pace', 'race-pace']].map(([label, v]) => ({ label, to: `/analysis/${y}/${v}?race=${x.round}` })).concat({ label: 'Driver ratings', to: `/ratings/${y}/${x.round}` })
      : [...(y >= CHANCES ? [{ label: 'Race story', to: `/analysis/${y}/race-story?race=${x.round}` }] : []), { label: `${y} season`, to: `/history/seasons/${y}` }, { label: 'The circuit', to: '/history/circuits/' + x.circuit_id }])] }
}
function seasonHit(y: number, p: Prepared, score: number, as?: { id: string; name: string; sub: string }): Hit {
  const s = p.d.seasons.find(q => q.season === y)!, now = y === p.now, first = s.champion ?? s.leader, line = `${s.rounds} races${first ? ` · ${first.name} ${s.champion ? 'champion' : 'leads'}` : ''}`
  return { id: 'y:' + y, group: as ? 'In the seasons' : 'Seasons', tag: 'Season', name: `${y} season`, sub: line, tile: { icon: 'columns' }, score, about: { title: `${y} season`, text: line },
    pages: [...(now ? [{ label: 'Championship', to: '/championship' }] : []), { label: now ? 'Race by race' : 'The season', to: `/history/seasons/${y}` }, ...(y >= MEASURED ? [{ label: 'Race pace', to: `/analysis/${y}/race-pace` }, { label: 'Teammates', to: `/analysis/${y}/teammates` }, { label: 'Ratings', to: `/ratings/${y}` }] : [])], ...as }
}
function pageHit(v: View, p: Prepared, score: number, y?: number, race?: SearchRace): Hit {
  const base = viewPath(v, { year: y ?? p.now }), last = p.latest, at = (r: SearchRace) => ({ label: `${r.name.replace('Grand Prix', 'GP')} ${r.season}`, to: `/analysis/${r.season}/${v.id}?race=${r.round}` })
  return { id: `v:${v.id}:${y ?? ''}:${race?.round ?? ''}`, group: 'Pages', tag: v.group === 'Compare' ? 'History' : v.group === 'All seasons' ? 'Ratings' : 'Analysis', name: v.label, sub: race ? `${race.name} ${race.season}` : y ? `${y} · ${v.line}` : v.line, tile: { icon: v.icon }, score, about: { title: v.label, text: v.line },
    pages: v.since ? [{ label: `Every ${v.of ?? 'season'} since ${v.since}`, to: base }] : [...(race ? [at(race)] : []), { label: `${y ?? p.now} season`, to: base }, ...(!race && (y ?? p.now) === last.season ? [at(last)] : [])] }
}
