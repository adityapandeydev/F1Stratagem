import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { getJson } from '../api/client'
import type { CircuitMap } from '../api/types/circuit-map'
import type { CircuitRain } from '../api/types/circuit-rain'
import { Segments } from '../championship/Segments'
import { mapNote, speedColor, tilt, zoneIndices, type Tilt } from '../components/circuit'
import { colour } from '../championship/standings'
import { teamColourByName } from '../theme/teamColours'
import { dayTime } from '../ui/time'
import { usePhone } from '../ui/phone'
import { tip } from '../ui/tip'
import { seasonCalendar } from './calendar'
import { isCurrent, isLive, isRace, lastLap, PLAYBACK_DELAY, positionAt, secondsLeft, trackState, useNow, type LiveDriver, type LiveSnapshot, type TrailPoint } from './live'
import { rainNow } from './rain'
import type { Shades } from './shades'

type Outline = { rotation: number; points: [number, number, number][]; corners: { label: string; x: number; y: number }[]; pit: [number, number][] | null
  kind: string; zones: CircuitMap['zones']; note: string }

/** The map of the layout a weekend runs on (x, y in the timing feed's units, speed in km/h): the weekend's circuit from
 *  the season calendar, then its layout's map (the circuit's newest map until the weekend's own layout is known). */
function useOutline(season: number | undefined, round: number | undefined) {
  // kept with the weekend it belongs to, so a map never outlives its weekend (a failed fetch leaves none)
  const [loaded, setLoaded] = useState<{ key: string; outline: Outline | null } | null>(null)
  const key = `${season}-${round}`
  useEffect(() => {
    if (!season || !round) return
    const ctl = new AbortController(), set = (outline: Outline | null) => setLoaded({ key, outline })
    seasonCalendar(season, ctl.signal)
      .then(cal => cal?.weekends.find(w => w.round === round)?.circuit.id)
      .then(id => id ? getJson<CircuitMap>(`/api/v1/circuits/${id}/map?event=${season}-${String(round).padStart(2, '0')}`, ctl.signal) : null)
      .then(m => set(m && {
        rotation: m.rotation, points: m.points as [number, number, number][], pit: m.pit as [number, number][] | null,
        corners: m.corners.map(c => ({ label: c.number + c.letter, x: c.x, y: c.y })), kind: m.kind,
        // the zones of the weekend's rules: DRS to 2025, straight mode from 2026
        zones: m.zones.filter(z => z.kind === (season >= 2026 ? 'straight_mode' : 'drs')),
        note: mapNote(m),
      }))
      .catch(() => { if (!ctl.signal.aborted) set(null) })
    return () => ctl.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [season, round])
  return loaded?.key === key ? loaded.outline : null
}

/** Speed along a trail from the distance between position samples (feed units are 1/10 m). */
const trailSpeeds = (points: TrailPoint[]) => points.map((p, i) => {
  const q = points[Math.max(0, i - 1)], dt = (p.t - q.t) / 1000
  return dt > 0 ? Math.hypot(p.x - q.x, p.y - q.y) / 10 / dt * 3.6 : 0
})

const onCircuit = (d: LiveDriver) => d.car && (d.car.x || d.car.y) && !d.retired && !d.stopped
const line = (p: readonly (readonly number[])[]) => 'M' + p.map(q => `${q[0].toFixed(1)} ${q[1].toFixed(1)}`).join('L')
const pad = (n: number) => String(Math.floor(n)).padStart(2, '0')
/** "Isack HADJAR" (the feed's style) -> "Isack Hadjar". */
const nice = (name?: string | null) => (name ?? '').split(' ').map(w => w.length > 1 && w === w.toUpperCase() ? w[0] + w.slice(1).toLowerCase() : w).join(' ')
const one = (v: number | null | undefined, unit: string, digits = 0) => v == null ? '–' : v.toFixed(digits) + unit

export type StageProps = {
  snap: LiveSnapshot | null; trails: Map<string, TrailPoint[]>; lag: RefObject<number | null>; lost: number | null
  season?: number; round?: number; rain: CircuitRain | null | undefined
  shades: Shades
  /** the session that comes next, while none runs */
  next: { name: string; at: number } | null
}

/** The live session on one stage: its clock and the weather, the circuit with the cars, and the top ten. */
export function Stage(p: StageProps) {
  return <section className="card relative overflow-hidden [&.card]:p-0 grid grid-cols-[minmax(0,238px)_minmax(0,1fr)_minmax(0,372px)] upto-1180:grid-cols-[minmax(0,220px)_minmax(0,1fr)] upto-760:grid-cols-1" aria-label="Live timing">
    <Clock {...p}/><Circuit {...p}/><Timing {...p}/>
  </section>
}

function Clock({ snap, lost, next, rain }: StageProps) {
  const now = useNow(), current = !!snap && isCurrent(snap), live = !!snap && isLive(snap), at = lost ?? now
  const w = current ? snap.weather : null, wet = rainNow(rain, w ? w.rain : null)
  let label: string, big: string, said: string, part: number | null = null, under: string | null = null
  if (live && isRace(snap) && snap.lap.total) {
    const lap = snap.lap.current ?? 0
    label = `${snap.session.name} · lap`; big = `${lap}/${snap.lap.total}`; said = `Lap ${lap} of ${snap.lap.total}`; part = lap / snap.lap.total
    under = `${snap.lap.total - lap} laps to go`
  } else if (live) {
    // without a signal the clock stands where the feed left it
    const left = secondsLeft(snap.clock, at), s = snap.session, all = s.start && s.end ? (Date.parse(s.end) - Date.parse(s.start)) / 1000 : null
    // a part of qualifying has its own length, which the feed does not give
    const q = snap.qualifying
    label = `${q ? partName(s.name, q.part) : s.name} · time left`
    big = left === null ? '--:--' : (left >= 3600 ? `${Math.floor(left / 3600)}:${pad(left % 3600 / 60)}` : pad(left / 60)) + ':' + pad(left % 60)
    said = left === null ? 'No session clock' : `${Math.floor(left / 60)} minutes and ${Math.floor(left % 60)} seconds left`
    part = left === null ? null : q ? 1 - left / (PARTS[s.name === 'Qualifying' ? 0 : 1][q.part - 1] * 60) : all ? 1 - left / all : null
  } else if (next) {
    const left = Math.max(0, (next.at - now) / 1000), days = Math.floor(left / 86400)
    label = `${next.name} in`; big = `${days ? days + 'd ' : ''}${pad(left % 86400 / 3600)}:${pad(left % 3600 / 60)}${days ? '' : ':' + pad(left % 60)}`
    said = `${days} days, ${Math.floor(left % 86400 / 3600)} hours and ${Math.floor(left % 3600 / 60)} minutes`; under = dayTime(next.at)
  } else { label = current ? `${snap.session.name} · about to start` : 'The weekend'; big = current ? '--:--' : 'Over'; said = big; under = current ? null : 'Every session has been run' }
  const cars = current ? snap.drivers.filter(d => onCircuit(d) && d.car!.status === 'OnTrack' && !d.in_pit).length : null
  const flag = live && lost == null ? trackState(snap.track_status.code) : null
  const lines: [string, string, string?][] = [['Track', one(w?.track, '°', 1)], ['Air', one(w?.air, '°', 1), w?.pressure != null ? `Air pressure ${one(w.pressure, ' hPa')}` : undefined],
    ['Humidity', one(w?.humidity, ' %')], ['Wind', one(w?.wind_speed, ' m/s', 1)], ['Rain', wet.value, wet.what]]
  return <div className="p-(--card-pad) pr-0 upto-760:pr-(--card-pad) upto-760:pb-0 flex flex-col">
    <p className="eyebrow">{label}</p>
    <b className={`mt-2.5 mb-3.5 -ml-1 block font-[250] tracking-[-.05em] leading-none tabular-nums whitespace-nowrap ${big.length > 6 ? 'text-[clamp(38px,3.4vw,50px)]' : 'text-[clamp(56px,5.2vw,78px)]'}`} role="timer" aria-label={said}>{big}</b>
    <div className="h-1.25 rounded-[4px] overflow-hidden bg-pressed" aria-hidden="true"><i className="block h-full rounded-[4px] bg-[linear-gradient(90deg,#ff375f,#ff8a3a)]" style={{ width: `${Math.max(0, Math.min(1, part ?? 0)) * 100}%` }}/></div>
    {under && <p className="mt-3 text-muted text-[13px]">{under}</p>}
    <div className="mt-6 mb-6 gap-2.25 grid text-[13px] text-muted [&_b]:text-ink">
      {current && snap.qualifying ? snap.qualifying.parts.map(q => <p key={q.part} className="gap-2 grid grid-cols-[28px_1fr_auto]"><b>{partName(snap.session.name, q.part)}</b>
          <span className="tabular-nums">{q.on ? `${q.cars} to ${q.on}` : `${q.cars} cars`}</span><span>{q.fastest ? `fastest ${q.fastest}` : 'no time yet'}</span></p>)
        : current && <p className="flex justify-between"><b>On circuit</b><span className="tabular-nums">{cars} {cars === 1 ? 'car' : 'cars'}</span></p>}
      {flag && <p className="flex justify-between"><b>Flag</b><span>{flag[1]}</span></p>}
    </div>
    <dl className="mt-auto">{lines.map(([k, v, what]) => <div key={k} className="py-2.25 border-t border-line flex justify-between items-baseline text-[13px] text-muted" {...tip(current || k === 'Rain' ? what : 'Measured during a session')}>
      <dt>{k}</dt><dd className="text-ink text-[19px] tabular-nums">{v}</dd></div>)}</dl>
  </div>
}

/** The minutes of the parts of qualifying and of sprint qualifying. */
const PARTS = [[18, 15, 13], [12, 10, 8]]
export const partName = (session: string, part: number) => (session === 'Qualifying' ? 'Q' : 'SQ') + part

function Circuit({ snap, trails, lag, season, round, shades }: StageProps) {
  const [mode, setMode] = useState<'Speed' | 'Teams'>('Speed')
  const [selected, setSelected] = useState<string[]>([])
  const live = !!snap && isLive(snap), current = !!snap && isCurrent(snap)
  const loaded = useOutline(season, round), phone = usePhone(), [W, H] = phone ? [380, 460] : [700, 576]
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setSelected([]) }
    addEventListener('keydown', esc)
    return () => removeEventListener('keydown', esc)
  }, [])
  const year = season ?? new Date().getFullYear()
  const drivers = current ? snap!.drivers : [], cars = drivers.filter(onCircuit)
  // a placeholder outline has its own coordinates: with cars on track, the road is drawn from where they run instead
  const outline = loaded && (loaded.kind === 'telemetry' || !cars.length) ? loaded : null
  // the circuit is dark in both themes, so it uses the dark-mode team colours
  const tone = (d: LiveDriver) => teamColourByName(d.team ?? '', year, 'dark', shades(d.code))
  const view = useMemo(() => {
    const box = phone ? { x: 26, y: 104, w: W - 52, h: H - 236 } : { x: 40, y: 112, w: W - 80, h: H - 216 }
    if (outline) return tilt(outline.points, outline.rotation, box, { depth: .16, squash: .53, height: .055 })
    return cars.length ? tilt(cars.map(d => [d.car!.x, d.car!.y] as const), 0, box, { depth: .16, squash: .56, height: .055 }) : null
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outline, outline ? 0 : cars.length, phone])
  const chosen = selected.map(n => drivers.find(d => d.number === n)).filter((d): d is LiveDriver => !!d)
  const toggle = (n: string) => setSelected(s => s.includes(n) ? s.filter(x => x !== n) : [...s, n].slice(-2))
  const labelled = new Set(chosen.length ? chosen.map(d => d.number) : cars.filter(d => d.position <= (phone ? 6 : 10)).map(d => d.number))
  // the figures follow the last selected car
  const focus = chosen.at(-1), sectors = live ? snap!.fastest?.sectors ?? [] : [], lap = live ? snap!.fastest?.lap : null
  const figure = (label: string, mine: string | null | undefined, best: { time: string; driver: string } | null | undefined) => {
    const t = focus ? mine ?? null : best?.time ?? null, overall = !!t && t === best?.time && (!focus || best.driver === focus.code)
    return <span key={label} className="px-3.25 py-1.75 rounded-[11px] border border-white/10 bg-white/6 text-white/60 text-[11.5px] whitespace-nowrap" {...tip(t && `${label}: ${focus?.code ?? best?.driver}`)}>{label}
      <b className={`ml-1.75 text-[14px] tabular-nums ${!t ? 'text-white/50' : overall ? 'text-[#c795ff]' : focus ? 'text-[#32d74b]' : 'text-white'}`}>{t ?? '–'}</b></span>
  }
  return <div className="wk-stage relative m-2 upto-760:m-0 upto-760:mt-4 min-h-140 upto-760:min-h-115 rounded-[24px] upto-760:rounded-none flex flex-col text-white light:bg-[#0b0d13]">
    <div className="relative z-1 px-4 pt-4 gap-3 flex flex-wrap items-center justify-between">
      {chosen.length ? <button className="chip selection" onClick={() => setSelected([])} aria-label="Show all cars">{chosen.map(d => <span key={d.number} style={{ color: tone(d) }}>{d.code}</span>)}<span aria-hidden="true">✕</span></button>
        : <span className="speed-key [&&]:text-white/65">{mode === 'Speed' ? <>80 <i/> 330 km/h</> : 'Team colours'}</span>}
      <Segments label="Track colouring" options={['Speed', 'Teams'] as const} value={mode} change={setMode}/>
    </div>
      {view ? <svg className="circuit absolute inset-0 size-full [&&]:m-0 [&&]:min-h-0" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${snap?.session.circuit ?? 'Circuit'}: car positions`}
        onClick={e => { if (!(e.target as Element).closest('.car')) setSelected([]) }}>
        {outline && <Road outline={outline} view={view} plain={mode === 'Teams' || chosen.length > 0 || outline.kind === 'outline'} dim={chosen.length > 0}/>}
        {chosen.map(d => {
          const pts = lastLap(trails, d)
          if (pts.length < 2) return null
          const xy = pts.map(q => view.at(q.x, q.y))
          if (chosen.length === 2) return <path key={d.number} d={line(xy)} fill="none" stroke={tone(d)} strokeWidth="5" strokeLinejoin="round" strokeLinecap="round" opacity=".9"/>
          const v = trailSpeeds(pts)
          return <g key={d.number}>{xy.slice(1).map((q, j) => <path key={j} d={line([xy[j], q])} stroke={speedColor(v[j + 1])} strokeWidth="5.5" strokeLinecap="round"/>)}</g>
        })}
        <g data-own-motion=""><Cars cars={cars} trails={trails} lag={lag} view={view} selected={selected} labelled={labelled} tone={tone} toggle={toggle}/></g>
      </svg> : <p className="absolute inset-0 px-10 grid place-items-center text-center text-white/60 text-[14px]">The circuit appears when the session's data arrives.</p>}
    <div className="relative z-1 mt-auto px-4 pb-4 gap-2 flex flex-wrap items-end">
      {[0, 1, 2].map(i => figure(`Sector ${i + 1}`, focus?.best_sectors?.[i], sectors[i]))}{figure('Lap', focus?.best, lap)}
      {outline && <p className="mt-1 basis-full text-[11px] text-white/45">{outline.note}{outline.zones.length ? ` · thin white line: ${year >= 2026 ? 'straight mode' : 'DRS'} zones` : ''}</p>}
    </div>
  </div>
}

/** The road with its height, lit by speed, on the glow under it. */
function Road({ outline, view, plain, dim }: { outline: Outline; view: Tilt; plain: boolean; dim: boolean }) {
  return useMemo(() => {
    const P = outline.points.map(p => view.at(p[0], p[1])), n = P.length, all = line(P) + 'Z', order = P.map((_, i) => i).sort((a, b) => P[a][1] - P[b][1])
    const tone = (i: number) => plain ? '#8f97b8' : speedColor(outline.points[i][2])
    const mid = [P.reduce((a, p) => a + p[0], 0) / n, P.reduce((a, p) => a + p[1], 0) / n]
    const [sx, sy] = P[0], angle = Math.atan2(P[1][1] - sy, P[1][0] - sx) * 180 / Math.PI
    // beside the road, on its outer side
    const beside = (i: number, by: number) => { const a = P[(i + n - 2) % n], b = P[(i + 2) % n], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = (b[1] - a[1]) / l, ny = -(b[0] - a[0]) / l
      const out = (P[i][0] - mid[0]) * nx + (P[i][1] - mid[1]) * ny >= 0 ? 1 : -1; return [P[i][0] + nx * by * out, P[i][1] + ny * by * out] }
    return <g opacity={dim ? .45 : 1} strokeLinejoin="round">
      <path className="blur-[16px]" d={all} transform={`translate(0 ${view.lift + 20})`} fill="none" stroke="#4c5cff" strokeWidth="20" opacity=".45"/>
      {order.map(i => { const a = P[i], b = P[(i + 1) % n]; return <path key={i} d={line([a, b, [b[0], b[1] + view.lift * b[2]], [a[0], a[1] + view.lift * a[2]]]) + 'Z'} fill={tone(i)} opacity=".2"/> })}
      <path d={all} fill="none" stroke="#07080c" strokeWidth="12"/>
      {outline.pit && outline.pit.length > 1 && <path d={line(outline.pit.map(p => view.at(p[0], p[1])))} fill="none" stroke="#fff" strokeWidth="1.2" strokeDasharray="3 4" opacity=".4" strokeLinejoin="round"/>}
      {outline.zones.map(z => <path key={z.kind + z.zone} d={line(zoneIndices(z, n).map(i => beside(i, 10)))} fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" opacity=".5" {...tip((z.kind === 'drs' ? 'DRS zone ' : 'Straight mode zone ') + z.zone)}/>)}
      {plain ? <path d={all} fill="none" stroke="#8f97b8" strokeWidth="5"/> : order.map(i => <path key={i} d={line([P[i], P[(i + 1) % n]])} stroke={tone(i)} strokeWidth="5" strokeLinecap="round"/>)}
      <g transform={`translate(${sx} ${sy}) rotate(${angle})`}>{Array.from({ length: 8 }, (_, i) => <rect key={i} x={(i % 2) * 2.5 - 2.5} y={Math.floor(i / 2) * 4 - 8} width="2.5" height="4" fill={(i + Math.floor(i / 2)) % 2 ? '#fff' : '#111'}/>)}</g>
      {outline.corners.map(c => { const [x, y] = view.at(c.x, c.y), a = Math.atan2(y - mid[1], x - mid[0])
        return <text key={c.label} x={x + Math.cos(a) * 20} y={y + Math.sin(a) * 20 + 3.5} className="fill-white/45 text-[10px] font-semibold tabular-nums">{c.label}</text> })}
    </g>
  }, [outline, view, plain, dim])
}

/** The cars, moved every frame between their timestamped position samples (about 1.5 s behind the newest sample). A flag that would
 *  cover another one rises over it. */
function Cars({ cars, trails, lag, view, selected, labelled, tone, toggle }: {
  cars: LiveDriver[]; trails: Map<string, TrailPoint[]>; lag: RefObject<number | null>; view: Tilt
  selected: string[]; labelled: Set<string>; tone: (d: LiveDriver) => string; toggle: (n: string) => void
}) {
  const [, frame] = useState(0), rise = useRef(new Map<string, number>())
  useEffect(() => {
    let id = 0
    const tick = () => { frame(f => (f + 1) % 1_000_000); id = requestAnimationFrame(tick) }
    id = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(id)
  }, [])
  const t = Date.now() - (lag.current ?? 0) - PLAYBACK_DELAY
  const at = cars.map(d => { const p = positionAt(trails.get(d.number), t) ?? [d.car!.x, d.car!.y], [x, y] = view.at(p[0], p[1]); return { d, x, y } }).sort((a, b) => a.y - b.y)
  const flags: { x: number; y: number }[] = []
  return <>{at.map(({ d, x, y }) => {
    const sel = selected.includes(d.number), c = tone(d), flag = labelled.has(d.number)
    let up = 34
    if (flag) {
      while (up < 150 && flags.some(f => Math.abs(f.x - x) < 45 && Math.abs(f.y - (y - up)) < 23)) up += 6
      flags.push({ x, y: y - up })
      const was = rise.current.get(d.number) ?? up
      up = was + (up - was) * .14; rise.current.set(d.number, up)
    }
    return <g key={d.number} className="car" transform={`translate(${x} ${y})`} opacity={selected.length && !sel ? .3 : d.in_pit ? .55 : 1}
      role="button" tabIndex={0} aria-pressed={sel} aria-label={`${d.code}, P${d.position}${d.in_pit ? ', in the pits' : ''}`}
      onClick={() => toggle(d.number)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(d.number) } }} {...tip({ who: d.code, big: `P${d.position}`, say: d.in_pit ? 'in the pits' : undefined, tone: c })}>
      <circle r="14" fill="transparent"/>
      {flag && <><path d={`M0 0V${-up}`} stroke="#fff" opacity=".55"/><g transform={`translate(0 ${-up})`}><rect x="-21" y="-20" width="42" height="20" rx="7" fill="#0c0e14" stroke={c} strokeWidth="1.5"/><text y="-6" className="fill-white text-[11px] font-[750]">{d.code}</text></g></>}
      <circle r={sel ? 8.5 : flag ? 7 : 5} fill={c} className="[&&]:stroke-white" strokeWidth="2"/>
    </g>
  })}</>
}

function Timing({ snap, lost, season, shades }: StageProps) {
  const current = !!snap && isCurrent(snap), live = !!snap && isLive(snap) && lost == null, year = season ?? new Date().getFullYear()
  const top = (snap?.drivers ?? []).filter(d => d.position >= 1 && d.position <= 10).sort((a, b) => a.position - b.position), fastest = snap?.fastest?.lap ?? null
  return <div className="px-5 pt-5.5 pb-4 border-l border-line bg-black/28 light:bg-black/3 flex flex-col upto-1180:col-span-2 upto-1180:border-l-0 upto-1180:border-t upto-760:col-span-1" role="group" aria-labelledby="timing-title">
    <header className="flex items-baseline justify-between"><h2 id="timing-title" className="text-[17px] font-[680]">Timing</h2>
      <span className="text-muted text-[12.5px]">{!top.length ? 'top 10' : live ? 'top 10' : `${snap!.session.name} · ${current ? 'latest' : 'final'}`}</span></header>
    {!top.length ? <p className="my-auto px-4 py-12 text-center text-muted text-[14px]">The top ten and the fastest lap appear here when a session starts.</p> : <>
      <div className="mt-3.25 mb-2.5 px-3.5 py-2.75 rounded-[14px] border border-[color-mix(in_srgb,var(--fastest)_50%,transparent)] flex items-center justify-between bg-[linear-gradient(100deg,color-mix(in_srgb,var(--fastest)_28%,transparent),color-mix(in_srgb,var(--fastest)_8%,transparent))]">
        <span><small className="block text-muted text-[11.5px]">Fastest so far</small><b className="block text-[15px]">{fastest ? nice(snap!.drivers.find(d => d.code === fastest.driver)?.name) || fastest.driver : '–'}</b></span>
        <strong className="text-[23px] font-[350] tabular-nums text-(color:--fastest)">{fastest?.time ?? '–'}</strong></div>
      <table className="w-full flex-1 border-collapse text-[13.5px] tabular-nums"><thead className="sr-only"><tr><th>Position</th><th>Driver</th><th>Best lap</th><th>Gap</th></tr></thead>
        <tbody>{top.map(d => <tr key={d.number} className="border-t border-line h-10">
          <td className="w-6 text-quiet font-light">{d.position}</td>
          <th scope="row" className="text-left font-normal"><span className="gap-2.5 flex items-center"><i className="tint flex-none w-1 h-4.75 rounded-[2px] bg-(--series)" style={colour(d.team, year, shades(d.code))}/><b>{d.code}</b><small className="truncate text-muted text-[12px]">{nice(d.name).split(' ').slice(1).join(' ') || nice(d.name)}</small></span></th>
          <td className={`text-right ${d.best && d.best === fastest?.time ? 'text-(color:--fastest) font-bold' : ''}`}>{d.best ?? '–'}</td>
          <td className="pl-3 text-right text-muted">{d.position === 1 ? 'leads' : d.gap || '–'}</td></tr>)}</tbody></table></>}
  </div>
}
