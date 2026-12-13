// Lap explorer: ride along two or three laps of a weekend metre by metre - qualifying laps, runs, sprint and race laps - the
// track (flat or in 3D with its height), the cars moving on it, a live readout, where the time went, and the telemetry.
// Everything follows one playback time.
import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { getJson } from '../api/client'
import { useApi } from '../api/useApi'
import type { ApiState } from '../api/useApi'
import type { CircuitMap } from '../api/types/circuit-map'
import type { EventLapExplorer, ExplorerDriver, ExplorerLap } from '../api/types/event-lap-explorer'
import type { SeasonLapExplorer } from '../api/types/season-lap-explorer'
import { Tyre } from '../analysis/Tyre'
import { ChampionshipPicker } from '../championship/ChampionshipPicker'
import { Segments } from '../championship/Segments'
import { currentMode, explorerColours, teamDisplayName } from '../theme/teamColours'
import { Method } from '../ui/Method'
import { Empty, ErrorState, Loading } from '../ui/States'
import { distAt, FLAG_NAMES, indexAt, lapClock, lapFlags, lapLabel, makeLap, MINI, miniSectors, sectorTimes, SESSION_NAMES, timeAt, type Lap } from './lapMath'
import { Telemetry } from './Telemetry'
import { RAMP, Track3D, type TrackMode } from './Track3D'
import './laps.css'

const lxKey = 'mr-1.5 inline-block align-[-1px]'
const lxBig = 'text-[34px] font-[250] tracking-[-.04em]'
const lxBigSmall = 'ml-1 text-[12px] text-quiet tracking-normal font-medium'
const lxPb = 'mt-1.5 overflow-hidden rounded-[5px] h-1.75 bg-(color:--progress)'
const lxPbI = 'rounded-[5px] block h-full transition-[width] duration-120 [transition-timing-function:linear]'
const lxPopButton = 'disabled:opacity-40 disabled:cursor-default aria-selected:bg-pressed aria-selected:text-ink [&:not(:disabled)]:hover:bg-surface-hover [&:not(:disabled)]:hover:text-ink'
const lxPopButtonClass = 'disabled:cursor-default disabled:opacity-40 aria-selected:bg-pressed aria-selected:text-ink [&:not(:disabled)]:hover:bg-surface-hover [&:not(:disabled)]:hover:text-ink'
const isBestSpan = 'text-muted [.lx-race-lap.is-best>&]:[&:nth-of-type(1)]:text-[#bf5af2] [.lx-race-lap.is-best>&]:[&:nth-of-type(1)]:font-[650]'

const FIRST = 2018, LAST = 2026
type Shown = { d: EventLapExplorer; map: CircuitMap | null }

/** The last good value of an API state: shown while the next one loads, so the page stays and only new data moves in. */
function useKept<T>(state: ApiState<T>): { data: T | null; loading: boolean; error: string | null } {
  const kept = useRef<T | null>(null)
  if (state.status === 'ok') kept.current = state.data
  return { data: kept.current, loading: state.status === 'loading' || (state.status === 'ok' && !!state.stale), error: state.status === 'error' ? state.error.message : null }
}

/** Old links named a qualifying session and bare lap ids (B1, R1.Q3.2). */
const legacyId = (id: string, session: string | null) => id.includes(':') ? id : `${session === 'sprint_qualifying' ? 'sq' : 'q'}:${id}`

/** A driver's lap to show first: the quickest qualifying lap, else sprint qualifying, else the quickest green race lap. */
function defaultLap(laps: ExplorerLap[], number: string, taken: string[]): string | null {
  const mine = laps.filter(l => l.number === number && !taken.includes(l.id))
  const green = (l: ExplorerLap) => l.kind === 'race' && !l.pit_in && !l.pit_out && l.track_status === '1' && (l.lap ?? 0) > 1
  for (const pick of [(l: ExplorerLap) => l.session === 'qualifying' && l.kind === 'best', (l: ExplorerLap) => l.session === 'sprint_qualifying' && l.kind === 'best',
    (l: ExplorerLap) => l.session === 'race' && green(l), (l: ExplorerLap) => l.session === 'sprint' && green(l), () => true]) {
    const c = mine.filter(pick).sort((a, b) => a.lap_time_s - b.lap_time_s)
    if (c.length) return c[0].id
  }
  return null
}

/** The same kind of lap of another driver (race lap 23 -> their lap 23, Q3 run 2 -> their Q3 run 2), else their default lap. */
function matchingLap(laps: ExplorerLap[], from: ExplorerLap | undefined, number: string, taken: string[]): string | null {
  if (from) {
    const same = laps.find(l => l.number === number && l.session === from.session && l.kind === from.kind && !taken.includes(l.id)
      && (l.kind === 'best' || (l.kind === 'race' ? l.lap === from.lap : l.segment === from.segment && l.run === from.run)))
    if (same) return same.id
  }
  return defaultLap(laps, number, taken)
}

export function LapExplorerPage() {
  const [search, setSearch] = useSearchParams()
  const season = Number(search.get('y')) || LAST
  const seasonState = useApi(signal => getJson<SeasonLapExplorer>(`/api/v1/seasons/${season}/lap-explorer`, signal), [season])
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
  const laps: Lap[] = useMemo(() => {
    if (!d) return []
    const infos = d.traces.map(tr => d.laps.find(l => l.id === tr.id)!).filter(Boolean)
    const whos = infos.map(i => d.drivers.find(x => x.driver.number === i.number)!)
    const colours = explorerColours(whos.map(w => w.driver.team.name), d.event.season, currentMode())
    return d.traces.map((tr, k) => makeLap(infos[k], whos[k], tr, length, colours[k]))
  }, [d, length])
  const tMax = laps.length ? Math.max(...laps.map(l => l.t[l.t.length - 1])) : 1

  // playback
  const [t, setT] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [rate, setRate] = useState(1)
  const [follow, setFollow] = useState(false)
  const [mode, setMode] = useState<TrackMode>('faster')
  const [view, setView] = useState<'2d' | '3d'>('3d')
  const [axis, setAxis] = useState<'distance' | 'time'>('distance')
  const [stacked, setStacked] = useState(false)
  useEffect(() => { setT(0); setPlaying(false) }, [d?.event.event_key, laps.map(l => l.id).join(',')])
  useEffect(() => {
    if (!playing) return
    let raf = 0, last = performance.now()
    const tick = (now: number) => {
      const dt = (now - last) / 1000 * rate
      last = now
      setT(v => { const n = v + dt; if (n >= tMax) { setPlaying(false); return tMax } return n })
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, rate, tMax])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || (e.target as HTMLElement).closest('input, button, textarea, [role=listbox]')) return
      e.preventDefault()
      setPlaying(p => { if (!p && t >= tMax) setT(0); return !p })
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [t, tMax])

  const seasonOptions = Array.from({ length: LAST - FIRST + 1 }, (_, k) => String(LAST - k)).map(y => ({ id: y, label: y }))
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

  const title = d ? `${d.event.season} ${d.event.name}` : `${season}`
  const shownSessions = [...new Set(laps.map(l => SESSION_NAMES[l.info.session]))].join(' vs ')
  return <main className="championship lx" aria-labelledby="lx-title">
    <header className="champ-heading">
      <div>
        <p className="eyebrow">{title}{shownSessions ? ` · ${shownSessions}` : ''}</p>
        <h1 id="lx-title">Lap explorer</h1>
        <p className="mt-2.5 text-muted text-[15px]">Ride along two laps of a weekend, metre by metre: qualifying, sprint or race. Drag the track or the traces; everything follows.</p>
      </div>
      <div className="lx-pickers gap-2.5 flex items-end flex-nowrap">
        <span className="lx-season"><ChampionshipPicker docked={false} label="Season" caption={String(season)} value={String(season)} options={seasonOptions}
          onChange={y => setSearch(new URLSearchParams({ y }), { replace: true })}/></span>
        <ChampionshipPicker docked={false} label="Weekend" caption={d ? `R${d.event.round} · ${d.event.name.replace(' Grand Prix', '')}` : 'Pick a weekend'}
          value={event} options={weekendOptions} onChange={pickWeekend}/>
      </div>
    </header>
    {seasonState.status === 'error' ? <Empty>{seasonState.error.message}</Empty>
      : seasonState.status === 'ok' && !event ? <Empty>No weekend of {season} has measured laps yet.</Empty>
      : data.error && !d ? <ErrorState message={data.error}/>
      : !d ? <Loading/>
      : <Explorer d={d} laps={laps} map={map} length={length} sector1={ref?.sector1_m ?? null} sector2={ref?.sector2_m ?? null}
          t={Math.min(t, tMax)} tMax={tMax} setT={v => { setT(v); }}
          playing={playing} setPlaying={setPlaying} rate={rate} setRate={setRate} follow={follow} setFollow={setFollow}
          mode={mode} setMode={setMode} view={view} setView={setView} axis={axis} setAxis={setAxis} stacked={stacked} setStacked={setStacked}
          setLap={setLap} loading={data.loading} error={data.error}/>}
  </main>
}

interface ExplorerProps {
  d: EventLapExplorer; laps: Lap[]; map: CircuitMap | null; length: number; sector1: number | null; sector2: number | null; t: number; tMax: number; setT: (t: number) => void
  playing: boolean; setPlaying: (f: (p: boolean) => boolean) => void; rate: number; setRate: (r: number) => void
  follow: boolean; setFollow: (f: boolean) => void; mode: TrackMode; setMode: (m: TrackMode) => void; view: '2d' | '3d'; setView: (v: '2d' | '3d') => void
  axis: 'distance' | 'time'; setAxis: (a: 'distance' | 'time') => void; stacked: boolean; setStacked: (s: boolean) => void
  setLap: (k: number, id: string | null) => void; loading: boolean; error: string | null
}

function Explorer(p: ExplorerProps) {
  const { d, laps, length, t } = p
  const year = d.event.season
  const mini = laps.length >= 2 ? miniSectors(laps, length) : []
  const wins = laps.map((_, k) => mini.filter(m => m.who === k).length)
  const at = laps.map(l => distAt(l, t))
  // the lap ahead at this time and how far behind (s) the next one is
  const ahead = at.indexOf(Math.max(...at))
  const behind = laps.map((l, k) => k === ahead ? Infinity : timeAt(l, at[ahead]) - t).reduce((a, v, k) => v < a.v ? { k, v } : a, { k: -1, v: Infinity })
  const lines = [p.sector1, p.sector2].filter((s): s is number => s != null)
  const sectors = lines.length === 2 && laps.length >= 2 ? laps.map(l => sectorTimes(l, lines)) : null
  const turns = (p.map?.corners ?? []).map(c => ({ name: `${c.number}${c.letter}`, d: c.distance_m / (p.map!.length_m || 1) * length }))
  const scrubD = (dm: number) => { p.setPlaying(() => false); p.setT(timeAt(laps[0], dm)) }
  const scrubT = (tt: number) => { p.setPlaying(() => false); p.setT(tt) }
  return <div className={'gap-6 grid transition-[opacity] duration-250 [&.is-loading]:opacity-60' + (p.loading ? ' is-loading' : '')}>
    <div className="gap-3.5 flex items-stretch flex-wrap">
      {laps.map((l, k) => <Slot key={k} lap={l} k={k} d={d} chosen={laps.map(x => x.id)} onPick={id => p.setLap(k, id)}
        onRemove={laps.length > 2 ? () => p.setLap(k, null) : undefined}/>)}
      {laps.length < 3 && <Slot key={laps.length} k={laps.length} d={d} chosen={laps.map(x => x.id)} onPick={id => p.setLap(laps.length, id)}/>}
      {laps.length >= 2 && <div className="card lx-stats">
        <div><p className="eyebrow">Gap at the line</p><b className="fl-num">{(laps[1].t[laps[1].t.length - 1] - laps[0].t[laps[0].t.length - 1]).toFixed(3)} s</b></div>
        <div><p className="eyebrow">Mini-sectors</p><b className="fl-num">{wins.map((w, k) => <span key={k}>{k > 0 && <i className="text-quiet not-italic text-[20px]"> – </i>}<span style={{ color: laps[k].colour }}>{w}</span></span>)}</b></div>
      </div>}
    </div>
    {laps.length < 2 ? <Empty>Pick a second lap to compare.</Empty> : <>
      <div className="gap-6 grid grid-cols-[minmax(0,1fr)_400px] [&&]:upto-1100:grid-cols-[1fr]">
        <section className="card relative flex flex-col min-h-[690px]">
          <header className="card-head">
            <div><p className="eyebrow">Track · {p.mode === 'faster' ? 'coloured by who was faster' : p.mode === 'speed' ? `coloured by ${laps[0].who.driver.code}'s speed` : p.mode === 'gear' ? `coloured by ${laps[0].who.driver.code}'s gear` : 'where the brakes were on'}</p>
              <h2>{d.event.name.replace(' Grand Prix', '')}, {MINI} mini-sectors</h2></div>
            <div className="card-actions lx-actions">
              <Choice label="Colour the track by" value={p.mode} change={p.setMode}
                items={[['faster', 'Faster driver'], ['speed', 'Speed'], ['gear', 'Gear'], ['braking', 'Braking']]}/>
              <Choice label="View" value={p.view} change={p.setView} items={[['2d', '2D'], ['3d', '3D']]}/>
            </div>
          </header>
          {p.map && p.map.kind !== 'outline'
            ? <Track3D map={p.map} laps={laps} length={length} t={t} mode={p.mode} view={p.view} follow={p.follow} onScrub={scrubD}/>
            : <div className="flex-1 relative min-h-[470px]"><Empty>No measured map of this layout yet.</Empty></div>}
          <TrackKey mode={p.mode} laps={laps}/>
          <div className="lx-player px-4.5 py-3.5 gap-4.5 rounded-[20px] border border-dialog-line flex items-center bg-[color-mix(in_srgb,var(--map-bg)_75%,transparent)] [backdrop-filter:blur(16px)]">
            <button type="button" className="size-11.5 rounded-circle flex-none bg-transparent bg-(image:--tab-ink) text-tab-ink-text grid items-center justify-items-center cursor-pointer shadow-(--tab-ink-shadow) transition-[transform] active:transform-[scale(.94)] enabled:cursor-pointer" aria-label={p.playing ? 'Pause' : 'Play'} onClick={() => { if (!p.playing && t >= p.tMax) p.setT(0); p.setPlaying(x => !x) }}>
              {p.playing ? <svg className="fill-current" width="16" height="18" viewBox="0 0 16 18" aria-hidden="true"><rect x="1" y="1" width="5" height="16" rx="1.5"/><rect x="10" y="1" width="5" height="16" rx="1.5"/></svg>
                : <svg className="fill-current" width="16" height="18" viewBox="0 0 16 18" aria-hidden="true"><path d="M2 1.5v15l13-7.5z"/></svg>}
            </button>
            <span className="lx-time fl-num">{t.toFixed(1)} s</span>
            <input className="flex-1 appearance-none h-7.5 bg-transparent cursor-pointer [--f:0%] [&::-moz-range-track]:rounded-[3px] [&::-moz-range-track]:h-1 [&::-moz-range-track]:[background:linear-gradient(90deg,#7c8cff,#bf5af2)_0_0/var(--f)_100%_no-repeat,var(--progress)] [&::-moz-range-thumb]:size-4.5 [&::-moz-range-thumb]:rounded-circle [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-white [&::-moz-range-thumb]:[box-shadow:0_0_0_6px_rgb(191_90_242/25%)] [&::-webkit-slider-thumb]:-mt-1.75 [&::-webkit-slider-thumb]:size-4.5 [&::-webkit-slider-thumb]:rounded-circle [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:bg-white [&::-webkit-slider-thumb]:[box-shadow:0_0_0_6px_rgb(191_90_242/25%)] [&::-webkit-slider-runnable-track]:rounded-[3px] [&::-webkit-slider-runnable-track]:h-1 [&::-webkit-slider-runnable-track]:[background:linear-gradient(90deg,#7c8cff,#bf5af2)_0_0/var(--f)_100%_no-repeat,var(--progress)]" type="range" min={0} max={p.tMax} step={0.05} value={t} aria-label="Time into the lap"
              style={{ '--f': `${t / p.tMax * 100}%` } as React.CSSProperties} onChange={e => scrubT(Number(e.target.value))}/>
            <Choice label="Playback speed" value={p.rate} change={p.setRate} items={[[.5, '½×'], [1, '1×'], [2, '2×']]}/>
            <button type="button" className="lx-chip" aria-pressed={p.follow} onClick={() => p.setFollow(!p.follow)}>Follow car</button>
          </div>
        </section>
        <section className="card gap-3.5 flex flex-col min-h-[690px]">
          <header className="lx-read-head gap-2.5 flex justify-between items-start">
            <div><p className="eyebrow">At {t.toFixed(1)} s into the lap</p><h3 className="mt-1.5 text-[20px]">Live readout</h3></div>
            {t > 0.05 && behind.k >= 0 && Number.isFinite(behind.v) && <span className="lx-chip tabular-nums" style={{ color: laps[ahead].colour, borderColor: laps[ahead].colour + '55' }}>
              {laps[ahead].who.driver.code} ahead {Math.max(0, behind.v).toFixed(3)} s</span>}
          </header>
          {laps.map((l, k) => <Readout key={l.id + k} lap={l} d={at[k]} year={year}/>)}
          <p className="eyebrow lx-went">Where the time went</p>
          {sectors ? <div className="lx-sectors">{[0, 1, 2].map(s => {
            const times = sectors.map(x => x[s]), order = times.map((v, k) => [v, k]).sort((a, b) => a[0] - b[0])
            const [best, next] = [order[0], order[1]], g = next[0] - best[0]
            const lead = laps[best[1]], left = best[1] === 0
            return <div key={s} className="fl-num gap-2.5 border-t border-t-line flex items-center justify-between h-10.5"><span className="text-muted">Sector {s + 1}</span>
              <div className="ml-auto rounded-[5px] w-30 h-2 bg-(color:--progress) relative"><i className="inset-y-0 rounded-[5px] absolute transition-[width] duration-300" style={{ [left ? 'right' : 'left']: '50%', width: `${Math.min(50, g / .15 * 50)}%`, background: lead.colour }}/></div>
              <b className="w-24 text-right font-[680]" style={{ color: lead.colour }}>{lead.who.driver.code} {g.toFixed(3)}</b></div> })}</div>
            : <Empty>No sector lines for this session.</Empty>}
        </section>
      </div>
      <section className="card">
        <header className="card-head">
          <div><p className="eyebrow">Telemetry</p><h2>Speed, pedals, gear and the gap</h2></div>
          <div className="card-actions lx-actions">
            <Choice label="Horizontal axis" value={p.axis} change={p.setAxis} items={[['distance', 'Distance'], ['time', 'Time']]}/>
            <Choice label="Laps" value={p.stacked} change={p.setStacked} items={[[false, 'Overlay'], [true, 'Stacked']]}/>
          </div>
        </header>
        <div className="px-2 pt-2.5 pb-1 rounded-[18px] bg-(color:--map-bg)"><Telemetry laps={laps} length={length} turns={turns} axis={p.axis} stacked={p.stacked} t={t} onScrub={scrubT}/></div>
        <p className="pace-legend">{laps.map((l, k) => <span className="mr-4.5" key={k}><i className={lxKey} style={{ background: l.colour }}/>{l.who.driver.code} · {lapLabel(l.info)} · {lapClock(l.info.lap_time_s)}</span>)}</p>
        <Method>Each lap is the car's own telemetry (speed, throttle, brake, gear) and position feed, laid every 10 m on its
          session's reference lap (the median of the five quickest drivers' laps), so the laps line up metre by metre; a lap of
          another session is scaled to the first lap's reference (the references differ by a few metres). Quickest lap: the
          driver's fastest clean lap in free air; a run's lap: the quickest lap of one run from the pits, marked when another
          car was within 2 s ahead. Race and sprint laps (2025 on): every lap with car telemetry, with the running position at
          the end of the lap, the tyres and their age, pit stops and the track status; a race's first lap starts from the grid,
          so it is timed from before the line. Laps in the wet can be ridden like any other, but the site compares corner speeds
          in the dry only. Gap: how much later a lap reached each point than the first lap. Mini-sectors: {MINI}
          equal stretches of the lap, each in the colour of the lap that was quickest through it. Sectors: the official sector
          lines where the measured laps crossed them; times from telemetry, so they can differ from the official ones by a few
          hundredths. 3D: the height of the track comes from the cars' position feed (its vertical axis, in metres), smoothed
          over about 50 m and drawn exaggerated so the climbs show; the stated range is the real one. Brake is on or off as the
          feed gives it, not a pressure.{leftOut(d, laps)}</Method>
      </section>
    </>}
  </div>
}

/** The site's sliding segmented control over values that are not their labels. */
function Choice<V>({ label, items, value, change }: { label: string; items: readonly (readonly [V, string])[]; value: V; change: (v: V) => void }) {
  const names = items.map(i => i[1])
  return <Segments label={label} options={names} value={items.find(i => i[0] === value)?.[1] ?? names[0]}
    change={name => change(items.find(i => i[1] === name)![0])}/>
}

function TrackKey({ mode, laps }: { mode: TrackMode; laps: Lap[] }) {
  if (mode === 'faster') return <p className="pace-legend mt-1 mb-3">{laps.map((l, k) => <span key={k}><i className={lxKey} style={{ background: l.colour }}/>{l.who.driver.code} quicker</span>)}</p>
  if (mode === 'braking') return <p className="pace-legend mt-1 mb-3"><span><i className={lxKey} style={{ background: '#ff453a' }}/>{laps[0].who.driver.code} braking</span>
    {laps[1] && <span><i className="mr-1.5 rounded-[2px] inline-block w-3.5 h-0.75 align-[2px]" style={{ background: laps[1].colour }}/>{laps[1].who.driver.code} braking</span>}</p>
  return <p className="pace-legend mt-1 mb-3"><span>{mode === 'speed' ? 'slow' : 'gear 1'}
    <i className="inline-block" style={{ background: `linear-gradient(90deg, ${RAMP.join(', ')})` }}/>{mode === 'speed' ? 'fast' : 'gear 8'}</span></p>
}

function Readout({ lap, d, year }: { lap: Lap; d: number; year: number }) {
  const k = indexAt(lap, d)
  const speed = lap.speed[k], thr = lap.throttle[k], brake = lap.brake[k], gear = lap.gear[k]
  return <div className="px-4.5 py-3.5 rounded-[20px] border border-[color-mix(in_srgb,var(--c)_35%,transparent)] bg-transparent bg-[linear-gradient(150deg,color-mix(in_srgb,var(--c)_12%,transparent),var(--surface-2)_55%)]" style={{ '--c': lap.colour } as React.CSSProperties}>
    <div className="lx-gauge-head gap-2.5 flex items-center"><span className="rounded-[3px] flex-none inline-block w-1 h-5.5 bg-(color:--c)"/><b className="text-[16px]">{lap.who.name.split(' ').slice(-1)[0]}</b>
      <small className="text-quiet text-[12px]">{teamDisplayName(lap.who.driver.team.name, year)}</small>
      <span className="lx-chip fl-num">{Math.round(d)} m{gear != null ? ` · gear ${gear}` : ''}</span></div>
    <div className="lx-gauge-grid fl-num mt-3 gap-3.5 grid grid-cols-[1fr_1fr]">
      <div><p className="eyebrow">Speed</p><span className={lxBig}>{Math.round(speed)}<small className={lxBigSmall}>km/h</small></span></div>
      <div><p className="eyebrow">Throttle</p><span className={lxBig}>{Math.round(thr)}<small className={lxBigSmall}>%</small></span>
        <div className={lxPb}><i className={lxPbI} style={{ width: `${Math.max(0, Math.min(100, thr))}%`, background: '#32d74b' }}/></div>
        <p className="eyebrow lx-brake-name">Brake</p><div className={lxPb}><i className={lxPbI} style={{ width: `${brake ? 100 : 0}%`, background: '#ff453a' }}/></div></div>
    </div>
  </div>
}

/** The laps left out of the shown laps' sessions, with the reason. */
function leftOut(d: EventLapExplorer, laps: Lap[]) {
  const shown = new Set(laps.map(l => l.info.session))
  const parts = d.sessions.filter(x => shown.has(x.session) && x.left_out.length > 0).map(x => `${SESSION_NAMES[x.session]}: ${x.left_out.join('; ')}`)
  return parts.length ? <> Not available: {parts.join('. ')}.</> : null
}

/** A popover list that closes on a click outside or Escape. */
function usePop() {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const dismiss = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', dismiss); addEventListener('keydown', esc)
    return () => { document.removeEventListener('pointerdown', dismiss); removeEventListener('keydown', esc) }
  }, [open])
  return { open, setOpen, root }
}

/** A lap in the comparison, or the slot for one: the driver above (any driver of the weekend), the driver's lap below
 *  (every qualifying, sprint and race lap of theirs). */
function Slot({ lap, k, d, chosen, onPick, onRemove }: { lap?: Lap; k: number; d: EventLapExplorer; chosen: string[]; onPick: (id: string) => void; onRemove?: () => void }) {
  const year = d.event.season
  const pickDriver = (number: string) => {
    const id = matchingLap(d.laps, lap?.info, number, chosen.filter(c => c !== lap?.id))
    if (id) onPick(id)
  }
  return <div className="gap-2 relative grid content-start w-85 max-w-full">
    <DriverBox lap={lap} k={k} d={d} onPick={pickDriver}/>
    {lap && <LapBox lap={lap} d={d} chosen={chosen} onPick={onPick}/>}
    {onRemove && <button type="button" className="-right-2 -top-2 size-6 rounded-circle border border-line absolute bg-dialog text-muted cursor-pointer enabled:cursor-pointer" aria-label={`Remove ${lap?.who.driver.code}'s lap`} onClick={onRemove}>×</button>}
    {!lap && <p className="mx-1.5 text-quiet text-[12.5px]">{year >= 2025 ? 'Then any of their qualifying, sprint or race laps' : 'Then any of their qualifying laps'}</p>}
  </div>
}

function DriverBox({ lap, k, d, onPick }: { lap?: Lap; k: number; d: EventLapExplorer; onPick: (number: string) => void }) {
  const { open, setOpen, root } = usePop()
  const year = d.event.season
  const colour = (x: ExplorerDriver) => explorerColours([x.driver.team.name], year, currentMode())[0]
  return <div className="relative" ref={root}>
    {lap ? <button type="button" className="lx-lapcard fl-num pr-5 pl-4.5 py-3.5 w-full h-auto min-h-18 hover:border-[color:var(--c,var(--text))] hover:transform-[translateY(-1px)]" style={{ '--c': lap.colour } as React.CSSProperties} aria-expanded={open} onClick={() => setOpen(o => !o)}>
      <span className="rounded-[3px] flex-none inline-block w-1.25 h-11 bg-(color:--c)"/>
      <span className="lx-lapname gap-0.75 grid"><small className="eyebrow">{teamDisplayName(lap.who.driver.team.name, year)}</small><b className="text-[18px] font-[680]">{lap.who.name}</b></span>
      <span className="ml-auto text-quiet text-[12px]" aria-hidden="true">▾</span>
    </button>
      : <button type="button" className="lx-lapcard pr-5 pl-4.5 py-3.5 border-line border-dashed w-full h-auto min-h-18 min-w-57.5 text-quiet shadow-none justify-center text-[15px] hover:border-[color:var(--c,var(--text))] hover:transform-[translateY(-1px)]" aria-expanded={open} onClick={() => setOpen(o => !o)}>＋ Add a {k === 1 ? 'second' : 'third'} driver</button>}
    {open && <div className="lx-pop p-3 left-0 top-[calc(100%_+_8px)] overflow-y-auto rounded-[18px] border border-dialog-line absolute z-30 w-[min(560px,92vw)] max-h-[420px] bg-dialog [box-shadow:0_30px_60px_-20px_#000c] animate-[lx-pop_.18s_ease-out]" role="listbox" aria-label="Drivers of the weekend">
      <p className="eyebrow">Drivers · qualifying and race result</p>
      {d.drivers.map(x => <button key={x.driver.number} type="button" role="option" aria-selected={lap?.who.driver.number === x.driver.number}
        className={`lx-pop-driver fl-num ${lxPopButton}`} onClick={() => { onPick(x.driver.number); setOpen(false) }}>
        <i className="mr-1.5 size-2.5 rounded-circle inline-block align-[-1px]" style={{ background: colour(x) }}/><b>{x.driver.code}</b><span className="lx-pop-name truncate text-muted">{x.name}</span>
        <span className="truncate text-muted">{x.quali_position ? `Q P${x.quali_position}` : ''}</span><span className="truncate text-muted">{x.race_position ? `Race P${x.race_position}` : ''}</span></button>)}
    </div>}
  </div>
}

function LapBox({ lap, d, chosen, onPick }: { lap: Lap; d: EventLapExplorer; chosen: string[]; onPick: (id: string) => void }) {
  const { open, setOpen, root } = usePop()
  const mine = d.laps.filter(l => l.number === lap.info.number)
  const flags = lapFlags(lap.info)
  const pick = (id: string) => { onPick(id); setOpen(false) }
  const taken = (id: string) => chosen.includes(id) && lap.id !== id
  const list = useRef<HTMLDivElement>(null)
  // the list opens on the shown lap
  useEffect(() => { if (open) list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'center' }) }, [open])
  return <div className="relative" ref={root}>
    <button type="button" className="lx-lapbox fl-num hover:border-[color-mix(in_srgb,var(--c,var(--text))_70%,transparent)] hover:transform-[translateY(-1px)]" style={{ '--c': lap.colour } as React.CSSProperties} aria-expanded={open} onClick={() => setOpen(o => !o)}>
      <span className="lx-lapname gap-0.5 grid min-w-0">
        <span className="lx-lapmeta gap-1.75 flex items-center min-h-4.5"><small className="eyebrow">Lap</small>
          {lap.info.compound && <Tyre compound={lap.info.compound}/>}
          {lap.info.kind === 'race' && lap.info.tyre_life != null && <span className="text-muted text-[12px] whitespace-nowrap">{lap.info.tyre_life} {lap.info.tyre_life === 1 ? 'lap' : 'laps'} old</span>}
          {flags.map(f => <span key={f} className={'lx-flag f-' + f.toLowerCase()} title={FLAG_NAMES[f]}>{f}</span>)}</span>
        <b>{lapLabel(lap.info)}</b></span>
      <span className="ml-auto text-[20px] font-semibold tracking-[-.03em]">{lapClock(lap.info.lap_time_s)}</span>
      <span className="text-quiet text-[12px]" aria-hidden="true">▾</span>
    </button>
    {open && <div className="lx-pop p-3 left-0 top-[calc(100%_+_8px)] overflow-y-auto rounded-[18px] border border-dialog-line absolute z-30 w-[min(620px,92vw)] max-h-[460px] bg-dialog [box-shadow:0_30px_60px_-20px_#000c] animate-[lx-pop_.18s_ease-out]" role="listbox" aria-label={`${lap.who.driver.code}'s laps`} ref={list}>
      {d.sessions.map(x => {
        const here = mine.filter(l => l.session === x.session)
        if (!here.length) return null
        const wet = x.wet ? ' · wet' : ''
        if (x.session === 'qualifying' || x.session === 'sprint_qualifying') {
          const best = here.find(l => l.kind === 'best'), runs = here.filter(l => l.kind === 'run')
          return <div key={x.session} className="lx-pop-group">
            <p className="eyebrow">{SESSION_NAMES[x.session]}{wet} · quickest lap and runs from the pits</p>
            <div className="py-0.75 gap-2 border-t border-t-line flex items-center">
              {best && <button type="button" className={`lx-pop-best fl-num ${lxPopButtonClass}`} role="option" aria-selected={lap.id === best.id} disabled={taken(best.id)} onClick={() => pick(best.id)}>
                <b>Quickest</b><span className="text-muted">{best.position ? `P${best.position}` : ''}</span><span className="text-muted">{lapClock(best.lap_time_s)}</span></button>}
              <span className="lx-pop-runs gap-1 flex flex-wrap">{runs.map(r => <button key={r.id} type="button" role="option" aria-selected={lap.id === r.id} disabled={taken(r.id)}
                className={`fl-num ${lxPopButtonClass}`} title={`${r.segment ?? 'Run'} run ${r.run}${r.compound ? `, ${r.compound.toLowerCase()} tyres` : ''}${r.traffic ? ', another car within 2 s ahead' : ''}`}
                onClick={() => pick(r.id)}>{r.segment ?? 'R'}·{r.run} {lapClock(r.lap_time_s).slice(2)}{r.traffic ? '*' : ''}</button>)}</span>
            </div>
          </div>
        }
        const fastest = Math.min(...here.map(l => l.lap_time_s))
        return <div key={x.session} className="lx-pop-group">
          <p className="eyebrow">{SESSION_NAMES[x.session]}{wet} · every lap · position at the end of the lap</p>
          <div className="pt-1 gap-x-2 gap-y-0.5 border-t border-t-line grid grid-cols-[repeat(auto-fill,minmax(270px,1fr))]">{here.map(l => {
            const f = lapFlags(l)
            return <button key={l.id} type="button" role="option" aria-selected={lap.id === l.id} disabled={taken(l.id)}
              className={`${lxPopButton} lx-race-lap fl-num` + (l.lap_time_s === fastest ? ' is-best' : '')} onClick={() => pick(l.id)}
              title={[`Lap ${l.lap}`, l.lap_time_s === fastest ? 'the driver\'s quickest' : '', ...f.map(x => FLAG_NAMES[x])].filter(Boolean).join(', ')}>
              <b>L{l.lap}</b><span className={isBestSpan}>{lapClock(l.lap_time_s)}</span><Tyre compound={l.compound}/><span className="text-muted text-[12px] whitespace-nowrap [.lx-race-lap.is-best>&]:[&:nth-of-type(1)]:text-[#bf5af2] [.lx-race-lap.is-best>&]:[&:nth-of-type(1)]:font-[650]">{l.tyre_life ?? ''}</span>
              <span className={isBestSpan}>{l.position ? `P${l.position}` : ''}</span><span className="lx-flags gap-0.75 overflow-hidden text-muted flex [.lx-race-lap.is-best>&]:[&:nth-of-type(1)]:text-[#bf5af2] [.lx-race-lap.is-best>&]:[&:nth-of-type(1)]:font-[650]">{f.map(x => <i key={x} className={'lx-flag f-' + x.toLowerCase()}>{x}</i>)}</span>
            </button>
          })}</div>
        </div>
      })}
      {mine.some(l => l.traffic) && <p className="mx-1.5 mt-2 mb-0.5 text-quiet text-[11.5px]">* another car within 2 s ahead on that lap</p>}
    </div>}
  </div>
}
