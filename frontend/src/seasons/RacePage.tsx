import { useTitle } from '../ui/title'
import { useEffect, useState, type CSSProperties } from 'react'
import { AnimatePresence, motion, type Variants } from 'motion/react'
import { Link, useParams } from 'react-router'
import { useApi } from '../api/useApi'
import { CardKit } from '../share/Tools'
import { Card } from '../ui/Card'
import { Empty, ErrorState, Loading } from '../ui/States'
import { NotFound } from '../pages/NotFound'
import { Segments } from '../championship/Segments'
import { raceCode } from '../championship/season'
import { colour, fmt } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import type { EventResults, ResultRow } from '../api/types/event-results'
import type { EventQualifying } from '../api/types/event-qualifying'
import { eventKey, fullName, longDate, prefetch, qualifyingPath, resultsPath, seasonRaces, shortName, useCachedJson } from './shared'
import type { RaceSummary } from '../api/types/season-races'
import { tip } from '../ui/tip'
import '../championship/championship.css'
import './seasons.css'

const raceStepsA = 'px-3 py-1.75 rounded-[99px] border border-line bg-surface text-[13px] font-[650] hover:bg-pressed'
const raceAnalysisLinkSpan = 'last:text-[22px] first:gap-1 first:grid'
const standingsScroll = 'overflow-auto [scrollbar-width:thin]'
const entryName = 'gap-2.25 flex items-center font-[650]'
const entryNameI = 'rounded-[3px] w-1 h-6.5 bg-(color:--series)'
const raceTilesDiv = 'px-4 py-3.5 rounded-2xl border border-line bg-surface-2 min-w-0'
const raceTilesSmall = 'block text-[10.5px] tracking-[.14em] uppercase text-muted font-bold'
const raceTilesB = 'mt-1.5 truncate block text-[24px] font-light tracking-[-.02em] text-ink'
const raceTilesSpan = 'mt-0.5 truncate block text-[12px] text-muted'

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
  const [step, setStep] = useState({ round, dir: 1, moved: false })
  if (step.round !== round) setStep({ round, dir: round > step.round ? 1 : -1, moved: true })
  const list = races.status === 'ok' ? races.data.races : []
  const i = list.findIndex(r => r.event.round === round)
  const prev = list[i - 1], next = list[i + 1]
  useTitle(list[i] ? `${shortName(list[i].event.name)} ${year}` : races.status === 'loading' && `${year} round ${round}`)
  useEffect(() => {
    for (const r of [prev, next]) if (r) {
      prefetch(resultsPath(r.event.event_key, 'race'))
      prefetch(qualifyingPath(r.event.event_key))
      if (r.event.has_sprint) prefetch(resultsPath(r.event.event_key, 'sprint'))
    }
  }, [prev, next])
  if (!Number.isInteger(year) || !Number.isInteger(round) || round < 1) return <NotFound />
  if (races.status === 'ok' && i < 0) return <NotFound />
  return <div className="overflow-x-clip relative">
    <AnimatePresence mode="popLayout" initial={false} custom={step.dir}>
      {/* the first race opens like any page; a step slides the whole page, so its cards do not enter one by one too */}
      <motion.main data-own-entrance={step.moved ? '' : undefined} key={`${year}-${round}`} className="championship race-page w-full" aria-labelledby="race-title"
        custom={step.dir} variants={slide} initial="enter" animate="center" exit="exit">
        {races.status === 'loading' ? <Loading shape="table" rows={20}/>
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
  const [seen, setSeen] = useState({ shown, dir: 1, moved: false })
  if (seen.shown !== shown) setSeen({ shown, dir: sessions.indexOf(shown) > sessions.indexOf(seen.shown) ? 1 : -1, moved: true })
  return <>
    <header className="champ-heading">
      <div><Link className="mb-2.5 inline-block text-muted text-[13px] font-semibold hover:text-ink" to={`/history/seasons/${year}`}>← {year} season</Link>
        <p className="eyebrow">Round {e.round} · {longDate(e.date)}</p>
        <h1 id="race-title" className="font-[760] tracking-[-.045em] leading-[.95]">{e.name}</h1></div>
      <div className="champ-actions gap-2 flex items-center flex-wrap justify-end relative z-3 [&&]:upto-1080:justify-start">
        <nav className="gap-1.5 flex" aria-label="Other races">
          {prev && <Link className={raceStepsA} to={`/history/seasons/${year}/${prev.event.round}`} {...tip(prev.event.name)}>← {raceCode(prev.event)}</Link>}
          {next && <Link className={raceStepsA} to={`/history/seasons/${year}/${next.event.round}`} {...tip(next.event.name)}>{raceCode(next.event)} →</Link>}
        </nav>
        <Segments label="Session" options={sessions} value={shown} change={setSession}/>
      </div>
    </header>
    <RaceTiles season={year} keyed={key}/>
    <Card className="champ-full" eyebrow={shown === 'Qualifying' ? 'Qualifying' : 'Classification'}
      title={shown === 'Race' ? shortName(e.name) : `${shown} · ${shortName(e.name)}`}>
      <div className="overflow-hidden relative">
        <AnimatePresence mode="popLayout" initial={false} custom={seen.dir}>
          <motion.div data-own-motion={seen.moved ? '' : undefined} key={shown} custom={seen.dir} variants={sessionSlide} initial="enter" animate="center" exit="exit">
            {shown === 'Qualifying' ? <QualifyingTable season={year} keyed={key}/>
              : <ResultsTable season={year} keyed={key} session={shown === 'Sprint' ? 'sprint' : 'race'}/>}
          </motion.div>
        </AnimatePresence>
      </div>
    </Card>
    <Link className="px-7 py-5.5 gap-4 rounded-[var(--radius-card,28px)] border border-line flex items-center justify-between bg-surface text-ink transition-[border-color,transform] duration-200 hover:border-muted hover:transform-[translateY(-1px)]" to={`/analysis/${year}/race-pace?race=${e.round}`}>
      <span className={raceAnalysisLinkSpan}><small className="text-muted text-[11px] font-bold tracking-[.14em] uppercase">Analysis</small><strong className="text-[20px]">{shortName(e.name)} analysis</strong>
        <em className="text-muted not-italic text-[13px]">Race and qualifying pace, car only, tyres, teammates and drivers for this race</em></span>
      <span className={raceAnalysisLinkSpan} aria-hidden="true">→</span>
    </Link>
  </>
}

function ResultsTable({ season, keyed, session }: { season: number; keyed: string; session: 'race' | 'sprint' }) {
  const state = useCachedJson<EventResults>(resultsPath(keyed, session))
  if (state.status === 'loading') return <Loading shape="table" rows={20}/>
  if (state.status === 'error') return state.error.status === 404 ? <Empty>No {session} classification published.</Empty>
    : <ErrorState message="The classification could not be loaded." retry={() => location.reload()}/>
  const rows = state.data.results
  const fl = rows.some(r => r.fastest_lap?.time)
  return <div className={standingsScroll}><table className="standings-table race-table rows-pill">
    <thead><tr><th>Pos</th><th>Driver</th><th>Team</th><th>Grid</th><th>Laps</th><th>Time / status</th><th>Points</th>{fl && <th>Fastest lap</th>}</tr></thead>
    <tbody>{rows.map((r, i) => <tr key={r.driver.id + r.constructor.id + i} className="standing-row tint"
      style={{ ...colour(r.constructor.name, season), '--row-delay': Math.min(i, 20) * 22 + 'ms' } as CSSProperties}>
      <td className={r.position != null && r.position <= 3 ? 'on-podium' : undefined}>{r.position ?? r.position_text}</td>
      <td><div className={entryName}><i className={entryNameI}/>{fullName(r.driver)}{r.driver.number && <span className="nationality px-1.5 py-0.75 rounded-md text-[10px] bg-surface text-muted">#{r.driver.number}</span>}</div></td>
      <td>{teamDisplayName(r.constructor.name, season)}</td>
      <td>{r.grid === 0 ? 'Pit lane' : r.grid ?? '–'}</td>
      <td>{r.laps ?? '–'}</td>
      <td>{status(r)}</td>
      <td>{r.points ? fmt(r.points) : '–'}</td>
      {fl && <td className={`[&.fastest-lap]:text-(color:--fastest) [&.fastest-lap]:font-bold [tr:has(td.on-podium)_&]:font-bold [&&]:[tr:has(td.on-podium)_&]:text-ink ${r.fastest_lap?.rank === 1 ? 'fastest-lap' : undefined}`}>{r.fastest_lap?.time ?? '–'}</td>}
    </tr>)}</tbody>
  </table></div>
}

/** The race opens on four tiles: winner and time, winning margin, pole, fastest lap (from the published classifications). */
function RaceTiles({ season, keyed }: { season: number; keyed: string }) {
  const race = useCachedJson<EventResults>(resultsPath(keyed, 'race'))
  const quali = useCachedJson<EventQualifying>(qualifyingPath(keyed))
  if (race.status !== 'ok' || !race.data.results.length) return null
  const rows = race.data.results, win = rows[0], second = rows[1]
  const pole = quali.status === 'ok' ? quali.data.results.find(r => r.position === 1) : undefined
  const poleFinish = pole ? rows.find(r => r.driver.id === pole.driver.id) : undefined
  const fl = rows.find(r => r.fastest_lap?.rank === 1)
  const team = (name: string) => teamDisplayName(name, season)
  return <CardKit>{tools => <section className="card champ-full race-tiles-card" aria-label="What happened">
    <header className="card-head"><div><p className="eyebrow">The race</p><h2>What happened</h2></div></header>
    <div className="gap-3 grid grid-cols-4 [&&]:upto-800:grid-cols-[1fr_1fr]">
      <div className={raceTilesDiv}><small className={raceTilesSmall}>Winner</small><b className={raceTilesB}>{fullName(win.driver)}</b><span className={raceTilesSpan}>{team(win.constructor.name)}{win.time ? ' · ' + win.time : ''}</span></div>
      <div className={raceTilesDiv}><small className={raceTilesSmall}>Winning margin</small><b className={raceTilesB}>{second?.time ? second.time.replace(/^\+/, '') + ' s' : second ? status(second) : '–'}</b>
        <span className={raceTilesSpan}>{second ? 'over ' + fullName(second.driver) : ''}</span></div>
      <div className={raceTilesDiv}><small className={raceTilesSmall}>Pole</small><b className={raceTilesB}>{pole ? fullName(pole.driver) : '–'}</b>
        <span className={raceTilesSpan}>{poleFinish ? `finished ${poleFinish.position != null ? 'P' + poleFinish.position : poleFinish.position_text}` : pole ? team(pole.constructor.name) : 'no qualifying published'}</span></div>
      <div className={raceTilesDiv}><small className={raceTilesSmall}>Fastest lap</small><b className="fastest-lap mt-1.5 truncate block text-[24px] font-light tracking-[-.02em] text-(color:--fastest)">{fl?.fastest_lap?.time ?? '–'}</b><span className={raceTilesSpan}>{fl ? fullName(fl.driver) : 'not in the classification'}</span></div>
    </div>
    {tools}
  </section>}</CardKit>
}

/** The winner's time, others' gap or laps down, else the reason they stopped. */
function status(r: ResultRow) {
  if (r.time) return r.time
  return r.status ?? r.position_text
}

function QualifyingTable({ season, keyed }: { season: number; keyed: string }) {
  const state = useCachedJson<EventQualifying>(qualifyingPath(keyed))
  if (state.status === 'loading') return <Loading shape="table" rows={20}/>
  if (state.status === 'error') return state.error.status === 404 ? <Empty>No qualifying classification published for this race.</Empty>
    : <ErrorState message="Qualifying could not be loaded." retry={() => location.reload()}/>
  const rows = state.data.results
  const parts = (['q1', 'q2', 'q3'] as const).filter(q => rows.some(r => r[q]))
  return <div className={standingsScroll}><table className="standings-table race-table rows-pill">
    <thead><tr><th>Pos</th><th>Driver</th><th>Team</th>{parts.map(q => <th key={q}>{parts.length === 1 ? 'Time' : q.toUpperCase()}</th>)}</tr></thead>
    <tbody>{rows.map((r, i) => <tr key={r.driver.id + i} className="standing-row tint"
      style={{ ...colour(r.constructor.name, season), '--row-delay': Math.min(i, 20) * 22 + 'ms' } as CSSProperties}>
      <td>{r.position ?? '–'}</td>
      <td><div className={entryName}><i className={entryNameI}/>{fullName(r.driver)}</div></td>
      <td>{teamDisplayName(r.constructor.name, season)}</td>
      {parts.map(q => <td key={q}>{r[q] ?? '–'}</td>)}
    </tr>)}</tbody>
  </table></div>
}
