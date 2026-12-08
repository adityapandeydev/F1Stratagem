import { useState, type CSSProperties } from 'react'
import { Link, useParams } from 'react-router'
import { getJson } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, ErrorState, Loading } from '../ui/States'
import { NotFound } from '../pages/Placeholder'
import { Segments } from '../championship/Segments'
import { raceCode } from '../championship/Progression'
import { colour, fmt } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import type { EventResults, ResultRow } from '../api/types/event-results'
import type { EventQualifying } from '../api/types/event-qualifying'
import { eventKey, fullName, longDate, seasonRaces, shortName } from './shared'
import '../championship/championship.css'
import './seasons.css'

type Session = 'Race' | 'Sprint' | 'Qualifying'

/** A race: its official classifications (race, sprint, qualifying), with the previous and next race a click away. */
export function RacePage() {
  const params = useParams()
  const year = Number(params.season), round = Number(params.round)
  const races = useApi(signal => seasonRaces(year, signal), [year])
  const [session, setSession] = useState<Session>('Race')
  if (!Number.isInteger(year) || !Number.isInteger(round) || round < 1) return <NotFound />
  const list = races.status === 'ok' ? races.data.races : []
  const i = list.findIndex(r => r.event.round === round)
  const race = list[i]
  if (races.status === 'ok' && !race) return <NotFound />
  const e = race?.event
  const sessions: Session[] = e?.has_sprint ? ['Race', 'Sprint', 'Qualifying'] : ['Race', 'Qualifying']
  const shown = sessions.includes(session) ? session : 'Race'
  const prev = list[i - 1], next = list[i + 1]
  return <main className="championship race-page" aria-labelledby="race-title">
    <header className="champ-heading">
      <div><Link className="back-link" to={`/seasons/${year}`}>← {year} season</Link>
        <p className="eyebrow">{e ? `Round ${e.round} · ${longDate(e.date)}` : `Round ${round}`}</p>
        <h1 id="race-title" key={e?.event_key} className="race-title">{e?.name ?? '…'}</h1></div>
      <div className="champ-actions">
        <nav className="race-steps" aria-label="Other races">
          {prev ? <Link to={`/seasons/${year}/${prev.event.round}`} title={prev.event.name}>← {raceCode(prev.event)}</Link> : <span/>}
          {next ? <Link to={`/seasons/${year}/${next.event.round}`} title={next.event.name}>{raceCode(next.event)} →</Link> : <span/>}
        </nav>
        <Segments label="Session" options={sessions} value={shown} change={setSession}/>
      </div>
    </header>
    {races.status === 'loading' ? <Loading label="Loading the race…"/>
      : races.status === 'error' ? <ErrorState message="The race could not be loaded." retry={() => location.reload()}/>
      : <>
        <Card key={e!.event_key + shown} className="champ-full" eyebrow={shown === 'Qualifying' ? 'Qualifying' : 'Classification'}
          title={shown === 'Race' ? shortName(e!.name) : `${shown} · ${shortName(e!.name)}`}>
          {shown === 'Qualifying' ? <QualifyingTable season={year} keyed={eventKey(year, round)}/>
            : <ResultsTable season={year} keyed={eventKey(year, round)} session={shown === 'Sprint' ? 'sprint' : 'race'}/>}
        </Card>
        <Card className="champ-full" eyebrow="Analysis" title="Race analysis">
          <p className="state empty">This race's analysis (race pace, car-only pace and driver skills) appears here once the
            Analysis section is built.</p>
        </Card>
      </>}
  </main>
}

function ResultsTable({ season, keyed, session }: { season: number; keyed: string; session: 'race' | 'sprint' }) {
  const state = useApi(signal => getJson<EventResults>(`/api/v1/events/${keyed}/results?session=${session}`, signal), [keyed, session])
  if (state.status === 'loading') return <Loading/>
  if (state.status === 'error') return state.error.status === 404 ? <Empty>No {session} classification published.</Empty>
    : <ErrorState message="The classification could not be loaded." retry={() => location.reload()}/>
  const rows = state.data.results
  const fl = rows.some(r => r.fastest_lap?.time)
  return <div className="standings-scroll"><table className="standings-table race-table">
    <thead><tr><th>Pos</th><th>Driver</th><th>Team</th><th>Grid</th><th>Laps</th><th>Time / status</th><th>Points</th>{fl && <th>Fastest lap</th>}</tr></thead>
    <tbody>{rows.map((r, i) => <tr key={r.driver.id + r.constructor.id + i} className="standing-row tint"
      style={{ ...colour(r.constructor.name, season), '--row-delay': Math.min(i, 20) * 22 + 'ms' } as CSSProperties}>
      <td>{r.position ?? r.position_text}</td>
      <td><div className="entry-name"><i/>{fullName(r.driver)}{r.driver.number && <span className="nationality">#{r.driver.number}</span>}</div></td>
      <td>{teamDisplayName(r.constructor.name, season)}</td>
      <td>{r.grid === 0 ? 'Pit lane' : r.grid ?? '–'}</td>
      <td>{r.laps ?? '–'}</td>
      <td>{status(r)}</td>
      <td>{r.points ? fmt(r.points) : '–'}</td>
      {fl && <td className={r.fastest_lap?.rank === 1 ? 'fastest-lap' : undefined}>{r.fastest_lap?.time ?? '–'}</td>}
    </tr>)}</tbody>
  </table></div>
}

/** The winner's time, others' gap or laps down, else the reason they stopped. */
function status(r: ResultRow) {
  if (r.time) return r.time
  return r.status ?? r.position_text
}

function QualifyingTable({ season, keyed }: { season: number; keyed: string }) {
  const state = useApi(signal => getJson<EventQualifying>(`/api/v1/events/${keyed}/qualifying`, signal), [keyed])
  if (state.status === 'loading') return <Loading/>
  if (state.status === 'error') return state.error.status === 404 ? <Empty>No qualifying classification published for this race.</Empty>
    : <ErrorState message="Qualifying could not be loaded." retry={() => location.reload()}/>
  const rows = state.data.results
  const parts = (['q1', 'q2', 'q3'] as const).filter(q => rows.some(r => r[q]))
  return <div className="standings-scroll"><table className="standings-table race-table">
    <thead><tr><th>Pos</th><th>Driver</th><th>Team</th>{parts.map(q => <th key={q}>{parts.length === 1 ? 'Time' : q.toUpperCase()}</th>)}</tr></thead>
    <tbody>{rows.map((r, i) => <tr key={r.driver.id + i} className="standing-row tint"
      style={{ ...colour(r.constructor.name, season), '--row-delay': Math.min(i, 20) * 22 + 'ms' } as CSSProperties}>
      <td>{r.position ?? '–'}</td>
      <td><div className="entry-name"><i/>{fullName(r.driver)}</div></td>
      <td>{teamDisplayName(r.constructor.name, season)}</td>
      {parts.map(q => <td key={q}>{r[q] ?? '–'}</td>)}
    </tr>)}</tbody>
  </table></div>
}
