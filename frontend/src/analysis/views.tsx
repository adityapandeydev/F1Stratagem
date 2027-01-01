import type { ReactNode } from 'react'
import type { SeasonRaces } from '../api/types/season-races'
import { raceCode } from '../championship/season'
import { Hold } from '../motion/Hold'

/** What a view gets: the season, the race chosen (`round`, and the data up to it as `asOf`) and the season's races. */
type Shown = { year: number; round?: number; asOf?: string; races: SeasonRaces['races'] }
type Draw = (p: Shown) => ReactNode

/** The small drawings of the views, in a 26 by 18 box. */
export const ICONS = { line: 'M2 14 8 8l5 4 6-8 7 3', columns: 'M3 16V9m6 7V4m6 12V7m6 9v-4', bars: 'M3 4h20M3 10h13M3 16h8', dots: 'M4 15h.1M10 9h.1M16 12h.1M22 4h.1', cross: 'M3 4c10 0 10 12 20 12M3 16C13 16 13 4 23 4' }

/** `line`: what the view holds, in a few words; `say`: a sentence under its picture in the menu. `since`: a view of every season at once,
 *  from that year; it stands in History (Compare) or beside the ratings (All seasons), the others in the Analysis. `load`: fetches the
 *  view's code, when it is opened or pointed at. `of`: what it holds every one of, when that is not the season. */
export type View = { id: string; group: typeof groups[number] | 'Compare' | 'All seasons'; label: string; line: string; say: string; icon: keyof typeof ICONS
  tag?: string; since?: number; of?: 'driver' | 'race'; load: () => Promise<Draw> }

const pace = (session: 'race' | 'qualifying') => async (): Promise<Draw> => {
  const [{ PaceView }, { Development }, { SaturdaySunday }, { Tenth }] = await Promise.all([import('./PaceView'), import('./Development'), import('./SaturdaySunday'), import('./tenth/Tenth')])
  const codes = (races: SeasonRaces['races']) => new Map(races.map(r => [r.event.event_key, raceCode(r.event)]))
  return ({ year, round, races }) => <>
    <Hold key={session} id={String(year)}><PaceView session={session} year={year} round={round} codes={codes(races)}/></Hold>
    {session === 'race' && !round && <Hold id={String(year)}><Development year={year} races={races}/></Hold>}
    {session === 'race' ? <SaturdaySunday year={year} round={round}/> : <Hold id={`${year}-${round ?? ''}`}><Tenth year={year} round={round} codes={codes(races)}/></Hold>}</>
}

export const groups = ['Car', 'Race', 'Drivers'] as const

/** Every view, grouped, each group in alphabetical order. A view of the Analysis works for a whole season or one race. */
export const views: View[] = [
  { id: 'car-profile', group: 'Car', label: 'Car profile', line: 'Straights and every kind of corner', say: 'How quick each car is on the straights and in every kind of corner.', icon: 'columns', load: () => import('./CarProfile').then(m => p => <m.CarProfile {...p}/>) },
  { id: 'circuit-fit', group: 'Car', label: 'Circuit fit', line: 'Which tracks suit which car', say: 'What each circuit asks for, and which cars have it.', icon: 'dots', load: () => import('./CircuitFit').then(m => p => <m.CircuitFit year={p.year} round={p.round}/>) },
  { id: 'qualifying-pace', group: 'Car', label: 'Qualifying pace', line: 'One lap, with and without the driver', say: 'Every car on one lap, with and without its drivers.', icon: 'bars', load: pace('qualifying') },
  { id: 'race-pace', group: 'Car', label: 'Race pace', line: 'A race distance, traffic taken out', say: 'Every car over a race distance, traffic taken out.', icon: 'bars', load: pace('race') },
  { id: 'reliability', group: 'Car', label: 'Reliability', line: 'What broke, and how often', say: 'What broke, where it sits on the car, and how often.', icon: 'columns', load: () => import('./Reliability').then(m => p => <m.Reliability year={p.year} round={p.round}/>) },
  { id: 'top-speed', group: 'Car', label: 'Top speed', line: 'Speed traps and the tow', say: 'Every car on the straight, the tow, gearing and drag.', icon: 'line', load: () => import('./TopSpeed').then(m => p => <m.TopSpeed {...p}/>) },
  { id: 'fastest-laps', group: 'Race', label: 'Fastest laps', line: 'Every driver’s best, sector by sector', say: 'Every driver’s best lap, and where the time was lost.', icon: 'bars', load: () => import('./FastestLaps').then(m => p => <m.FastestLaps {...p}/>) },
  { id: 'overtaking', group: 'Race', label: 'Overtaking', line: 'Who passed, who was passed, where', say: 'Every pass: who, on which lap and at which corner.', icon: 'cross', load: () => import('./RaceEvents').then(m => p => <m.Overtaking {...p}/>) },
  { id: 'race-story', group: 'Race', label: 'Race story', line: 'Positions, gaps and lap times', say: 'Every place on every lap, the gaps and the lap times.', icon: 'line', load: () => import('./RaceStory').then(m => p => <m.RaceStory {...p}/>) },
  { id: 'strategies', group: 'Race', label: 'Strategies', line: 'Every stint and stop', say: 'Every stint and every stop, and what each plan was worth.', icon: 'bars', load: () => import('./RaceStory').then(m => p => <m.Strategies {...p}/>) },
  { id: 'tyres', group: 'Race', label: 'Tyre degradation', line: 'Time lost as the tyres age', say: 'What a lap costs as the tyres age, by compound.', icon: 'line', load: () => import('./Tyres').then(m => p => <m.Tyres {...p}/>) },
  { id: 'cornering-style', group: 'Drivers', label: 'Cornering style', line: 'Brake, turn, throttle', say: 'How a driver brakes, turns and leaves a corner.', icon: 'line', load: () => import('./CorneringStyle').then(m => p => <m.CorneringStyle {...p}/>) },
  { id: 'driver-swap', group: 'Drivers', label: 'Driver swap', tag: 'Experimental', line: 'Any driver in any car', say: 'A driver of any season in any car: a what-if, not a forecast.', icon: 'cross', load: () => import('./DriverSwap').then(m => p => <m.DriverSwapView year={p.year} round={p.round}/>) },
  { id: 'drivers', group: 'Drivers', label: 'Driver v Field', line: 'Every figure with its rank', say: 'Every driver, measure by measure, against the field.', icon: 'dots', load: () => import('./Field').then(m => p => <Hold id={p.year + (p.asOf ?? '')}><m.FieldView year={p.year} asOf={p.asOf}/></Hold>) },
  { id: 'teammates', group: 'Drivers', label: 'Teammates', line: 'Every pair head to head', say: 'Every pair on one line, in qualifying and in the race.', icon: 'bars', load: () => import('./Teammates').then(m => p => <Hold id={p.year + (p.asOf ?? '')}><m.TeammatesView {...p}/></Hold>) },
  { id: 'across-eras', group: 'Compare', label: 'Across eras', since: 1996, line: 'Any two drivers since 1996', say: 'Two drivers of any year, linked by their teammates.', icon: 'cross', load: () => import('./AcrossEras').then(m => () => <m.AcrossErasView/>) },
  { id: 'champions', group: 'Compare', label: 'Champions', since: 1950, line: 'How hard each title was', say: 'Every title car, its rivals, and how hard the title was to win.', icon: 'columns', load: () => import('./Champions').then(m => () => <m.ChampionsView/>) },
  { id: 'comebacks', group: 'Compare', label: 'Comebacks', since: 1996, of: 'race', line: 'Wins from almost no chance', say: 'The wins that looked impossible, and the ones that were lost.', icon: 'line', load: () => import('./turning/Comebacks').then(m => () => <m.ComebacksView/>) },
  { id: 'dominant-cars', group: 'Compare', label: 'Dominant cars', since: 1950, line: 'The best car of every season', say: 'The best car of every season, and how much clear road it had.', icon: 'bars', load: () => import('./DominantCars').then(m => () => <m.DominantCarsView/>) },
  { id: 'rookies', group: 'Compare', label: 'Rookies', since: 1980, line: 'First seasons, race by race', say: 'Every first season since 1980, race by race.', icon: 'line', load: () => import('./Rookies').then(m => () => <m.RookiesView/>) },
  { id: 'strike-rate', group: 'Compare', label: 'Strike rate', since: 1950, of: 'driver', line: 'How often each driver won', say: 'Any careers side by side: who had won more after as many races, and how often.', icon: 'line', load: () => import('./strike/StrikeRate').then(m => () => <m.StrikeRateView/>) },
  { id: 'best-drives', group: 'All seasons', label: 'Best drives', since: 2018, line: 'The best race of each season', say: 'The best rated races of every season since 2018.', icon: 'dots', load: () => import('./BestDrives').then(m => () => <m.BestDrivesView/>) },
]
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
