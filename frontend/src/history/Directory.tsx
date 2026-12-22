import { useTitle } from '../ui/title'
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router'
import { getJson } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { ErrorState, Loading } from '../ui/States'
import { Segments } from '../championship/Segments'
import { colour, engineTint, fmt } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import type { DirectoryEntry, HistoryDirectory } from '../api/types/history-directory'
import { EngineReliability } from './EngineReliability'
import { EngineYears, engineYearsTable } from './EngineYears'
import { HistoryNav } from './HistoryNav'
import { tip } from '../ui/tip'
import { sheet } from '../share/sheet'
import { Method } from '../ui/Method'
import { engineWins } from '../methods/history'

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
  count ? <><strong className="px-1.25 rounded-[7px] text-[#f2c94c] font-extrabold inline-grid items-center justify-items-center min-w-5.5 h-5.5 bg-[color-mix(in_srgb,#e0a21a_22%,transparent)] light:text-[#8a5a00] light:bg-[color-mix(in_srgb,#e0a21a_24%,transparent)]">{count}</strong><small className="mt-0.5 ml-auto block max-w-37 whitespace-normal text-muted text-[10.5px] leading-[1.3]">{years(list)}</small></> : '–'

const common: Record<string, Column> = {
  seasons: { key: 'first_season', label: 'Seasons', cell: e => e.first_season === e.last_season ? e.first_season : `${e.first_season}–${e.last_season}` },
  wins: { key: 'wins', label: 'Wins', cell: e => e.wins },
  podiums: { key: 'podiums', label: 'Podiums', cell: e => e.podiums },
  poles: { key: 'poles', label: 'Poles', title: 'Started from grid position 1', cell: e => e.poles },
  fastest: { key: 'fastest_laps', label: 'Fastest laps', title: 'Tied fastest laps count for every driver who set them',
    cell: e => e.fastest_laps ?? <span className="relative z-1" {...tip({ who: 'No count', why: 'No fastest lap count published.' })}>–</span> },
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
  return runs.map(([a, b]) => a === b ? String(a) : `${a}\u2060–\u2060${String(b).slice(2)}`).join(', ')
}

/** Every row of the list, also those further down than the page shows. */
const directoryTable = (rows: DirectoryEntry[], kind: Kind, current?: number) => sheet(rows, { Name: e => e.name, ...(kind !== 'nations' && kind !== 'engines' && { Nationality: (e: DirectoryEntry) => e.nationality }), 'First season': e => e.first_season, 'Last season': e => e.last_season,
  [kind === 'nations' || kind === 'engines' ? 'Races' : 'Starts']: e => e.starts, ...(kind === 'nations' && { Drivers: (e: DirectoryEntry) => e.drivers, Winners: (e: DirectoryEntry) => e.winners, Champions: (e: DirectoryEntry) => e.champions }), Wins: e => e.wins, Podiums: e => e.podiums, Poles: e => e.poles, 'Fastest laps': e => e.fastest_laps, Points: e => e.points,
  [kind === 'constructors' ? "Constructors' titles" : "Drivers' titles"]: e => e.titles, 'Title seasons': e => e.title_years.join(' ') || null, ...(kind === 'engines' && { "Constructors' titles": (e: DirectoryEntry) => e.constructor_title_years.length, 'Seasons of the constructors\' titles': (e: DirectoryEntry) => e.constructor_title_years.join(' ') || null }), [`Points in ${current}`]: e => e.current?.points })

/** Every driver or constructor that started a championship race: career figures, titles, and the current season. */
export function Directory({ kind }: { kind: Kind }) {
  const state = useApi(signal => getJson<HistoryDirectory>(`/api/v1/history/${kind}`, signal), [kind])
  const [filter, setFilter] = useState<Filter>('All')
  // search opens the list on one name (?q=)
  const asked = useSearchParams()[0].get('q') ?? '', [query, setQuery] = useState(asked)
  useEffect(() => { setQuery(asked) }, [asked])
  const [sort, setSort] = useState<{ key: Key; desc: boolean }>({ key: 'wins', desc: true })
  const [shown, setShown] = useState(PAGE)
  // the engine makers open as a chart, most wins first
  const [view, setView] = useState<'Through the years' | 'Table'>('Through the years'), chart = kind === 'engines' && view !== 'Table'
  const L = labels[kind], columns = columnsOf[kind]
  const title = L.title
  useTitle(title)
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
      <button type="button" className={'sort hover:text-ink [&.on]:text-ink' + (sort.key === key ? ' on' : '')} {...tip(hint && { who: label, text: hint })} onClick={() => by(key)}>
        {label}{sort.key === key && <i className="not-italic" aria-hidden="true">{sort.desc ? '↓' : '↑'}</i>}</button></th>
  const current = data?.current_season
  return <main className="seasons gap-[clamp(22px,2vw,32px)] grid" aria-labelledby="dir-title">
    <HistoryNav/>
    <header className="-mt-1.5">
      <div><p className="eyebrow">History · 1950 to today</p><h1 className="text-[clamp(44px,5.4vw,86px)] font-[760] tracking-[-.045em] leading-[.95] bg-transparent bg-none text-ink" id="dir-title">{title}</h1></div>
    </header>
    {/* a driver's whole row is the link: the name's link is stretched over it */}
    {state.status === 'loading' ? <Loading shape="table" rows={20}/>
      : state.status === 'error' ? <ErrorState message={`The ${kind} could not be loaded.`} retry={() => location.reload()}/>
      : <Card className="champ-full upto-700:[&>.card-head]:flex-wrap upto-700:[&_.card-actions]:flex-wrap" eyebrow={chart ? 'Every season since 1950' : L.lead}
        title={chart ? 'Who powered the winners' : `${rows.length} ${rows.length === 1 ? L.one : kind}`} table={chart ? engineYearsTable(rows) : directoryTable(rows, kind, current)} actions={<>
          <input className="px-3.5 rounded-[99px] border border-line w-[min(260px,60vw)] h-9.5 bg-surface text-ink text-[13.5px] [outline:none] transition-[border-color] duration-200 focus:border-[color-mix(in_srgb,var(--text)_35%,var(--line))] focus-visible:[outline:2px_solid_#aab3ff]" type="search" placeholder={L.search}
            aria-label="Search" value={query} onChange={e => { setQuery(e.target.value); setShown(PAGE) }}/>
          <Segments label="Show" options={['All', 'Active', 'Champions'] as const} value={filter} change={f => { setFilter(f); setShown(PAGE) }}/>
          {kind === 'engines' && <Segments label="Show as" options={['Through the years', 'Table'] as const} value={view} change={setView}/>}
        </>}>
        {chart ? rows.length > 0 && <EngineYears rows={[...rows].sort((a, b) => b.wins - a.wins || b.podiums - a.podiums || a.name.localeCompare(b.name))} last={data!.current_season} pick={setQuery}/> : <div className="overflow-auto [scrollbar-width:thin]" role="region" aria-label={title} tabIndex={0}>
          <table className="dir-table rows-pill">
            <thead><tr><th>#</th>{header('name', L.noun)}
              {columns.map(c => header(c.key, c.label, c.title))}
              {current ? header('current', String(current), `Points in ${current} so far`) : null}</tr></thead>
            <tbody>{rows.slice(0, shown).map((e, i) => {
              const team = kind === 'drivers' ? e.last_team?.name : kind === 'nations' ? undefined : e.name
              return <tr key={e.id} className={`tint standing-row ${kind === 'drivers' ? 'relative' : ''}`} style={{ ...(kind === 'engines' ? engineTint(e.name) : colour(team, e.last_season)), '--row-delay': Math.min(i, 16) * 18 + 'ms' } as CSSProperties}>
                <td>{i + 1}</td>
                <th className="px-2 py-0 h-12.5" scope="row"><div className="gap-2.25 flex items-center font-[650]">{kind !== 'nations' && <i className="rounded-[3px] w-1 h-6.5 bg-(color:--series)"/>}{kind === 'constructors' ? teamDisplayName(e.name, e.last_season) : kind === 'drivers' ? <Link to={`/history/drivers/${e.id}`} className="after:absolute after:inset-0 hover:underline underline-offset-3">{e.name}</Link> : e.name}
                  {e.nationality && <span className="nationality px-1.5 py-0.75 rounded-md text-[10px] bg-surface text-muted">{e.nationality}</span>}</div></th>
                {columns.map(c => <td key={c.key + c.label} className={`[&.score]:text-ink [&.score]:font-bold [&.score]:text-[15px] ${c.key === 'wins' ? 'score' : c.key.includes('titles') ? 'titles' : undefined}`}>{c.cell(e)}</td>)}
                {current ? <td>{e.current ? <>{fmt(e.current.points)}<small className="block text-muted text-[10.5px]">{e.current.position ? `P${e.current.position}` : ''}</small></> : '–'}</td> : null}
              </tr>
            })}</tbody>
          </table>
        </div>}
        {!rows.length && <p className="state empty">No {kind} match this search.</p>}
        {!chart && rows.length > shown && <button type="button" className="px-4.5 py-2.25 mx-auto mt-3.5 rounded-[99px] border border-line block bg-surface text-ink text-[13px] font-[650] cursor-pointer hover:bg-pressed enabled:cursor-pointer" onClick={() => setShown(rows.length)}>Show all {rows.length}</button>}
        <p className="dir-foot">{kind === 'engines' ? 'Engines by the company that built them, as in the engine standings. '
          : kind === 'nations' ? "Nations by the drivers' nationality. " : ''}Poles: the car that started from grid position 1. Fastest laps before 2004 are from F1DB (CC BY 4.0); tied fastest laps count for every driver who set them. Points as scored under each season's rules{data && ` · as of ${data.as_of_event}`}.</p>
        {chart && <Method m={engineWins} lead="Point at a season for its wins, drivers and teams."/>}
      </Card>}
    {kind === 'engines' && data && <EngineReliability/>}
  </main>
}
