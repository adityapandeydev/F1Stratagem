import { Segments } from '../championship/Segments'
import { useEffect, useMemo, useState, type RefObject } from 'react'
import { getJson } from '../api/client'
import type { CircuitMap } from '../api/types/circuit-map'
import { seasonCalendar } from '../weekend/calendar'
import { teamColourByName } from '../theme/teamColours'
import { PLAYBACK_DELAY, positionAt, isCurrent, isLive, lastLap, trackState, type LiveDriver, type LiveSnapshot, type TrailPoint } from '../weekend/live'
import { tip } from '../ui/tip'

const trackSplitsSpan = 'px-3 py-2.5 rounded-xl border border-line block bg-surface-2 text-[15px] font-bold tabular-nums text-ink [&.none]:border-line [&.none]:bg-surface-2 [&.overall]:bg-surface-2 [&.overall]:text-(color:--fastest) [&.personal]:bg-surface-2 [&&&]:[&.none]:text-muted [&&]:[&.overall]:border-[color-mix(in_srgb,var(--fastest)_45%,transparent)] [&&]:[&.personal]:text-(color:--personal) [&&&]:[&.personal]:border-line'
const trackSplitsSmall = 'mb-1 block text-[10.5px] tracking-[.12em] uppercase text-quiet font-bold'

type Outline = { rotation: number; points: [number, number, number][]; corners: { label: string; x: number; y: number }[]; pit: [number, number][] | null
  kind: string; zones: CircuitMap['zones']; note: string }

export const W = 878, H = 475, PAD = 46

/** The map of the layout a weekend runs on (x, y in the timing feed's units, speed in km/h): the weekend's circuit from
 *  the season calendar, then its layout's map (the circuit's newest map until the weekend's own layout is known). */
function useOutline(season: number | undefined, round: number | undefined) {
  // kept with the weekend it belongs to, so a map never outlives its weekend (a failed fetch leaves none)
  const [loaded, setLoaded] = useState<{ key: string; outline: Outline | null } | null>(null)
  const key = `${season}-${round}`
  const setOutline = (outline: Outline | null) => setLoaded({ key, outline })
  useEffect(() => {
    if (!season || !round) return
    const ctl = new AbortController()
    seasonCalendar(season, ctl.signal)
      .then(cal => cal?.weekends.find(w => w.round === round)?.circuit.id)
      .then(id => id ? getJson<CircuitMap>(`/api/v1/circuits/${id}/map?event=${season}-${String(round).padStart(2, '0')}`, ctl.signal) : null)
      .then(m => setOutline(m && {
        rotation: m.rotation, points: m.points as [number, number, number][], pit: m.pit as [number, number][] | null,
        corners: m.corners.map(c => ({ label: c.number + c.letter, x: c.x, y: c.y })), kind: m.kind,
        // the zones of the weekend's rules: DRS to 2025, straight mode from 2026
        zones: m.zones.filter(z => z.kind === (season >= 2026 ? 'straight_mode' : 'drs')),
        note: mapNote(m),
      }))
      .catch(() => { if (!ctl.signal.aborted) setOutline(null) })
    return () => ctl.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [season, round])
  return loaded?.key === key ? loaded.outline : null
}

/** Where the map comes from, stated on the card. */
export function mapNote(m: CircuitMap) {
  if (m.kind === 'outline') return 'Outline only, from bacinger/f1-circuits: redrawn from timing data after the first session here'
  const session = ({ Q: 'qualifying', SQ: 'sprint qualifying' } as Record<string, string>)[m.source_kind] ?? m.source_kind
  return `Drawn from the quickest laps of ${m.source_event.slice(0, 4)} round ${Number(m.source_event.slice(5))} ${session}` +
    (m.match === 'newest' ? ' (the newest map of this circuit)' : '')
}

/** Sample indices along a zone (points every 10 m), across the line when it ends before it starts. */
export function zoneIndices(z: { start_m: number; end_m: number }, n: number) {
  const a = Math.round(z.start_m / 10) % n, b = Math.round(z.end_m / 10) % n
  const out: number[] = []
  for (let i = a; i !== b && out.length <= n; i = (i + 1) % n) out.push(i)
  out.push(b)
  return out
}

const stops = [
  [0, 150, 80, 255], [.25, 80, 110, 255], [.45, 40, 200, 255],
  [.65, 50, 230, 140], [.82, 255, 214, 10], [1, 255, 120, 40],
]
export function speedColor(speed: number) {
  const t = Math.min(1, Math.max(0, (speed - 80) / 250))
  const index = stops.findIndex(([end], i) => i > 0 && t <= end)
  const a = stops[index - 1], b = stops[index]
  const fraction = (t - a[0]) / (b[0] - a[0])
  return 'rgb(' + [1, 2, 3].map(i => Math.round(a[i] + fraction * (b[i] - a[i]))).join(',') + ')'
}

/** Rotation to the circuit's map orientation, then a fit into the card. */
export function projector(rotation: number, xs: number[], ys: number[]) {
  const a = rotation * Math.PI / 180, c = Math.cos(a), s = Math.sin(a)
  const rot = (x: number, y: number): [number, number] => [x * c - y * s, x * s + y * c]
  const r = xs.map((x, i) => rot(x, ys[i]))
  const minX = Math.min(...r.map(p => p[0])), maxX = Math.max(...r.map(p => p[0]))
  const minY = Math.min(...r.map(p => p[1])), maxY = Math.max(...r.map(p => p[1]))
  const k = Math.min((W - 2 * PAD) / Math.max(maxX - minX, 1), (H - 2 * PAD) / Math.max(maxY - minY, 1))
  const ox = (W - (maxX - minX) * k) / 2, oy = (H - (maxY - minY) * k) / 2
  return (x: number, y: number): [number, number] => { const [u, v] = rot(x, y); return [ox + (u - minX) * k, oy + (maxY - v) * k] }
}

/** Speed along a trail from the distance between position samples (feed units are 1/10 m). */
function trailSpeeds(points: TrailPoint[]) {
  return points.map((p, i) => {
    const q = points[Math.max(0, i - 1)], dt = (p.t - q.t) / 1000
    return dt > 0 ? Math.hypot(p.x - q.x, p.y - q.y) / 10 / dt * 3.6 : 0
  })
}

const onCircuit = (d: LiveDriver) => d.car && (d.car.x || d.car.y) && !d.retired && !d.stopped

export function TrackCard({ snap, trails, lag, lost }: { lost: number | null; snap: LiveSnapshot | null; trails: Map<string, TrailPoint[]>; lag: RefObject<number | null> }) {
  const [mode, setMode] = useState<'Speed' | 'Teams'>('Speed')
  const [selected, setSelected] = useState<string[]>([])
  const live = !!snap && isLive(snap)
  const current = !!snap && isCurrent(snap)
  const loaded = useOutline(snap?.event?.season ?? snap?.next_session?.season, snap?.event?.round ?? snap?.next_session?.round)
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setSelected([]) }
    addEventListener('keydown', esc)
    return () => removeEventListener('keydown', esc)
  }, [])

  const season = Number((snap?.session.start ?? snap?.next_session?.start_utc ?? String(new Date().getFullYear())).slice(0, 4))
  // cars sit on the road, which is dark in both themes, so they use the dark-mode team colours
  const colourMode = 'dark' as const
  const drivers = current ? snap!.drivers : []
  // a placeholder outline has its own coordinates: with cars on track, the road is drawn from where they run instead
  const outline = loaded && (loaded.kind === 'telemetry' || !drivers.some(onCircuit)) ? loaded : null
  // team colours from the palette; the second selected driver of the same team takes the lighter teammate shade
  const colour = (d: LiveDriver) => teamColourByName(d.team ?? '', season, colourMode)
  const selColour = (d: LiveDriver, i: number) => {
    const other = drivers.find(x => x.number === selected[1 - i])
    return teamColourByName(d.team ?? '', season, colourMode, i === 1 && other && other.team === d.team ? 1 : 0)
  }

  const project = useMemo(() => {
    if (outline) return projector(outline.rotation, outline.points.map(p => p[0]), outline.points.map(p => p[1]))
    const cars = drivers.filter(onCircuit)
    return cars.length ? projector(0, cars.map(d => d.car!.x), cars.map(d => d.car!.y)) : null
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outline, outline ? 0 : drivers.length])

  const samples = outline && project ? outline.points.map(([x, y, v]) => { const [px, py] = project(x, y); return { x: px, y: py, color: speedColor(v) } }) : []
  const path = samples.length ? 'M' + samples.map(p => p.x.toFixed(1) + ',' + p.y.toFixed(1)).join(' L') + ' Z' : ''
  const centre = samples.length ? [samples.reduce((a, p) => a + p.x, 0) / samples.length, samples.reduce((a, p) => a + p.y, 0) / samples.length] : [W / 2, H / 2]
  const pitPath = outline?.pit?.length && project ? 'M' + outline.pit.map(([x, y]) => project(x, y).map(v => v.toFixed(1)).join(',')).join(' L') : ''
  const start = samples[0], startAngle = samples.length > 1 ? Math.atan2(samples[1].y - start.y, samples[1].x - start.x) * 180 / Math.PI : 0

  const cars = drivers.filter(onCircuit)
  const running = cars.filter(d => d.car!.status === 'OnTrack' && !d.in_pit).length
  // flags mean something only once the session has started; before that the status is neutral
  const [chip, headline, tone] = lost != null ? ['No signal', '', 'idle'] : live ? trackState(snap!.track_status.code) : ['Not started', '', 'idle']
  const chosen = selected.map(n => drivers.find(d => d.number === n)).filter((d): d is LiveDriver => !!d)
  const toggle = (n: string) => setSelected(s => s.includes(n) ? s.filter(x => x !== n) : [...s, n].slice(-2))
  const labelled = new Set(chosen.length ? chosen.map(d => d.number) : [...cars].sort((a, b) => a.position - b.position).slice(0, 5).map(d => d.number))
  const sectors = live ? snap!.fastest?.sectors ?? [] : []
  // the chips follow the last selected car
  const focus = chosen.length ? chosen[chosen.length - 1] : null
  const lap = live ? snap!.fastest?.lap : null

  return (
    <section className="card track" aria-labelledby="track-heading">
      <div className="track-head">
        <div><p className="eyebrow">Live track · {mode === 'Speed' ? 'speed' : 'teams'}</p>
          <h2 id="track-heading">{current ? `${running} cars on circuit${headline ? ` · ${headline}` : ''}` : 'No session running'}</h2></div>
        <div className="track-tools">
          <Segments label="Track colouring" options={['Speed', 'Teams'] as const} value={mode} change={setMode}/>
          {current && <span className={`chip ${tone}`}><i className="dot" />{chip}</span>}
        </div>
      </div>
      <div className="track-well">
        {project ? (
          <svg className="circuit" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${snap?.session.circuit ?? 'Circuit'}: car positions`}
            onClick={e => { if (!(e.target as Element).closest('.car')) setSelected([]) }}>
            <defs><filter id="track-glow" x="-25%" y="-35%" width="150%" height="170%"><feGaussianBlur stdDeviation="9" /></filter></defs>
            {path && (
              <g fill="none" strokeLinejoin="round" opacity={chosen.length ? .45 : 1}>
                <path d={path} className="road-glow" strokeWidth="40" filter="url(#track-glow)" />
                <path d={path} className="road-edge" strokeWidth="24" />
                <path d={path} className="road" strokeWidth="20" />
                {outline?.zones.map(z => {
                  const idx = zoneIndices(z, samples.length)
                  return <path key={z.kind + z.zone} className="zone-line" strokeWidth="30" strokeLinecap="round"
                    d={'M' + idx.map(i => samples[i].x.toFixed(1) + ',' + samples[i].y.toFixed(1)).join(' L')} {...tip((z.kind === 'drs' ? 'DRS zone ' : 'Straight mode zone ') + z.zone)}/>
                })}
                {mode === 'Teams' || chosen.length || outline?.kind === 'outline' ? <path d={path} className="road-plain" strokeWidth="5" /> :
                  samples.map((p, i) => {
                    const next = samples[(i + 1) % samples.length]
                    return <line key={i} x1={p.x} y1={p.y} x2={next.x} y2={next.y} stroke={p.color} strokeWidth="7" strokeLinecap="round" />
                  })}
              </g>
            )}
            {/* the pit lane, on top: at some circuits it runs right beside the straight */}
            {pitPath && <path d={pitPath} fill="none" className="pit-under" strokeWidth="6" strokeLinejoin="round" strokeLinecap="round" />}
            {pitPath && <path d={pitPath} fill="none" className="pit-line" strokeWidth="1.6" strokeDasharray="4 4" strokeLinejoin="round" />}
            {start && (
              <g transform={`translate(${start.x} ${start.y}) rotate(${startAngle})`}>
                {Array.from({ length: 8 }, (_, i) => <rect key={i} x={(i % 2) * 3 - 3} y={Math.floor(i / 2) * 7 - 14} width="3" height="7" fill={(i + Math.floor(i / 2)) % 2 ? 'white' : '#111'} />)}
              </g>
            )}
            {outline?.corners.map(corner => {
              const [x0, y0] = project(corner.x, corner.y)
              const a = Math.atan2(y0 - centre[1], x0 - centre[0])
              return <g key={corner.label} transform={`translate(${x0 + Math.cos(a) * 29} ${y0 + Math.sin(a) * 29})`}>
                <circle r="10" className="turn-dot" /><text className="turn-number" y="3.8">{corner.label}</text></g>
            })}
            {chosen.map((d, i) => {
              const pts = lastLap(trails, d)
              if (pts.length < 2) return null
              const xy = pts.map(p => project(p.x, p.y))
              if (chosen.length === 2) {
                return <polyline key={d.number} points={xy.map(p => p.join(',')).join(' ')} fill="none" stroke={selColour(d, i)} strokeWidth="5" strokeLinejoin="round" strokeLinecap="round" opacity=".9" />
              }
              const v = trailSpeeds(pts)
              return <g key={d.number}>{xy.slice(1).map((p, j) => <line key={j} x1={xy[j][0]} y1={xy[j][1]} x2={p[0]} y2={p[1]} stroke={speedColor(v[j + 1])} strokeWidth="7" strokeLinecap="round" />)}</g>
            })}
            <g data-own-motion=""><Cars cars={cars} trails={trails} lag={lag} project={project} selected={selected} labelled={labelled}
              colourOf={(d, sel) => sel >= 0 ? selColour(d, sel) : colour(d)} dimOthers={chosen.length > 0} toggle={toggle} /></g>
          </svg>
        ) : <p className="track-empty">The circuit map appears when the session's data arrives.</p>}
        {outline && <p className="track-source">{outline.note}{outline.zones.length ? ` · highlighted: ${season >= 2026 ? 'straight mode' : 'DRS'} zones` : ''}</p>}
        <div className="track-foot">
          {chosen.length ? (
            <button className="chip selection" onClick={() => setSelected([])} aria-label="Show all cars">
              {chosen.map((d, i) => <span key={d.number} style={{ color: selColour(d, i) }}>{d.code}</span>)}
              <span aria-hidden="true">✕</span>
            </button>
          ) : mode === 'Speed' ? <div className="speed-key">80 <i /> 330 km/h</div> : <span className="speed-key">Car markers show team colours</span>}
        </div>
      </div>
      <div className="splits track-splits mt-3 gap-2 grid grid-cols-4 [&&]:upto-620:grid-cols-2">
        {/* fastest of the session in purple; with a car selected, that driver's best (purple when it is the session's best) */}
        {[0, 1, 2].map(i => {
          const t = focus ? focus.best_sectors?.[i] ?? null : sectors[i]?.time ?? null
          const overall = !!t && t === sectors[i]?.time && (!focus || sectors[i]?.driver === focus.code)
          const who = focus ? focus.code : sectors[i]?.driver
          return <span key={i} className={`${trackSplitsSpan} ${!t ? 'none' : overall ? 'overall' : 'personal'}`} {...tip(t && `Sector ${i + 1}: ${who}`)}><small className={trackSplitsSmall}>Sector {i + 1}</small>{t ?? '–'}</span>
        })}
        {(() => {
          const t = focus ? focus.best : lap?.time ?? null
          const overall = !!t && t === lap?.time && (!focus || lap?.driver === focus.code)
          return <span className={`${trackSplitsSpan} ${!t ? 'none' : overall ? 'overall' : 'personal'}`} {...tip(t && `Best lap: ${focus ? focus.code : lap?.driver}`)}><small className={trackSplitsSmall}>Lap</small>{t ?? '–'}</span>
        })()}
      </div>
    </section>
  )
}

/** The cars, moved every frame between their timestamped position samples (about 1.5 s behind the newest sample). */
function Cars({ cars, trails, lag, project, selected, labelled, colourOf, dimOthers, toggle }: {
  cars: LiveDriver[]; trails: Map<string, TrailPoint[]>; lag: RefObject<number | null>; project: (x: number, y: number) => [number, number]
  selected: string[]; labelled: Set<string>; colourOf: (d: LiveDriver, sel: number) => string; dimOthers: boolean; toggle: (n: string) => void
}) {
  const [, frame] = useState(0)
  useEffect(() => {
    let id = 0
    const tick = () => { frame(f => (f + 1) % 1_000_000); id = requestAnimationFrame(tick) }
    id = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(id)
  }, [])
  const t = Date.now() - (lag.current ?? 0) - PLAYBACK_DELAY
  return <>{cars.map((d, i) => {
    const at = positionAt(trails.get(d.number), t) ?? [d.car!.x, d.car!.y]
    const [x, y] = project(at[0], at[1])
    const sel = selected.indexOf(d.number)
    const c = colourOf(d, sel)
    const dim = dimOthers && sel < 0
    const dx = i % 2 ? 13 : -54, dy = i % 2 ? -16 : 18
    return (
      <g key={d.number} className="car" transform={`translate(${x} ${y})`} opacity={dim ? .25 : d.in_pit ? .55 : 1}
        role="button" tabIndex={0} aria-pressed={sel >= 0} aria-label={`${d.code}, P${d.position}${d.in_pit ? ', in the pits' : ''}`}
        onClick={() => toggle(d.number)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(d.number) } }} {...tip({ who: d.code, big: `P${d.position}`, say: d.in_pit ? 'in the pits' : undefined, tone: c })}>
        <circle r="14" fill="transparent" />
        <circle r="11" fill={c} opacity=".25" /><circle r={sel >= 0 ? 8 : 6} fill={c} className="car-dot" strokeWidth="2.5" />
        {labelled.has(d.number) && <g transform={`translate(${dx} ${dy})`}><rect y="-11" width="42" height="22" rx="11" className="car-label" stroke={c} /><text x="21" y="4" className="car-code">{d.code}</text></g>}
      </g>
    )
  })}</>
}
