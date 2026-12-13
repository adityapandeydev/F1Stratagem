import { useState, type CSSProperties } from 'react'
import { Method } from '../ui/Method'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, Loading } from '../ui/States'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { eventKey, shortName } from '../seasons/shared'
import { SortHead } from './CarProfile'
import { RaceHighlights } from './RaceHighlights'
import { PassPlacesCard } from './PassPlaces'
import { RacePassing, SeasonPassing } from './CircuitPassing'
import { GridFlag, PassBars, PassLaps, PassesPerRace, SeasonPassBars } from './OvertakingViews'
import { PickRace, SessionSwitch, shownSession } from './RaceStory'
import type { RaceSummary } from '../api/types/season-races'
import type { RacePenalty } from '../api/types/event-race-events'

const reH = 'mb-2 text-[13px] tracking-[.06em] uppercase text-muted'
const reListLi = 'gap-x-2.5 gap-y-1 flex flex-wrap items-baseline text-[13.5px]'
const reBar = 'gap-0.5 overflow-hidden rounded-sm flex h-2.5 bg-ink-7 min-w-20'

const sentence = (s: string) => s ? s.charAt(0) + s.slice(1).toLowerCase() : ''
const signed = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '±') + Math.abs(v)

export function penaltyName(p: RacePenalty): string {
  switch (p.kind) {
    case 'time': return `${p.seconds ?? ''} s time penalty`
    case 'drive_through': return 'Drive-through'
    case 'stop_go': return `${p.seconds ? p.seconds + ' s ' : ''}stop-and-go`
    case 'black_flag': return 'Black flag (disqualified)'
    case 'damage_flag': return 'Black and orange flag (damaged car)'
    case 'warning': return 'Black and white flag (warning)'
    case 'reprimand': return 'Reprimand'
    case 'grid': return `${p.places ?? ''}-place grid penalty`
    case 'back_of_grid': return 'Start from the back of the grid'
    case 'pit_lane_start': return 'Pit lane start'
  }
  return p.kind
}

/** One race: neutralisations, the start, retirements and penalties. */
export function RaceSummaryCard({ year, round, session }: { year: number; round: number; session: 'race' | 'sprint' }) {
  const state = useApi(signal => api.raceEvents(eventKey(year, round), session, signal), [year, round, session])
  if (state.status === 'loading') return <Loading/>
  if (state.status === 'error') return <Card className="champ-full" eyebrow="Race summary" title="The details"><Empty>Not measured for this {session}.</Empty></Card>
  const d = state.data
  const starters = d.drivers.filter(r => r.cause_group !== 'dns')
  const gain = (r: (typeof d.drivers)[number]) => r.lap1 == null ? null : (r.grid ?? d.starters) - r.lap1
  const start = starters.filter(r => gain(r) != null).sort((a, b) => gain(b)! - gain(a)!)
  const out = d.drivers.filter(r => r.cause).sort((a, b) => (a.laps ?? -1) - (b.laps ?? -1))
  const pens = d.penalties.filter(p => p.kind !== 'warning')
  const warnings = d.penalties.filter(p => p.kind === 'warning').length
  const team = (code: string) => d.drivers.find(r => r.driver.code === code)?.driver.team.name
  const who = (code: string) => <span className="pace-team tint" style={colour(team(code), year)}><i/>{code}</span>
  return <Card className="champ-full" eyebrow="Race summary" title="The details">
    <RaceHighlights d={d} year={year} session={session}/>
    <p className="mt-1 mb-3.5 text-muted"><b className="text-ink">{d.starters}</b> starters · <b className="text-ink">{d.drivers.filter(r => !r.cause).length}</b> finished · <b className="text-ink">{d.passes.length}</b> passes on track ·{' '}
      <b className="text-ink">{d.neutral.filter(n => n.kind === 'sc').length}</b> safety car{d.neutral.filter(n => n.kind === 'sc').length === 1 ? '' : 's'} ·{' '}
      <b className="text-ink">{d.neutral.filter(n => n.kind === 'vsc').length}</b> virtual · <b className="text-ink">{d.neutral.filter(n => n.kind === 'red').length}</b> red flag{d.neutral.filter(n => n.kind === 'red').length === 1 ? '' : 's'}</p>
    <div className="gap-5.5 grid grid-cols-3 [&&]:upto-1000:grid-cols-[1fr]">
      <section><h3 className={reH}>The start</h3>
        {start.length === 0 ? <Empty>No lap 1 positions.</Empty> : <ol className="gap-1.5 grid">{[...start.slice(0, 3), ...start.slice(-3).filter(r => !start.slice(0, 3).includes(r))].map(r =>
          <li className={reListLi} key={r.driver.number}>{who(r.driver.code)}<span className="pit-n">{r.pit_lane_start ? 'pit lane' : `P${r.grid}`} → P{r.lap1}</span>
            <b className={'fl-num [&.re-down]:text-muted' + (gain(r)! > 0 ? ' re-up' : gain(r)! < 0 ? ' re-down' : '')}>{signed(gain(r)!)}</b></li>)}</ol>}
        <Method>Places gained from the grid (after penalties) to the end of lap 1. The three who gained most and the three who lost most.</Method></section>
      <section><h3 className={reH}>Out of the race</h3>
        {out.length === 0 ? <Empty>Every starter finished.</Empty> : <ol className="gap-1.5 grid">{out.map(r =>
          <li className={reListLi} key={r.driver.number}>{who(r.driver.code)}<span className="pit-n">{r.cause_group === 'dns' ? 'did not start' : r.cause_group === 'dsq' ? 'disqualified' : `lap ${(r.laps ?? 0) + 1}`}</span>
            <span className={'re-cause text-[13px] [&.re-car]:text-[#d9a91a] [&&]:[&.re-other]:text-muted [&&]:[&.re-incident]:text-muted re-' + r.cause_group}>{r.cause}</span></li>)}</ol>}
        <Method>Accidents and collisions in grey, car failures in amber. Causes as recorded for the race.</Method></section>
      <section><h3 className={reH}>Penalties</h3>
        {pens.length === 0 ? <Empty>No penalties.</Empty> : <ol className="gap-1.5 grid">{pens.map((p, k) =>
          <li className={reListLi} key={k}>{who(p.code)}<span className="pit-n">{p.lap != null ? `lap ${p.lap}` : 'grid'}</span>
            <span>{penaltyName(p)}{p.reason && <small className="text-muted"> · {sentence(p.reason)}</small>}</span></li>)}</ol>}
        <Method>From race control during the {session}, and grid penalties served here.{warnings > 0 && ` Also ${warnings} black and white flag${warnings === 1 ? '' : 's'} (warnings, mostly track limits).`} Penalties given after the {session} are in the final result but not listed here.</Method></section>
    </div>
  </Card>
}

/** The season: every race's passes and neutralisations, reliability by team, safety cars by circuit. */
export function SeasonEventsCards({ year, races }: { year: number; races: RaceSummary[] }) {
  const state = useApi(signal => api.seasonRaceEvents(year, signal), [year])
  const [by, setBy] = useState('car')
  if (year < 2018) return null
  if (state.status === 'loading') return <Loading/>
  if (state.status === 'error') return <Card className="champ-full" eyebrow="Race events" title={`${year} races`}><Empty>Nothing measured for {year} yet.</Empty></Card>
  const d = state.data
  const name = (key: string) => { const r = races.find(x => eventKey(year, x.event.round) === key); return r ? shortName(r.event.name) : key }
  const rel = [...d.reliability].sort((a, b) => by === 'name' ? teamDisplayName(a.team.name, year).localeCompare(teamDisplayName(b.team.name, year))
    : by === 'incident' ? b.incident - a.incident : by === 'all' ? (b.incident + b.car + b.other) - (a.incident + a.car + a.other) : b.car - a.car)
  const most = Math.max(...d.reliability.map(t => t.incident + t.car + t.other), 1)
  return <>
    <div className="pace-pair">
      <Card eyebrow="Reliability" title="Cars that did not finish">
        <div className="tg-table-wrap"><table className="tg-table re-rel">
          <thead><tr><SortHead id="name" by={by} set={setBy}>Team</SortHead><th>Starts</th><SortHead id="car" by={by} set={setBy}>Car failures</SortHead>
            <SortHead id="incident" by={by} set={setBy}>Accidents</SortHead><SortHead id="all" by={by} set={setBy}>All</SortHead><th/></tr></thead>
          <tbody>{rel.map(t => <tr key={t.team.name}>
            <td><span className="pace-team tint" style={colour(t.team.name, year)}><i/>{teamDisplayName(t.team.name, year)}</span></td>
            <td className="fl-num pit-n">{t.starts}</td>
            <td className={'fl-num' + (by === 'car' ? ' cp-sorted' : '')}>{t.car}</td><td className={'fl-num' + (by === 'incident' ? ' cp-sorted' : '')}>{t.incident}</td>
            <td className={'fl-num' + (by === 'all' ? ' cp-sorted' : '')}>{t.incident + t.car + t.other}</td>
            <td className="w-[30%]"><span className={reBar}><i className="re-car block h-full bg-[#d9a91a]" style={{ width: `${t.car / most * 100}%` }}/><i className="re-incident block h-full bg-ink-45" style={{ width: `${t.incident / most * 100}%` }}/><i className="re-other block h-full bg-ink-20" style={{ width: `${t.other / most * 100}%` }}/></span></td>
          </tr>)}</tbody></table></div>
        <p className="pace-legend"><span><i className="re-key re-car mr-1.5 bg-[#d9a91a] inline-block align-[-1px]"/>Car failure</span><span><i className="re-key re-incident mr-1.5 bg-ink-45 inline-block align-[-1px]"/>Accident or collision</span><span><i className="re-key re-other mr-1.5 bg-ink-20 inline-block align-[-1px]"/>Disqualified or withdrew</span></p>
        <Method>Grands prix only (sprints left out). A car that did not start is not counted.</Method>
      </Card>
      <Card eyebrow="Neutralisations" title="Safety cars by circuit">
        <ol className="gap-1.5 grid">{d.circuits.map(c => <li className="gap-2.5 grid grid-cols-[minmax(120px,1.3fr)_minmax(80px,1.4fr)_48px_minmax(110px,1fr)] items-center text-[13.5px]" key={c.circuit_id}>
          <span className="truncate">{c.name}</span>
          <span className={reBar}><i className="re-sc bg-[#d9a91a] block h-full" style={{ width: `${c.any / c.races * 100}%` }}/></span>
          <b className="fl-num">{Math.round(c.any / c.races * 100)} %</b>
          <small className="pit-n">{c.any} of {c.races} · {[c.sc && `${c.sc} SC`, c.vsc && `${c.vsc} VSC`, c.red && `${c.red} red`].filter(Boolean).join(', ') || 'none'}</small>
        </li>)}</ol>
        <Method>The circuits of {year}: the share of their grands prix from 2018 up to {year} with a safety car, a virtual safety car or a red flag
          (each counted once per race; the numbers after: races with each kind). Few races per circuit, so these are rough.</Method>
      </Card>
    </div>
    <Card className="champ-full" eyebrow="Race events" title="Every race">
      <div className="tg-table-wrap"><table className="tg-table">
        <thead><tr><th>Race</th><th>Passes on track</th><th>Safety cars</th><th>Virtual</th><th>Red flags</th><th>Did not finish</th></tr></thead>
        <tbody>{d.races.map(r => <tr key={r.event_key + r.session}>
          <td>{name(r.event_key)}{r.session === 'sprint' && <small className="pit-n"> sprint</small>}</td>
          <td className="fl-num"><span className="mr-2 gap-0.5 overflow-hidden rounded-sm inline-flex h-2.5 bg-ink-7 min-w-20 w-22.5 align-middle"><i className="re-pass block h-full bg-ink opacity-75" style={{ width: `${r.passes / Math.max(...d.races.map(x => x.passes), 1) * 100}%` }}/></span>{r.passes}</td>
          <td className="fl-num">{r.sc || '–'}</td><td className="fl-num">{r.vsc || '–'}</td><td className="fl-num">{r.red || '–'}</td><td className="fl-num">{r.dnf || '–'}</td>
        </tr>)}</tbody></table></div>
      <Method>Passes on track: position changes between the ends of two laps, both cars running, neither stopping, and the lap green (no
        safety car, virtual safety car or red flag); lap 1 is the start and is not counted. A dash: none.</Method>
    </Card>
  </>
}

/** The Overtaking view: who made places on track, for a season or one race. */
export function Overtaking({ year, round, races }: { year: number; round?: number; races: RaceSummary[] }) {
  const [session, setSession] = useState<'Race' | 'Sprint'>('Race')
  if (year < 2018) return <Card className="champ-full" eyebrow="Overtaking" title={`${year}`}><Empty>Lap data starts in 2018.</Empty></Card>
  if (round == null) return <><SeasonOvertaking year={year} races={races}/><SeasonPassing key={year} year={year}/><PickRace year={year} view="overtaking" races={races}/></>
  const race = races.find(r => r.event.round === round), shown = shownSession(race, session)
  return <><div className="story-bar"><SessionSwitch race={race} session={shown} set={setSession}/></div>
    <RaceOvertaking key={`${year}-${round}-${shown}`} year={year} round={round} session={shown === 'Race' ? 'race' : 'sprint'}/></>
}

function SeasonOvertaking({ year, races }: { year: number; races: RaceSummary[] }) {
  const state = useApi(signal => api.seasonRaceEvents(year, signal), [year])
  const name = (key: string) => { const r = races.find(x => eventKey(year, x.event.round) === key); return r ? shortName(r.event.name) : key }
  const [by, setBy] = useState('made')
  const [view, setView] = useState<'Chart' | 'Table'>('Chart')
  if (state.status === 'loading') return <Loading/>
  if (state.status === 'error') return <Card className="champ-full" eyebrow="Overtaking" title={`${year}`}><Empty>Nothing measured for {year} yet.</Empty></Card>
  const key = (r: (typeof state.data.drivers)[number]) => by === 'lost' ? -r.passes_lost : by === 'net' ? r.passes_made - r.passes_lost
    : by === 'start' ? r.start_gained : by === 'per' ? r.passes_made / Math.max(r.races, 1) : r.passes_made
  const rows = [...state.data.drivers].sort((a, b) => key(b) - key(a))
  const best = (f: (r: (typeof rows)[number]) => number) => Math.max(...rows.map(f))
  return <><div className="mb-(--section-gap) gap-(--section-gap) grid grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] items-start [&&]:upto-1100:grid-cols-[1fr]"><Card eyebrow="Overtaking" title={`${year}: places made on track`}
    actions={<Segments label="View" options={['Chart', 'Table'] as const} value={view} change={setView}/>}>
    {view === 'Chart' ? <SeasonPassBars rows={state.data.drivers} year={year}/> : <div className="tg-table-wrap"><table className="tg-table">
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
    <Method>{view === 'Chart' ? 'Ranked by the net (passes made minus times passed); the table has passes per race and the places made at the start. ' : ''}Grands prix only. Passes made: times the driver moved ahead of another car on track between the ends of two laps, both
      cars running, neither on an in-lap or out-lap, and the lap green; passed: the other way round. A car slowing with a problem counts as
      passed. Places at the start: grid slot (after penalties; the back of the field for a pit lane start) to the end of lap 1, added over the
      season. A driver starting further back has more cars to pass, so compare with the grid in mind. Click a column to rank by it.</Method>
  </Card>
  <Card eyebrow="Races" title="Passes per race"><PassesPerRace races={state.data.races} name={name}/>
    <Method>Passes on track at each grand prix of {year} (round numbers below), counted as above.</Method></Card></div></>
}

function RaceOvertaking({ year, round, session }: { year: number; round: number; session: 'race' | 'sprint' }) {
  const state = useApi(signal => api.raceEvents(eventKey(year, round), session, signal), [year, round, session])
  const [focus, setFocus] = useState('')
  const [view, setView] = useState<'Chart' | 'Table'>('Chart')
  if (state.status === 'loading') return <Loading/>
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
    <Card className="champ-full" eyebrow="Each driver's race" title="Grid, lap one, flag"
      actions={<><span className="pit-n mr-1.5 text-[11.5px]">{d.passes.length} passes on track · × did not finish</span><Segments label="View" options={['Chart', 'Table'] as const} value={view} change={setView}/></>}>
      {view === 'Chart' ? <div className="gap-7 grid grid-cols-[minmax(0,.9fr)_minmax(0,1.1fr)] items-start [&&]:upto-1100:grid-cols-[1fr]"><GridFlag d={d} year={year} focus={focus} pick={pick}/><PassBars d={d} year={year} focus={focus} pick={pick}/></div>
        : <div className="tg-table-wrap"><table className="tg-table">
        <thead><tr><th>Driver</th><th>Grid</th><th>Lap 1</th><th>Finish</th><th>At the start</th><th>Passes made</th><th>Passed</th><th/></tr></thead>
        <tbody>{d.drivers.map(r => { const g = r.lap1 == null ? null : (r.grid ?? d.starters) - r.lap1
          return <tr key={r.driver.number} className={focus === r.driver.code ? 'cp-marked' : ''}>
            <td><span className="pace-team tint" style={colour(r.driver.team.name, year)}><i/>{r.driver.code}<small>{teamDisplayName(r.driver.team.name, year)}</small></span></td>
            <td className="fl-num">{r.pit_lane_start ? 'pit lane' : r.grid ?? '–'}</td><td className="fl-num">{r.lap1 ?? '–'}</td>
            <td className="fl-num">{r.cause ? <span className="pit-n" title={r.cause}>{r.cause_group === 'dns' ? 'DNS' : r.cause_group === 'dsq' ? 'DSQ' : 'out'}</span> : r.finish ?? '–'}</td>
            <td className={'fl-num' + (g != null && g > 0 ? ' re-up' : g != null && g < 0 ? ' re-down' : '')}>{g == null ? '–' : signed(g)}</td>
            <td className="fl-num">{r.passes_made || '–'}</td><td className="fl-num">{r.passes_lost || '–'}</td>
            <td><button type="button" className="px-2.5 py-0.5 rounded-pill border border-line bg-transparent text-muted text-[12px] [font-weight:inherit] cursor-pointer enabled:cursor-pointer aria-pressed:text-ink aria-pressed:font-bold" aria-pressed={focus === r.driver.code} onClick={() => setFocus(focus === r.driver.code ? '' : r.driver.code)}>{focus === r.driver.code ? 'Hide' : 'Show'} passes</button></td>
          </tr> })}</tbody></table></div>}
      {passList}
      <Method>Left: each driver's grid slot (after penalties; PL a pit lane start), place at the end of lap 1 and at the flag; the four who moved
        most in colour (or the driver picked). Right: passes made on track and times passed, the places gained at the start and the net from
        passes; click a driver to light them up and list every pass. Passes: on track, green laps, no stops; lap 1 is the start.</Method>
    </Card>
    <Card className="champ-full" eyebrow="Overtaking" title="Passes lap by lap"
      actions={<p className="pace-legend">{d.neutral.length > 0 && <span><i className="sx-sc rounded-[3px] w-3.5 h-2.5 bg-[rgb(255_214_10/16%)]"/>neutralised (not counted)</span>}<span><i className="ov-sq-key"/>a pass</span>
        {focus && <span><i className="ov-sq-key on"/>{focus}'s passes</span>}{focus && <span><i className="ov-sq-key lost"/>{focus} passed</span>}</p>}>
      <PassLaps d={d} focus={focus} year={year}/>
      <p className="pace-legend"><span className="pit-n">{d.passes.length} passes in all · pick a driver above to label their passes</span></p>
    </Card>
    {session === 'race' && <RacePassing year={year} round={round}/>}
    <PassPlacesCard d={d} session={session}/>
  </>
}
