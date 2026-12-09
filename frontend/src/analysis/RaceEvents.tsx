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
import { PickRace, SessionSwitch, shownSession } from './RaceStory'
import type { RaceSummary } from '../api/types/season-races'
import type { EventRaceEvents, RacePenalty } from '../api/types/event-race-events'

const NEUTRAL: Record<string, string> = { sc: 'Safety car', vsc: 'Virtual safety car', red: 'Red flag' }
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

/** Lap strip: the race's laps with the safety car, virtual safety car and red flag periods, retirements marked. */
function LapStrip({ d }: { d: EventRaceEvents }) {
  const laps = d.laps ?? 1
  const x = (lap: number) => (lap - 1) / laps * 100
  const out = d.drivers.filter(r => r.cause && r.cause_group !== 'dns' && r.laps != null)
  return <div className="re-strip-wrap">
    <div className="re-strip" role="img" aria-label="Neutralised laps and retirements">
      {d.neutral.map((n, k) => <span key={k} className={'re-band re-' + n.kind} title={`${NEUTRAL[n.kind]}: lap ${n.from_lap ?? '?'}${n.to_lap && n.to_lap !== n.from_lap ? `–${n.to_lap}` : ''}`}
        style={{ left: `${x(n.from_lap ?? 1)}%`, width: `${Math.max(0.8, ((n.to_lap ?? laps) - (n.from_lap ?? 1) + 1) / laps * 100)}%` }}/>)}
      {out.map(r => <span key={r.driver.number} className="re-out" style={{ left: `${x(Math.max(1, (r.laps ?? 0) + 1))}%` }}
        title={`${r.driver.code} out on lap ${(r.laps ?? 0) + 1}: ${r.cause}`}/>)}
    </div>
    <div className="re-axis"><span>Lap 1</span><span>Lap {Math.round(laps / 2)}</span><span>Lap {laps}</span></div>
    <p className="pace-legend">{(['sc', 'vsc', 'red'] as const).filter(k => d.neutral.some(n => n.kind === k)).map(k =>
      <span key={k}><i className={'re-key re-' + k}/>{NEUTRAL[k]}</span>)}{out.length > 0 && <span><i className="re-key re-out-key"/>A car out</span>}
      {d.neutral.length === 0 && <span className="pit-n">No safety car, virtual safety car or red flag.</span>}</p>
  </div>
}

/** One race: neutralisations, the start, retirements and penalties. */
export function RaceSummaryCard({ year, round, session }: { year: number; round: number; session: 'race' | 'sprint' }) {
  const state = useApi(signal => api.raceEvents(eventKey(year, round), session, signal), [year, round, session])
  if (state.status === 'loading') return <Loading/>
  if (state.status === 'error') return <Card className="champ-full" eyebrow="Race summary" title="What happened"><Empty>Not measured for this {session}.</Empty></Card>
  const d = state.data
  const starters = d.drivers.filter(r => r.cause_group !== 'dns')
  const gain = (r: (typeof d.drivers)[number]) => r.lap1 == null ? null : (r.grid ?? d.starters) - r.lap1
  const start = starters.filter(r => gain(r) != null).sort((a, b) => gain(b)! - gain(a)!)
  const out = d.drivers.filter(r => r.cause).sort((a, b) => (a.laps ?? -1) - (b.laps ?? -1))
  const pens = d.penalties.filter(p => p.kind !== 'warning')
  const warnings = d.penalties.filter(p => p.kind === 'warning').length
  const team = (code: string) => d.drivers.find(r => r.driver.code === code)?.driver.team.name
  const who = (code: string) => <span className="pace-team tint" style={colour(team(code), year)}><i/>{code}</span>
  return <Card className="champ-full" eyebrow="Race summary" title="What happened">
    <RaceHighlights d={d} year={year} session={session}/>
    <h3 className="re-h rh-details">Lap by lap and the details</h3>
    <LapStrip d={d}/>
    <p className="re-facts"><b>{d.starters}</b> starters · <b>{d.drivers.filter(r => !r.cause).length}</b> finished · <b>{d.passes.length}</b> passes on track ·{' '}
      <b>{d.neutral.filter(n => n.kind === 'sc').length}</b> safety car{d.neutral.filter(n => n.kind === 'sc').length === 1 ? '' : 's'} ·{' '}
      <b>{d.neutral.filter(n => n.kind === 'vsc').length}</b> virtual · <b>{d.neutral.filter(n => n.kind === 'red').length}</b> red flag{d.neutral.filter(n => n.kind === 'red').length === 1 ? '' : 's'}</p>
    <div className="re-cols">
      <section><h3 className="re-h">The start</h3>
        {start.length === 0 ? <Empty>No lap 1 positions.</Empty> : <ol className="re-list">{[...start.slice(0, 3), ...start.slice(-3).filter(r => !start.slice(0, 3).includes(r))].map(r =>
          <li key={r.driver.number}>{who(r.driver.code)}<span className="pit-n">{r.pit_lane_start ? 'pit lane' : `P${r.grid}`} → P{r.lap1}</span>
            <b className={'fl-num' + (gain(r)! > 0 ? ' re-up' : gain(r)! < 0 ? ' re-down' : '')}>{signed(gain(r)!)}</b></li>)}</ol>}
        <Method>Places gained from the grid (after penalties) to the end of lap 1. The three who gained most and the three who lost most.</Method></section>
      <section><h3 className="re-h">Out of the race</h3>
        {out.length === 0 ? <Empty>Every starter finished.</Empty> : <ol className="re-list">{out.map(r =>
          <li key={r.driver.number}>{who(r.driver.code)}<span className="pit-n">{r.cause_group === 'dns' ? 'did not start' : r.cause_group === 'dsq' ? 'disqualified' : `lap ${(r.laps ?? 0) + 1}`}</span>
            <span className={'re-cause re-' + r.cause_group}>{r.cause}</span></li>)}</ol>}
        <Method>Accidents and collisions in grey, car failures in amber. Causes as recorded for the race.</Method></section>
      <section><h3 className="re-h">Penalties</h3>
        {pens.length === 0 ? <Empty>No penalties.</Empty> : <ol className="re-list">{pens.map((p, k) =>
          <li key={k}>{who(p.code)}<span className="pit-n">{p.lap != null ? `lap ${p.lap}` : 'grid'}</span>
            <span>{penaltyName(p)}{p.reason && <small> · {sentence(p.reason)}</small>}</span></li>)}</ol>}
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
            <td className="re-bar-cell"><span className="re-bar"><i className="re-car" style={{ width: `${t.car / most * 100}%` }}/><i className="re-incident" style={{ width: `${t.incident / most * 100}%` }}/><i className="re-other" style={{ width: `${t.other / most * 100}%` }}/></span></td>
          </tr>)}</tbody></table></div>
        <p className="pace-legend"><span><i className="re-key re-car"/>Car failure</span><span><i className="re-key re-incident"/>Accident or collision</span><span><i className="re-key re-other"/>Disqualified or withdrew</span></p>
        <Method>Grands prix only (sprints left out). A car that did not start is not counted.</Method>
      </Card>
      <Card eyebrow="Neutralisations" title="Safety cars by circuit">
        <ol className="re-circuits">{d.circuits.map(c => <li key={c.circuit_id}>
          <span className="re-circuit">{c.name}</span>
          <span className="re-bar"><i className="re-sc" style={{ width: `${c.any / c.races * 100}%` }}/></span>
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
          <td className="fl-num"><span className="re-bar re-inline"><i className="re-pass" style={{ width: `${r.passes / Math.max(...d.races.map(x => x.passes), 1) * 100}%` }}/></span>{r.passes}</td>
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
  if (round == null) return <><SeasonOvertaking year={year}/><PickRace year={year} view="overtaking" races={races}/></>
  const race = races.find(r => r.event.round === round), shown = shownSession(race, session)
  return <><div className="story-bar"><SessionSwitch race={race} session={shown} set={setSession}/></div>
    <RaceOvertaking key={`${year}-${round}-${shown}`} year={year} round={round} session={shown === 'Race' ? 'race' : 'sprint'}/></>
}

function SeasonOvertaking({ year }: { year: number }) {
  const state = useApi(signal => api.seasonRaceEvents(year, signal), [year])
  const [by, setBy] = useState('made')
  if (state.status === 'loading') return <Loading/>
  if (state.status === 'error') return <Card className="champ-full" eyebrow="Overtaking" title={`${year}`}><Empty>Nothing measured for {year} yet.</Empty></Card>
  const key = (r: (typeof state.data.drivers)[number]) => by === 'lost' ? -r.passes_lost : by === 'net' ? r.passes_made - r.passes_lost
    : by === 'start' ? r.start_gained : by === 'per' ? r.passes_made / Math.max(r.races, 1) : r.passes_made
  const rows = [...state.data.drivers].sort((a, b) => key(b) - key(a))
  const best = (f: (r: (typeof rows)[number]) => number) => Math.max(...rows.map(f))
  return <Card className="champ-full" eyebrow="Overtaking" title={`${year}: places made on track`}>
    <div className="tg-table-wrap"><table className="tg-table">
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
      </tr>)}</tbody></table></div>
    <Method>Grands prix only. Passes made: times the driver moved ahead of another car on track between the ends of two laps, both
      cars running, neither on an in-lap or out-lap, and the lap green; passed: the other way round. A car slowing with a problem counts as
      passed. Places at the start: grid slot (after penalties; the back of the field for a pit lane start) to the end of lap 1, added over the
      season. A driver starting further back has more cars to pass, so compare with the grid in mind. Click a column to rank by it.</Method>
  </Card>
}

function RaceOvertaking({ year, round, session }: { year: number; round: number; session: 'race' | 'sprint' }) {
  const state = useApi(signal => api.raceEvents(eventKey(year, round), session, signal), [year, round, session])
  const [focus, setFocus] = useState('')
  if (state.status === 'loading') return <Loading/>
  if (state.status === 'error') return <Card className="champ-full" eyebrow="Overtaking" title="Passes"><Empty>Not measured for this {session}.</Empty></Card>
  const d = state.data
  const laps = d.laps ?? 1
  const perLap = Array.from({ length: laps }, (_, k) => d.passes.filter(p => p.lap === k + 1))
  const top = Math.max(...perLap.map(p => p.length), 1)
  const team = (code: string) => d.drivers.find(r => r.driver.code === code)?.driver.team.name
  const mine = focus ? d.passes.filter(p => p.passer === focus || p.passed === focus) : []
  const neutralAt = (lap: number) => d.neutral.find(n => (n.from_lap ?? 0) <= lap && lap <= (n.to_lap ?? laps))?.kind
  return <>
    <Card className="champ-full" eyebrow="Overtaking" title="Passes lap by lap">
      <div className="re-laps" role="img" aria-label="Passes on each lap">{perLap.map((p, k) => {
        const n = neutralAt(k + 1)
        return <span key={k} className={'re-lap' + (n ? ' re-n-' + n : '')} title={`Lap ${k + 1}: ${n ? NEUTRAL[n] : p.length + ' pass' + (p.length === 1 ? '' : 'es')}`}>
          <i style={{ height: `${p.length / top * 100}%` }} className={focus && p.some(x => x.passer === focus || x.passed === focus) ? 'on' : ''}/></span>
      })}</div>
      <div className="re-axis"><span>Lap 1</span><span>Lap {Math.round(laps / 2)}</span><span>Lap {laps}</span></div>
      <p className="pace-legend"><span><i className="re-key re-pass"/>Passes on the lap</span>{d.neutral.length > 0 && <span><i className="re-key re-sc"/>Neutralised (not counted)</span>}
        <span className="pit-n">{d.passes.length} passes in all · tallest bar {top}</span></p>
    </Card>
    <Card className="champ-full" eyebrow="Overtaking" title="Each driver's race">
      <div className="tg-table-wrap"><table className="tg-table">
        <thead><tr><th>Driver</th><th>Grid</th><th>Lap 1</th><th>Finish</th><th>At the start</th><th>Passes made</th><th>Passed</th><th/></tr></thead>
        <tbody>{d.drivers.map(r => { const g = r.lap1 == null ? null : (r.grid ?? d.starters) - r.lap1
          return <tr key={r.driver.number} className={focus === r.driver.code ? 'cp-marked' : ''}>
            <td><span className="pace-team tint" style={colour(r.driver.team.name, year)}><i/>{r.driver.code}<small>{teamDisplayName(r.driver.team.name, year)}</small></span></td>
            <td className="fl-num">{r.pit_lane_start ? 'pit lane' : r.grid ?? '–'}</td><td className="fl-num">{r.lap1 ?? '–'}</td>
            <td className="fl-num">{r.cause ? <span className="pit-n" title={r.cause}>{r.cause_group === 'dns' ? 'DNS' : r.cause_group === 'dsq' ? 'DSQ' : 'out'}</span> : r.finish ?? '–'}</td>
            <td className={'fl-num' + (g != null && g > 0 ? ' re-up' : g != null && g < 0 ? ' re-down' : '')}>{g == null ? '–' : signed(g)}</td>
            <td className="fl-num">{r.passes_made || '–'}</td><td className="fl-num">{r.passes_lost || '–'}</td>
            <td><button type="button" className="re-show" aria-pressed={focus === r.driver.code} onClick={() => setFocus(focus === r.driver.code ? '' : r.driver.code)}>{focus === r.driver.code ? 'Hide' : 'Show'} passes</button></td>
          </tr> })}</tbody></table></div>
      {focus && <div className="re-passes"><h3 className="re-h">{focus}: every pass</h3>
        {mine.length === 0 ? <Empty>No passes on track either way.</Empty> : <ol className="re-list">{mine.map((p, k) => <li key={k}>
          <span className="pit-n">lap {p.lap}</span>
          {p.passer === focus ? <span>passed <span className="pace-team tint" style={colour(team(p.passed), year) as CSSProperties}><i/>{p.passed}</span> for P{p.position}</span>
            : <span>passed by <span className="pace-team tint" style={colour(team(p.passer), year) as CSSProperties}><i/>{p.passer}</span>, down to P{p.position + 1}</span>}
        </li>)}</ol>}</div>}
      <Method>At the start: places from the grid (after penalties) to the end of lap 1. Passes as in the season table: on track, green laps,
        no stops. Show passes lists every pass a driver made or lost, with the lap.</Method>
    </Card>
  </>
}
