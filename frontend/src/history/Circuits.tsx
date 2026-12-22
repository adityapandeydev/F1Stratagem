import { useTitle } from '../ui/title'
import { Frames } from '../ui/Frames'
import { useMemo, useState, type CSSProperties } from 'react'
import { Link, useParams } from 'react-router'
import { getJson } from '../api/client'
import { useApi } from '../api/useApi'
import { circuitMap } from '../methods/history'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { Drawing } from '../ui/Drawing'
import { ErrorState, Loading } from '../ui/States'
import { Segments } from '../championship/Segments'
import { NotFound } from '../pages/NotFound'
import { mapNote } from '../components/circuit'
import { Track, hillsOf } from '../components/Track'
import type { CircuitEntry, HistoryCircuits } from '../api/types/history-circuits'
import type { HistoryCircuit, LayoutSpan } from '../api/types/history-circuit'
import type { CircuitMap } from '../api/types/circuit-map'
import { HistoryNav } from './HistoryNav'
import { CircuitLeaderboard } from './CircuitLeaderboard'
import { CircuitWins } from './CircuitWins'
import { CircuitYears, layoutName } from './CircuitYears'
import { sheet } from '../share/sheet'

const seasonsClass = 'gap-[clamp(22px,2vw,32px)] grid'

type Order = 'Races' | 'A–Z' | 'Latest'
const span = (a?: number | null, b?: number | null) => a == null ? '–' : a === b ? String(a) : `${a}–${b}`

/** Every circuit that held a championship race, and those on the newest calendar still to hold one: a tile each with
 *  the drawing of its latest layout. */
export function CircuitsIndex() {
  useTitle('Circuits')
  const state = useApi(signal => getJson<HistoryCircuits>('/api/v1/history/circuits', signal), [])
  const [filter, setFilter] = useState<'All' | 'Active'>('All')
  const [order, setOrder] = useState<Order>('Races')
  const [query, setQuery] = useState('')
  const data = state.status === 'ok' ? state.data : null
  const rows = useMemo(() => {
    if (!data) return []
    const q = query.trim().toLocaleLowerCase()
    const by: Record<Order, (a: CircuitEntry, b: CircuitEntry) => number> = {
      'Races': (a, b) => b.races - a.races,
      'A–Z': () => 0,
      'Latest': (a, b) => (b.last_season ?? 9999) - (a.last_season ?? 9999) || b.races - a.races,
    }
    return data.entries
      .filter(e => (filter === 'All' || e.active) && (!q || [e.name, e.locality, e.country, e.code].some(s => s.toLocaleLowerCase().includes(q))))
      .sort((a, b) => by[order](a, b) || a.name.localeCompare(b.name))
  }, [data, filter, order, query])
  return <main className={`seasons ${seasonsClass}`} aria-labelledby="dir-title">
    <HistoryNav/>
    <header className="-mt-1.5">
      <div><p className="eyebrow">History · 1950 to today</p><h1 className="text-[clamp(44px,5.4vw,86px)] font-[760] tracking-[-.045em] leading-[.95] bg-transparent bg-none text-ink" id="dir-title">Circuits</h1></div>
    </header>
    {state.status === 'loading' ? <Loading shape="cards" rows={16}/>
      : state.status === 'error' ? <ErrorState message="The circuits could not be loaded." retry={() => location.reload()}/>
      : <Card className="champ-full upto-700:[&>.card-head]:flex-wrap upto-700:[&_.card-actions]:flex-wrap" eyebrow="Every circuit that held a championship race"
        title={`${rows.length} circuit${rows.length === 1 ? '' : 's'}`} table={sheet(rows, { Circuit: e => e.name, Place: e => e.locality, Country: e => e.country, Races: e => e.races, 'First season': e => e.first_season, 'Last season': e => e.last_season, 'Length (km)': e => e.length_km, Turns: e => e.turns, Layouts: e => e.layouts, 'Most wins': e => e.top_winner?.name, Wins: e => e.top_winner?.count })} actions={<>
          <input className="px-3.5 rounded-[99px] border border-line w-[min(260px,60vw)] h-9.5 bg-surface text-ink text-[13.5px] [outline:none] transition-[border-color] duration-200 focus:border-[color-mix(in_srgb,var(--text)_35%,var(--line))] focus-visible:[outline:2px_solid_#aab3ff]" type="search" placeholder="Search circuit, place or code" aria-label="Search"
            value={query} onChange={e => setQuery(e.target.value)}/>
          <Segments label="Order" options={['Races', 'A–Z', 'Latest'] as const} value={order} change={setOrder}/>
          <Segments label="Show" options={['All', 'Active'] as const} value={filter} change={setFilter}/>
        </>}>
        <div className="gap-3.5 grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))]">{rows.map((e, i) =>
          <Link key={e.id} to={'/history/circuits/' + e.id} className="p-4 gap-1 rounded-[18px] border border-line grid bg-surface text-ink transition-[transform,border-color,background] duration-250 animate-[tile-in_.45s_calc(var(--j)_*_22ms)_both] hover:border-[color-mix(in_srgb,var(--text)_30%,var(--line))] hover:transform-[translateY(-3px)] [&&]:motion-reduce:animate-none" style={{ '--j': Math.min(i, 24) } as CSSProperties}>
            <span className="flex justify-between items-center"><span className="px-1.75 py-0.5 rounded-md bg-ink text-canvas text-[11px] font-[760] tracking-[.04em]">{e.code}</span>{e.active && <span className="px-2 py-px rounded-[99px] border border-line text-[10.5px] font-bold text-muted">{data?.calendar_season}</span>}</span>
            <Drawing id={e.drawing}/>
            <strong className="text-[14.5px] leading-[1.25]">{e.name}</strong>
            <span className="text-muted text-[12px]">{[e.locality, e.country].filter(Boolean).join(', ')}</span>
            <span className="text-muted text-[12px]">{e.races ? `${e.races} race${e.races === 1 ? '' : 's'} · ${span(e.first_season, e.last_season)}` : 'First race to come'}</span>
            <span className="text-muted text-[12px]">{e.top_winner ? <>Most wins: {e.top_winner.name} ×{e.top_winner.count}</> : '\u00a0'}</span>
          </Link>)}</div>
        {!rows.length && <p className="state empty">No circuits match this search.</p>}
        <p data-screen="" className="dir-foot">Drawings of each circuit's latest layout from F1DB (CC BY 4.0). Most wins: the latest driver to reach the count on a tie.</p>
      </Card>}
  </main>
}

const zoneLabel = { drs: 'DRS', straight_mode: 'Straight mode', none: 'No zones' } as const
type ZoneOption = typeof zoneLabel[keyof typeof zoneLabel]

/** One circuit: its map (every layout drawn since 2018), facts, layouts, most wins and every race. */
export function CircuitPage() {
  const id = useParams().circuit ?? ''
  const state = useApi(signal => getJson<HistoryCircuit>('/api/v1/history/circuits/' + id, signal), [id])
  const d = state.status === 'ok' ? state.data : null
  const c = d?.circuit
  const drawn = d?.layouts.filter(l => l.map === 'telemetry').reverse() ?? []
  const [picked, setPicked] = useState<{ circuit: string; layout?: string }>(), layout = picked?.circuit === id ? picked.layout : (drawn.find(l => l.layout_id === d?.races[0]?.layout_id) ?? drawn[0])?.layout_id
  useTitle(c?.name ?? (state.status === 'loading' && 'Circuit'))
  if (state.status === 'error' && state.error.status === 404) return <NotFound/>
  return <main className={`seasons championship circuit-page ${seasonsClass}`} aria-labelledby="circuit-title">
    <header className="champ-heading">
      <div><Link className="mb-2.5 inline-block text-muted text-[13px] font-semibold hover:text-ink" to="/history/circuits">← All circuits</Link>
        <p className="eyebrow">{c ? [c.code, c.locality, c.country].filter(Boolean).join(' · ') : 'Circuit'}</p>
        <h1 id="circuit-title" className="bg-transparent bg-none text-ink font-[760] tracking-[-.045em] leading-[.95]">{c?.name ?? '…'}</h1></div>
    </header>
    {state.status === 'loading' ? <Frames of="circuit"/>
      : state.status === 'error' ? <ErrorState message="The circuit could not be loaded." retry={() => location.reload()}/>
      : d && <>
        <MapCard key={`map-${d.circuit.id}`} circuit={d.circuit} drawn={drawn} layout={layout} setLayout={l => setPicked({ circuit: id, layout: l })}/>
        <CircuitYears key={`years-${d.circuit.id}`} d={d} shown={layout} show={l => { setPicked({ circuit: id, layout: l }); document.querySelector('.circuit-map-card')?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' }) }}/>
        <CircuitWins d={d}/>
        {d.races.length > 0 && <CircuitLeaderboard key={`board-${d.circuit.id}`} circuit={d.circuit.id} seasons={[...new Set(d.races.map(r => r.season))].sort((a, b) => a - b)}/>}
      </>}
  </main>
}

/** The map of a layout (the newest by default), with its overtaking zones when it has them. */
function MapCard({ circuit, drawn, layout, setLayout }: { circuit: CircuitEntry; drawn: LayoutSpan[]; layout?: string; setLayout: (l?: string) => void }) {
  const state = useApi(signal => circuit.map === 'none' ? Promise.resolve(null)
    : getJson<CircuitMap>(`/api/v1/circuits/${circuit.id}/map${layout ? '?layout=' + encodeURIComponent(layout) : ''}`, signal), [circuit.id, layout])
  const map = state.status === 'ok' ? state.data : null
  const kinds = map ? [...new Set(map.zones.map(z => z.kind))] as ('drs' | 'straight_mode')[] : []
  const options: ZoneOption[] = [...kinds.map(k => zoneLabel[k]), zoneLabel.none]
  const [zone, setZone] = useState<ZoneOption>(zoneLabel.straight_mode)
  const shownZone = options.includes(zone) ? zone : options[0]
  const zoneKind = shownZone === 'DRS' ? 'drs' : shownZone === 'Straight mode' ? 'straight_mode' : null
  const hills = map && hillsOf(map)
  const names = new Map(drawn.map(l => [layoutName(l.layout_id) + ` · ${span(l.first_season, l.last_season)}`, l.layout_id]))
  return <Card className="champ-full circuit-map-card" eyebrow="Map" title={layout ? layoutName(layout) : 'Circuit outline'} actions={<>
    {drawn.length > 1 && <Segments label="Layout" options={[...names.keys()]} value={[...names].find(([, v]) => v === layout)?.[0] ?? ''}
      change={k => setLayout(names.get(k))}/>}
    {map && kinds.length > 0 && <Segments label="Zones" options={options} value={shownZone} change={setZone}/>}
  </>}>
    {circuit.map === 'none' ? <div className="track-well circuit-well"><Drawing id={circuit.drawing} className="large"/>
        <p data-screen="" className="track-source">F1DB's drawing of the latest layout (CC BY 4.0): no timing data exists for this circuit (it starts in 2018), so no speed, turns or pit lane</p></div>
      : state.status === 'loading' ? <Loading shape="map"/>
      : state.status === 'error' ? <ErrorState message="The map could not be loaded." retry={() => location.reload()}/>
      : map && <div className="track-well circuit-well"><Track map={map} hills pit speed={map.kind !== 'outline'} label={`Map of ${circuit.name}`} zones={map.zones.filter(z => z.kind === zoneKind)}
          flags={hills && hills.range >= 1 ? [{ at: hills.top, label: 'highest point', tone: 'var(--track-line)' }] : undefined}/>
        {map.kind !== 'outline' && <p className="px-5 pb-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-muted"><span className="speed-key inline-flex items-center">80 <i/> 330 km/h</span>
          {zoneKind && <span>thin line: {zoneKind === 'drs' ? 'DRS' : 'straight mode'} zones</span>}<span>dashed: pit lane</span>
          {hills && <span>{hills.range < 1 ? 'flat' : `${hills.range.toFixed(1)} m from lowest to highest point`}{hills.times > 1 ? `, drawn ${hills.times} times as high` : ''}</span>}</p>}
        <p className="track-source">{map.kind === 'outline' ? 'Outline only, from bacinger/f1-circuits (MIT): there is no timing data of this circuit, so no speed, turns or pit lane' : mapNote(map)}{map.pit ? '' : ` · ${map.pit_source}`}</p></div>}
    <Method m={circuitMap}/>
  </Card>
}
