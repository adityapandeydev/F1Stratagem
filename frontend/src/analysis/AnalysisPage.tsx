import { useTitle } from '../ui/title'
import { Hold } from '../motion/Hold'
import { Frames } from '../ui/Frames'
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty } from '../ui/States'
import { NotFound } from '../pages/NotFound'
import { ChampionshipPicker } from '../championship/ChampionshipPicker'
import { eventKey, seasonRaces, seasonsList, shortName } from '../seasons/shared'
import { TeammatesView } from './Teammates'
import { FieldView } from './Field'
import { PaceView } from './PaceView'
import { RaceStory, Strategies } from './RaceStory'
import { FastestLaps } from './FastestLaps'
import { Tyres } from './Tyres'
import { Development } from './Development'
import { SaturdaySunday } from './SaturdaySunday'
import { CarProfile } from './CarProfile'
import { CircuitFit } from './CircuitFit'
import { TopSpeed } from './TopSpeed'
import { Overtaking } from './RaceEvents'
import { Reliability } from './Reliability'
import { DriverSwapView } from './DriverSwap'
import { AcrossErasView } from './AcrossEras'
import { ChampionsView } from './Champions'
import { RookiesView } from './Rookies'
import { BestDrivesView } from './BestDrives'
import { CorneringStyle } from './CorneringStyle'
import { raceCode } from '../championship/season'
import '../championship/championship.css'
import '../history/history.css'
import './analysis.css'

const championshipClass = '[--c-soft:#e8344a] [--c-medium:#f2c230] [--c-hard:#e9edf2] [--c-intermediate:#3dbb5c] [--c-wet:#3a7fe0] [--c-unknown:#7b8494] light:[--c-soft:#d4213a] light:[--c-medium:#c99a00] light:[--c-hard:#9aa3ad] light:[--c-intermediate:#23964a] light:[--c-wet:#1f63c6] light:[--c-unknown:#8a93a3]'

type View = { id: string; group: 'Car' | 'Race' | 'Drivers'; label: string; lead: string; tag?: string; allTime?: boolean; since?: number }

/** Every analysis view, grouped: the car, the race, the drivers; each group's filters in alphabetical order. Each works for a whole season or one race. */
const views = ([
  { id: 'race-pace', group: 'Car', label: 'Race pace', lead: 'How fast each car really was over a race distance, from every clean lap: fuel, tyre age and compound taken out, traffic and safety cars left out.' },
  { id: 'qualifying-pace', group: 'Car', label: 'Qualifying pace', lead: "Each car's one-lap speed in qualifying, as its drivers drove it and with the drivers taken out." },
  { id: 'car-profile', group: 'Car', label: 'Car profile', lead: 'Where each car gains and loses time: straights against corners, slow, medium and fast corners, and every corner of the lap.' },
  { id: 'circuit-fit', group: 'Car', label: 'Circuit fit', lead: 'What each car is good at, which circuits that suits on paper, and what happened when it raced there.' },
  { id: 'top-speed', group: 'Car', label: 'Top speed', lead: "Every lap's top speed for each driver with the towed laps marked, gearing, and straight-line speed against corner speed." },
  { id: 'reliability', group: 'Car', label: 'Reliability', lead: 'How often each car broke down, what failed, and whose engine it was.' },
  { id: 'race-story', group: 'Race', label: 'Race story', lead: 'How the race unfolded: safety cars, retirements and penalties, positions lap by lap, the gaps to the leader, every clean lap time and two drivers side by side.' },
  { id: 'fastest-laps', group: 'Race', label: 'Fastest laps', lead: "Each driver's quickest lap of a session with its sectors and tyre, the best sectors, every part of qualifying and the speed traps." },
  { id: 'tyres', group: 'Race', label: 'Tyre degradation', lead: 'Time lost per lap of tyre age for every compound and every stint, with the fuel burn and the track rubbering in taken out, and who was easiest on the tyres.' },
  { id: 'strategies', group: 'Race', label: 'Strategies', lead: 'Every stint of the race: compounds, stop laps and what each strategy was worth.' },
  { id: 'overtaking', group: 'Race', label: 'Overtaking', lead: 'Who made up places on track and at the start, how hard each circuit is to pass at, and where the passes happen.' },
  { id: 'teammates', group: 'Drivers', label: 'Teammates', lead: 'Every pair of teammates head to head: who was ahead in qualifying and in the race, race by race.' },
  { id: 'drivers', group: 'Drivers', label: 'Driver v Field', lead: 'Every driver against the whole field, each figure with its rank, and the measured driver skills.' },
  { id: 'across-eras', group: 'Drivers', label: 'Across eras', allTime: true, lead: 'Any two drivers since 1996, each in a season you choose: who was quicker in the same car, what they were good at, what they won, and how we know. Then the fastest drivers of every era.' },
  { id: 'champions', group: 'Drivers', label: 'Champions', allTime: true, since: 1950, lead: "Every world champion's car against the field, how close the field was in each era, and any two or three champions side by side: what they won, and what they won it with." },
  { id: 'rookies', group: 'Drivers', label: 'Rookies', allTime: true, since: 1980, lead: 'How a driver learns: every first season, race by race, against an average driver or against the teammate in the same car.' },
  { id: 'best-drives', group: 'Drivers', label: 'Best drives', allTime: true, since: 2018, lead: 'The best single race anyone drove each season: what that car would normally have done from that place on the grid, and how far the driver went beyond it.' },
  { id: 'cornering-style', group: 'Drivers', label: 'Cornering style', lead: 'How each driver takes the slow and medium corners: how much speed he keeps to the slowest point, how soon he is back on full throttle, and how much speed he has at the exit. Same car, two drivers, two ways through a corner.' },
  { id: 'driver-swap', group: 'Drivers', label: 'Driver swap', tag: 'Experimental', lead: "Put any driver in any car: the car's pace with its own drivers taken out, the driver's measured skill put in." },
] as View[]).sort((a, b) => a.label.localeCompare(b.label))
const groups = ['Car', 'Race', 'Drivers'] as const

/** /analysis: the newest season. */
export function AnalysisIndex() {
  const seasons = useApi(seasonsList, [])
  const [search] = useSearchParams(), asked = search.get('view'), view = views.some(v => v.id === asked) ? asked : 'race-pace'
  const here = useLocation().pathname === '/analysis'  // while the page transition plays this panel is still mounted: redirect once only
  if (seasons.status === 'loading') return <main className={`championship analysis ${championshipClass}`}><Frames of="pace"/></main>
  if (!here) return null
  const latest = seasons.status === 'ok' ? Math.max(...seasons.data.seasons.map(s => s.season)) : new Date().getFullYear()
  return <Navigate replace to={`/analysis/${latest}/${view}`}/>
}

/** One analysis view for a season or one of its races (`?race=` round). */
export function AnalysisPage() {
  const params = useParams()
  const year = Number(params.season)
  const [search] = useSearchParams()
  const navigate = useNavigate()
  const seasons = useApi(seasonsList, [])
  const races = useApi(signal => seasonRaces(year, signal), [year])
  const view = views.find(v => v.id === (params.view ?? 'race-pace'))
  const at = races.status === 'ok' ? races.data.races.find(r => r.event.round === Number(search.get('race'))) : undefined
  useTitle(view && !view.allTime && (at ? `${shortName(at.event.name)} ${year}` : String(year)), view?.label)
  if (!Number.isInteger(year) || year < 1950 || year > 2100 || !view) return <NotFound/>
  const round = Number(search.get('race')) || undefined
  const list = races.status === 'ok' ? races.data.races : []
  const race = round ? list.find(r => r.event.round === round) : undefined
  const asOf = round ? eventKey(year, round) : undefined
  const query = round ? `?race=${round}` : ''
  // the driver swap keeps its picks when the race changes, and the driver when the season changes
  const keep = (round?: string) => {
    if (view.id !== 'driver-swap') return round ? '?race=' + round : ''
    const next = new URLSearchParams(search)
    if (round) next.set('race', round); else next.delete('race')
    const s = next.toString()
    return s ? '?' + s : ''
  }
  const keepDriver = () => {
    if (view.id !== 'driver-swap') return ''
    const next = new URLSearchParams()
    for (const k of ['driver', 'from']) { const v = search.get(k); if (v) next.set(k, v) }
    if (next.has('driver') && !next.has('from')) next.set('from', String(year))
    const s = next.toString()
    return s ? '?' + s : ''
  }
  const years = seasons.status === 'ok' ? [...seasons.data.seasons].map(s => s.season).sort((a, b) => a - b) : [year]
  return <main className={`championship analysis ${championshipClass}`} aria-labelledby="analysis-title">
    <header className="champ-heading items-end">
      <div>
        <p className="eyebrow">Analysis · {view.allTime ? `every season since ${view.since ?? 1996}` : race ? `${race.event.name} · Round ${round}` : `${year} season`}</p>
        <h1 className="gap-3.5 flex items-center" id="analysis-title">{view.label}{view.tag && <span className="px-3 py-1.25 rounded-[99px] border border-line text-muted text-[12px] font-bold tracking-[.12em] uppercase">{view.tag}</span>}</h1>
        <p className="mt-2.5 max-w-[64ch] text-muted text-[15px] leading-[1.55]">{view.lead}</p>
      </div>
      {!view.allTime && <div className="champ-actions analysis-pickers gap-2 flex items-center justify-end relative z-3 [&&]:upto-1080:justify-start">
        <span className="season-pick">
          <ChampionshipPicker docked={false} label="Season" caption={`Season ${year}`} value={String(year)}
            options={years.map(y => ({ id: String(y), label: String(y) }))} onChange={k => navigate(`/analysis/${k}/${view.id}${keepDriver()}`)}/>
        </span>
        <ChampionshipPicker docked={false} label="Race" caption={race ? shortName(race.event.name) : 'Whole season'} value={round ? String(round) : ''}
          options={[{ id: '', label: 'Whole season' }, ...[...list].reverse().map(r => ({ id: String(r.event.round), label: shortName(r.event.name), detail: 'R' + r.event.round }))]}
          onChange={k => navigate(`/analysis/${year}/${view.id}${keep(k)}`)}/>
      </div>}
    </header>
    <nav className="gap-x-6.5 gap-y-2.5 flex flex-wrap" aria-label="Analysis views">
      {groups.map(g => <div key={g} className="gap-1.75 grid">
        <span className="pl-1 text-[color:var(--quiet,var(--muted))] text-[10.5px] font-bold tracking-[.16em] uppercase">{g}</span>
        <div className="gap-2 flex flex-wrap">{views.filter(v => v.group === g).map(v =>
          <Link key={v.id} to={`/analysis/${year}/${v.id}${query}`} className="px-4.5 py-2.5 gap-2 rounded-[99px] border border-line inline-flex items-center bg-surface text-muted text-[14px] font-semibold transition-[color,background,border-color] duration-200 hover:border-muted hover:text-ink aria-[current=page]:bg-ink [&&]:aria-[current=page]:border-ink [&&]:aria-[current=page]:text-canvas" aria-current={v.id === view.id ? 'page' : undefined}>
            {v.label}</Link>)}</div>
      </div>)}
    </nav>
    {view.id === 'race-pace' || view.id === 'qualifying-pace'
      ? <><Hold key={view.id} id={String(year)}><PaceView session={view.id === 'race-pace' ? 'race' : 'qualifying'} year={year} round={round}
        codes={new Map(list.map(r => [r.event.event_key, raceCode(r.event)]))}/></Hold>
        {view.id === 'race-pace' && !round && <Hold id={String(year)}><Development year={year} races={list}/></Hold>}
        {view.id === 'race-pace' && <SaturdaySunday year={year} round={round}/>}</>
      : view.id === 'car-profile' ? <CarProfile year={year} round={round} races={list}/>
      : view.id === 'circuit-fit' ? <CircuitFit year={year} round={round}/>
      : view.id === 'top-speed' ? <TopSpeed year={year} round={round} races={list}/>
      : view.id === 'reliability' ? <Reliability year={year} round={round}/>
      : view.id === 'overtaking' ? <Overtaking year={year} round={round} races={list}/>
      : view.id === 'race-story' ? <RaceStory year={year} round={round} races={list}/>
      : view.id === 'fastest-laps' ? <FastestLaps year={year} round={round} races={list}/>
      : view.id === 'tyres' ? <Tyres year={year} round={round} races={list}/>
      : view.id === 'strategies' ? <Strategies year={year} round={round} races={list}/>
      : view.id === 'teammates' ? <Hold id={year + (asOf ?? '')}><TeammatesView year={year} asOf={asOf} round={round} races={list}/></Hold>
      : view.id === 'drivers' ? <Hold id={year + (asOf ?? '')}><FieldView year={year} asOf={asOf}/></Hold>
      : view.id === 'driver-swap' ? <DriverSwapView year={year} round={round}/>
      : view.id === 'cornering-style' ? <CorneringStyle year={year} round={round} races={list}/>
      : view.id === 'across-eras' ? <AcrossErasView/>
      : view.id === 'champions' ? <ChampionsView/>
      : view.id === 'rookies' ? <RookiesView/>
      : view.id === 'best-drives' ? <BestDrivesView/>
      : <Card className="champ-full" eyebrow={view.group} title={view.label}>
        <Empty>Not published yet: this view is being built. {view.lead}</Empty>
      </Card>}
  </main>
}
