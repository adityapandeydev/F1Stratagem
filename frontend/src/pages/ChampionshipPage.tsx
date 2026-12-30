import { useTitle } from '../ui/title'
import { Frames } from '../ui/Frames'
import { Hold, useWaiting } from '../motion/Hold'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api, titleChances } from '../api/client'
import { useApi } from '../api/useApi'
import { ErrorState } from '../ui/States'
import { Breakdowns } from '../championship/Cards'
import { Leader } from '../championship/Leader'
import { ChampionshipPicker } from '../championship/ChampionshipPicker'
import { Progression } from '../championship/Progression'
import { Segments } from '../championship/Segments'
import { StandingsTable } from '../championship/StandingsTable'
import { divisions, engineStandings, makeStandings, teammateSteps, titleDecided, titlePercent, FIRST_FORECASTS, type Division } from '../championship/standings'
import { raceCode, useChampionshipSeason, type Round, type SeasonState } from '../championship/season'
import { useDefaultSeason } from '../championship/defaultSeason'

/** The Championship page on its default season (the previous season until two weeks before the next one starts). */
export function ChampionshipRoute() {
  const year = useDefaultSeason()
  return year === null ? <main className="championship"><Frames of="championship"/></main> : <ChampionshipPage year={year}/>
}

/** The championship of a season, as of any round. The Seasons pages reuse it with their own title and add sections after
 *  the standings (`children`). */
export function ChampionshipPage({ year, title = 'Championship', links, children }: {
  year: number; title?: ReactNode; links?: ReactNode; children?: ReactNode
}) {
  useTitle(title === 'Championship' ? `Championship ${year}` : `${year} season`)
  const [attempt, setAttempt] = useState(0)
  const [division,setDivision] = useState<Division>('Drivers')
  const [asOf,setAsOf] = useState('')
  const [team,setTeam] = useState('')
  const season = useChampionshipSeason(year, attempt)
  const index = season.rounds.findIndex(r => r.event.event_key === asOf)
  const rounds = useMemo(() => index < 0 ? season.rounds : season.rounds.slice(0,index+1), [index,season.rounds])
  const current = rounds.at(-1)
  const selectedTeam = current?.constructors.find(c => c.id === team)?.id ?? current?.constructors[0]?.id
  const heading = useRef<HTMLElement>(null)
  const [desktop, setDesktop] = useState(() => matchMedia('(min-width: 781px)').matches)
  useEffect(() => {
    const query = matchMedia('(min-width: 781px)')
    const sync = () => setDesktop(query.matches)
    query.addEventListener('change', sync)
    return () => query.removeEventListener('change', sync)
  }, [])
  const [docked, setDocked] = useState(false)
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setDocked(entry.boundingClientRect.bottom <= 48), { rootMargin: '-48px 0px 0px' })
    observer.observe(heading.current!)
    return () => observer.disconnect()
  }, [])
  const retry = () => setAttempt(n => n+1)
  return <main className="championship" aria-labelledby="champ-title">
    <header className="champ-heading" ref={heading}>
      <div><p className="eyebrow">{year} season{current && ' · after round '+current.event.round}</p>
        <h1 id="champ-title">{title}</h1></div>
      {links && <nav className="champ-links right-0 -top-2 gap-4.5 absolute flex items-center upto-1080:[order:-1] [&&]:upto-1080:static" aria-label="Season pages">{links}</nav>}
      <div className="champ-actions gap-2 flex items-center flex-wrap justify-end relative z-3 [&&]:upto-1080:justify-start">
        <div className="champ-filter-bar contents from-781:data-[pinned=true]:px-[calc(var(--gutter)_+_max(0px,(100%_-_1700px)/2))] from-781:data-[pinned=true]:py-2.25 from-781:data-[pinned=true]:inset-x-0 from-781:data-[pinned=true]:top-0 from-781:data-[pinned=true]:gap-2 from-781:data-[pinned=true]:border-b from-781:data-[pinned=true]:border-b-line from-781:data-[pinned=true]:flex from-781:data-[pinned=true]:fixed from-781:data-[pinned=true]:z-20 from-781:data-[pinned=true]:items-center from-781:data-[pinned=true]:min-h-15 from-781:data-[pinned=true]:bg-[color-mix(in_srgb,var(--canvas)_82%,transparent)] from-781:data-[pinned=true]:[backdrop-filter:blur(18px)_saturate(1.2)] from-781:data-[pinned=true]:[box-shadow:0_18px_40px_-30px_rgb(0_0_0/55%)] from-781:data-[pinned=true]:animate-[dock-in_300ms_cubic-bezier(.2,.85,.25,1)_both] [.champ-actions:has(.champ-links)>&]:w-max [.champ-actions:has(.champ-links)>&]:max-w-full [&&]:motion-reduce:data-[pinned=true]:animate-none" data-pinned={desktop && docked}>
        {desktop && docked && <p className="dock-summary"><strong className="from-781:text-ink from-781:text-[18px] from-781:font-[680] from-781:tracking-[-.02em]">{year}</strong>{current && <span>after round {current.event.round}</span>}</p>}
        <Segments label="Championship division" options={divisions} value={division} change={setDivision}/>
        {division === 'Teammates' && <ChampionshipPicker docked={docked && !desktop} label="Team to compare" value={selectedTeam}
          caption={current?.constructors.find(c => c.id === selectedTeam)?.name ?? 'Select team'}
          options={current?.constructors.map(c => ({ id: c.id, label: c.name })) ?? []} onChange={setTeam}/>}
        <ChampionshipPicker docked={docked && !desktop} label="Standings as of round" value={current?.event.event_key}
          caption={'As of · ' + (current?.event.name.replace(/Grand Prix$/, 'GP') ?? 'Latest round')}
          options={[...season.rounds].reverse().map(({ event }) => ({
            id: event.event_key, label: event.name.replace(/Grand Prix$/, 'GP'), detail: 'R' + event.round, short: raceCode(event),
          }))} onChange={setAsOf}/>
        </div>
      </div>
    </header>
    <Hold id={String(year)}>
      <SeasonCards year={year} season={season} rounds={rounds} division={division} selectedTeam={selectedTeam} attempt={attempt} retry={retry}/>
      {children}
    </Hold>
  </main>
}

/** The cards of a season as of a round. */
function SeasonCards({ year, season, rounds, division, selectedTeam, attempt, retry }: {
  year: number; season: SeasonState; rounds: Round[]; division: Division; selectedTeam?: string
  attempt: number; retry: () => void
}) {
  const current = rounds.at(-1), eventKey = current?.event.event_key
  const entity = division === 'Constructors' ? 'constructor' : 'driver'
  const stats = useApi(signal => eventKey ? api.stats(year,entity,eventKey,signal) : Promise.resolve(null),
    [year,entity,eventKey,attempt])
  const drivers = useMemo(() => makeStandings(rounds,'Drivers'),[rounds])
  const constructors = useMemo(() => makeStandings(rounds,'Constructors'),[rounds])
  const nations = useMemo(() => makeStandings(rounds,'Nations'),[rounds])
  const entries = useMemo(() => {
    if (division === 'Engines') return engineStandings(rounds)
    const standings = division === 'Drivers' ? drivers : division === 'Constructors' ? constructors : division === 'Nations' ? nations :
      makeStandings(rounds, division, selectedTeam)
    if (stats.status !== 'ok' || stats.data?.as_of.event_key !== eventKey || stats.data?.entity !== entity || division === 'Nations') return standings
    const counts = new Map(stats.data?.rows.map(r => [r.id, r.counts]))
    return standings.map(r => ({...r,stats:counts.get(r.id)}))
  },[drivers,constructors,nations,division,rounds,selectedTeam,stats,eventKey,entity])
  const chances = useApi(signal => eventKey && year >= FIRST_FORECASTS ? titleChances(year,eventKey,signal) : Promise.resolve(null),[year,eventKey,attempt])
  const odds = useMemo(() => {
    if (chances.status !== 'ok' || !chances.data || chances.data.as_of?.event_key !== eventKey || division !== 'Drivers' && division !== 'Constructors') return undefined
    const steps = teammateSteps(entries)
    const side = chances.data[division === 'Drivers' ? 'drivers' : 'constructors'], decided = titleDecided(side)
    return side.filter(o => o.can_win || o.chance > 0)
      .map(o => ({ id: o.id, label: o.short, team: o.team, percent: o.chance * 100, seasons: o.seasons, text: titlePercent(o.chance, o.can_win, decided), step: steps.get(o.id) ?? 0 }))
  },[chances,entries,eventKey,division])
  const simulated = chances.status === 'ok' ? chances.data?.simulated_seasons : undefined
  const loading = season.status === 'loading'
  // the races after the round shown: published ones, then the calendar's
  const coming = [...season.rounds.slice(rounds.length).map(r => ({ round: r.event.round, name: r.event.name, code: r.event.circuit_code, sprint: r.event.has_sprint })), ...season.coming]
  useWaiting(loading)
  return <>
    {season.error && season.status !== 'empty' && <ErrorState message={season.error} retry={retry}/>}
    {season.status === 'empty' && <p className="state empty">No standings published for the {year} season yet.</p>}
    <div className="champ-lead gap-(--section-gap) grid grid-cols-[minmax(295px,420fr)_minmax(0,1044fr)] animate-none [&&]:upto-780:grid-cols-[minmax(0,1fr)] motion-reduce:animate-none [&:nth-child(2)]:[animation-delay:60ms]">
      <Leader entries={entries} rounds={rounds} coming={coming} division={division} year={year} loading={loading} odds={odds} simulated={simulated}/>
      <Progression key={division} entries={entries} rounds={rounds} year={year} division={division} loading={loading}/>
    </div>
    <Breakdowns drivers={drivers} constructors={constructors} nations={nations} year={year} loading={loading} engines={current?.engines}/>
    {stats.status === 'error' && current && <ErrorState message="Season statistics could not be loaded." retry={retry}/>}
    <StandingsTable key={division} rows={entries} year={year} division={division} loading={loading}/>
  </>
}
