import type { ReactNode } from 'react'
import type { SeasonRaces } from '../api/types/season-races'
import { raceCode } from '../championship/season'
import { Hold } from '../motion/Hold'

/** What a view gets: the season, the race chosen (`round`, and the data up to it as `asOf`) and the season's races. */
type Shown = { year: number; round?: number; asOf?: string; races: SeasonRaces['races'] }
type Draw = (p: Shown) => ReactNode

/** The small drawings of the views, in a 26 by 18 box. */
export const ICONS = { line: 'M2 14 8 8l5 4 6-8 7 3', columns: 'M3 16V9m6 7V4m6 12V7m6 9v-4', bars: 'M3 4h20M3 10h13M3 16h8', dots: 'M4 15h.1M10 9h.1M16 12h.1M22 4h.1', cross: 'M3 4c10 0 10 12 20 12M3 16C13 16 13 4 23 4' }

/** `line`: what the view holds, in a few words, in the search. `load`: fetches the view's code, when it is opened or pointed at. */
export type View = { id: string; group: 'Car' | 'Race' | 'Drivers'; label: string; line: string; icon: keyof typeof ICONS
  tag?: string; allTime?: boolean; since?: number; load: () => Promise<Draw> }

const pace = (session: 'race' | 'qualifying') => async (): Promise<Draw> => {
  const [{ PaceView }, { Development }, { SaturdaySunday }] = await Promise.all([import('./PaceView'), import('./Development'), import('./SaturdaySunday')])
  return ({ year, round, races }) => <>
    <Hold key={session} id={String(year)}><PaceView session={session} year={year} round={round} codes={new Map(races.map(r => [r.event.event_key, raceCode(r.event)]))}/></Hold>
    {session === 'race' && !round && <Hold id={String(year)}><Development year={year} races={races}/></Hold>}
    {session === 'race' && <SaturdaySunday year={year} round={round}/>}</>
}

/** Every analysis view, grouped: the car, the race, the drivers; each group in alphabetical order. Each works for a whole season or one race,
 *  those `allTime` for every season at once. */
export const views: View[] = [
  { id: 'car-profile', group: 'Car', label: 'Car profile', line: 'Straights, slow, medium and fast corners', icon: 'columns', load: () => import('./CarProfile').then(m => p => <m.CarProfile {...p}/>) },
  { id: 'circuit-fit', group: 'Car', label: 'Circuit fit', line: 'Which tracks suit which car', icon: 'dots', load: () => import('./CircuitFit').then(m => p => <m.CircuitFit year={p.year} round={p.round}/>) },
  { id: 'dominant-cars', group: 'Car', label: 'Dominant cars', allTime: true, since: 1950, line: 'The best car of every season', icon: 'bars', load: () => import('./DominantCars').then(m => () => <m.DominantCarsView/>) },
  { id: 'qualifying-pace', group: 'Car', label: 'Qualifying pace', line: 'One lap, with and without the driver', icon: 'bars', load: pace('qualifying') },
  { id: 'race-pace', group: 'Car', label: 'Race pace', line: 'A race distance, traffic taken out', icon: 'bars', load: pace('race') },
  { id: 'reliability', group: 'Car', label: 'Reliability', line: 'What broke, and how often', icon: 'columns', load: () => import('./Reliability').then(m => p => <m.Reliability year={p.year} round={p.round}/>) },
  { id: 'top-speed', group: 'Car', label: 'Top speed', line: 'Speed traps and the tow', icon: 'line', load: () => import('./TopSpeed').then(m => p => <m.TopSpeed {...p}/>) },
  { id: 'fastest-laps', group: 'Race', label: 'Fastest laps', line: 'Every driver’s best, sector by sector', icon: 'bars', load: () => import('./FastestLaps').then(m => p => <m.FastestLaps {...p}/>) },
  { id: 'overtaking', group: 'Race', label: 'Overtaking', line: 'Who passed, who was passed, where', icon: 'cross', load: () => import('./RaceEvents').then(m => p => <m.Overtaking {...p}/>) },
  { id: 'race-story', group: 'Race', label: 'Race story', line: 'Positions, gaps and lap times', icon: 'line', load: () => import('./RaceStory').then(m => p => <m.RaceStory {...p}/>) },
  { id: 'strategies', group: 'Race', label: 'Strategies', line: 'Every stint and stop', icon: 'bars', load: () => import('./RaceStory').then(m => p => <m.Strategies {...p}/>) },
  { id: 'tyres', group: 'Race', label: 'Tyre degradation', line: 'Time lost as the tyres age', icon: 'line', load: () => import('./Tyres').then(m => p => <m.Tyres {...p}/>) },
  { id: 'across-eras', group: 'Drivers', label: 'Across eras', allTime: true, line: 'Any two drivers since 1996', icon: 'cross', load: () => import('./AcrossEras').then(m => () => <m.AcrossErasView/>) },
  { id: 'best-drives', group: 'Drivers', label: 'Best drives', allTime: true, since: 2018, line: 'The best race of each season', icon: 'dots', load: () => import('./BestDrives').then(m => () => <m.BestDrivesView/>) },
  { id: 'champions', group: 'Drivers', label: 'Champions', allTime: true, since: 1950, line: 'Every title car since 1950', icon: 'columns', load: () => import('./Champions').then(m => () => <m.ChampionsView/>) },
  { id: 'cornering-style', group: 'Drivers', label: 'Cornering style', line: 'Brake, turn, throttle', icon: 'line', load: () => import('./CorneringStyle').then(m => p => <m.CorneringStyle {...p}/>) },
  { id: 'driver-swap', group: 'Drivers', label: 'Driver swap', tag: 'Experimental', line: 'Any driver in any car', icon: 'cross', load: () => import('./DriverSwap').then(m => p => <m.DriverSwapView year={p.year} round={p.round}/>) },
  { id: 'drivers', group: 'Drivers', label: 'Driver v Field', line: 'Every figure with its rank', icon: 'dots', load: () => import('./Field').then(m => p => <Hold id={p.year + (p.asOf ?? '')}><m.FieldView year={p.year} asOf={p.asOf}/></Hold>) },
  { id: 'rookies', group: 'Drivers', label: 'Rookies', allTime: true, since: 1980, line: 'First seasons, race by race', icon: 'line', load: () => import('./Rookies').then(m => () => <m.RookiesView/>) },
  { id: 'teammates', group: 'Drivers', label: 'Teammates', line: 'Every pair head to head', icon: 'bars', load: () => import('./Teammates').then(m => p => <Hold id={p.year + (p.asOf ?? '')}><m.TeammatesView {...p}/></Hold>) },
]
export const groups = ['Car', 'Race', 'Drivers'] as const
export const viewOf = (id: string | undefined) => views.find(v => v.id === (id ?? 'race-pace'))

const drawn = new Map<string, Draw>()
/** A view whose code is in. */
export const drawnView = (id: string) => drawn.get(id)
/** Fetches a view's code; the page opens the view once it is in. */
export async function readyView(id: string | undefined) {
  const view = viewOf(id)
  if (view && !drawn.has(view.id)) drawn.set(view.id, await view.load())
  return null
}
