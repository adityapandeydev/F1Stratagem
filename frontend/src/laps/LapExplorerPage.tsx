// Lap explorer: ride along two or three measured qualifying laps metre by metre - the track (flat or in 3D with its height),
// the cars moving on it, a live readout, where the time went, and the telemetry. Everything follows one playback time.
import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { getJson } from '../api/client'
import { useApi } from '../api/useApi'
import type { ApiState } from '../api/useApi'
import type { CircuitMap } from '../api/types/circuit-map'
import type { EventLapExplorer, ExplorerLap } from '../api/types/event-lap-explorer'
import type { SeasonLapExplorer } from '../api/types/season-lap-explorer'
import { ChampionshipPicker } from '../championship/ChampionshipPicker'
import { Segments } from '../championship/Segments'
import { currentMode, explorerColours, teamDisplayName } from '../theme/teamColours'
import { Method } from '../ui/Method'
import { Empty, ErrorState, Loading } from '../ui/States'
import { distAt, indexAt, lapClock, lapLabel, makeLap, MINI, miniSectors, sectorTimes, timeAt, type Lap } from './lapMath'
import { Telemetry } from './Telemetry'
import { RAMP, Track3D, type TrackMode } from './Track3D'
import './laps.css'

const FIRST = 2018, LAST = 2026
type Session = 'qualifying' | 'sprint_qualifying'
type Shown = { d: EventLapExplorer; map: CircuitMap | null }
const sessionName = (s: string) => s === 'sprint_qualifying' ? 'Sprint qualifying' : 'Qualifying'

/** The last good value of an API state: shown while the next one loads, so the page stays and only new data moves in. */
function useKept<T>(state: ApiState<T>): { data: T | null; loading: boolean; error: string | null } {
  const kept = useRef<T | null>(null)
  if (state.status === 'ok') kept.current = state.data
  return { data: kept.current, loading: state.status === 'loading' || (state.status === 'ok' && !!state.stale), error: state.status === 'error' ? state.error.message : null }
}

export function LapExplorerPage() {
  const [search, setSearch] = useSearchParams()
  const season = Number(search.get('y')) || LAST
  const seasonState = useApi(signal => getJson<SeasonLapExplorer>(`/api/v1/seasons/${season}/lap-explorer`, signal), [season])
  const sessions = seasonState.status === 'ok' ? seasonState.data.sessions : []
  const measured = sessions.filter(s => s.measured)
  const fallback = measured[measured.length - 1]
  const event = search.get('e') ?? fallback?.event_key ?? ''
  const session = (search.get('s') ?? (search.get('e') ? 'qualifying' : fallback?.session) ?? 'qualifying') as Session
  const ids = (search.get('l') ?? '').split(',').filter(Boolean)
  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(search)
    for (const [k, v] of Object.entries(patch)) v == null ? next.delete(k) : next.set(k, v)
    setSearch(next, { replace: true })
  }
  // the laps and their circuit's map arrive as one: the old pair stays on screen until both new ones are here, so new laps
  // are never drawn on the previous circuit
  const dataState = useApi(async signal => {
    if (!event) return null
    const d = await getJson<EventLapExplorer>(`/api/v1/events/${event}/lap-explorer?session=${session}${ids.length ? `&laps=${ids.join(',')}` : ''}`, signal)
    const map = await getJson<CircuitMap>(`/api/v1/circuits/${d.event.circuit_id}/map?event=${d.event.event_key}`, signal)
      .catch(e => { if (signal.aborted) throw e; return null })
    return { d, map }
  }, [event, session, ids.join(',')])
  const data = useKept(dataState)
  const d = data.data?.d ?? null, map = data.data?.map ?? null

  const laps: Lap[] = useMemo(() => {
    if (!d) return []
    const infos = d.traces.map(tr => d.laps.find(l => l.id === tr.id)!).filter(Boolean)
    const colours = explorerColours(infos.map(i => i.driver.team.name), d.event.season, currentMode())
    return d.traces.map((tr, k) => makeLap(infos[k], tr, d.length_m, colours[k]))
  }, [d])
  const length = d?.length_m ?? 1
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
  useEffect(() => { setT(0); setPlaying(false) }, [d?.event.event_key, d?.session])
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
  // unmeasured sessions stay in the list with their reason, and cannot be picked
  const weekendOptions = sessions.map(s => ({ id: `${s.event_key}|${s.session}`, detail: `R${s.round}`,
    label: `${s.name.replace(' Grand Prix', '')} · ${sessionName(s.session)}${s.measured ? '' : ` · ${s.reason || 'not measured'}`}` }))
  const pickWeekend = (key: string) => { const [e, s] = key.split('|'); const info = sessions.find(x => x.event_key === e && x.session === s)
    if (info && !info.measured) return
    set({ e, s, l: null }) }
  const lapIds = laps.map(l => l.id)
  const setLap = (k: number, id: string | null) => {
    const next = [...lapIds]
    if (id == null) next.splice(k, 1); else next[k] = id
    set({ l: [...new Set(next)].join(',') || null })
  }

  const title = d ? `${d.event.season} ${d.event.name}` : `${season}`
  const segs = [...new Set(laps.map(l => l.info.segment).filter(Boolean))]
  const lapPart = laps.length && laps.every(l => l.info.kind === 'run') && segs.length === 1 ? ` · ${segs[0]}` : ''
  return <main className="championship lx" aria-labelledby="lx-title">
    <header className="champ-heading lx-head">
      <div>
        <p className="eyebrow">{title} · {sessionName(d?.session ?? session)}{lapPart}</p>
        <h1 id="lx-title">Lap explorer</h1>
        <p className="lx-sub">Ride along two laps, metre by metre. Drag the track or the traces; everything follows.</p>
      </div>
      <div className="lx-pickers">
        <span className="lx-season"><ChampionshipPicker docked={false} label="Season" caption={String(season)} value={String(season)} options={seasonOptions}
          onChange={y => setSearch(new URLSearchParams({ y }), { replace: true })}/></span>
        <ChampionshipPicker docked={false} label="Session" caption={d ? `R${d.event.round} · ${sessionName(d.session)}` : 'Pick a session'}
          value={`${event}|${session}`} options={weekendOptions} onChange={pickWeekend}/>
      </div>
    </header>
    {seasonState.status === 'error' ? <Empty>{seasonState.error.message}</Empty>
      : seasonState.status === 'ok' && !event ? <Empty>No qualifying session of {season} has measured laps yet.</Empty>
      : data.error && !d ? <ErrorState message={data.error}/>
      : !d ? <Loading/>
      : <Explorer d={d} laps={laps} map={map} length={length} t={Math.min(t, tMax)} tMax={tMax} setT={v => { setT(v); }}
          playing={playing} setPlaying={setPlaying} rate={rate} setRate={setRate} follow={follow} setFollow={setFollow}
          mode={mode} setMode={setMode} view={view} setView={setView} axis={axis} setAxis={setAxis} stacked={stacked} setStacked={setStacked}
          setLap={setLap} loading={data.loading} error={data.error}/>}
  </main>
}

interface ExplorerProps {
  d: EventLapExplorer; laps: Lap[]; map: CircuitMap | null; length: number; t: number; tMax: number; setT: (t: number) => void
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
  const lines = [d.sector1_m, d.sector2_m].filter((s): s is number => s != null)
  const sectors = lines.length === 2 && laps.length >= 2 ? laps.map(l => sectorTimes(l, lines)) : null
  const turns = (p.map?.corners ?? []).map(c => ({ name: `${c.number}${c.letter}`, d: c.distance_m / (p.map!.length_m || 1) * length }))
  const scrubD = (dm: number) => { p.setPlaying(() => false); p.setT(timeAt(laps[0], dm)) }
  const scrubT = (tt: number) => { p.setPlaying(() => false); p.setT(tt) }
  return <div className={'lx-body' + (p.loading ? ' is-loading' : '')}>
    <div className="lx-pickrow">
      {laps.map((l, k) => <LapCard key={l.id + k} lap={l} k={k} all={d.laps} year={year} chosen={laps.map(x => x.id)} onPick={id => p.setLap(k, id)}
        onRemove={laps.length > 2 ? () => p.setLap(k, null) : undefined}/>)}
      {laps.length < 3 && <LapCard k={laps.length} all={d.laps} year={year} chosen={laps.map(x => x.id)} onPick={id => p.setLap(laps.length, id)}/>}
      {laps.length >= 2 && <div className="card lx-stats">
        <div><p className="eyebrow">Gap at the line</p><b className="fl-num">{(laps[1].t[laps[1].t.length - 1] - laps[0].t[laps[0].t.length - 1]).toFixed(3)} s</b></div>
        <div><p className="eyebrow">Mini-sectors</p><b className="fl-num">{wins.map((w, k) => <span key={k}>{k > 0 && <i className="lx-dash"> – </i>}<span style={{ color: laps[k].colour }}>{w}</span></span>)}</b></div>
      </div>}
    </div>
    {laps.length < 2 ? <Empty>Pick a second lap to compare.</Empty> : <>
      <div className="lx-top">
        <section className="card lx-map-card">
          <header className="card-head">
            <div><p className="eyebrow">Track · {p.mode === 'faster' ? 'coloured by who was faster' : p.mode === 'speed' ? `coloured by ${laps[0].info.driver.code}'s speed` : p.mode === 'gear' ? `coloured by ${laps[0].info.driver.code}'s gear` : 'where the brakes were on'}</p>
              <h2>{d.event.name.replace(' Grand Prix', '')}, {MINI} mini-sectors</h2></div>
            <div className="card-actions lx-actions">
              <Choice label="Colour the track by" value={p.mode} change={p.setMode}
                items={[['faster', 'Faster driver'], ['speed', 'Speed'], ['gear', 'Gear'], ['braking', 'Braking']]}/>
              <Choice label="View" value={p.view} change={p.setView} items={[['2d', '2D'], ['3d', '3D']]}/>
            </div>
          </header>
          {p.map && p.map.kind !== 'outline'
            ? <Track3D map={p.map} laps={laps} length={length} t={t} mode={p.mode} view={p.view} follow={p.follow} onScrub={scrubD}/>
            : <div className="lx-track"><Empty>No measured map of this layout yet.</Empty></div>}
          <TrackKey mode={p.mode} laps={laps}/>
          <div className="lx-player">
            <button type="button" className="lx-play" aria-label={p.playing ? 'Pause' : 'Play'} onClick={() => { if (!p.playing && t >= p.tMax) p.setT(0); p.setPlaying(x => !x) }}>
              {p.playing ? <svg width="16" height="18" viewBox="0 0 16 18" aria-hidden="true"><rect x="1" y="1" width="5" height="16" rx="1.5"/><rect x="10" y="1" width="5" height="16" rx="1.5"/></svg>
                : <svg width="16" height="18" viewBox="0 0 16 18" aria-hidden="true"><path d="M2 1.5v15l13-7.5z"/></svg>}
            </button>
            <span className="lx-time fl-num">{t.toFixed(1)} s</span>
            <input className="lx-scrub" type="range" min={0} max={p.tMax} step={0.05} value={t} aria-label="Time into the lap"
              style={{ '--f': `${t / p.tMax * 100}%` } as React.CSSProperties} onChange={e => scrubT(Number(e.target.value))}/>
            <Choice label="Playback speed" value={p.rate} change={p.setRate} items={[[.5, '½×'], [1, '1×'], [2, '2×']]}/>
            <button type="button" className="lx-chip" aria-pressed={p.follow} onClick={() => p.setFollow(!p.follow)}>Follow car</button>
          </div>
        </section>
        <section className="card lx-read">
          <header className="lx-read-head">
            <div><p className="eyebrow">At {t.toFixed(1)} s into the lap</p><h3>Live readout</h3></div>
            {t > 0.05 && behind.k >= 0 && Number.isFinite(behind.v) && <span className="lx-chip lx-ahead" style={{ color: laps[ahead].colour, borderColor: laps[ahead].colour + '55' }}>
              {laps[ahead].info.driver.code} ahead {Math.max(0, behind.v).toFixed(3)} s</span>}
          </header>
          {laps.map((l, k) => <Readout key={l.id + k} lap={l} d={at[k]} year={year}/>)}
          <p className="eyebrow lx-went">Where the time went</p>
          {sectors ? <div className="lx-sectors">{[0, 1, 2].map(s => {
            const times = sectors.map(x => x[s]), order = times.map((v, k) => [v, k]).sort((a, b) => a[0] - b[0])
            const [best, next] = [order[0], order[1]], g = next[0] - best[0]
            const lead = laps[best[1]], left = best[1] === 0
            return <div key={s} className="lx-sector fl-num"><span>Sector {s + 1}</span>
              <div className="lx-sbar"><i style={{ [left ? 'right' : 'left']: '50%', width: `${Math.min(50, g / .15 * 50)}%`, background: lead.colour }}/></div>
              <b style={{ color: lead.colour }}>{lead.info.driver.code} {g.toFixed(3)}</b></div> })}</div>
            : <Empty>No sector lines for this session.</Empty>}
        </section>
      </div>
      <section className="card lx-tel-card">
        <header className="card-head">
          <div><p className="eyebrow">Telemetry</p><h2>Speed, pedals, gear and the gap</h2></div>
          <div className="card-actions lx-actions">
            <Choice label="Horizontal axis" value={p.axis} change={p.setAxis} items={[['distance', 'Distance'], ['time', 'Time']]}/>
            <Choice label="Laps" value={p.stacked} change={p.setStacked} items={[[false, 'Overlay'], [true, 'Stacked']]}/>
          </div>
        </header>
        <div className="lx-chart"><Telemetry laps={laps} length={length} turns={turns} axis={p.axis} stacked={p.stacked} t={t} onScrub={scrubT}/></div>
        <p className="pace-legend">{laps.map((l, k) => <span key={k}><i className="lx-key" style={{ background: l.colour }}/>{l.info.driver.code} · {lapLabel(l.info)} · {lapClock(l.info.lap_time_s)}</span>)}</p>
        <Method>Each lap is the car's own telemetry (speed, throttle, brake, gear) and position feed, laid every 10 m on the
          session's reference lap (the median of the five quickest drivers' laps), so the laps line up metre by metre. Quickest
          lap: the driver's fastest clean lap in free air; a run's lap: the quickest lap of one run from the pits, marked when
          another car was within 2 s ahead. Gap: how much later a lap reached each point than the first lap. Mini-sectors: {MINI}
          equal stretches of the lap, each in the colour of the lap that was quickest through it. Sectors: the official sector
          lines where the measured laps crossed them; times from telemetry, so they can differ from the official ones by a few
          hundredths. 3D: the height of the track comes from the cars' position feed (its vertical axis, in metres), smoothed
          over about 50 m and drawn exaggerated so the climbs show; the stated range is the real one. Brake is on or off as the
          feed gives it, not a pressure.{d.left_out.length > 0 && <> Not measured in this session: {d.left_out.join('; ')}.</>}</Method>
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
  if (mode === 'faster') return <p className="pace-legend lx-track-key">{laps.map((l, k) => <span key={k}><i className="lx-key" style={{ background: l.colour }}/>{l.info.driver.code} quicker</span>)}</p>
  if (mode === 'braking') return <p className="pace-legend lx-track-key"><span><i className="lx-key" style={{ background: '#ff453a' }}/>{laps[0].info.driver.code} braking</span>
    {laps[1] && <span><i className="lx-key thin" style={{ background: laps[1].colour }}/>{laps[1].info.driver.code} braking</span>}</p>
  return <p className="pace-legend lx-track-key"><span className="lx-ramp-key">{mode === 'speed' ? 'slow' : 'gear 1'}
    <i className="lx-ramp" style={{ background: `linear-gradient(90deg, ${RAMP.join(', ')})` }}/>{mode === 'speed' ? 'fast' : 'gear 8'}</span></p>
}

function Readout({ lap, d, year }: { lap: Lap; d: number; year: number }) {
  const k = indexAt(lap, d)
  const speed = lap.speed[k], thr = lap.throttle[k], brake = lap.brake[k], gear = lap.gear[k]
  return <div className="lx-gauge" style={{ '--c': lap.colour } as React.CSSProperties}>
    <div className="lx-gauge-head"><span className="lx-bar"/><b>{lap.info.name.split(' ').slice(-1)[0]}</b>
      <small className="lx-team">{teamDisplayName(lap.info.driver.team.name, year)}</small>
      <span className="lx-chip fl-num">{Math.round(d)} m{gear != null ? ` · gear ${gear}` : ''}</span></div>
    <div className="lx-gauge-grid fl-num">
      <div><p className="eyebrow">Speed</p><span className="lx-big">{Math.round(speed)}<small>km/h</small></span></div>
      <div><p className="eyebrow">Throttle</p><span className="lx-big">{Math.round(thr)}<small>%</small></span>
        <div className="lx-pb"><i style={{ width: `${Math.max(0, Math.min(100, thr))}%`, background: '#32d74b' }}/></div>
        <p className="eyebrow lx-brake-name">Brake</p><div className="lx-pb"><i style={{ width: `${brake ? 100 : 0}%`, background: '#ff453a' }}/></div></div>
    </div>
  </div>
}

/** A lap in the comparison, or the slot for one: opens the session's laps (each driver's quickest, and each run). */
function LapCard({ lap, k, all, year, chosen, onPick, onRemove }: { lap?: Lap; k: number; all: ExplorerLap[]; year: number; chosen: string[]; onPick: (id: string) => void; onRemove?: () => void }) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const dismiss = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', dismiss); addEventListener('keydown', esc)
    return () => { document.removeEventListener('pointerdown', dismiss); removeEventListener('keydown', esc) }
  }, [open])
  const best = all.filter(l => l.kind === 'best')
  const runs = (num: string) => all.filter(l => l.kind === 'run' && l.driver.number === num)
  return <div className="lx-slot" ref={root}>
    {lap ? <button type="button" className="lx-lapcard fl-num" style={{ '--c': lap.colour } as React.CSSProperties} aria-expanded={open} onClick={() => setOpen(o => !o)}>
      <span className="lx-bar tall"/>
      <span className="lx-lapname"><small className="eyebrow">{lapLabel(lap.info)}</small><b>{lap.info.name}</b></span>
      <span className="lx-laptime">{lapClock(lap.info.lap_time_s)}</span>
      <span className="lx-caret" aria-hidden="true">▾</span>
    </button>
      : <button type="button" className="lx-lapcard lx-add" aria-expanded={open} onClick={() => setOpen(o => !o)}>＋ Add a {k === 1 ? 'second' : 'third'} lap</button>}
    {onRemove && <button type="button" className="lx-remove" aria-label={`Remove ${lap?.info.driver.code}'s lap`} onClick={onRemove}>×</button>}
    {open && <div className="lx-pop" role="listbox" aria-label="Laps of the session">
      <p className="eyebrow">Quickest lap of each driver · runs from the pits</p>
      {best.map(b => <div key={b.id} className="lx-pop-row">
        <button type="button" className="lx-pop-best fl-num" role="option" aria-selected={chosen.includes(b.id)} disabled={chosen.includes(b.id) && lap?.id !== b.id}
          onClick={() => { onPick(b.id); setOpen(false) }}>
          <i className="lx-key" style={{ background: explorerColours([b.driver.team.name], year, currentMode())[0] }}/>
          <b>{b.driver.code}</b><span>{b.position ? `P${b.position}` : ''}</span><span>{lapClock(b.lap_time_s)}</span></button>
        <span className="lx-pop-runs">{runs(b.driver.number).map(r => <button key={r.id} type="button" role="option" aria-selected={chosen.includes(r.id)}
          disabled={chosen.includes(r.id) && lap?.id !== r.id} className="fl-num" title={`${r.segment ?? 'Run'} run ${r.run}${r.compound ? `, ${r.compound.toLowerCase()} tyres` : ''}${r.traffic ? ', another car within 2 s ahead' : ''}`}
          onClick={() => { onPick(r.id); setOpen(false) }}>{r.segment ?? 'R'}·{r.run} {lapClock(r.lap_time_s).slice(2)}{r.traffic ? '*' : ''}</button>)}</span>
      </div>)}
      <p className="lx-pop-note">* another car within 2 s ahead on that lap</p>
    </div>}
  </div>
}
