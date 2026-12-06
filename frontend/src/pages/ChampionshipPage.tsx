import { useMemo, useState } from 'react'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { ErrorState } from '../ui/States'
import { Breakdowns, Leader } from '../championship/Cards'
import { Progression } from '../championship/Progression'
import { Segments } from '../championship/Segments'
import { StandingsTable } from '../championship/StandingsTable'
import { divisions, engineStandings, makeStandings, type Division, type RoundExtras } from '../championship/standings'
import { useChampionshipSeason } from '../championship/season'
import '../championship/championship.css'

export function ChampionshipPage({ year = new Date().getFullYear(), extras }: {
  year?: number; extras?: Readonly<Record<string, RoundExtras>>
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
    if (division === 'Engines') return engineStandings(rounds, extras)
    const standings = division === 'Drivers' ? drivers : division === 'Constructors' ? constructors : division === 'Nations' ? nations :
      makeStandings(rounds, division, selectedTeam)
    if (stats.status !== 'ok' || stats.data?.as_of.event_key !== eventKey || stats.data?.entity !== entity || division === 'Nations') return standings
    const counts = new Map(stats.data?.rows.map(r => [r.id, r.counts]))
    return standings.map(r => ({...r,stats:counts.get(r.id)}))
  },[drivers,constructors,nations,division,rounds,selectedTeam,stats,eventKey,entity,extras])
  const loading = season.status === 'loading'
  const retry = () => setAttempt(n => n+1)
  return <main className="championship" aria-labelledby="champ-title">
    <header className="champ-heading">
      <div><p className="eyebrow">{year} season{current && ' · after round '+current.event.round}</p>
        <h1 id="champ-title">Championship</h1></div>
      <div className="champ-actions">
        <Segments label="Championship division" options={divisions} value={division} change={setDivision}/>
        {division === 'Teammates' && <select aria-label="Team to compare" value={selectedTeam ?? ''} onChange={e => setTeam(e.target.value)}>
          {current?.constructors.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>}
        <select aria-label="Standings as of round" value={eventKey ?? ''} disabled={season.rounds.length < 2}
          onChange={e=>setAsOf(e.target.value)}>
          {!current && <option value="">As of · Latest round</option>}
          {[...season.rounds].reverse().map(({event}) => <option value={event.event_key} key={event.event_key}>
            As of · {event.name.replace(/Grand Prix$/,'GP')}</option>)}
        </select>
      </div>
    </header>
    {season.error && season.status !== 'empty' && <ErrorState message={season.error} retry={retry}/>}
    {season.status === 'empty' && <p className="state empty">No standings published for the {year} season yet.</p>}
    <div className="champ-lead">
      <Leader entries={entries} year={year} loading={loading}
        odds={division === 'Drivers' || division === 'Constructors' ? extra?.titleProbability?.[division] : undefined}/>
      <Progression key={division} entries={entries} rounds={rounds} year={year} loading={loading || season.historyLoading}/>
    </div>
    <Breakdowns drivers={drivers} constructors={constructors} nations={nations} year={year} loading={loading} engines={extra?.engines}/>
    {stats.status === 'error' && current && <ErrorState message="Season statistics could not be loaded." retry={retry}/>}
    <StandingsTable key={[division,eventKey,selectedTeam].join('/')} rows={entries} year={year} division={division} loading={loading}/>
  </main>
}
