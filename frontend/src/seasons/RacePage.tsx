import { useEffect, useState, type CSSProperties } from 'react'
import { AnimatePresence, motion, type Variants } from 'motion/react'
import { Link, useParams } from 'react-router'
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
import { eventKey, fullName, longDate, prefetch, qualifyingPath, resultsPath, seasonRaces, shortName, useCachedJson } from './shared'
import type { RaceSummary } from '../api/types/season-races'
import '../championship/championship.css'
import './seasons.css'

type Session = 'Race' | 'Sprint' | 'Qualifying'

/** Stepping to a later race slides the page in from the right, to an earlier one from the left. */
const slide = {
  enter: (dir: number) => ({ x: dir * 160, opacity: 0 }),
  // the new race comes in as the old one is nearly gone, so the two never sit on top of each other
  center: { x: 0, opacity: 1, transition: { x: { type: 'spring' as const, duration: .55, bounce: .08 },
    opacity: { duration: .24, delay: .08, ease: 'easeOut' as const } } },
  exit: (dir: number) => ({ x: dir * -160, opacity: 0, transition: { x: { duration: .2, ease: 'easeIn' as const },
    opacity: { duration: .11, ease: 'easeIn' as const } } }),
} satisfies Variants

/** Switching session slides the classification the way of the pill picked: a later session in from the right. */
const sessionSlide = {
  enter: (dir: number) => ({ x: dir * 48, opacity: 0 }),
  center: { x: 0, opacity: 1, transition: { x: { type: 'spring' as const, duration: .42, bounce: .06 },
    opacity: { duration: .2, delay: .05, ease: 'easeOut' as const } } },
  exit: (dir: number) => ({ x: dir * -48, opacity: 0, transition: { duration: .14, ease: 'easeIn' as const } }),
} satisfies Variants

/** A race: its official classifications (race, sprint, qualifying), with the previous and next race a click away. */
export function RacePage() {
  const params = useParams()
  const year = Number(params.season), round = Number(params.round)
  const races = useApi(signal => seasonRaces(year, signal), [year])
  const [session, setSession] = useState<Session>('Race')
  const [step, setStep] = useState({ round, dir: 1 })
  if (step.round !== round) setStep({ round, dir: round > step.round ? 1 : -1 })
  const list = races.status === 'ok' ? races.data.races : []
  const i = list.findIndex(r => r.event.round === round)
  const prev = list[i - 1], next = list[i + 1]
  useEffect(() => {
    for (const r of [prev, next]) if (r) {
      prefetch(resultsPath(r.event.event_key, 'race'))
      prefetch(qualifyingPath(r.event.event_key))
      if (r.event.has_sprint) prefetch(resultsPath(r.event.event_key, 'sprint'))
    }
  }, [prev, next])
  if (!Number.isInteger(year) || !Number.isInteger(round) || round < 1) return <NotFound />
  if (races.status === 'ok' && i < 0) return <NotFound />
  return <div className="race-slider">
    <AnimatePresence mode="popLayout" initial={false} custom={step.dir}>
      <motion.main key={`${year}-${round}`} className="championship race-page" aria-labelledby="race-title"
        custom={step.dir} variants={slide} initial="enter" animate="center" exit="exit">
        {races.status === 'loading' ? <Loading label="Loading the race…"/>
          : races.status === 'error' ? <ErrorState message="The race could not be loaded." retry={() => location.reload()}/>
          : <Race year={year} race={list[i]} prev={prev} next={next} session={session} setSession={setSession}/>}
      </motion.main>
    </AnimatePresence>
  </div>
}

function Race({ year, race, prev, next, session, setSession }: { year: number; race: RaceSummary; prev?: RaceSummary; next?: RaceSummary;
  session: Session; setSession: (s: Session) => void }) {
  const e = race.event
  const sessions: Session[] = e.has_sprint ? ['Race', 'Sprint', 'Qualifying'] : ['Race', 'Qualifying']
  const shown = sessions.includes(session) ? session : 'Race'
  const key = eventKey(year, e.round)
  const [seen, setSeen] = useState({ shown, dir: 1 })
  if (seen.shown !== shown) setSeen({ shown, dir: sessions.indexOf(shown) > sessions.indexOf(seen.shown) ? 1 : -1 })
  return <>
    <header className="champ-heading">
      <div><Link className="back-link" to={`/history/seasons/${year}`}>← {year} season</Link>
        <p className="eyebrow">Round {e.round} · {longDate(e.date)}</p>
        <h1 id="race-title" className="race-title">{e.name}</h1></div>
      <div className="champ-actions">
        <nav className="race-steps" aria-label="Other races">
          {prev && <Link to={`/history/seasons/${year}/${prev.event.round}`} title={prev.event.name}>← {raceCode(prev.event)}</Link>}
          {next && <Link to={`/history/seasons/${year}/${next.event.round}`} title={next.event.name}>{raceCode(next.event)} →</Link>}
        </nav>
        <Segments label="Session" options={sessions} value={shown} change={setSession}/>
      </div>
    </header>
    <Card className="champ-full" eyebrow={shown === 'Qualifying' ? 'Qualifying' : 'Classification'}
      title={shown === 'Race' ? shortName(e.name) : `${shown} · ${shortName(e.name)}`}>
      <div className="session-slider">
        <AnimatePresence mode="popLayout" initial={false} custom={seen.dir}>
          <motion.div key={shown} custom={seen.dir} variants={sessionSlide} initial="enter" animate="center" exit="exit">
            {shown === 'Qualifying' ? <QualifyingTable season={year} keyed={key}/>
              : <ResultsTable season={year} keyed={key} session={shown === 'Sprint' ? 'sprint' : 'race'}/>}
          </motion.div>
        </AnimatePresence>
      </div>
    </Card>
    <Link className="race-analysis-link" to={`/analysis/${year}/race-pace?race=${e.round}`}>
      <span><small>Analysis</small><strong>{shortName(e.name)} analysis</strong>
        <em>Race and qualifying pace, car only, tyres, teammates and drivers for this race</em></span>
      <span aria-hidden="true">→</span>
    </Link>
  </>
}

function ResultsTable({ season, keyed, session }: { season: number; keyed: string; session: 'race' | 'sprint' }) {
  const state = useCachedJson<EventResults>(resultsPath(keyed, session))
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
  const state = useCachedJson<EventQualifying>(qualifyingPath(keyed))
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
