import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { ErrorState } from '../ui/States'
import { Breakdowns, Leader } from '../championship/Cards'
import { ChampionshipPicker } from '../championship/ChampionshipPicker'
import { raceCode, Progression } from '../championship/Progression'
import { Segments } from '../championship/Segments'
import { StandingsTable } from '../championship/StandingsTable'
import { divisions, engineStandings, makeStandings, type Division, type RoundExtras } from '../championship/standings'
import { useChampionshipSeason } from '../championship/season'
import { useDefaultSeason } from '../championship/defaultSeason'
import { Loading } from '../ui/States'
import '../championship/championship.css'

/** The Championship page on its default season (the previous season until two weeks before the next one starts). */
export function ChampionshipRoute() {
  const year = useDefaultSeason()
  return year === null ? <main className="championship"><Loading label="Loading the championship…"/></main> : <ChampionshipPage year={year}/>
}

/** The championship of a season, as of any round. The Seasons pages reuse it with their own title and add sections after
 *  the standings (`children`). */
export function ChampionshipPage({ year, extras, title = 'Championship', links, children }: {
  year: number; extras?: Readonly<Record<string, RoundExtras>>; title?: ReactNode; links?: ReactNode; children?: ReactNode
}) {
  const [attempt, setAttempt] = useState(0)
  const [division,setDivision] = useState<Division>('Drivers')
  const [asOf,setAsOf] = useState('')
  const [team,setTeam] = useState('')
  const season = useChampionshipSeason(year, attempt)
  const index = season.rounds.findIndex(r => r.event.event_key === asOf)
  const rounds = useMemo(() => index < 0 ? season.rounds : season.rounds.slice(0,index+1), [index,season.rounds])
  const current = rounds.at(-1)
  const selectedTeam = current?.constructors.find(c => c.id === team)?.id ?? current?.constructors[0]?.id
  const eventKey = current?.event.event_key
  const extra = eventKey ? extras?.[eventKey] : undefined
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
  },[drivers,constructors,nations,division,rounds,selectedTeam,stats,eventKey,entity,extras])
  const loading = season.status === 'loading'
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
      {links && <nav className="champ-links" aria-label="Season pages">{links}</nav>}
      <div className="champ-actions">
        <div className="champ-filter-bar" data-pinned={desktop && docked}>
        {desktop && docked && <p className="dock-summary"><strong>{year}</strong>{current && <span>after round {current.event.round}</span>}</p>}
        <Segments label="Championship division" options={divisions} value={division} change={setDivision}/>
        {division === 'Teammates' && <ChampionshipPicker docked={docked && !desktop} team label="Team to compare" value={selectedTeam}
          caption={current?.constructors.find(c => c.id === selectedTeam)?.name ?? 'Select team'}
          options={current?.constructors.map(c => ({ id: c.id, label: c.name })) ?? []} onChange={setTeam}/>}
        <ChampionshipPicker docked={docked && !desktop} label="Standings as of round" value={eventKey}
          caption={'As of · ' + (current?.event.name.replace(/Grand Prix$/, 'GP') ?? 'Latest round')}
          options={[...season.rounds].reverse().map(({ event }) => ({
            id: event.event_key, label: event.name.replace(/Grand Prix$/, 'GP'), detail: 'R' + event.round, short: raceCode(event),
          }))} onChange={setAsOf}/>
        </div>
      </div>
    </header>
    {season.error && season.status !== 'empty' && <ErrorState message={season.error} retry={retry}/>}
    {season.status === 'empty' && <p className="state empty">No standings published for the {year} season yet.</p>}
    <div className="champ-lead">
      <Leader entries={entries} year={year} loading={loading}
        odds={division === 'Drivers' || division === 'Constructors' ? extra?.titleProbability?.[division] : undefined}/>
      <Progression key={division} entries={entries} rounds={rounds} year={year} loading={loading}/>
    </div>
    <Breakdowns drivers={drivers} constructors={constructors} nations={nations} year={year} loading={loading} engines={current?.engines}/>
    {stats.status === 'error' && current && <ErrorState message="Season statistics could not be loaded." retry={retry}/>}
    <StandingsTable key={division} rows={entries} year={year} division={division} loading={loading}/>
    {children}
  </main>
}
