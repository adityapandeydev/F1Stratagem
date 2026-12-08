import { useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { getJson } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { ErrorState, Loading } from '../ui/States'
import { Segments } from '../championship/Segments'
import { colour, fmt } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import type { DirectoryEntry, HistoryDirectory } from '../api/types/history-directory'
import { HistoryNav } from './HistoryNav'
import '../championship/championship.css'
import '../seasons/seasons.css'
import './history.css'

type Kind = 'drivers' | 'constructors' | 'engines' | 'nations'
type Filter = 'All' | 'Active' | 'Champions'
type Key = 'name' | 'first_season' | 'starts' | 'wins' | 'podiums' | 'poles' | 'fastest_laps' | 'points' | 'titles' | 'current'
  | 'constructor_titles' | 'drivers' | 'winners' | 'champions'

const PAGE = 60

const labels: Record<Kind, { title: string; one: string; noun: string; search: string; lead: string }> = {
  drivers: { title: 'Drivers', one: 'driver', noun: 'Driver', search: 'Search name or nationality', lead: 'Every driver who started a championship race' },
  constructors: { title: 'Constructors', one: 'constructor', noun: 'Constructor', search: 'Search team or nationality', lead: 'Every constructor who started a championship race' },
  engines: { title: 'Engines', one: 'engine', noun: 'Engine', search: 'Search engine', lead: 'Every engine maker, over all the cars it powered' },
  nations: { title: 'Nations', one: 'nation', noun: 'Nation', search: 'Search nationality', lead: 'Every nationality, over all its drivers' },
}

type Column = { key: Key; label: string; title?: string; cell: (e: DirectoryEntry) => ReactNode }

const titleCell = (count: number, list: number[]) =>
  count ? <><strong>{count}</strong><small>{years(list)}</small></> : '–'

const common: Record<string, Column> = {
  seasons: { key: 'first_season', label: 'Seasons', cell: e => e.first_season === e.last_season ? e.first_season : `${e.first_season}–${e.last_season}` },
  wins: { key: 'wins', label: 'Wins', cell: e => e.wins },
  podiums: { key: 'podiums', label: 'Podiums', cell: e => e.podiums },
  poles: { key: 'poles', label: 'Poles', title: 'Started from grid position 1', cell: e => e.poles },
  fastest: { key: 'fastest_laps', label: 'Fastest laps', title: 'Counted from 2004: earlier fastest laps are not in our data yet',
    cell: e => e.fastest_laps ?? <span title="Began before 2004: earlier fastest laps are not in our data yet, so there is no complete count">–</span> },
  points: { key: 'points', label: 'Points', title: 'As scored under each season\'s rules', cell: e => fmt(e.points) },
  titles: { key: 'titles', label: 'Titles', cell: e => titleCell(e.titles, e.title_years) },
}

const columnsOf: Record<Kind, Column[]> = {
  drivers: [common.seasons, { key: 'starts', label: 'Starts', cell: e => e.starts }, common.wins, common.podiums, common.poles,
    common.fastest, common.points, common.titles],
  constructors: [common.seasons, { key: 'starts', label: 'Starts', cell: e => e.starts }, common.wins, common.podiums, common.poles,
    common.fastest, common.points, common.titles],
  engines: [common.seasons, { key: 'starts', label: 'Races', title: 'Races with at least one car powered by it', cell: e => e.starts },
    common.wins, common.podiums, common.poles, common.fastest, common.points,
    { key: 'titles', label: "Drivers' titles", title: "Won by a driver whose car it powered (in the champion's last race of the season)", cell: e => titleCell(e.titles, e.title_years) },
    { key: 'constructor_titles', label: "Constructors' titles", title: 'Won by a team it powered', cell: e => titleCell(e.constructor_title_years.length, e.constructor_title_years) }],
  nations: [common.seasons, { key: 'drivers', label: 'Drivers', title: 'Drivers who started a championship race', cell: e => e.drivers },
    { key: 'winners', label: 'Winners', title: 'Drivers who won a race', cell: e => e.winners },
    { key: 'starts', label: 'Races', title: 'Races with at least one of its drivers', cell: e => e.starts },
    common.wins, common.podiums, common.poles, common.fastest,
    { key: 'champions', label: 'Champions', cell: e => e.champions || '–' },
    { key: 'titles', label: 'Titles', title: "Drivers' championships", cell: e => titleCell(e.titles, e.title_years) }],
}


const value = (e: DirectoryEntry, key: Key): number | string =>
  key === 'current' ? e.current?.points ?? -1 : key === 'name' ? e.name
    : key === 'constructor_titles' ? e.constructor_title_years.length : e[key] ?? -1

/** 2014, 2015, 2017 -> "2014–15, 2017" */
function years(list: number[]): string {
  const runs: [number, number][] = []
  for (const y of list) {
    const last = runs.at(-1)
    if (last && y === last[1] + 1) last[1] = y
    else runs.push([y, y])
  }
  return runs.map(([a, b]) => a === b ? String(a) : `${a}–${String(b).slice(2)}`).join(', ')
}

/** Every driver or constructor that started a championship race: career figures, titles, and the current season. */
export function Directory({ kind }: { kind: Kind }) {
  const state = useApi(signal => getJson<HistoryDirectory>(`/api/v1/history/${kind}`, signal), [kind])
  const [filter, setFilter] = useState<Filter>('All')
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<{ key: Key; desc: boolean }>({ key: 'wins', desc: true })
  const [shown, setShown] = useState(PAGE)
  const L = labels[kind], columns = columnsOf[kind]
  const title = L.title
  const data = state.status === 'ok' ? state.data : null
  const rows = useMemo(() => {
    if (!data) return []
    const q = query.trim().toLocaleLowerCase()
    const picked = data.entries.filter(e => (filter === 'All' || (filter === 'Active' ? e.active : e.titles + e.constructor_title_years.length > 0)) &&
      (!q || e.name.toLocaleLowerCase().includes(q) || e.nationality.toLocaleLowerCase().includes(q)))
    const dir = sort.desc ? -1 : 1
    return [...picked].sort((a, b) => {
      const x = value(a, sort.key), y = value(b, sort.key)
      const c = typeof x === 'string' ? x.localeCompare(y as string) : x - (y as number)
      return c !== 0 ? c * dir : b.wins - a.wins || a.name.localeCompare(b.name)
    })
  }, [data, filter, query, sort])
  const by = (key: Key) => setSort(s => ({ key, desc: s.key === key ? !s.desc : key !== 'name' }))
  const header = (key: Key, label: string, hint?: string) =>
    <th key={key} aria-sort={sort.key === key ? (sort.desc ? 'descending' : 'ascending') : undefined}>
      <button type="button" className={'sort' + (sort.key === key ? ' on' : '')} title={hint} onClick={() => by(key)}>
        {label}{sort.key === key && <i aria-hidden="true">{sort.desc ? '↓' : '↑'}</i>}</button></th>
  const current = data?.current_season
  return <main className="seasons history-dir" aria-labelledby="dir-title">
    <HistoryNav/>
    <header className="seasons-heading">
      <div><p className="eyebrow">History · 1950 to today</p><h1 id="dir-title">{title}</h1></div>
    </header>
    {state.status === 'loading' ? <Loading label={`Loading ${kind}…`}/>
      : state.status === 'error' ? <ErrorState message={`The ${kind} could not be loaded.`} retry={() => location.reload()}/>
      : <Card className="champ-full" eyebrow={L.lead}
        title={`${rows.length} ${rows.length === 1 ? L.one : kind}`} actions={<>
          <input className="dir-search" type="search" placeholder={L.search}
            aria-label="Search" value={query} onChange={e => { setQuery(e.target.value); setShown(PAGE) }}/>
          <Segments label="Show" options={['All', 'Active', 'Champions'] as const} value={filter} change={f => { setFilter(f); setShown(PAGE) }}/>
        </>}>
        <div className="standings-scroll" role="region" aria-label={title} tabIndex={0}>
          <table className="dir-table">
            <thead><tr><th>#</th>{header('name', L.noun)}
              {columns.map(c => header(c.key, c.label, c.title))}
              {current ? header('current', String(current), `Points in ${current} so far`) : null}</tr></thead>
            <tbody>{rows.slice(0, shown).map((e, i) => {
              const team = kind === 'drivers' ? e.last_team?.name : kind === 'nations' ? undefined : e.name
              return <tr key={e.id} className="tint standing-row" style={{ ...colour(team, e.last_season), '--row-delay': Math.min(i, 16) * 18 + 'ms' } as CSSProperties}>
                <td>{i + 1}</td>
                <th scope="row"><div className="entry-name">{kind !== 'nations' && <i/>}{kind === 'constructors' ? teamDisplayName(e.name, e.last_season) : e.name}
                  {e.nationality && <span className="nationality">{e.nationality}</span>}</div></th>
                {columns.map(c => <td key={c.key + c.label} className={c.key === 'wins' ? 'score' : c.key.includes('titles') ? 'titles' : undefined}>{c.cell(e)}</td>)}
                {current ? <td>{e.current ? <>{fmt(e.current.points)}<small className="current-pos">{e.current.position ? `P${e.current.position}` : ''}</small></> : '–'}</td> : null}
              </tr>
            })}</tbody>
          </table>
        </div>
        {!rows.length && <p className="state empty">No {kind} match this search.</p>}
        {rows.length > shown && <button type="button" className="show-more" onClick={() => setShown(rows.length)}>Show all {rows.length}</button>}
        <p className="dir-foot">{kind === 'engines' ? 'Engines by the company that built them, as in the engine standings. '
          : kind === 'nations' ? "Nations by the drivers' nationality. " : ''}Poles: the car that started from grid position 1. Fastest laps are counted from 2004 and shown only for
          careers that began then or later; earlier ones are not in our data yet. Points as scored under each season's rules{data && ` · as of ${data.as_of_event}`}.</p>
      </Card>}
  </main>
}
