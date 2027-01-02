import { groups, readyView, views, type View } from '../analysis/views'
import type { DrawingId } from './Drawings'
import { load } from './load'

/** The site's tabs, in order, and everything in them. One question per tab, so nothing fits in two: what is happening now, where
 *  the season stands, why a race or season went as it did, how good the drivers were, all seasons together, what fans make. */
export type TabId = 'weekend' | 'season' | 'analysis' | 'ratings' | 'history' | 'community'

/** A page as the menu shows it. `say`: a sentence under its picture. `credit`: whose map the picture shows. */
export type Place = { id: string; label: string; line: string; say: string; to: string; drawing: DrawingId; credit?: string; load: () => Promise<unknown> }
export type Group = { label: string; places: Place[] }
/** `path`: where the tab opens the first time. `drawing`: its sign in the bar of a phone. */
export type Tab = { id: TabId; label: string; path: string; drawing: DrawingId; load: () => Promise<unknown>; say?: string }

export const tabs: Tab[] = [
  { id: 'weekend', label: 'Weekend', path: '/', drawing: 'laps', load: load.weekend },
  { id: 'season', label: 'Season', path: '/championship', drawing: 'championship', load: load.championship, say: 'Points, results and dates of the season' },
  { id: 'analysis', label: 'Analysis', path: '/analysis', drawing: 'race-pace', load: load.analysis, say: 'One race or one season, measured' },
  { id: 'ratings', label: 'Ratings', path: '/ratings', drawing: 'best-drives', load: load.ratings, say: 'The only place with a score for a driver' },
  { id: 'history', label: 'History', path: '/history/seasons', drawing: 'cup', load: load.seasons, say: 'Everything since 1950, no race to pick' },
  { id: 'community', label: 'Community', path: '/community', drawing: 'calendar', load: load.community, say: 'What fans make, and what is new' },
]

/** The season and race an analysis was last read for: another view keeps them. */
export type Stay = { year: number; round?: number }
export function stayOf(pathname: string, search: string): Stay | null {
  const q = new URLSearchParams(search), lap = pathname === '/laps' && q.get('e')?.match(/^(\d{4})-(\d{2})$/)
  if (lap) return { year: Number(lap[1]), round: Number(lap[2]) }
  const m = pathname.match(/^\/analysis\/(\d{4})(?:\/|$)/)
  return m && { year: Number(m[1]), round: Number(q.get('race')) || undefined }
}

/** The address of a view. Those of all seasons need no season; without one named, the others open on the newest. */
export const viewPath = (v: View, stay?: Stay | null) => v.group === 'Compare' ? `/history/${v.id}` : v.group === 'All seasons' ? `/ratings/${v.id}`
  : stay ? `/analysis/${stay.year}/${v.id}${stay.round ? `?race=${stay.round}` : ''}` : `/analysis?view=${v.id}`
export const viewPlace = (v: View, stay?: Stay | null): Place => ({ id: v.id, label: v.label, line: v.line, say: v.say, to: viewPath(v, stay), drawing: v.id as DrawingId, load: () => readyView(v.id) })
const placesOf = (group: View['group'], stay?: Stay | null) => views.filter(v => v.group === group).map(v => viewPlace(v, stay))

/** The first season with measured laps. */
const LAPS = 2018
/** The lap explorer stands among the views of the drivers and keeps the race too. */
const lapExplorer = (stay?: Stay | null): Place => ({ id: 'laps', label: 'Lap explorer', line: 'Two laps side by side in 3D', say: 'Two or three laps on the real circuit, and where the time went.', drawing: 'laps', credit: '© OpenStreetMap contributors', load: load.laps,
  to: stay && stay.year >= LAPS ? stay.round ? `/laps?y=${stay.year}&e=${stay.year}-${String(stay.round).padStart(2, '0')}` : `/laps?y=${stay.year}` : '/laps' })

/** The analysis: the car, the race, the drivers; each group in alphabetical order. */
export const analysisGroups = (stay?: Stay | null): (Group & { label: typeof groups[number] })[] => groups.map(label => ({ label,
  places: (label === 'Drivers' ? [...placesOf(label, stay), lapExplorer(stay)] : placesOf(label, stay)).sort((a, b) => a.label.localeCompare(b.label)) }))

export const historyGroups: Group[] = [
  { label: 'Browse', places: [
    { id: 'seasons', label: 'Seasons', line: 'Every champion since 1950', say: 'Every title since 1950, and every run of titles.', to: '/history/seasons', drawing: 'seasons', load: load.seasons },
    { id: 'drivers', label: 'Drivers', line: 'Every career as one line', say: 'Everyone who started a race, season by season.', to: '/history/drivers', drawing: 'careers', load: load.directory },
    { id: 'constructors', label: 'Constructors', line: 'Every team there has been', say: 'Every team, from its first season to its last.', to: '/history/constructors', drawing: 'constructors', load: load.directory },
    { id: 'engines', label: 'Engines', line: 'Who powered whom', say: 'Every engine maker, and how often cars broke down.', to: '/history/engines', drawing: 'engines', load: load.directory },
    { id: 'nations', label: 'Nations', line: 'Points by flag', say: 'Every nationality on the grid, season by season.', to: '/history/nations', drawing: 'nations', load: load.directory },
    { id: 'circuits', label: 'Circuits', line: 'Every track, and who won there', say: 'Every circuit with its map, its layouts and its races.', to: '/history/circuits', drawing: 'circuits', load: load.circuits },
  ] },
  { label: 'Compare', places: placesOf('Compare') },
  { label: 'Records', places: [
    { id: 'record-drivers', label: 'Drivers', line: 'Who holds what, and who is next', say: 'Every record of the drivers, and who held it when.', to: '/history/records/drivers', drawing: 'records', load: load.records },
    { id: 'record-constructors', label: 'Constructors', line: 'The records of the teams', say: 'Every record of the teams, and who held it when.', to: '/history/records/constructors', drawing: 'records', load: load.records },
    { id: 'record-engines', label: 'Engines', line: 'The records of the engine makers', say: 'Every record of the engine makers, and who held it when.', to: '/history/records/engines', drawing: 'records', load: load.records },
    { id: 'record-nations', label: 'Nations', line: 'The records by flag', say: 'Every record of the nations, and who held it when.', to: '/history/records/nations', drawing: 'records', load: load.records },
    { id: 'record-rewatch', label: 'Rewatch', line: 'The races worth watching again', say: 'Thrillers, comebacks and masterclasses, the results hidden until you ask.', to: '/history/records/rewatch', drawing: 'rewatch', load: load.rewatch },
  ] },
]

/** What a tab's menu holds. The weekend is one page and has none. */
export function menuOf(tab: TabId, stay?: Stay | null): Group[] {
  switch (tab) {
    case 'weekend': return []
    case 'season': return [
      { label: 'The title', places: [
        { id: 'championship', label: 'Championship', line: 'Drivers, teams, engines, nations', say: 'The standings after any round, and who can still win the title.', to: '/championship', drawing: 'championship', load: load.championship },
        { id: 'without-luck', label: 'Without luck', line: 'The title, had nothing gone wrong', say: 'Breakdowns, slow stops and safety cars taken out, and who is champion then.', to: '/season/without-luck', drawing: 'without-luck', load: load.withoutLuck },
      ] },
      { label: 'The year', places: [
        { id: 'races', label: 'Race by race', line: 'Every result of the season', say: 'Every race with its podium, and the ones still to come.', to: '/season/races', drawing: 'races', load: load.races },
        { id: 'calendar', label: 'Calendar', line: 'Round by round on the globe', say: 'Every round on the globe, and what changed since it was published.', to: '/calendar', drawing: 'calendar', load: load.calendar },
      ] },
    ]
    case 'analysis': return analysisGroups(stay)
    case 'ratings': return [
      { label: 'One season', places: [
        { id: 'season-ratings', label: 'Season ratings', line: 'Every driver, every race', say: 'What each driver did with the car they had.', to: '/ratings', drawing: 'season-ratings', load: load.ratings },
        { id: 'race-ratings', label: 'Race ratings', line: 'The latest race, driver by driver', say: 'One race taken apart, drive by drive.', to: '/ratings/latest', drawing: 'race-ratings', load: load.ratings },
        { id: 'head-to-head', label: 'Head to head', line: 'Any two drivers of a season', say: 'Two drivers, race by race.', to: '/ratings#card=head-to-head', drawing: 'teammates', load: load.ratings },
      ] },
      { label: 'All seasons', places: [
        { id: 'all-time', label: 'All time', line: 'Since 1950, peak and current', say: 'One rating for a whole career, from every race since 1950.', to: '/ratings/all-time', drawing: 'champions', load: load.ratings },
        ...placesOf('All seasons'),
      ] },
    ]
    case 'history': return historyGroups
    case 'community': return [
      { label: 'Fans', places: [
        { id: 'fan-calendars', label: 'Fan calendars', line: 'Seasons built by fans', say: 'Every published calendar, and who would win it.', to: '/community#card=co-fans', drawing: 'seasons', load: load.community },
        { id: 'build', label: 'Build a calendar', line: 'From this season or from nothing', say: 'Place every race yourself, then race it with today’s cars.', to: '/calendar/build', drawing: 'build', load: load.builder },
      ] },
      { label: 'New', places: [
        { id: 'car-updates', label: 'Car updates', line: 'New parts at every weekend', say: 'What each team brought, on a car seen from above.', to: '/community#card=co-updates', drawing: 'car-updates', load: load.community },
      ] },
    ]
  }
}

/** The tab a page belongs to. `running`: the season under way; its races belong to the Season tab, those of older ones to History. */
export function tabOf(pathname: string, running: number | null): TabId | null {
  const at = (p: string) => pathname === p || pathname.startsWith(p + '/')
  if (pathname === '/') return 'weekend'
  if (at('/community') || at('/calendar/build')) return 'community'
  if (at('/championship') || at('/season') || at('/calendar') || running != null && at(`/history/seasons/${running}`)) return 'season'
  if (at('/analysis') || at('/laps')) return 'analysis'
  if (at('/ratings')) return 'ratings'
  return at('/history') ? 'history' : null
}

/** The page of the menu that is open, by its address. */
export function placeOf(pathname: string): string | null {
  const [, a, b, c] = pathname.split('/')
  if (a === 'analysis') return c ?? 'race-pace'
  if (a === 'ratings') return b === 'all-time' || b === 'best-drives' ? b : c ? 'race-ratings' : 'season-ratings'
  if (a === 'history') return b === 'records' ? `record-${c ?? 'drivers'}` : b ?? 'seasons'
  if (a === 'season') return b === 'without-luck' ? b : 'races'
  if (a === 'calendar') return b === 'build' ? 'build' : 'calendar'
  if (a === 'community') return b === 'calendars' ? 'fan-calendars' : null
  return a || null
}

const last = new Map<TabId, string>()
let stayed: Stay | null = null
/** Notes the page just opened: its tab leads back to it, and the analysis keeps its season and race. */
export function visited(tab: TabId, pathname: string, search: string) {
  if (pathname !== '/analysis') last.set(tab, pathname + search)
  stayed = stayOf(pathname, search) ?? stayed
}
/** The page of a tab that was open last in this visit. */
export const lastOf = (tab: Tab) => last.get(tab.id) ?? tab.path
export const staying = () => stayed
/** A page that opens on a race of its own (the lap explorer) says which. */
export const stayOn = (s: Stay) => { stayed = s }
