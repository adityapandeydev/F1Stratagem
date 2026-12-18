import { Link, useParams } from 'react-router'
import type { CSSProperties } from 'react'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, ErrorState, Loading } from '../ui/States'
import { ChampionshipPage } from '../pages/ChampionshipPage'
import { NotFound } from '../pages/NotFound'
import { raceCode } from '../championship/season'
import { colour } from '../championship/standings'
import { teamCode } from '../theme/teamCodes'
import { teamDisplayName } from '../theme/teamColours'
import { seasonCalendar } from '../weekend/calendar'
import type { RaceSummary, PodiumPlace } from '../api/types/season-races'
import type { Weekend } from '../api/types/season-calendar'
import { seasonRaces, shortDate, shortName } from './shared'
import { SeasonNotes } from './SeasonNotes'
import { SeasonPoints } from './PointsSystems'
import { tip } from '../ui/tip'
import './seasons.css'
import { sheet } from '../share/sheet'

const raceCardTop = 'gap-2 flex items-center text-muted text-[11.5px] font-[650]'
const raceCodeClass = 'px-1.75 py-0.5 rounded-md bg-ink text-canvas text-[11px] font-[760] tracking-[.04em] last:ml-auto'
const raceName = 'truncate text-[14.5px] font-bold tracking-[-.01em]'
const raceFirstsDt = 'text-muted text-[10px] font-[650] tracking-[.08em] uppercase'
const raceFirstsDd = 'text-[color:var(--series,var(--text))] text-[12.5px] font-bold'

/** A season's overview: its championship as of any round (standings first), then a card for every race. Its analysis
 *  is in the Analysis tab. */
export function SeasonPage() {
  const year = Number(useParams().season)
  if (!Number.isInteger(year) || year < 1950 || year > 2100) return <NotFound />
  return <ChampionshipPage year={year} title={String(year)} links={<SeasonLinks year={year}/>}>
    <SeasonNotes year={year}/>
    <SeasonPoints year={year}/>
    <RaceGrid year={year}/>
  </ChampionshipPage>
}

/** Back to every season, and across to the season in the Analysis tab. */
function SeasonLinks({ year }: { year: number }) {
  return <>
    <Link className="mb-0 inline-block text-muted text-[13px] font-semibold hover:text-ink" to="/history/seasons">← All seasons</Link>
    <Link className="px-3.5 py-1.5 rounded-[99px] border border-line bg-surface text-ink text-[13px] font-bold transition-[border-color,background] duration-200 hover:border-muted" to={`/analysis/${year}`}>{year} analysis →</Link>
  </>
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
  const named = (x?: { driver: { given_name: string; family_name: string } } | null) => x && `${x.driver.given_name} ${x.driver.family_name}`
  return <Card className="champ-full race-section" eyebrow="Races" title={`${year} Grand Prix results`} table={sheet(ran, { Round: r => r.event.round, 'Grand Prix': r => r.event.name, Date: r => r.event.date, Winner: r => named(r.podium[0]), Team: r => r.podium[0] && teamDisplayName(r.podium[0].constructor.name, year), Second: r => named(r.podium[1]), Third: r => named(r.podium[2]), Pole: r => named(r.pole), 'Fastest lap': r => named(r.fastest_lap), Time: r => r.fastest_lap?.time })}>
    {races.status === 'loading' ? <Loading shape="cards" rows={24}/>
      : races.status === 'error' && races.error.status !== 404 ? <ErrorState message="The races could not be loaded." retry={() => location.reload()}/>
      : !ran.length && !upcoming.length ? <Empty>No races of {year} have results yet.</Empty>
      : <ol className="gap-2.5 grid grid-cols-[repeat(auto-fill,minmax(212px,1fr))]">
        {ran.map((r, i) => <RaceCard key={r.event.event_key} race={r} year={year} index={i}/>)}
        {upcoming.map((w, i) => <li key={w.date + w.circuit.id} className="px-3.5 pt-3.25 pb-3 gap-2 rounded-2xl border border-line grid h-full bg-surface [transition:transform_.22s_cubic-bezier(.2,.8,.2,1),border-color_.22s,background_.22s] animate-[tile-enter_460ms_cubic-bezier(.2,.8,.2,1)_calc(var(--i)_*_28ms)_backwards] opacity-62 content-start [&&]:motion-reduce:animate-none" style={{ '--i': Math.min(ran.length + i, 30) } as CSSProperties}>
          <div className={raceCardTop}><span className={raceCodeClass}>{w.circuit.code}</span><span className="last:ml-auto">R{w.round}</span><span className="last:ml-auto">{shortDate(w.date)}</span></div>
          <strong className={raceName}>{shortName(w.name)}</strong>
          <p className="text-muted text-[12px]">{w.status === 'upcoming' ? 'Upcoming' : 'Results to come'}</p>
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
  return <li className="animate-[tile-enter_460ms_cubic-bezier(.2,.8,.2,1)_calc(var(--i)_*_28ms)_backwards] [&&]:motion-reduce:animate-none" style={{ '--i': Math.min(index, 30) } as CSSProperties}>
    <Link className="px-3.5 pt-3.25 pb-3 gap-2 rounded-2xl border border-line grid h-full bg-surface [transition:transform_.22s_cubic-bezier(.2,.8,.2,1),border-color_.22s,background_.22s] hover:border-[color-mix(in_srgb,var(--text)_18%,var(--line))] hover:bg-pressed hover:transform-[translateY(-2px)]" to={`/history/seasons/${year}/${e.round}`} aria-label={`${e.name}, round ${e.round}`}>
      <div className={raceCardTop}><span className={raceCodeClass}>{raceCode(e)}</span><span className="last:ml-auto">R{e.round}{e.has_sprint && <i className="ml-1.25 size-1.5 rounded-circle inline-block bg-(color:--status-provisional) align-middle" {...tip('Sprint weekend')}/>}</span><span className="last:ml-auto">{shortDate(e.date)}</span></div>
      <strong className={raceName}>{shortName(e.name)}</strong>
      <ol className="gap-0.75 grid">{places(race.podium).map(([pos, drivers]) =>
        <li key={pos} className="tint gap-1.75 grid grid-cols-[14px_1fr_auto] items-center text-[12.5px]" style={colour(drivers[0].constructor.name, year)}>
          <span className="text-muted font-bold">{pos}</span>
          <span className="pl-2.25 truncate relative font-semibold before:left-0 before:inset-y-0.5 before:rounded-[2px] before:absolute before:content-[''] before:w-0.75 before:bg-(color:--series)">{drivers.map(d => d.driver.family_name).join(' / ')}</span>
          <span className="text-muted text-[10.5px] font-bold">{teamCode(teamDisplayName(drivers[0].constructor.name, year))}</span>
        </li>)}</ol>
      <dl className="pt-2 gap-2 border-t border-t-line grid grid-cols-[1fr_1fr]">
        <div><dt className={raceFirstsDt}>Pole</dt><dd className={`tint ${raceFirstsDd}`} style={race.pole ? colour(race.pole.constructor.name, year) : undefined}>{race.pole ? who(race.pole) : '–'}</dd></div>
        <div><dt className={raceFirstsDt}>Fastest lap</dt><dd className={`tint ${raceFirstsDd}`} style={race.fastest_lap ? colour(race.fastest_lap.constructor.name, year) : undefined}>
          {race.fastest_lap ? who(race.fastest_lap) : <span {...tip({ who: 'Not published', why: 'No fastest lap published for this race.' })}>–</span>}</dd></div>
      </dl>
    </Link>
  </li>
}
