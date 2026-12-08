import { useMemo, useState, type CSSProperties } from 'react'
import { Link, useParams } from 'react-router'
import { getJson } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, ErrorState, Loading } from '../ui/States'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { NotFound } from '../pages/Placeholder'
import { mapNote } from '../components/TrackCard'
import type { CircuitEntry, HistoryCircuits } from '../api/types/history-circuits'
import type { HistoryCircuit, LayoutSpan } from '../api/types/history-circuit'
import type { CircuitMap } from '../api/types/circuit-map'
import { HistoryNav } from './HistoryNav'
import { CircuitMapView } from './CircuitMapView'
import '../championship/championship.css'
import '../seasons/seasons.css'
import './history.css'

type Key = 'name' | 'races' | 'first_season' | 'last_season' | 'length_km' | 'turns' | 'top'
const typeName: Record<string, string> = { street: 'Street', race: 'Permanent', road: 'Road' }
const span = (a?: number | null, b?: number | null) => a == null ? '–' : a === b ? String(a) : `${a}–${b}`

/** Every circuit that held a championship race, and those on the newest calendar still to hold one. */
export function CircuitsIndex() {
  const state = useApi(signal => getJson<HistoryCircuits>('/api/v1/history/circuits', signal), [])
  const [filter, setFilter] = useState<'All' | 'Active'>('All')
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<{ key: Key; desc: boolean }>({ key: 'races', desc: true })
  const data = state.status === 'ok' ? state.data : null
  const rows = useMemo(() => {
    if (!data) return []
    const q = query.trim().toLocaleLowerCase()
    const value = (e: CircuitEntry): number | string => sort.key === 'name' ? e.name : sort.key === 'top' ? e.top_winner?.count ?? -1 : e[sort.key] ?? -1
    const dir = sort.desc ? -1 : 1
    return data.entries
      .filter(e => (filter === 'All' || e.active) && (!q || [e.name, e.locality, e.country, e.code].some(s => s.toLocaleLowerCase().includes(q))))
      .sort((a, b) => {
        const x = value(a), y = value(b)
        const c = typeof x === 'string' ? x.localeCompare(y as string) : x - (y as number)
        return c !== 0 ? c * dir : a.name.localeCompare(b.name)
      })
  }, [data, filter, query, sort])
  const header = (key: Key, label: string, hint?: string) =>
    <th key={key} aria-sort={sort.key === key ? (sort.desc ? 'descending' : 'ascending') : undefined}>
      <button type="button" className={'sort' + (sort.key === key ? ' on' : '')} title={hint}
        onClick={() => setSort(s => ({ key, desc: s.key === key ? !s.desc : key !== 'name' }))}>
        {label}{sort.key === key && <i aria-hidden="true">{sort.desc ? '↓' : '↑'}</i>}</button></th>
  return <main className="seasons history-dir" aria-labelledby="dir-title">
    <HistoryNav/>
    <header className="seasons-heading">
      <div><p className="eyebrow">History · 1950 to today</p><h1 id="dir-title">Circuits</h1></div>
    </header>
    {state.status === 'loading' ? <Loading label="Loading circuits…"/>
      : state.status === 'error' ? <ErrorState message="The circuits could not be loaded." retry={() => location.reload()}/>
      : <Card className="champ-full" eyebrow="Every circuit that held a championship race"
        title={`${rows.length} circuit${rows.length === 1 ? '' : 's'}`} actions={<>
          <input className="dir-search" type="search" placeholder="Search circuit, place or code" aria-label="Search"
            value={query} onChange={e => setQuery(e.target.value)}/>
          <Segments label="Show" options={['All', 'Active'] as const} value={filter} change={setFilter}/>
        </>}>
        <div className="standings-scroll" role="region" aria-label="Circuits" tabIndex={0}>
          <table className="dir-table circuits-table">
            <thead><tr><th>#</th>{header('name', 'Circuit')}<th>Code</th>{header('races', 'Races')}
              {header('first_season', 'Years', 'First and latest race')}<th>Type</th>
              {header('length_km', 'Length', 'Lap length of the latest race')}{header('turns', 'Turns', 'Numbered turns of the latest race')}
              {header('top', 'Most wins')}</tr></thead>
            <tbody>{rows.map((e, i) => <tr key={e.id} className="standing-row" style={{ '--row-delay': Math.min(i, 16) * 18 + 'ms' } as CSSProperties}>
              <td>{i + 1}</td>
              <th scope="row"><Link className="entry-name circuit-link" to={'/history/circuits/' + e.id}>{e.name}
                <span className="nationality">{[e.locality, e.country].filter(Boolean).join(', ')}</span></Link></th>
              <td className="code">{e.code}</td>
              <td className="score">{e.races || <span title="Its first race is still to come">–</span>}</td>
              <td>{span(e.first_season, e.last_season)}</td>
              <td>{e.circuit_type ? typeName[e.circuit_type] ?? e.circuit_type : '–'}</td>
              <td>{e.length_km ? e.length_km.toFixed(3) + ' km' : '–'}</td>
              <td>{e.turns ?? '–'}</td>
              <td className="tint" style={e.top_winner ? colour(e.top_winner.team.name, e.top_winner.season) : undefined}>
                {e.top_winner ? <span className="champ-name"><i/><span>{e.top_winner.name} <small>×{e.top_winner.count}</small></span></span> : '–'}</td>
            </tr>)}</tbody>
          </table>
        </div>
        {!rows.length && <p className="state empty">No circuits match this search.</p>}
        <p className="dir-foot">Active: on the {data?.calendar_season} calendar. Circuit type, length and turns from F1DB (CC BY 4.0); from 2018 the
          layouts and numbered turns are our own, checked against F1's official circuit maps. Most wins: the latest driver to reach the count on a tie.</p>
      </Card>}
  </main>
}

/** "albert_park/2022" -> "2022 layout", "monaco/monaco-5" (F1DB) -> "Layout 5". */
function layoutName(id: string) {
  const part = id.split('/')[1] ?? id
  const f1db = part.match(/-(\d+)$/)
  if (f1db && !/^pre-/.test(part)) return 'Layout ' + f1db[1]
  if (/^\d{4}$/.test(part)) return part + ' layout'
  if (/^pre-\d{4}$/.test(part)) return 'Before ' + part.slice(4)
  if (part === 'grand_prix') return 'Grand Prix layout'
  const words = part.replace(/[_-]+/g, ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

const zoneLabel = { drs: 'DRS', straight_mode: 'Straight mode', none: 'No zones' } as const
type ZoneOption = typeof zoneLabel[keyof typeof zoneLabel]

/** One circuit: its map (every layout drawn since 2018), facts, layouts, most wins and every race. */
export function CircuitPage() {
  const id = useParams().circuit ?? ''
  const state = useApi(signal => getJson<HistoryCircuit>('/api/v1/history/circuits/' + id, signal), [id])
  if (state.status === 'error' && state.error.status === 404) return <NotFound/>
  const d = state.status === 'ok' ? state.data : null
  const c = d?.circuit
  return <main className="seasons championship circuit-page" aria-labelledby="circuit-title">
    <header className="champ-heading">
      <div><Link className="back-link" to="/history/circuits">← All circuits</Link>
        <p className="eyebrow">{c ? [c.code, c.locality, c.country].filter(Boolean).join(' · ') : 'Circuit'}</p>
        <h1 id="circuit-title" className="race-title">{c?.name ?? '…'}</h1></div>
    </header>
    {state.status === 'loading' ? <Loading label="Loading the circuit…"/>
      : state.status === 'error' ? <ErrorState message="The circuit could not be loaded." retry={() => location.reload()}/>
      : d && <>
        <MapCard circuit={d.circuit} layouts={d.layouts}/>
        <div className="circuit-pair">
        <Card eyebrow="At a glance" title={d.circuit.races ? `${d.circuit.races} race${d.circuit.races === 1 ? '' : 's'}` : 'First race to come'}>
          <dl className="circuit-facts">
            <div><dt>Years</dt><dd>{span(d.circuit.first_season, d.circuit.last_season)}</dd></div>
            <div><dt>Type</dt><dd className="word">{d.circuit.circuit_type ? typeName[d.circuit.circuit_type] ?? d.circuit.circuit_type : '–'}</dd></div>
            <div><dt>Direction</dt><dd className="word">{d.circuit.direction ? d.circuit.direction.replace('-', ' ') : '–'}</dd></div>
            <div><dt>Lap</dt><dd>{d.circuit.length_km ? d.circuit.length_km.toFixed(3) + ' km' : '–'}</dd></div>
            <div><dt>Turns</dt><dd>{d.circuit.turns ?? '–'}</dd></div>
            <div><dt>Layouts</dt><dd>{d.circuit.layouts}</dd></div>
          </dl>
        </Card>
        <Card eyebrow="Most wins" title="Drivers and constructors">
          {d.driver_wins.length ? <div className="circuit-wins">
            {[d.driver_wins, d.constructor_wins].map((list, k) => <ol key={k}>{list.map(t =>
              <li key={t.id} className="tint" style={colour(t.team.name, t.season)}>
                <span className="champ-name"><i/><span>{k ? teamDisplayName(t.name, t.season) : t.name}</span></span><strong>{t.count}</strong></li>)}</ol>)}
          </div> : <Empty>No race has been run here yet.</Empty>}
        </Card>
        </div>
        <Card className="champ-full" eyebrow="Layouts" title="How the circuit changed">
          <div className="standings-scroll"><table className="standings-table race-table layouts-table">
            <thead><tr><th>Layout</th><th>Years</th><th>Races</th><th>Lap</th><th>Turns</th><th>Direction</th><th>Map</th></tr></thead>
            <tbody>{[...d.layouts].reverse().map(l => <tr key={l.layout_id}>
              <td>{layoutName(l.layout_id)}</td><td>{span(l.first_season, l.last_season)}</td><td>{l.races}</td>
              <td>{l.length_km ? l.length_km.toFixed(3) + ' km' : '–'}</td><td>{l.turns ?? '–'}</td><td>{l.direction.replace('-', ' ')}</td>
              <td>{l.map === 'telemetry' ? 'Drawn' : <span title="Maps are drawn from timing data, which starts in 2018">–</span>}</td>
            </tr>)}</tbody>
          </table></div>
          <p className="dir-foot">Before 2018 the layouts are F1DB's (CC BY 4.0); from 2018 they are our own, checked against F1's official maps.</p>
        </Card>
        <Card className="champ-full" eyebrow="Races" title="Every race here">
          {d.races.length ? <div className="standings-scroll"><table className="standings-table race-table">
            <thead><tr><th>Year</th><th>Race</th><th>Winner</th><th>Team</th><th>Pole</th></tr></thead>
            <tbody>{d.races.map((r, i) => <tr key={r.event_key} className="standing-row tint"
              style={{ ...colour(r.winner?.constructor.name, r.season), '--row-delay': Math.min(i, 20) * 18 + 'ms' } as CSSProperties}>
              <td><Link to={`/history/seasons/${r.season}/${r.round}`}>{r.season}</Link></td>
              <td>{r.name}</td>
              <td><div className="entry-name"><i/>{r.winner ? `${r.winner.driver.given_name} ${r.winner.driver.family_name}` : '–'}</div></td>
              <td>{r.winner ? teamDisplayName(r.winner.constructor.name, r.season) : '–'}</td>
              <td>{r.pole ? r.pole.driver.family_name : '–'}</td>
            </tr>)}</tbody>
          </table></div> : <Empty>No race has been run here yet.</Empty>}
        </Card>
      </>}
  </main>
}

/** The map of a layout (the newest by default), with its overtaking zones when it has them. */
function MapCard({ circuit, layouts }: { circuit: CircuitEntry; layouts: LayoutSpan[] }) {
  const drawn = layouts.filter(l => l.map === 'telemetry').reverse()
  const [layout, setLayout] = useState<string | undefined>(drawn[0]?.layout_id)
  const state = useApi(signal => circuit.map === 'none' ? Promise.resolve(null)
    : getJson<CircuitMap>(`/api/v1/circuits/${circuit.id}/map${layout ? '?layout=' + encodeURIComponent(layout) : ''}`, signal), [circuit.id, layout])
  const map = state.status === 'ok' ? state.data : null
  const kinds = map ? [...new Set(map.zones.map(z => z.kind))] as ('drs' | 'straight_mode')[] : []
  const options: ZoneOption[] = [...kinds.map(k => zoneLabel[k]), zoneLabel.none]
  const [zone, setZone] = useState<ZoneOption>(zoneLabel.straight_mode)
  const shownZone = options.includes(zone) ? zone : options[0]
  const zoneKind = shownZone === 'DRS' ? 'drs' : shownZone === 'Straight mode' ? 'straight_mode' : null
  const names = new Map(drawn.map(l => [layoutName(l.layout_id) + ` · ${span(l.first_season, l.last_season)}`, l.layout_id]))
  return <Card className="champ-full circuit-map-card" eyebrow="Map" title={layout ? layoutName(layout) : 'Circuit outline'} actions={<>
    {drawn.length > 1 && <Segments label="Layout" options={[...names.keys()]} value={[...names].find(([, v]) => v === layout)?.[0] ?? ''}
      change={k => setLayout(names.get(k))}/>}
    {map && kinds.length > 0 && <Segments label="Zones" options={options} value={shownZone} change={setZone}/>}
  </>}>
    {circuit.map === 'none' ? <Empty>No map: maps are drawn from timing data, which starts in 2018, and no open outline of this circuit exists.</Empty>
      : state.status === 'loading' ? <Loading label="Loading the map…"/>
      : state.status === 'error' ? <ErrorState message="The map could not be loaded." retry={() => location.reload()}/>
      : map && <div className="track-well circuit-well"><CircuitMapView map={map} zones={zoneKind}/>
        <p className="track-source">{map.kind === 'outline' ? 'Outline only, from bacinger/f1-circuits (MIT): there is no timing data of this circuit, so no speed, turns or pit lane' : mapNote(map)}{map.pit ? '' : ` · ${map.pit_source}`}</p></div>}
  </Card>
}
