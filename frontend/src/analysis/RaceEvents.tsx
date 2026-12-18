import { Hold } from '../motion/Hold'
import { Frames } from '../ui/Frames'
import { useState, type CSSProperties } from 'react'
import { Method } from '../ui/Method'
import { passesDrivers, passesEvery, passesRace } from '../methods/race'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty } from '../ui/States'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { eventKey, shortName } from '../seasons/shared'
import { SortHead } from './CarProfile'
import { NotFinished } from './NotFinished'
import { SafetyCars } from './SafetyCars'
import { PassPlacesCard } from './PassPlaces'
import { RacePassing, SeasonPassing } from './CircuitPassing'
import { Following } from './Following'
import { RaceStartCard, SeasonStartsCard } from './Starts'
import { GridFlag, PassBars } from './OvertakingViews'
import { PassLapsCard } from './PassLaps'
import { PassesPerRace } from './PassesPerRace'
import { PASS_ORDERS, SeasonPasses, type PassOrder } from './SeasonPasses'
import { PickRace, SessionSwitch, shownSession } from './RaceStory'
import { gridFlagTable, passesTable } from './tables'
import type { RaceSummary } from '../api/types/season-races'
import { tip } from '../ui/tip'

const reH = 'mb-2 text-[13px] tracking-[.06em] uppercase text-muted'
const reListLi = 'gap-x-2.5 gap-y-1 flex flex-wrap items-baseline text-[13.5px]'

const signed = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '±') + Math.abs(v)

/** The season: every race's passes and neutralisations, reliability by team, safety cars by circuit. */
export function SeasonEventsCards({ year, races }: { year: number; races: RaceSummary[] }) {
  const state = useApi(signal => api.seasonRaceEvents(year, signal), [year])
  if (year < 2018) return null
  if (state.status === 'loading') return <Frames of="race-events" year={year}/>
  if (state.status === 'error') return <Card className="champ-full" eyebrow="Race events" title={`${year} races`}><Empty>Nothing measured for {year} yet.</Empty></Card>
  const d = state.data
  const name = (key: string) => { const r = races.find(x => eventKey(year, x.event.round) === key); return r ? shortName(r.event.name) : key }
  return <>
    <NotFinished d={d} year={year} races={races}/>
    <SafetyCars d={d} year={year} races={races}/>
    <Card className="champ-full" eyebrow="Race events" title="Every race">
      <div className="tg-table-wrap"><table className="tg-table">
        <thead><tr><th>Race</th><th>Passes on track</th><th>Safety cars</th><th>Virtual</th><th>Red flags</th><th>Did not finish</th></tr></thead>
        <tbody>{d.races.map(r => <tr key={r.event_key + r.session}>
          <td>{name(r.event_key)}{r.session === 'sprint' && <small className="pit-n"> sprint</small>}</td>
          <td className="fl-num"><span className="mr-2 gap-0.5 overflow-hidden rounded-sm inline-flex h-2.5 bg-ink-7 min-w-20 w-22.5 align-middle"><i className="re-pass block h-full bg-ink opacity-75" style={{ width: `${r.passes / Math.max(...d.races.map(x => x.passes), 1) * 100}%` }}/></span>{r.passes}</td>
          <td className="fl-num">{r.sc || '–'}</td><td className="fl-num">{r.vsc || '–'}</td><td className="fl-num">{r.red || '–'}</td><td className="fl-num">{r.dnf || '–'}</td>
        </tr>)}</tbody></table></div>
      <Method m={passesEvery}/>
    </Card>
  </>
}

/** The Overtaking view: who made places on track, for a season or one race. */
export function Overtaking({ year, round, races }: { year: number; round?: number; races: RaceSummary[] }) {
  const [session, setSession] = useState<'Race' | 'Sprint'>('Race')
  if (year < 2018) return <Card className="champ-full" eyebrow="Overtaking" title={`${year}`}><Empty>Lap data starts in 2018.</Empty></Card>
  const race = races.find(r => r.event.round === round), shown = shownSession(race, session)
  return <Hold id={round == null ? 'season' : `${year}-${round}-${shown}`}>{round == null
    ? <><SeasonOvertaking year={year} races={races}/><Hold id={String(year)}><SeasonStartsCard year={year} races={races}/></Hold><Hold id={String(year)}><SeasonPassing year={year}/></Hold><Hold id={String(year)}><Following year={year} races={races}/></Hold><PickRace year={year} view="overtaking" races={races}/></>
    : <><div className="story-bar"><SessionSwitch race={race} session={shown} set={setSession}/></div><RaceOvertaking year={year} round={round} session={shown === 'Race' ? 'race' : 'sprint'}/></>}</Hold>
}

function SeasonOvertaking({ year, races }: { year: number; races: RaceSummary[] }) {
  const state = useApi(signal => api.seasonRaceEvents(year, signal), [year])
  const name = (key: string) => { const r = races.find(x => eventKey(year, x.event.round) === key); return r ? shortName(r.event.name) : key }
  const [order, setOrder] = useState<PassOrder>('Net')
  const [by, setBy] = useState('made')
  const [view, setView] = useState<'Chart' | 'Table'>('Chart')
  if (state.status === 'loading') return <Frames of="overtaking" year={year}/>
  if (state.status === 'error') return <Card className="champ-full" eyebrow="Overtaking" title={`${year}`}><Empty>Nothing measured for {year} yet.</Empty></Card>
  const key = (r: (typeof state.data.drivers)[number]) => by === 'lost' ? -r.passes_lost : by === 'net' ? r.passes_made - r.passes_lost
    : by === 'start' ? r.start_gained : by === 'per' ? r.passes_made / Math.max(r.races, 1) : r.passes_made
  const rows = [...state.data.drivers].sort((a, b) => key(b) - key(a))
  const best = (f: (r: (typeof rows)[number]) => number) => Math.max(...rows.map(f))
  return <><div className="mb-(--section-gap) gap-(--section-gap) grid grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] [&&]:upto-1100:grid-cols-[1fr]"><Card eyebrow="Overtaking" title={`${year}: places made on track`} table={view === 'Chart' ? passesTable(state.data) : undefined}
    actions={<>{view === 'Chart' && <Segments label="Order" options={PASS_ORDERS} value={order} change={setOrder}/>}<Segments label="View" options={['Chart', 'Table'] as const} value={view} change={setView}/></>}>
    {view === 'Chart' ? <SeasonPasses d={state.data} year={year} order={order}/> : <div className="tg-table-wrap"><table className="tg-table">
      <thead><tr><th>#</th><th>Driver</th><th>Races</th><SortHead id="made" by={by} set={setBy}>Passes made</SortHead><SortHead id="per" by={by} set={setBy}>Per race</SortHead>
        <SortHead id="lost" by={by} set={setBy}>Passed</SortHead><SortHead id="net" by={by} set={setBy}>Net</SortHead><SortHead id="start" by={by} set={setBy}>Places at the start</SortHead></tr></thead>
      <tbody>{rows.map((r, k) => <tr key={r.driver.id}>
        <td className="fl-num">{k + 1}</td>
        <td><span className="pace-team tint" style={colour(r.driver.team.name, year)}><i/>{r.driver.code}<small>{teamDisplayName(r.driver.team.name, year)}</small></span></td>
        <td className="fl-num pit-n">{r.races}</td>
        <td className={'fl-num' + (r.passes_made === best(x => x.passes_made) ? ' fl-best' : '') + (by === 'made' ? ' cp-sorted' : '')}>{r.passes_made}</td>
        <td className={'fl-num' + (by === 'per' ? ' cp-sorted' : '')}>{(r.passes_made / Math.max(r.races, 1)).toFixed(1)}</td>
        <td className={'fl-num' + (by === 'lost' ? ' cp-sorted' : '')}>{r.passes_lost}</td>
        <td className={'fl-num' + (by === 'net' ? ' cp-sorted' : '')}>{signed(r.passes_made - r.passes_lost)}</td>
        <td className={'fl-num' + (r.start_gained === best(x => x.start_gained) ? ' fl-best' : '') + (by === 'start' ? ' cp-sorted' : '')}>{signed(r.start_gained)}</td>
      </tr>)}</tbody></table></div>}
    <Method m={passesDrivers} c={{ chart: view === 'Chart' }}/>
  </Card>
  <PassesPerRace d={state.data} name={name}/></div></>
}

function RaceOvertaking({ year, round, session }: { year: number; round: number; session: 'race' | 'sprint' }) {
  const state = useApi(signal => api.raceEvents(eventKey(year, round), session, signal), [year, round, session])
  const [focus, setFocus] = useState('')
  const [view, setView] = useState<'Chart' | 'Table'>('Chart')
  if (state.status === 'loading') return <Frames of="overtaking-race" year={year}/>
  if (state.status === 'error') return <Card className="champ-full" eyebrow="Overtaking" title="Passes"><Empty>Not measured for this {session}.</Empty></Card>
  const d = state.data
  const team = (code: string) => d.drivers.find(r => r.driver.code === code)?.driver.team.name
  const mine = focus ? d.passes.filter(p => p.passer === focus || p.passed === focus) : []
  const pick = (c: string) => setFocus(focus === c ? '' : c)
  const passList = focus && <div className="pt-3 mt-3.5 border-t border-t-line"><h3 className={reH}>{focus}: every pass</h3>
    {mine.length === 0 ? <Empty>No passes on track either way.</Empty> : <ol className="gap-1.5 grid">{mine.map((p, k) => <li className={reListLi} key={k}>
      <span className="pit-n">lap {p.lap}</span>
      {p.passer === focus ? <span>passed <span className="pace-team tint" style={colour(team(p.passed), year) as CSSProperties}><i/>{p.passed}</span> for P{p.position}</span>
        : <span>passed by <span className="pace-team tint" style={colour(team(p.passer), year) as CSSProperties}><i/>{p.passer}</span>, down to P{p.position + 1}</span>}
    </li>)}</ol>}</div>
  return <>
    <Card className="champ-full" eyebrow="Each driver's race" title="Grid, lap one, flag" table={view === 'Chart' ? gridFlagTable(d) : undefined}
      actions={<><span className="pit-n mr-1.5 text-[11.5px]">{d.passes.length} passes on track · × did not finish</span><Segments label="View" options={['Chart', 'Table'] as const} value={view} change={setView}/></>}>
      {view === 'Chart' ? <div data-least="1100" className="gap-7 grid grid-cols-[minmax(0,.9fr)_minmax(0,1.1fr)] items-start [&&]:upto-1100:grid-cols-[1fr]"><GridFlag d={d} year={year} focus={focus} pick={pick}/><PassBars d={d} year={year} focus={focus} pick={pick}/></div>
        : <div className="tg-table-wrap"><table className="tg-table">
        <thead><tr><th>Driver</th><th>Grid</th><th>Lap 1</th><th>Finish</th><th>At the start</th><th>Passes made</th><th>Passed</th><th/></tr></thead>
        <tbody>{d.drivers.map(r => { const g = r.lap1 == null ? null : (r.grid ?? d.starters) - r.lap1
          return <tr key={r.driver.number} className={focus === r.driver.code ? 'cp-marked' : ''}>
            <td><span className="pace-team tint" style={colour(r.driver.team.name, year)}><i/>{r.driver.code}<small>{teamDisplayName(r.driver.team.name, year)}</small></span></td>
            <td className="fl-num">{r.pit_lane_start ? 'pit lane' : r.grid ?? '–'}</td><td className="fl-num">{r.lap1 ?? '–'}</td>
            <td className="fl-num">{r.cause ? <span className="pit-n" {...tip({ who: r.driver.code, side: r.cause_group === 'dns' ? 'did not start' : r.cause_group === 'dsq' ? 'disqualified' : 'stopped', text: r.cause })}>{r.cause_group === 'dns' ? 'DNS' : r.cause_group === 'dsq' ? 'DSQ' : 'out'}</span> : r.finish ?? '–'}</td>
            <td className={'fl-num' + (g != null && g > 0 ? ' re-up' : g != null && g < 0 ? ' re-down' : '')}>{g == null ? '–' : signed(g)}</td>
            <td className="fl-num">{r.passes_made || '–'}</td><td className="fl-num">{r.passes_lost || '–'}</td>
            <td><button type="button" className="px-2.5 py-0.5 rounded-pill border border-line bg-transparent text-muted text-[12px] [font-weight:inherit] cursor-pointer enabled:cursor-pointer aria-pressed:text-ink aria-pressed:font-bold" aria-pressed={focus === r.driver.code} onClick={() => setFocus(focus === r.driver.code ? '' : r.driver.code)}>{focus === r.driver.code ? 'Hide' : 'Show'} passes</button></td>
          </tr> })}</tbody></table></div>}
      {passList}
      <Method m={passesRace}/>
    </Card>
    <RaceStartCard year={year} round={round} session={session}/>
    <PassLapsCard d={d} focus={focus} year={year}/>
    {session === 'race' && <RacePassing year={year} round={round}/>}
    <PassPlacesCard d={d} session={session}/>
  </>
}
