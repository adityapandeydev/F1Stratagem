// Lap explorer: two or three laps of a weekend as a road to ride along, to see whole or to freeze in a corner; where the time went,
// turn by turn; and the telemetry. Everything follows one playback time.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { getJson } from '../api/client'
import { useApi, type ApiState } from '../api/useApi'
import type { CircuitMap } from '../api/types/circuit-map'
import type { EventLapExplorer } from '../api/types/event-lap-explorer'
import type { SeasonLapExplorer } from '../api/types/season-lap-explorer'
import { AnalysisMenu } from '../analysis/AnalysisMenu'
import { staying, stayOn } from '../nav/places'
import { ChampionshipPicker } from '../championship/ChampionshipPicker'
import { laps as lapsMethod } from '../methods/other'
import { seasonsList } from '../seasons/shared'
import { sheet } from '../share/sheet'
import { currentMode, explorerColours } from '../theme/teamColours'
import { Card } from '../ui/Card'
import { Frames } from '../ui/Frames'
import { Method, type Note } from '../ui/Method'
import { Empty, ErrorState } from '../ui/States'
import { useTitle } from '../ui/title'
import { Choose, defaultLap } from './Choose'
import { usePlayback } from './clock'
import { distAt, lapClock, lapLabel, makeLap, sectorTimes, SESSION_NAMES, timeAt, type Lap } from './lapMath'
import type { Cam, Seat } from './look'
import { reason, Road, type Mode, type Turn } from './road'
import { Choice, code, Stage, useKind, who } from './Stage'
import { Strip } from './Strip'
import { Telemetry } from './Telemetry'

const FIRST = 2018
type Shown = { d: EventLapExplorer; map: CircuitMap | null }

/** The last good value of an API state: shown while the next one loads, so the page stays and only new data moves in. */
function useKept<T>(state: ApiState<T>): { data: T | null; loading: boolean; error: string | null } {
  const kept = useRef<T | null>(null)
  if (state.status === 'ok') kept.current = state.data
  return { data: kept.current, loading: state.status === 'loading' || (state.status === 'ok' && !!state.stale), error: state.status === 'error' ? state.error.message : null }
}

/** Old links named a qualifying session and bare lap ids (B1, R1.Q3.2). */
const legacyId = (id: string, session: string | null) => id.includes(':') ? id : `${session === 'sprint_qualifying' ? 'sq' : 'q'}:${id}`

export function LapExplorerPage() {
  const [search, setSearch] = useSearchParams()
  useTitle('Lap explorer')
  // the newest season that has raced, unless the address names one
  const seasons = useApi(seasonsList, [])
  const last = seasons.status === 'ok' ? Math.max(...seasons.data.seasons.map(s => s.season)) : seasons.status === 'error' ? new Date().getFullYear() : null
  const season = Number(search.get('y')) || last
  const seasonState = useApi(signal => season ? getJson<SeasonLapExplorer>(`/api/v1/seasons/${season}/lap-explorer`, signal) : new Promise<SeasonLapExplorer>(() => {}), [season])
  const weekends = seasonState.status === 'ok' ? seasonState.data.weekends : []
  const open = weekends.filter(w => w.sessions.some(x => x.available))
  const event = search.get('e') ?? open[open.length - 1]?.event_key ?? ''
  const ids = (search.get('l') ?? '').split(',').filter(Boolean).map(id => legacyId(id, search.get('s')))
  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(search)
    next.delete('s')
    for (const [k, v] of Object.entries(patch)) v == null ? next.delete(k) : next.set(k, v)
    setSearch(next, { replace: true })
  }
  // the laps and their circuit's map arrive as one: the old pair stays on screen until both new ones are here, so new laps
  // are never drawn on the previous circuit
  const dataState = useApi(async signal => {
    if (!event) return null
    const d = await getJson<EventLapExplorer>(`/api/v1/events/${event}/lap-explorer${ids.length ? `?laps=${ids.join(',')}` : ''}`, signal)
    const map = await getJson<CircuitMap>(`/api/v1/circuits/${d.event.circuit_id}/map?event=${d.event.event_key}`, signal)
      .catch(e => { if (signal.aborted) throw e; return null })
    return { d, map } as Shown
  }, [event, ids.join(',')])
  const data = useKept(dataState)
  const d = data.data?.d ?? null, map = data.data?.map ?? null

  // every lap on the first lap's reference: its session gives the length and the sector lines
  const first = d && d.traces[0] ? d.laps.find(l => l.id === d.traces[0].id) : undefined
  const ref = d?.sessions.find(x => x.session === first?.session) ?? d?.sessions[0]
  const length = ref?.length_m ?? 1
  const { laps, colours } = useMemo(() => {
    if (!d) return { laps: [] as Lap[], colours: [] as string[] }
    const infos = d.traces.map(tr => d.laps.find(l => l.id === tr.id)!).filter(Boolean)
    const whos = infos.map(i => d.drivers.find(x => x.driver.number === i.number)!), teams = whos.map(w => w.driver.team.name)
    const page = explorerColours(teams, d.event.season, currentMode())
    // the picture is dark in both themes, so it has the colours made for a dark page
    return { laps: d.traces.map((tr, k) => makeLap(infos[k], whos[k], tr, length, page[k])), colours: explorerColours(teams, d.event.season, 'dark') }
  }, [d, length])

  const seasonOptions = (last ? Array.from({ length: last - FIRST + 1 }, (_, k) => String(last - k)) : []).map(y => ({ id: y, label: y }))
  // weekends without explorable laps stay in the list with their reason, and cannot be picked
  const why = (w: typeof weekends[number]) => w.sessions.map(x => x.reason).find(Boolean) ?? 'no laps measured'
  const weekendOptions = weekends.map(w => {
    const ok = w.sessions.filter(x => x.available)
    const label = w.name.replace(' Grand Prix', '')
    return { id: w.event_key, detail: `R${w.round}`,
      label: ok.length ? `${label} · ${ok.some(x => x.session === 'race' || x.session === 'sprint') ? 'qualifying and race' : 'qualifying'}${ok.some(x => x.wet) ? ' · wet' : ''}` : `${label} · ${why(w)}` }
  })
  const pickWeekend = (e: string) => { const w = weekends.find(x => x.event_key === e); if (!w || !w.sessions.some(x => x.available)) return; set({ e, l: null }) }
  const lapIds = laps.map(l => l.id)
  const setLap = (k: number, id: string | null) => {
    const next = [...lapIds]
    if (id == null) next.splice(k, 1); else next[k] = id
    set({ l: [...new Set(next)].join(',') || null })
  }
  // a session: the same drivers with their quickest lap of it
  const sessions = (d?.sessions ?? []).filter(x => d!.laps.some(l => l.session === x.session)), shown = [...new Set(laps.map(l => l.info.session))]
  // a link can name a driver: their lap beside the quickest of the others
  const asked = search.get('driver')
  useEffect(() => {
    if (!d || !asked) return
    const own = d.drivers.find(x => x.driver.id === asked)?.driver.number, first = own && defaultLap(d.laps, own, [])
    const rival = first && d.traces.map(t => t.id).find(id => { const l = d.laps.find(x => x.id === id); return l && l.number !== own && l.session === d.laps.find(x => x.id === first)!.session })
    set({ driver: null, ...(first ? { l: [first, rival].filter(Boolean).join(',') } : {}) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d, asked])
  const pickSession = (session: string) => {
    if (!d) return
    const next: string[] = []
    for (const n of [...laps.map(l => l.info.number), ...d.drivers.map(x => x.driver.number)]) { if (next.length >= Math.max(2, laps.length)) break; const id = defaultLap(d.laps, n, next, session); if (id && !next.some(o => d.laps.find(l => l.id === o)?.number === n && laps.length < 3)) next.push(id) }
    if (next.length > 1) set({ l: next.join(',') })
  }

  const title = d ? `${d.event.season} ${d.event.name}` : `${season ?? ''}`
  const stay = d ? { year: d.event.season, round: d.event.round } : staying(), on = d?.event.event_key
  useEffect(() => { if (d) stayOn({ year: d.event.season, round: d.event.round }) }, [on])
  return <main className="championship lx" aria-labelledby="lx-title">
    <header className="champ-heading">
      <div>
        <p className="eyebrow">{title}{shown.length ? ` · ${shown.map(x => SESSION_NAMES[x]).join(' against ')}` : ''}</p>
        <h1 id="lx-title">Lap explorer</h1>
      </div>
      <div className="lx-pickers gap-2 flex items-end flex-nowrap upto-560:flex-wrap">
        <span className="lx-season"><ChampionshipPicker docked={false} label="Season" caption={String(season ?? '')} value={String(season ?? '')} options={seasonOptions}
          onChange={y => setSearch(new URLSearchParams({ y }), { replace: true })}/></span>
        <ChampionshipPicker docked={false} label="Weekend" caption={d ? `R${d.event.round} · ${d.event.name.replace(' Grand Prix', '')}` : 'Pick a weekend'}
          value={event} options={weekendOptions} onChange={pickWeekend}/>
        {sessions.length > 0 && <ChampionshipPicker docked={false} label="Session" caption={shown.length === 1 ? SESSION_NAMES[shown[0]] : 'Two sessions'} value={shown.length === 1 ? shown[0] : ''}
          options={sessions.map(x => ({ id: x.session, label: SESSION_NAMES[x.session] + (x.wet ? ' · wet' : '') }))} onChange={pickSession}/>}
      </div>
    </header>
    <AnalysisMenu at="laps" stay={stay}/>
    {seasonState.status === 'error' ? <Empty>{seasonState.error.message}</Empty>
      : seasonState.status === 'ok' && !event ? <Empty>No weekend of {season} has measured laps yet.</Empty>
      : data.error && !d ? <ErrorState message={data.error}/>
      : !d ? <Frames of="laps"/>
      : <Explorer key={d.event.event_key} d={d} laps={laps} colours={colours} map={map} length={length} lines={[ref?.sector1_m, ref?.sector2_m].filter((s): s is number => s != null)} setLap={setLap} loading={data.loading} error={data.error}/>}
  </main>
}

function Explorer({ d, laps, colours, map, length, lines, setLap, loading, error }: {
  d: EventLapExplorer; laps: Lap[]; colours: string[]; map: CircuitMap | null; length: number; lines: number[]; setLap: (k: number, id: string | null) => void; loading: boolean; error: string | null
}) {
  const road = useMemo(() => map && map.kind !== 'outline' && map.points.length > 3 && laps.length > 1 ? new Road(map, laps, length) : null, [map, laps, length])
  const turns = road?.turns ?? NONE, ends = laps.map(l => l.t[l.t.length - 1]), tMax = ends.length ? Math.max(...ends) : 1, first = ends.length ? Math.min(...ends) : 1
  const [cam, setCamera] = useState<Cam>('ride'), [turn, setTurnNo] = useState(0), [behind, setBehind] = useState(0), [seat, setSeat] = useState<Seat>('onboard'), [mode, setMode] = useState<Mode>('faster'), view = useKind()
  const [axis, setAxis] = useState<'distance' | 'time'>('distance'), [stacked, setStacked] = useState(false)
  const stage = useRef<HTMLDivElement>(null), follow = Math.min(behind, Math.max(0, laps.length - 1))
  const wet = d.sessions.find(x => x.session === laps[0]?.info.session)?.wet ?? false, scene = useMemo(() => ({ layout: map?.layout_id ?? '', rotation: map?.rotation ?? 0, circuit: d.event.circuit_id, date: d.event.date, wet }), [map, d.event, wet])
  const ids = laps.map(l => l.id).join(), shown = useRef(ids)

  // a frozen corner plays round and round; a lap stops at the line
  const frozen = cam === 'corner' && turns.length ? Math.min(turn, turns.length - 1) : null
  const span = useMemo(() => { if (frozen == null || !road) return [0, tMax]; const w = road.corner(frozen); return [timeAt(laps[0], w.from + 5), timeAt(laps[0], w.to - 5)] }, [road, frozen, laps, tMax])
  const { t: clock, playing, rate, setRate, seek: setT, run: setPlaying, clock: beat } = usePlayback(span[0], span[1], frozen != null), t = Math.min(clock, tMax)
  useEffect(() => { if (shown.current === ids) return; shown.current = ids; setPlaying(false); if (cam !== 'corner') setT(0) }, [ids, cam])
  const play = () => { if (!playing && frozen == null && t >= tMax) setT(0); setPlaying(!playing) }
  const press = useRef(play); press.current = play
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.code !== 'Space' || (e.target as HTMLElement).closest?.('input, button, textarea, [role=listbox]')) return; e.preventDefault(); press.current() }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [])

  const places = useCallback((v: number) => frozen != null && road ? road.together(frozen, v) : laps.map(l => distAt(l, Math.min(v, tMax))), [frozen, road, laps, tMax]), at = places(t)
  const go = (m: number) => { setPlaying(false); setT(timeAt(laps[0], m)) }
  const freeze = useCallback((i: number, look?: boolean) => { setTurnNo(i); setCamera('corner'); setPlaying(false); setT(timeAt(laps[0], turns[i].d)); if (look) stage.current?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }) }, [laps, turns])
  // a corner: the one the cars are at; from the line: the one that gained the most
  const setCam = (c: Cam) => { if (c !== 'corner') setCamera(c); else if (road) freeze(at[follow] > 5 && at[follow] < length - 5 ? road.turnOf(at[follow]) : turns.reduce((b, x, i) => x.margin > turns[b].margin ? i : b, 0)) }
  // how far the first car is in front of the next, in metres and seconds; at the line: the gap of the laps
  const gap = useMemo(() => {
    if (laps.length < 2) return null
    const now = Math.min(t, first), on = laps.map(l => distAt(l, now)), ahead = on.indexOf(Math.max(...on)), rest = laps.map((_, k) => k).filter(k => k !== ahead), k = rest.reduce((a, b) => on[b] > on[a] ? b : a)
    const seconds = timeAt(laps[k], on[ahead]) - now
    return seconds < .0005 ? null : { ahead, metres: on[ahead] - on[k], seconds }
  }, [laps, t, first])

  const pick = useRef(setLap); pick.current = setLap
  const choose = useMemo(() => <Choose laps={laps} d={d} turns={turns} pick={(k, id) => pick.current(k, id)}/>, [laps, d, turns])
  const cards = useMemo(() => laps.length > 1 && <div className="grid grid-cols-2 gap-6 upto-1100:grid-cols-[minmax(0,1fr)]">
    <Sectors laps={laps} lines={lines} notes={leftOut(d, laps)}/>{turns.length > 0 && <Won laps={laps} turns={turns} freeze={freeze}/>}</div>, [laps, turns, lines.join(), d, freeze])
  return <div className={'transition-[opacity] duration-250 [&.is-loading]:opacity-60' + (loading ? ' is-loading' : '')}>
    {error && <ErrorState message={error}/>}
    {choose}
    {laps.length < 2 ? <Empty>Pick a second lap to compare.</Empty> : <>
      <div ref={stage} className="scroll-mt-4">{road ? <Stage road={road} laps={laps} colours={colours} event={d.event.name} at={at} clock={beat} places={places} playing={playing} cam={cam} setCam={setCam} seat={seat} setSeat={setSeat} scene={scene} turn={frozen ?? 0} setTurn={i => freeze(i)}
        follow={follow} mode={mode} setMode={setMode} view={view} gap={gap} onScrub={go}/>
        : <Empty>No measured map of this layout yet, so there is no picture of the lap. The graph below plays all the same.</Empty>}</div>
      <Strip laps={laps} turns={turns} length={length} height={road && road.climb ? m => road.height(Math.min(m, length - 1)) : null} d={at[follow]} frozen={frozen} playing={playing} play={play}
        go={m => { if (frozen != null && road) { const i = road.turnOf(Math.min(m, length - 1)); if (i !== frozen) freeze(i) } else go(m) }} nudge={s => { setPlaying(false); setT(Math.max(0, Math.min(tMax, t + s))) }} rate={rate} setRate={setRate} follow={follow} setFollow={setBehind} ride={cam === 'ghost' ? 'with' : 'behind'}/>
      <div className="mt-6 grid gap-6">
        {cards}
        <Card eyebrow={`Telemetry · ${versus(laps)}`} title="Speed, pedals, gear and the gap" table={false}
          actions={<div className="flex flex-wrap justify-end gap-2"><Choice label="Horizontal axis" value={axis} change={setAxis} items={[['distance', 'Distance'], ['time', 'Time']]}/>
            <Choice label="Laps" value={stacked} change={setStacked} items={[[false, 'Overlay'], [true, 'Stacked']]}/></div>}>
          <div className="px-2 pt-2 pb-1 rounded-2xl bg-(color:--map-bg)"><Telemetry laps={laps} length={length} turns={turns} axis={axis} stacked={stacked} t={t} onScrub={v => { setPlaying(false); setT(v) }}/></div>
          <p className="pace-legend">{laps.map((l, k) => <span className="mr-4.5" key={k}><i className="mr-1.5 inline-block align-[-1px]" style={{ background: l.colour }}/>{l.who.driver.code} · {lapLabel(l.info)} · {lapClock(l.info.lap_time_s)}</span>)}</p>
          <Method m={lapsMethod} lead="Drag anywhere on the graph: the cars above follow."/>
        </Card>
      </div>
    </>}
  </div>
}
const NONE: Turn[] = []
const versus = (laps: Lap[]) => laps.map((_, k) => who(laps, k)).join(' against ')

const ROW = 'grid items-center gap-3 border-t border-line min-h-12.5 text-[14px]'
/** Who was quicker in each sector, every bar on the scale of the largest gap. */
function Sectors({ laps, lines, notes }: { laps: Lap[]; lines: number[]; notes: Note | null }) {
  const times = lines.length === 2 ? laps.map(l => sectorTimes(l, lines)) : null
  const rows = times ? [0, 1, 2].map(s => { const [a, b] = times.map((v, k) => [v[s], k]).sort((x, y) => x[0] - y[0]); return { s, who: a[1], by: b[0] - a[0] } }) : [], most = Math.max(.001, ...rows.map(r => r.by))
  return <Card eyebrow={versus(laps)} title="Sector by sector" table={rows.length > 0 && sheet(rows, { Sector: r => r.s + 1, Quicker: r => who(laps, r.who), 'By (s)': r => r.by })}>
    {rows.length ? <div className="mt-1">{rows.map(r => { const c = laps[r.who].colour
      return <div key={r.s} className={`${ROW} grid-cols-[72px_minmax(0,1fr)_104px]`}><span className="text-muted">Sector {r.s + 1}</span>
        <span className="relative h-3 rounded-lg bg-surface"><i className="absolute h-full rounded-lg transition-[width] duration-300" style={{ [r.who ? 'left' : 'right']: '50%', width: `${r.by / most * 48}%`, background: c }}/><i className="absolute -top-1.25 left-1/2 h-5.5 w-[1.5px] bg-quiet"/></span>
        <b className="text-right tabular-nums" style={{ color: c }}>{code(laps, r.who)} {r.by.toFixed(3)}</b></div> })}</div> : <Empty>No sector lines were measured in this session.</Empty>}
    <Method m={lapsMethod} notes={[notes]} lead={laps.length > 2 ? 'The quickest of the laps in each sector, and by how much over the next. The longest bar is the biggest gap.' : 'The longest bar is the biggest gap of this lap.'}/>
  </Card>
}
/** The four turns that gave the most, and what was different there. */
function Won({ laps, turns, freeze }: { laps: Lap[]; turns: Turn[]; freeze: (i: number, look?: boolean) => void }) {
  const all = turns.map((t, i) => ({ t, i })).sort((a, b) => b.t.margin - a.t.margin)
  return <Card eyebrow={versus(laps)} title="Where the lap was won" table={sheet(all, { Turn: r => r.t.name, Quicker: r => who(laps, r.t.who), 'By (s)': r => r.t.margin, Why: r => reason(r.t) })}>
    <div className="mt-1">{all.slice(0, 4).map(({ t, i }) => { const c = laps[t.who].colour
      return <button key={t.name} type="button" className={`${ROW} w-full cursor-pointer grid-cols-[52px_minmax(0,1fr)_auto] py-2 text-left hover:bg-ink-3`} onClick={() => freeze(i, true)} aria-label={`Freeze turn ${t.name}`}>
        <b className="text-[19px]">T{t.name}</b><span><b style={{ color: c }}>{who(laps, t.who)}</b> {reason(t)}</span><b className="tabular-nums" style={{ color: c }}>{t.margin.toFixed(3)} s</b></button> })}</div>
    <Method m={lapsMethod} lead="Click a turn to freeze it in the picture."/>
  </Card>
}

/** The laps left out of the shown laps' sessions, with the reason. */
function leftOut(d: EventLapExplorer, laps: Lap[]): Note | null {
  const shown = new Set(laps.map(l => l.info.session))
  const parts = d.sessions.filter(x => shown.has(x.session) && x.left_out.length > 0).map(x => `${SESSION_NAMES[x.session]}: ${x.left_out.join('; ')}`)
  return parts.length ? ['Not available', parts.join('. ') + '.'] : null
}
