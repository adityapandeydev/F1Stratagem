import { useId, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { Link } from 'react-router'
import { Method } from '../ui/Method'
import { alongLap } from '../laps/lapMath'
import { lapCompare } from '../methods/car'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, Loading } from '../ui/States'
import { useWidth } from '../ui/width'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { ChampionshipPicker } from '../championship/ChampionshipPicker'
import { Track } from '../components/Track'
import { KIND_TONES } from './CarProfileViews'
import { useNames } from './names'
import type { CircuitMap } from '../api/types/circuit-map'
import type { EventCorners } from '../api/types/event-corners'
import type { LapTrace } from '../api/types/event-lap-traces'

/** Equal stretches the lap is cut into for the map. */
const MINI = 25
/** A full bar of a duel: seconds in a sector, km/h, points of the lap at full throttle, engine revs. */
const FULL = { sector: .3, speed: 10, throttle: 5, revs: 500 }
/** The chart's heights: speeds, the kinds of section, the gap. */
const TOP = 26, FOOT = 296, STRIP = 312, GAP = 420, HIGH = 505

const interp = (x: number, xs: number[], ys: number[]) => {
  if (x <= xs[0]) return ys[0]
  for (let k = 1; k < xs.length; k++) if (x <= xs[k]) return ys[k - 1] + (ys[k] - ys[k - 1]) * (x - xs[k - 1]) / (xs[k] - xs[k - 1] || 1)
  return ys[ys.length - 1]
}
const lapTime = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(3).padStart(6, '0')}`

/** A side of the comparison: its name in full and short, and what stands under it. */
export type Side = { name: string; short: string; under: string }

/** Two drivers' measured laps on one distance axis: speed, the time gap building up, who was quicker where, and the lap's figures. */
export function LapCompare({ d, year, session, map }: { d: EventCorners; year: number; session: 'qualifying' | 'sprint_qualifying'; map: CircuitMap | null }) {
  const [pick, setPick] = useState<[string, string]>([d.drivers[0]?.driver.code ?? '', d.drivers[1]?.driver.code ?? ''])
  const state = useApi(signal => api.lapTraces(d.event.event_key, session, pick.map(p => p.toLowerCase()), signal), [d.event.event_key, session, pick[0], pick[1]])
  const names = useNames(d.event.event_key)
  const options = d.drivers.map(o => ({ id: o.driver.code, label: `${o.driver.code} · ${teamDisplayName(o.driver.team.name, year)}` }))
  const set = (k: 0 | 1) => (code: string) => setPick(p => (k === 0 ? [code, p[1]] : [p[0], code]))
  const traces = state.status === 'ok' ? pick.map(c => state.data.traces.find(t => t.driver.code === c)).filter((t): t is LapTrace => !!t) : []
  const side = (t: LapTrace): Side => { const n = names.get(t.driver.id)
    return { name: n ? `${n.given} ${n.family}` : t.driver.code, short: n?.family ?? t.driver.code, under: teamDisplayName(t.driver.team.name, year) } }
  const picker = (k: 0 | 1) => { const x = d.drivers.find(o => o.driver.code === pick[k])
    return <div className="analysis-pickers cp-pick-end"><ChampionshipPicker docked={false} label={k === 0 ? 'First driver' : 'Second driver'}
      caption={(x && names.get(x.driver.id)?.family) ?? (pick[k] || 'Pick a driver')} value={pick[k]} options={options.filter(o => o.id !== pick[1 - k])} onChange={set(k)}/></div> }
  return <Card className="champ-full" eyebrow={`This race · ${session === 'qualifying' ? 'qualifying' : 'sprint qualifying'} · any two drivers`} title="Two laps compared"
    actions={<div className="gap-3 flex items-center">{picker(0)}<span className="text-muted text-[13px]">against</span>{picker(1)}</div>}>
    {traces.length === 2 && <Link className="mb-3 inline-flex items-center gap-1.5 text-[13px] font-semibold text-muted hover:text-ink" to={`/laps?y=${year}&e=${d.event.event_key}&l=${traces.map(t => `${session === 'qualifying' ? 'q' : 'sq'}:B${t.driver.number}`).join(',')}`}>Ride along these two laps <span aria-hidden="true">→</span></Link>}
    {state.status === 'loading' ? <Loading shape="lines"/>
      : traces.length < 2 ? <Empty>Both laps are needed: pick two measured drivers.</Empty>
      : <Compare a={traces[0]} b={traces[1]} sides={[side(traces[0]), side(traces[1])]} d={d} year={year} map={map}/>}
    <Method m={lapCompare} c={{ mini: MINI }} lead="Between the lines: the colour of the quicker car. Point at the chart for the speeds and the gap there."/>
  </Card>
}

/** Two laps over each other: who, by how much, where on the lap, and in which figures. */
export function Compare({ a: first, b: second, sides, d, year, map }: { a: LapTrace; b: LapTrace; sides: [Side, Side]; d: EventCorners; year: number; map: CircuitMap | null }) {
  const [at, setAt] = useState<number | null>(null)
  const [a, b] = useMemo(() => [first, second].map(t => ({ ...t, time_s: alongLap(t.speed.map((_, k) => k * t.step_m), t.time_s, t.speed, d.length_m ?? 0, t.lap_time_s).t.slice(0, t.speed.length) })), [first, second, d.length_m])
  const same = a.driver.team.name === b.driver.team.name
  const styles = [colour(a.driver.team.name, year), colour(b.driver.team.name, year, same ? 1 : 0)]
  const n = Math.min(a.speed.length, b.speed.length), length = (n - 1) * a.step_m
  const dist = useMemo(() => Array.from({ length: n }, (_, k) => k * a.step_m), [n, a.step_m])
  const between = b.lap_time_s - a.lap_time_s
  // sector times from the traces (the last sector ends at the official lap time)
  const cuts = [0, ...[d.sector1_m, d.sector2_m].filter((s): s is number => s != null).map(s => s / (d.length_m ?? length) * length)]
  const when = (t: LapTrace, m: number) => interp(m, dist, t.time_s.slice(0, n))
  const sector = (t: LapTrace, k: number) => (k + 1 < cuts.length ? when(t, cuts[k + 1]) : t.lap_time_s) - when(t, cuts[k])
  const full = (t: LapTrace) => t.throttle.length ? t.throttle.slice(0, n).filter(v => v >= 98).length / Math.min(n, t.throttle.length) * 100 : null
  // who was quicker in each equal stretch of the lap
  const mini = useMemo(() => Array.from({ length: MINI }, (_, k) => {
    const [m0, m1] = [k / MINI * length, (k + 1) / MINI * length]
    const ta = interp(m1, dist, a.time_s.slice(0, n)) - interp(m0, dist, a.time_s.slice(0, n)), tb = interp(m1, dist, b.time_s.slice(0, n)) - interp(m0, dist, b.time_s.slice(0, n))
    return { who: Math.abs(ta - tb) < .0005 ? null : ta < tb ? 0 : 1, gain: Math.abs(ta - tb) }
  }), [a, b, dist, length, n])
  const most = Math.max(...mini.map(m => m.gain), 1e-6)
  const stretches = useMemo(() => mini.map((m, k) => ({ id: k, from: k / MINI, to: (k + 1) / MINI, ...(m.who == null ? { tone: 'var(--track-road)' } : { style: styles[m.who] }),
    tip: { who: `Stretch ${k + 1} of ${MINI}`, duel: { a: sides[0].short, b: sides[1].short, to: (m.who === 1 ? -1 : m.who === 0 ? 1 : 0) * m.gain / most, tones: [styles[0], styles[1]] as [CSSProperties, CSSProperties] },
      say: m.who == null ? 'level' : `${sides[m.who].short} quicker by ${m.gain.toFixed(3)} s` } })), [mini]) // eslint-disable-line react-hooks/exhaustive-deps
  const wins = [0, 1].map(w => mini.filter(m => m.who === w).length), lead = wins[0] >= wins[1] ? 0 : 1
  const duels: [label: string, a: number | null, b: number | null, say: (v: number) => string, full: number, low?: boolean][] = [
    ...(cuts.length === 3 ? [0, 1, 2].map(k => [`Sector ${k + 1}`, sector(a, k), sector(b, k), (v: number) => v.toFixed(3), FULL.sector, true] as [string, number, number, (v: number) => string, number, boolean]) : []),
    ['Top speed', Math.round(a.top_speed), Math.round(b.top_speed), v => `${v} km/h`, FULL.speed],
    ['Full throttle', full(a), full(b), v => `${v.toFixed(1)} %`, FULL.throttle],
    ['Highest revs', a.top_rpm && Math.round(a.top_rpm), b.top_rpm && Math.round(b.top_rpm), v => v.toLocaleString('en-GB'), FULL.revs]]
  const who = (k: 0 | 1, t: LapTrace) => <div className={`tint min-w-0 px-4 py-0.5 ${k ? 'text-right border-r-4' : 'border-l-4'} border-(color:--series) upto-600:px-2.5`} style={styles[k]}>
    <p className="text-[clamp(17px,2vw,27px)] font-[720] tracking-[-.02em] leading-tight">{sides[k].name}</p>
    <p className="mt-1 text-muted text-[13px]">{sides[k].under} · <b className="text-ink tabular-nums whitespace-nowrap">{lapTime(t.lap_time_s)}</b></p></div>
  return <>
    <div className="mt-2 mb-5 gap-3 grid grid-cols-[1fr_auto_1fr] items-center">{who(0, a)}
      <div className="text-center"><p className="text-[clamp(32px,4vw,52px)] font-extralight tracking-[-.04em] leading-none tabular-nums">{Math.abs(between).toFixed(3)}<small className="ml-0.5 text-[.42em] tracking-normal">s</small></p>
        <p className="mt-1.5 text-muted text-[12.5px]">between them<span className="upto-600:hidden"> at the line</span></p></div>{who(1, b)}</div>
    <Lines a={a} b={b} sides={sides} styles={styles} dashed={same} d={d} dist={dist} between={between} at={at} setAt={setAt}/>
    <div className="mt-8 gap-8.5 grid grid-cols-2 items-center [&&]:upto-1000:grid-cols-[minmax(0,1fr)]">
      <div className="min-w-0"><p className="mb-2 text-[14px] font-bold">Where each was quicker <span className="ml-2 text-muted text-[12.5px] font-normal">{wins[0] === wins[1] ? `${wins[0]} stretches of the lap each` : `${sides[lead].short} in ${wins[lead]} of ${MINI} stretches`}</span></p>
        {map && map.kind !== 'outline' ? <Track map={map} label="The circuit in the colour of the quicker driver" stretches={stretches} spot={at == null ? null : at / (n - 1)}/> : <Empty>No map of this layout yet.</Empty>}</div>
      <dl>{duels.map(([label, va, vb, say, whole, low]) => va == null || vb == null ? null
        : <Duel key={label} label={label} a={say(va)} b={say(vb)} by={(vb - va) * (low ? -1 : 1) / whole} styles={styles}/>)}</dl>
    </div>
  </>
}

/** A figure of both, with a bar to the side of the one it favours; `by` from -1 (the first) to 1 (the second). */
function Duel({ label, a, b, by, styles }: { label: string; a: string; b: string; by: number; styles: CSSProperties[] }) {
  const bar = (k: 0 | 1): ReactNode => <span className="relative overflow-hidden rounded-[5px] h-2.25 bg-surface">{(k ? by > 0 : by < 0) &&
    <i className={`tint absolute inset-y-0 rounded-[5px] bg-(color:--series) ${k ? 'left-0' : 'right-0'}`} style={{ ...styles[k], width: `${Math.max(3, Math.min(100, Math.abs(by) * 100))}%` }}/>}</span>
  return <div className="py-2.5 gap-3 grid grid-cols-[84px_1fr_104px_1fr_84px] upto-600:grid-cols-[72px_1fr_82px_1fr_72px] upto-600:gap-2 items-center border-t border-line text-[14px] first:border-t-0">
    <dd className={`font-bold tabular-nums whitespace-nowrap ${by < 0 ? 'text-(color:--fastest)' : ''}`}>{a}</dd>{bar(0)}<dt className="text-center text-muted text-[12.5px]">{label}</dt>{bar(1)}
    <dd className={`text-right font-bold tabular-nums whitespace-nowrap ${by > 0 ? 'text-(color:--fastest)' : ''}`}>{b}</dd></div>
}

/** The two speeds along the lap, filled in the colour of the quicker one; under them the kinds of section and who was ahead. */
function Lines({ a, b, sides, styles, dashed, d, dist, between, at, setAt }: { a: LapTrace; b: LapTrace; sides: [Side, Side]; styles: CSSProperties[]; dashed: boolean; d: EventCorners; dist: number[]; between: number; at: number | null; setAt: (k: number | null) => void }) {
  const [el, W] = useWidth<SVGSVGElement>(340, 1400), id = useId(), n = dist.length, length = dist[n - 1], scale = length / (d.length_m ?? length)
  const drawing = useMemo(() => {
    const va = a.speed.slice(0, n), vb = b.speed.slice(0, n)
    const lo = Math.min(...va, ...vb), hi = Math.max(...va, ...vb)
    const x = (m: number) => m / length * W, y = (v: number) => FOOT - (v - lo) / (hi - lo || 1) * (FOOT - TOP - 20)
    const line = (p: number[][]) => 'M' + p.map(q => q.map(v => v.toFixed(1)).join(',')).join('L')
    const pa = va.map((v, k) => [x(dist[k]), y(v)]), pb = vb.map((v, k) => [x(dist[k]), y(v)])
    // the area between the lines, cut where they cross
    const fills: { who: number; d: string }[] = []
    let last: number[] | null = null
    for (let i = 0; i < n - 1;) {
      const up = Math.sign(va[i] - vb[i]) || Math.sign(va[i + 1] - vb[i + 1])
      let j = i + 1
      while (j < n && (Math.sign(va[j] - vb[j]) || up) === up) j++
      const s = pa.slice(i, j), e = pb.slice(i, j)
      if (j < n) { const da = va[j - 1] - vb[j - 1], db = va[j] - vb[j], f = da / (da - db || 1), q = [pa[j - 1][0] + (pa[j][0] - pa[j - 1][0]) * f, pa[j - 1][1] + (pa[j][1] - pa[j - 1][1]) * f]; s.push(q); e.push(q) }
      if (last) { s.unshift(last); e.unshift(last) }
      last = j < n ? s.at(-1)! : null
      fills.push({ who: up >= 0 ? 0 : 1, d: line([...s, ...e.reverse()]) + 'Z' })
      i = j
    }
    // the timing points of a lap jitter by hundredths: each figure is the mean over 160 m, and the last is the lap times' difference
    const raw = dist.map((_, k) => b.time_s[k] - a.time_s[k])
    const gap = raw.map((_, k) => { const w = Math.min(8, k, n - 1 - k), s = raw.slice(k - w, k + w + 1); return s.reduce((p, v) => p + v, 0) / s.length })
    gap[n - 1] = between
    const widest = Math.max(.05, ...gap.map(Math.abs)), gy = (g: number) => GAP - g / widest * 62
    const pg = gap.map((g, k) => [x(dist[k]), gy(g)])
    const ticks = [100, 200, 300].filter(v => v > lo && v < hi + 10)
    // the numbers of the turns, moved apart where they stand close
    let from = -Infinity
    const turns = d.turns.filter(t => W > 760 || t.kind !== 'flat').map(t => ({ name: t.turn, x: x(t.distance_m * scale) })).map(t => { const lx = Math.max(t.x, from + 7 + t.name.length * 7); from = lx; return { ...t, lx } })
    const over = Math.max(0, from - (W - 6))
    return { x, y, gy, gap, ticks, turns: turns.map(t => ({ ...t, lx: t.lx - (over && t.x > W * .8 ? over : 0) })), fills, a: line(pa), b: line(pb), g: line(pg), end: pg[n - 1] }
  }, [a, b, d, dist, n, length, scale, W, between])
  const { x, y, gy } = drawing
  const point = (clientX: number) => { const r = el.current!.getBoundingClientRect(); setAt(Math.max(0, Math.min(n - 1, Math.round((clientX - r.left) / r.width * (n - 1))))) }
  const key = (e: { key: string; preventDefault: () => void }) => { const step = { ArrowRight: 5, ArrowLeft: -5 }[e.key]; if (step) { e.preventDefault(); setAt(Math.max(0, Math.min(n - 1, (at ?? 0) + step))) } else if (e.key === 'Escape') setAt(null) }
  const label = Math.abs(between).toFixed(3) + ' s at the line', ahead = between >= 0
  const fill = (part: string, k: number) => <g className="tint" style={styles[k]} clipPath={`url(#${id}${part})`}><path d={`${drawing.g}L${W} ${GAP}L0 ${GAP}Z`} className="fill-(color:--series)" opacity=".5"/></g>
  const m = at == null ? 0 : dist[at], g = at == null ? 0 : drawing.gap[at], turn = at == null ? undefined : d.turns.find(t => Math.abs(t.distance_m * scale - m) < 60)
  const box = 178, bx = at == null ? 0 : x(m) > W - box - 20 ? x(m) - box - 12 : x(m) + 12
  return <svg ref={el} className="block w-full h-auto touch-pan-y outline-none focus-visible:outline-2" viewBox={`0 0 ${W} ${HIGH}`} role="img" tabIndex={0} aria-label={`Speed along the lap and the gap, ${sides[0].name} against ${sides[1].name}`}
    onPointerMove={e => point(e.clientX)} onPointerDown={e => point(e.clientX)} onPointerLeave={() => setAt(null)} onBlur={() => setAt(null)} onKeyDown={key}>
    <defs><clipPath id={id + 'up'}><rect x="0" y="330" width={W} height={GAP - 330}/></clipPath><clipPath id={id + 'down'}><rect x="0" y={GAP} width={W} height={HIGH - GAP}/></clipPath></defs>
    {drawing.ticks.map(v => <g key={v}><path d={`M0 ${y(v)}H${W}`} className="stroke-line"/><text y={y(v) - 6} className="cp-axis [paint-order:stroke] stroke-canvas stroke-[3px]">{v}{v === drawing.ticks.at(-1) ? ' km/h' : ''}</text></g>)}
    {drawing.turns.map(t => <g key={t.name}><path d={`M${t.x} 18V${HIGH - 8}`} className="stroke-line"/><text x={t.lx} y="11" textAnchor="middle" className="fill-ink text-[12px] font-[650]">{t.name}</text></g>)}
    {drawing.fills.map((f, k) => <g key={k} className="tint" style={styles[f.who]}><path d={f.d} className="fill-(color:--series)" opacity=".5"/></g>)}
    {([['b', 1], ['a', 0]] as const).map(([l, k]) => <g key={l} className="tint" style={styles[k]}><path d={drawing[l]} className="fill-none stroke-(color:--series) stroke-[2.2px] [stroke-linejoin:round]" strokeDasharray={dashed && k ? '6 4' : undefined}/></g>)}
    {d.sections.map(s => <rect key={s.index} x={x(s.start_m * scale) + 1} y={STRIP} width={Math.max(2, x((s.end_m - s.start_m) * scale) - 2)} height="6" rx="3" fill={KIND_TONES[s.kind]}/>)}
    {fill('up', 0)}{fill('down', 1)}
    <path d={`M0 ${GAP}H${W}`} className="stroke-muted" opacity=".5"/><path d={drawing.g} className="fill-none stroke-ink stroke-[1.8px] [stroke-linejoin:round]"/>
    <text y={GAP - 72} className="fill-ink text-[12.5px] font-[650]">{sides[0].short} ahead ↑</text><text y={GAP + 76} className="fill-ink text-[12.5px] font-[650]">{sides[1].short} ahead ↓</text>
    <circle cx={W - 5} cy={drawing.end[1]} r="5" className="fill-ink"/>
    {at == null ? <text x={W} y={GAP + (ahead ? -72 : 76)} textAnchor="end" className="fill-ink text-[13px] font-bold">{label}</text> : <g pointerEvents="none">
      <path d={`M${x(m)} 18V${HIGH - 8}`} className="stroke-ink" opacity=".6"/>
      {[a, b].map((t, k) => <g key={k} className="tint" style={styles[k]}><circle cx={x(m)} cy={y(t.speed[at])} r="4.5" className="fill-(color:--series) stroke-canvas stroke-2"/></g>)}<circle cx={x(m)} cy={gy(g)} r="4" className="fill-ink"/>
      <g transform={`translate(${bx} 196)`}><rect width={box} height="92" rx="12" className="fill-dialog stroke-line"/>
        <text x="13" y="21" className="fill-muted text-[11.5px]">{turn ? `Turn ${turn.turn} · ` : ''}{Math.round(m / scale).toLocaleString('en-GB')} m</text>
        {[a, b].map((t, k) => <g key={k} className="tint" style={styles[k]} transform={`translate(13 ${41 + 18 * k})`}><rect y="-9" width="3" height="11" rx="1.5" className="fill-(color:--series)"/><text x="9" className="fill-ink text-[12.5px] font-[650]">{sides[k].short}</text>
          <text x={box - 26} textAnchor="end" className="fill-ink text-[12.5px] tabular-nums">{Math.round(t.speed[at])} km/h</text></g>)}
        <text x="13" y="81" className="fill-ink text-[12.5px]">{Math.abs(g) < .0005 ? 'level so far' : `${sides[g > 0 ? 0 : 1].short} ahead by`}</text>{Math.abs(g) >= .0005 && <text x={box - 13} y="81" textAnchor="end" className="fill-ink text-[12.5px] font-bold tabular-nums">{Math.abs(g).toFixed(3)} s</text>}</g></g>}
  </svg>
}
