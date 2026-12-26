import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { getJson } from '../api/client'
import type { CircuitMap } from '../api/types/circuit-map'
import type { CircuitRain } from '../api/types/circuit-rain'
import { Segments } from '../championship/Segments'
import { Road } from '../components/Track'
import { useTheme } from '../components/ThemeSwitch'
import { mapNote, speedColor, tilt, type Tilt } from '../components/circuit'
import { colour } from '../championship/standings'
import { teamColourByName } from '../theme/teamColours'
import { clockTime, dayTime } from '../ui/time'
import { usePhone } from '../ui/phone'
import { tip, type TipParts } from '../ui/tip'
import { seasonCalendar } from './calendar'
import { isCurrent, isLive, isRace, lastLap, PLAYBACK_DELAY, playTo, positionAt, raceControl, secondsLeft, trackState, useNow, type LiveDriver, type LiveSnapshot, type TrailPoint } from './live'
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
/** The side the wind comes from, of its direction in degrees. */
const side = (deg: number) => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(deg / 45) % 8]
const one = (v: number | null | undefined, unit: string, digits = 0) => v == null ? '–' : v.toFixed(digits) + unit

export type StageProps = {
  snap: LiveSnapshot | null; trails: Map<string, TrailPoint[]>; lag: RefObject<number | null>; lost: number | null
  season?: number; round?: number; rain: CircuitRain | null | undefined
  shades: Shades
  /** the session that comes next, while none runs */
  next: { name: string; at: number } | null
  /** a session whose time has come while the feed has nothing of it yet */
  late?: string
}

/** The live session on one stage: its clock and the weather, the circuit with the cars, and the top ten. */
export function Stage(p: StageProps) {
  return <section className="card relative overflow-hidden [&.card]:p-0 grid grid-cols-[minmax(0,238px)_minmax(0,1fr)_minmax(0,372px)] upto-1180:grid-cols-[minmax(0,220px)_minmax(0,1fr)] upto-760:grid-cols-1" aria-label="Live timing">
    <Clock {...p}/><Circuit {...p}/><Timing {...p}/>
  </section>
}

function Clock({ snap, lost, next, rain, late }: StageProps) {
  const now = useNow(), current = !!snap && isCurrent(snap), live = !!snap && isLive(snap), at = lost ?? now
  const w = current ? snap.weather : null, wet = rainNow(rain, w ? w.rain : null)
  let label: string, big: string, said: string, part: number | null = null, under: string | null = null
  const over = current && snap.session.status === 'Finished', q = current && !live ? snap.qualifying : null
  // its time has come but it does not run yet
  const soon = late ?? (current && !over && next?.name !== snap.session.name ? snap.session.name : null)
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
  } else if (q && (over ? q.part < 3 : q.part > 1)) {
    // the break between two parts of qualifying
    label = `${partName(snap!.session.name, q.part)} · ${over ? 'over' : 'about to start'}`; big = '--:--'; said = label; under = over ? `${partName(snap!.session.name, q.part + 1)} is next` : null
  } else if (next && !soon) {
    const left = Math.max(0, (next.at - now) / 1000), days = Math.floor(left / 86400)
    label = `${next.name} in`; big = `${days ? days + 'd ' : ''}${pad(left % 86400 / 3600)}:${pad(left % 3600 / 60)}${days ? '' : ':' + pad(left % 60)}`
    said = `${days} days, ${Math.floor(left % 86400 / 3600)} hours and ${Math.floor(left % 3600 / 60)} minutes`; under = dayTime(next.at)
  } else { label = soon ? `${soon} · about to start` : over ? snap.session.name : 'The weekend'; big = soon ? '--:--' : 'Over'; said = big; under = soon || over ? null : 'Every session has been run' }
  const cars = current ? snap.drivers.filter(d => onCircuit(d) && d.car!.status === 'OnTrack' && !d.in_pit).length : null
  const flag = live && lost == null ? trackState(snap.track_status.code) : null
  const word = current && lost == null ? raceControl(snap) : null
  const from = w?.wind_speed && w.wind_dir != null ? side(w.wind_dir) : null
  const lines: [string, string, string?, string?][] = [['Track', one(w?.track, '°', 1)], ['Air', one(w?.air, '°', 1)], ['Humidity', one(w?.humidity, ' %')], ['Pressure', one(w?.pressure, ' hPa')],
    ['Wind', one(w?.wind_speed, ' m/s', 1), from ? `from ${Math.round(w!.wind_dir!)}°, 0° is north` : undefined, from ? `from ${from}` : undefined], ['Rain', wet.value, wet.what]]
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
      {word && <div><p className="flex justify-between"><b>Race control</b><span className="tabular-nums">{clockTime(word.at)}</span></p><p className="mt-1 min-h-[2lh] line-clamp-3 text-[12.5px] leading-snug" {...tip(word.text)}>{word.text}</p></div>}
    </div>
    <dl className="mt-auto">{lines.map(([k, v, what, more]) => <div key={k} className="py-2 border-t border-line flex justify-between items-baseline text-[13px] text-muted" {...tip(current || k === 'Rain' ? what : 'Measured during a session')}>
      <dt>{k}</dt><dd className="text-ink text-[19px] tabular-nums">{more && <small className="mr-2 text-muted text-[12.5px]">{more}</small>}{v}</dd></div>)}</dl>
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
  const theme = useTheme(), tone = (d: LiveDriver) => teamColourByName(d.team ?? '', year, theme, shades(d.code))
  const view = useMemo(() => {
    const box = phone ? { x: 26, y: 104, w: W - 52, h: H - 300 } : { x: 40, y: 112, w: W - 80, h: H - 216 }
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
    return <span key={label} className="px-3.25 py-1.75 rounded-[11px] border border-white/10 light:border-line bg-white/6 light:bg-surface text-white/60 light:text-muted text-[11.5px] whitespace-nowrap" {...tip(t && `${label}: ${focus?.code ?? best?.driver}`)}>{label}
      <b className={`ml-1.75 text-[14px] tabular-nums ${!t ? 'text-white/50 light:text-quiet' : overall ? 'text-[#c795ff] light:text-(--fastest)' : focus ? 'text-(--personal)' : 'text-white light:text-ink'}`}>{t ?? '–'}</b></span>
  }
  return <div className="wk-stage relative m-2 upto-760:m-0 upto-760:mt-4 min-h-140 upto-760:min-h-115 rounded-[24px] upto-760:rounded-none flex flex-col text-white light:text-ink">
    <div className="relative z-1 px-4 pt-4 gap-3 flex flex-wrap items-center justify-between">
      {chosen.length ? <button className="chip selection" onClick={() => setSelected([])} aria-label="Show all cars">{chosen.map(d => <span key={d.number} style={{ color: tone(d) }}>{d.code}</span>)}<span aria-hidden="true">✕</span></button>
        : <span className="speed-key [&&]:text-white/65 light:[&&]:text-muted">{mode === 'Speed' ? <>80 <i/> 330 km/h</> : 'Team colours'}</span>}
      <Segments label="Track colouring" options={['Speed', 'Teams'] as const} value={mode} change={setMode}/>
    </div>
      {view ? <svg className="circuit absolute inset-0 size-full [&&]:m-0 [&&]:min-h-0" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${snap?.session.circuit ?? 'Circuit'}: car positions`}
        onClick={e => { if (!(e.target as Element).closest('.car')) setSelected([]) }}>
        {outline && <g opacity={chosen.length ? .45 : 1} className="track"><Road points={outline.points} view={view} width={W} pit={outline.pit} zones={outline.zones} turns={outline.corners}
          speed={mode === 'Speed' && !chosen.length && outline.kind !== 'outline'}/></g>}
        {chosen.map(d => {
          const pts = lastLap(trails, d)
          if (pts.length < 2) return null
          const xy = pts.map(q => view.at(q.x, q.y))
          if (chosen.length === 2) return <path key={d.number} d={line(xy)} fill="none" stroke={tone(d)} strokeWidth="5" strokeLinejoin="round" strokeLinecap="round" opacity=".9"/>
          const v = trailSpeeds(pts)
          return <g key={d.number}>{xy.slice(1).map((q, j) => <path key={j} d={line([xy[j], q])} stroke={speedColor(v[j + 1])} strokeWidth="5.5" strokeLinecap="round"/>)}</g>
        })}
        <g data-own-motion=""><Cars cars={cars} trails={trails} lag={lag} view={view} selected={selected} labelled={labelled} tone={tone} toggle={toggle}/></g>
      </svg> : <p className="absolute inset-0 px-10 grid place-items-center text-center text-white/60 light:text-muted text-[14px]">The circuit appears when the session's data arrives.</p>}
    <div className="relative z-1 mt-auto px-4 pb-4 gap-2 flex flex-wrap items-end">
      {[0, 1, 2].map(i => figure(`Sector ${i + 1}`, focus?.best_sectors?.[i], sectors[i]))}{figure('Lap', focus?.best, lap)}
      {outline && <p className="mt-1 basis-full text-[11px] text-white/45 light:text-quiet">{outline.note}{outline.zones.length ? ` · thin line beside the track: ${year >= 2026 ? 'straight mode' : 'DRS'} zones` : ''}</p>}
    </div>
  </div>
}

/** The cars, moved every frame on a smooth path through their timestamped position samples (about 3 s behind the newest sample). A flag that would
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
  const shown = useRef<{ t: number; at: number } | null>(null), wall = performance.now(), before = shown.current
  const t = playTo(before?.t ?? null, Date.now() - (lag.current ?? 0) - PLAYBACK_DELAY, before ? wall - before.at : 0); shown.current = { t, at: wall }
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
      {flag && <><path d={`M0 0V${-up}`} stroke="var(--track-line)" opacity=".55"/><g transform={`translate(0 ${-up})`}><rect x="-21" y="-20" width="42" height="20" rx="7" fill="var(--track-flag)" stroke={c} strokeWidth="1.5"/><text y="-6" className="fill-white light:fill-ink text-[11px] font-[750]">{d.code}</text></g></>}
      <circle r={sel ? 8.5 : flag ? 7 : 5} fill={c} className="[&&]:stroke-white" strokeWidth="2"/>
    </g>
  })}</>
}

/** What the feed says of a driver besides the place and the best lap. */
const more = (d: LiveDriver, race: boolean): TipParts => {
  const age = Number(d.tyre?.age), best = d.best_sectors?.filter(Boolean).length === 3 ? d.best_sectors.join('  ') : null
  return { who: nice(d.name) || d.code, side: d.team ?? undefined, say: d.retired ? 'out' : d.in_pit ? 'in the pits' : undefined, tyre: d.tyre?.compound ? { compound: d.tyre.compound, text: Number.isFinite(age) ? `${age} ${age === 1 ? 'lap' : 'laps'} old` : undefined } : undefined,
    rows: [...(d.last ? [['Last lap', d.last] as const] : []), ...(best ? [['Best sectors', best] as const] : []), ...(d.laps != null ? [['Laps', d.laps] as const] : []), ...(race && d.pits != null ? [['Stops', d.pits] as const] : [])] }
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
        <tbody>{top.map(d => <tr key={d.number} className="border-t border-line h-10" {...tip(more(d, isRace(snap!)))}>
          <td className="w-6 text-quiet font-light">{d.position}</td>
          <th scope="row" className="text-left font-normal"><span className="gap-2.5 flex items-center"><i className="tint flex-none w-1 h-4.75 rounded-[2px] bg-(--series)" style={colour(d.team, year, shades(d.code))}/><b>{d.code}</b><small className="truncate text-muted text-[12px]">{nice(d.name).split(' ').slice(1).join(' ') || nice(d.name)}</small></span></th>
          <td className={`text-right ${d.best && d.best === fastest?.time ? 'text-(color:--fastest) font-bold' : ''}`}>{d.best ?? '–'}</td>
          <td className="pl-3 text-right text-muted">{d.position === 1 && (d.best || isRace(snap!)) ? 'leads' : d.gap || '–'}</td></tr>)}</tbody></table></>}
  </div>
}
