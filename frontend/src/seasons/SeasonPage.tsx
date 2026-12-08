import { Link, useParams } from 'react-router'
import type { CSSProperties } from 'react'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, ErrorState, Loading } from '../ui/States'
import { ChampionshipPage } from '../pages/ChampionshipPage'
import { NotFound } from '../pages/Placeholder'
import { raceCode } from '../championship/Progression'
import { colour } from '../championship/standings'
import { teamCode } from '../theme/teamCodes'
import { teamDisplayName } from '../theme/teamColours'
import { seasonCalendar } from '../weekend/calendar'
import type { RaceSummary, PodiumPlace } from '../api/types/season-races'
import type { Weekend } from '../api/types/season-calendar'
import { seasonRaces, shortDate, shortName } from './shared'
import { SeasonNotes } from './SeasonNotes'
import { TeammatesCard } from './Teammates'
import { FieldCard } from './Field'
import './seasons.css'

/** A season's overview: its championship as of any round (standings first), then a card for every race. Its analysis
 *  is a page of its own (`SeasonAnalysis`). */
export function SeasonPage() {
  const year = Number(useParams().season)
  if (!Number.isInteger(year) || year < 1950 || year > 2100) return <NotFound />
  return <ChampionshipPage key={year} year={year} title={String(year)} links={<SeasonLinks year={year} on="overview"/>}>
    <SeasonNotes year={year}/>
    <RaceGrid year={year}/>
  </ChampionshipPage>
}

/** Back to every season, and across to the season's other page. */
export function SeasonLinks({ year, on }: { year: number; on: 'overview' | 'analysis' }) {
  return <>
    <Link className="back-link" to="/history/seasons">← All seasons</Link>
    {on === 'overview'
      ? <Link className="season-switch" to={`/history/seasons/${year}/analysis`}>{year} analysis →</Link>
      : <Link className="season-switch" to={`/history/seasons/${year}`}>{year} overview →</Link>}
  </>
}

/** A season's analysis: teammates head to head and every driver against the field. */
export function SeasonAnalysis() {
  const year = Number(useParams().season)
  if (!Number.isInteger(year) || year < 1950 || year > 2100) return <NotFound />
  return <main className="championship season-analysis" aria-labelledby="analysis-title">
    <header className="champ-heading">
      <div><p className="eyebrow">{year} season · analysis</p><h1 id="analysis-title">{year}</h1></div>
      <nav className="champ-links" aria-label="Season pages"><SeasonLinks year={year} on="analysis"/></nav>
    </header>
    <TeammatesCard year={year}/>
    <FieldCard year={year}/>
  </main>
}

/** One card per race: podium in team colours, pole and fastest lap; a card opens the race. Weekends still to run (this
 *  season) follow as dated cards. */
function RaceGrid({ year }: { year: number }) {
  const races = useApi(signal => seasonRaces(year, signal), [year])
  const calendar = useApi(signal => seasonCalendar(year, signal), [year])
  const ran = races.status === 'ok' ? races.data.races : []
  // weekends of the calendar without published results: still to run, or run with results still to come
  const upcoming: Weekend[] = calendar.status === 'ok' && calendar.data ?
    calendar.data.weekends.filter(w => w.status !== 'cancelled' && w.round && !ran.some(r => r.event.round === w.round)) : []
  return <Card className="champ-full race-section" eyebrow="Races" title={`${year} Grand Prix results`}>
    {races.status === 'loading' ? <Loading label="Loading races…"/>
      : races.status === 'error' && races.error.status !== 404 ? <ErrorState message="The races could not be loaded." retry={() => location.reload()}/>
      : !ran.length && !upcoming.length ? <Empty>No races of {year} have results yet.</Empty>
      : <ol className="race-grid">
        {ran.map((r, i) => <RaceCard key={r.event.event_key} race={r} year={year} index={i}/>)}
        {upcoming.map((w, i) => <li key={w.date + w.circuit.id} className="race-card upcoming" style={{ '--i': Math.min(ran.length + i, 30) } as CSSProperties}>
          <div className="race-card-top"><span className="race-code">{w.circuit.code}</span><span>R{w.round}</span><span>{shortDate(w.date)}</span></div>
          <strong className="race-name">{shortName(w.name)}</strong>
          <p className="race-upcoming">{w.status === 'upcoming' ? 'Upcoming' : 'Results to come'}</p>
        </li>)}
      </ol>}
  </Card>
}

/** Podium places grouped by position: in the 1950s several drivers could share a car and its place. */
function places(podium: PodiumPlace[]) {
  const by = new Map<number, PodiumPlace[]>()
  for (const p of podium) by.set(p.position, [...(by.get(p.position) ?? []), p])
  return [...by].sort((a, b) => a[0] - b[0])
}

function RaceCard({ race, year, index }: { race: RaceSummary; year: number; index: number }) {
  const e = race.event
  const who = (a: { driver: { code?: string | null; family_name: string } }) => a.driver.code || a.driver.family_name
  return <li className="race-card-wrap" style={{ '--i': Math.min(index, 30) } as CSSProperties}>
    <Link className="race-card" to={`/history/seasons/${year}/${e.round}`} aria-label={`${e.name}, round ${e.round}`}>
      <div className="race-card-top"><span className="race-code">{raceCode(e)}</span><span>R{e.round}{e.has_sprint && <i className="sprint-dot" title="Sprint weekend"/>}</span><span>{shortDate(e.date)}</span></div>
      <strong className="race-name">{shortName(e.name)}</strong>
      <ol className="podium">{places(race.podium).map(([pos, drivers]) =>
        <li key={pos} className="tint" style={colour(drivers[0].constructor.name, year)}>
          <span className="podium-pos">{pos}</span>
          <span className="podium-name">{drivers.map(d => d.driver.family_name).join(' / ')}</span>
          <span className="podium-team">{teamCode(teamDisplayName(drivers[0].constructor.name, year))}</span>
        </li>)}</ol>
      <dl className="race-firsts">
        <div><dt>Pole</dt><dd className="tint" style={race.pole ? colour(race.pole.constructor.name, year) : undefined}>{race.pole ? who(race.pole) : '–'}</dd></div>
        <div><dt>Fastest lap</dt><dd className="tint" style={race.fastest_lap ? colour(race.fastest_lap.constructor.name, year) : undefined}>
          {race.fastest_lap ? who(race.fastest_lap) : <span title="No fastest lap published for this race">–</span>}</dd></div>
      </dl>
    </Link>
  </li>
}
