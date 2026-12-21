import { useId, useState, type CSSProperties } from 'react'
import type { Neutralisation } from '../api/types/event-race-events'
import { ChampionshipPicker } from '../championship/ChampionshipPicker'
import { colour } from '../championship/standings'
import { storyStints } from '../methods/race'
import { sheet } from '../share/sheet'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { usePhone } from '../ui/phone'
import { Empty } from '../ui/States'
import { tip } from '../ui/tip'
import { fmtLap, type Driver, type Lap } from './RaceStoryViews'
import { TYRE_CODES, TYRE_NAMES, count } from './Tyre'

const WIDE = { W: 1282, left: 56, right: 14, plot: 262, font: 13, side: 58, strip: 26 }
const NARROW: typeof WIDE = { W: 440, left: 40, right: 4, plot: 230, font: 12, side: 44, strip: 22 }
/** Under this difference a lap two drivers are level. */
const LEVEL = .05

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length
const cleanTimes = (laps: Lap[]) => laps.filter(l => l.clean && l.time != null).map(l => l.time!)
const tyre = (c: string | null) => TYRE_NAMES[(c ?? '').toUpperCase()] ?? 'Unknown'
const wide = (s: string, font: number) => s.length * font * .56

type Stint = { from: number; to: number; laps: Lap[] }
/** The laps on one set of tyres. */
function stintsOf(d: Driver): Stint[] {
  const out: Stint[] = []
  for (const l of d.laps) { const last = out.at(-1); if (last && last.laps[0].stint === l.stint) { last.to = l.lap; last.laps.push(l) } else out.push({ from: l.lap, to: l.lap, laps: [l] }) }
  return out
}

/** The stretches where neither driver changed tyres, each summed up from the laps both drove clean. */
function phasesOf(a: Driver, b: Driver, common: number[]) {
  const out: { from: number; to: number; laps: number[] }[] = []
  const set = (n: number) => `${a.byLap.get(n)!.stint}|${b.byLap.get(n)!.stint}`
  for (const n of common) { const last = out.at(-1); if (last && set(last.from) === set(n) && last.to === n - 1) { last.to = n; last.laps.push(n) } else out.push({ from: n, to: n, laps: [n] }) }
  return out.map(p => {
    const both = p.laps.map(n => [a.byLap.get(n)!, b.byLap.get(n)!] as const).filter(([x, y]) => x.clean && y.clean && x.time != null && y.time != null)
    const ta = cleanTimes(p.laps.map(n => a.byLap.get(n)!)), tb = cleanTimes(p.laps.map(n => b.byLap.get(n)!)), diff = both.map(([x, y]) => y.time! - x.time!)
    return { ...p, n: both.length, by: diff.length ? mean(diff) : 0, ta, tb, wonA: diff.filter(v => v > 0).length, wonB: diff.filter(v => v < 0).length, tyreA: a.byLap.get(p.from)!.compound, tyreB: b.byLap.get(p.from)!.compound }
  }).filter(p => p.n >= 3)
}

/** Two drivers through the race: the gap between them on the road, the tyres each was on, and who was quicker, all on the same laps. */
export function Duel({ drivers, ends, year, neutral, names, race }: { drivers: Driver[]; ends: Map<string, string>; year: number; neutral: Neutralisation[]; names: Map<string, string>; race: string }) {
  const [first, setFirst] = useState(drivers[0]?.id ?? ''), [second, setSecond] = useState(drivers[1]?.id ?? '')
  const a = drivers.find(d => d.id === first), b = drivers.find(d => d.id === second)
  const common = a && b && a !== b ? a.laps.filter(l => b.byLap.has(l.lap)).map(l => l.lap) : [], phases = a && b ? phasesOf(a, b, common) : []
  const pick = (value: string, other: string, set: (v: string) => void, label: string) => <span className="year-range relative"><ChampionshipPicker docked={false} label={label} caption={drivers.find(d => d.id === value)?.code ?? '–'} value={value}
    options={drivers.filter(d => d.id !== other).map(d => ({ id: d.id, label: d.code }))} onChange={set}/></span>
  return <Card className="champ-full" eyebrow={`Two drivers · ${race}`} title="Stint by stint" table={a && b ? sheet(phases, { 'From lap': p => p.from, 'To lap': p => p.to, [`${a.code}'s tyre`]: p => tyre(p.tyreA), [`${b.code}'s tyre`]: p => tyre(p.tyreB), 'Laps both clean': p => p.n,
      Quicker: p => p.by > 0 ? a.code : b.code, 'By (s a lap)': p => Math.abs(p.by), [`${a.code}'s average (s)`]: p => p.ta.length ? mean(p.ta) : null, [`${b.code}'s average (s)`]: p => p.tb.length ? mean(p.tb) : null, [`Laps won by ${a.code}`]: p => p.wonA, [`Laps won by ${b.code}`]: p => p.wonB }) : false}
    actions={<span className="gap-2.5 inline-flex items-center text-muted text-[13px]">{pick(first, second, setFirst, 'First driver')}<span data-screen="">against</span>{pick(second, first, setSecond, 'Second driver')}</span>}>
    {!a || !b || !common.length ? <Empty>These two drove no lap of this race together.</Empty> : <Both a={a} b={b} ends={ends} common={common} phases={phases} year={year} neutral={neutral} names={names}/>}
  </Card>
}

function Both({ a, b, ends, common, phases, year, neutral, names }: { a: Driver; b: Driver; ends: Map<string, string>; common: number[]; phases: ReturnType<typeof phasesOf>; year: number; neutral: Neutralisation[]; names: Map<string, string> }) {
  const g = usePhone() ? NARROW : WIDE, id = useId()
  // teammates are told apart by shade; drivers of different teams each wear their team's main colour
  const tint = (d: Driver): CSSProperties => colour(d.team, year, a.team === b.team ? d.step : 0)
  const lapsA = a.laps.at(-1)!.lap, lapsB = b.laps.at(-1)!.lap, N = Math.max(lapsA, lapsB), cell = (g.W - g.left - g.right) / N
  const x = (lap: number) => g.left + (lap - .5) * cell

  const line = common.map(n => ({ n, v: a.byLap.get(n)!.end != null && b.byLap.get(n)!.end != null ? b.byLap.get(n)!.end! - a.byLap.get(n)!.end! : null })).filter((p): p is { n: number; v: number } => p.v != null)
  const last = line.at(-1), most = Math.max(1, ...line.map(p => p.v)), least = Math.min(-1, ...line.map(p => p.v)), span = most - least
  // the smaller side keeps room enough to be seen and named
  const up = Math.max(most, span * .24) * 1.12, down = Math.min(least, -span * .24) * 1.12
  const top = g.strip + 34, bottom = top + g.plot, y = (v: number) => top + (up - v) / (up - down) * g.plot, zero = y(0)
  const raw = (up - down) / 4, step = [.5, 1, 2, 5, 10, 20, 30, 60, 120, 300].find(s => s >= raw) ?? 600
  const ticks: number[] = []; for (let v = Math.ceil(down / step) * step; v <= up; v += step) if (Math.abs(v) > 1e-9 && Math.abs(y(v) - zero) > 16) ticks.push(v)
  const path = 'M' + line.map(p => `${x(p.n).toFixed(1)},${y(p.v).toFixed(1)}`).join('L')

  // the texts in the chart, in order of weight; one that finds no free place is left to its mark's box
  const taken: number[][] = []
  const text = (s: string, at: number, ys: number[], anchor: 'start' | 'middle' | 'end' = 'middle', font = g.font) => {
    const w = wide(s, font), left = Math.max(g.left + 2, Math.min(g.W - g.right - w - 2, anchor === 'start' ? at : anchor === 'end' ? at - w : at - w / 2))
    for (const yy of ys) { const box = [left - 5, yy - font, left + w + 5, yy + 4]; if (taken.every(t => box[2] < t[0] || box[0] > t[2] || box[3] < t[1] || box[1] > t[3])) { taken.push(box); return { s, x: left, y: yy } } }
    return null
  }
  const final = last && text(`${last.v < 0 ? '−' : '+'}${Math.abs(last.v).toFixed(1)} s`, x(last.n) + cell / 2, last.v > 0 ? [Math.max(top + 13, y(last.v) - 9)] : [Math.min(bottom - 5, y(last.v) + 18)], 'end', g.font + 2)
  const pitted = (d: Driver, n: number) => [n - 1, n].some(k => d.byLap.get(k)?.pitIn) || !!d.byLap.get(n)?.pitOut || d.byLap.get(n)?.stint !== d.byLap.get(n - 1)?.stint
  const passes = line.flatMap((p, i) => { const was = line[i - 1]
    if (!was || was.n !== p.n - 1 || Math.sign(was.v) === Math.sign(p.v) || pitted(a, p.n) || pitted(b, p.n)) return []
    const who = p.v > 0 ? a : b, at = x(was.n) + was.v / (was.v - p.v) * cell
    return [{ n: p.n, who, at, label: text(`${who.code} passes, lap ${p.n}`, at + 12, p.v > 0 ? [zero + 21, zero + 38] : [zero - 12, zero - 29], 'start') }] })
  const ahead = [text(`▲ ${a.code} ahead`, g.left + 8, [top + 16, top + 34], 'start'), text(`▼ ${b.code} ahead`, g.left + 8, [bottom - 8, bottom - 26], 'start')]
  const stops = [a, b].flatMap((d, k) => d.laps.filter(l => l.pitIn).map(l => ({ d, n: l.lap, label: text(g === WIDE ? `${d.code} stops, lap ${l.lap}` : `${d.code} L${l.lap}`, x(l.lap), k ? [bottom - 8, bottom - 26, bottom - 44] : [top + 16, top + 34, top + 52]) })))

  const strips = [{ d: a, y: 0 }, { d: b, y: bottom + 12 }], below = bottom + g.strip + 60
  const quick = common.map(n => { const p = a.byLap.get(n)!, q = b.byLap.get(n)!; return p.clean && q.clean && p.time != null && q.time != null ? { n, v: q.time - p.time } : null }).filter(q => q != null)
  const sizes = quick.map(q => Math.abs(q.v)).sort((p, q) => p - q), far = Math.max(.3, sizes[Math.floor((sizes.length - 1) * .96)] ?? 0), mid = below + g.side + 48, high = (v: number) => Math.min(1, Math.abs(v) / far) * g.side
  const H = mid + g.side + 34, axis = [1, ...Array.from({ length: Math.floor(N / 10) }, (_, i) => (i + 1) * 10)]
  const average = (d: Driver) => { const t = cleanTimes(d.laps); return t.length ? `average clean lap ${fmtLap(mean(t))}` : 'no clean laps' }
  // a retired car has a place in the result too, but did not reach the flag
  const out = (d: Driver) => /^[RWNEF]/.test(ends.get(d.id) ?? ''), end = (d: Driver) => out(d) ? `Out on lap ${d.laps.at(-1)!.lap + (d.laps.at(-1)!.lap < N ? 1 : 0)}` : ends.get(d.id) === 'D' ? 'Disqualified' : d.place ? `P${d.place}` : 'Not classified'
  const reached = !out(a) && !out(b) && a.place != null && b.place != null, behind = Math.abs(lapsA - lapsB)
  const road = last && reached && !behind && Math.sign(last.v) !== Math.sign(b.place! - a.place!)
  const head = (d: Driver, right?: boolean) => <div className={`tint gap-4 flex items-center min-w-0 upto-700:gap-2 ${right ? 'flex-row-reverse text-right' : ''}`} style={tint(d)}><i className="flex-none w-1.25 h-13.5 rounded-[3px] bg-(--series)"/>
    <span className="min-w-0"><b className="block text-[clamp(16px,2.05vw,29px)] font-[720] tracking-[-.03em] leading-[1.1]">{names.get(d.id) ?? d.code}</b><small className="text-muted text-[13.5px] upto-700:text-[12px]">{end(d)} · {average(d)}</small></span></div>
  const label = (l: { s: string; x: number; y: number } | null, cls = 'fill-ink font-semibold') => l && <text x={l.x} y={l.y} className={`${cls} stroke-canvas [paint-order:stroke]`} strokeWidth="3.5" strokeLinejoin="round">{l.s}</text>

  return <>
    <div className="mt-1 mb-4 gap-x-5 gap-y-3 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center upto-700:grid-cols-2">{head(a)}
      <p className="text-center upto-700:order-3 upto-700:col-span-2"><b className="text-[clamp(38px,3.7vw,52px)] font-[250] tracking-[-.045em] leading-none tabular-nums">{reached && behind ? count(behind, 'lap') : last ? `${Math.abs(last.v).toFixed(1)} s` : '–'}</b>
        <small className="mt-1 block text-muted text-[13.5px]">{reached ? 'between them at the flag' : `between them on lap ${last?.n ?? common.at(-1)}, the last both drove`}</small></p>{head(b, true)}</div>
    <svg data-whole="" className="block w-full h-auto overflow-visible" viewBox={`0 0 ${g.W} ${H}`} fontSize={g.font} role="img" aria-label={`${a.code} and ${b.code}: the gap between them, their tyres and who was quicker on every lap`}>
      <defs>{[a, b].map((d, k) => <linearGradient key={d.id} id={`${id}${k}`} className="tint" style={tint(d)} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={k ? bottom : top} y2={zero}><stop stopColor="var(--series)" stopOpacity=".8"/><stop offset="1" stopColor="var(--series)" stopOpacity=".2"/></linearGradient>)}
        <clipPath id={id + 'a'}><rect x="0" y={top - 5} width={g.W} height={zero - top + 5}/></clipPath><clipPath id={id + 'b'}><rect x="0" y={zero} width={g.W} height={bottom - zero + 5}/></clipPath></defs>
      {strips.map(({ d, y: at }) => <g key={d.id}><text x="0" y={at + g.strip * .67} className="fill-ink font-bold">{d.code}</text>
        {stintsOf(d).map(s => { const l = s.laps[0], n = s.to - s.from + 1, w = n * cell - 3, t = cleanTimes(s.laps), code = TYRE_CODES[(l.compound ?? '').toUpperCase()] ?? '?', words = [`${code} · ${count(n, 'lap')}`, `${code} ${n}`, String(n)].find(v => wide(v, 12) < w - 8)
          return <g key={s.from} className={`c-${(l.compound ?? 'unknown').toLowerCase()}`} {...tip({ who: d.code, side: `laps ${s.from}–${s.to}`, tyre: { compound: l.compound, used: l.fresh === false, text: count(n, 'lap') }, rows: t.length ? [['Average', fmtLap(mean(t))], ['Best', fmtLap(Math.min(...t))], ['Clean laps', t.length]] : [], why: t.length ? undefined : 'No clean laps.' })}>
            <rect x={g.left + (s.from - 1) * cell} y={at} width={Math.max(2, w)} height={g.strip} rx="7" fill="var(--compound)" opacity={l.fresh === false ? .62 : 1}/>
            {words && <text x={g.left + (s.from - 1) * cell + w / 2} y={at + g.strip * .67} textAnchor="middle" fontSize="12" className="fill-[#0b0d12] font-bold">{words}</text>}</g> })}</g>)}
      {neutral.filter(n => n.from_lap != null).map((n, k) => { const from = n.from_lap!, to = n.to_lap ?? from, w = (to - from + 1) * cell, name = n.kind === 'vsc' ? 'VSC' : n.kind === 'sc' ? 'SC' : n.kind === 'red' ? 'Red flag' : null
        return name && <g key={k} {...tip({ who: n.kind === 'vsc' ? 'Virtual safety car' : n.kind === 'sc' ? 'Safety car' : 'Red flag', big: from === to ? `Lap ${from}` : `Laps ${from}–${to}` })}><rect x={g.left + (from - 1) * cell} y={top} width={w} height={g.plot} className={n.kind === 'red' ? 'fill-[rgb(255_69_58/12%)]' : 'fill-[rgb(255_159_10/12%)]'}/>
          <text x={g.left + (from - 1) * cell + w / 2} y={top - 7} textAnchor="middle" fontSize="11" className={n.kind === 'red' ? 'fill-[#ff6961]' : 'fill-[#e0a24a] light:fill-[#a86400]'}>{wide(name, 11) < w + 14 ? name : ''}</text></g> })}
      {ticks.map(v => <g key={v}><path d={`M${g.left} ${y(v)}H${g.W - g.right}`} stroke="var(--line)"/><text x={g.left - 9} y={y(v) + 4} textAnchor="end" fontSize="12" className="fill-muted tabular-nums">{Math.abs(v)} s</text></g>)}
      {line.length > 1 && <>{(['a', 'b'] as const).map((k, i) => <path key={k} clipPath={`url(#${id}${k})`} d={`${path}L${x(last!.n)},${zero}L${x(line[0].n)},${zero}Z`} fill={`url(#${id}${i})`}/>)}
        <path d={`M${g.left} ${zero}H${g.W - g.right}`} stroke="var(--quiet)" strokeWidth="1.2" opacity=".6"/><path d={path} fill="none" stroke="var(--text)" strokeWidth="2.5" strokeLinejoin="round"/></>}
      <text x={g.left - 9} y={zero + 4} textAnchor="end" fontSize="12" className="fill-ink font-semibold">level</text>
      {stops.map(s => { const at = line.find(p => p.n === s.n); return at && <circle key={s.d.id + s.n} cx={x(s.n)} cy={y(at.v)} r="4" className="tint fill-(--series) stroke-ink" style={tint(s.d)} strokeWidth="1.5" {...tip({ who: s.d.code, big: `Lap ${s.n}`, say: 'pits at the end of it', tyre: { compound: s.d.byLap.get(s.n + 1)?.compound, used: s.d.byLap.get(s.n + 1)?.fresh === false, text: 'fitted' } })}/> })}
      {passes.map(p => <circle key={p.n} cx={p.at} cy={zero} r="6" className="fill-canvas stroke-ink" strokeWidth="2.5" {...tip({ who: `${p.who.code} passes ${p.who === a ? b.code : a.code}`, big: `Lap ${p.n}`, say: 'ahead at the end of it' })}/>)}
      <g className="pointer-events-none">{ahead.map((l, i) => <g key={i}>{label(l, 'fill-muted font-semibold')}</g>)}{stops.map(s => <g key={s.d.id + s.n}>{label(s.label)}</g>)}{passes.map(p => <g key={p.n}>{label(p.label)}</g>)}
        {final && <text x={final.x + wide(final.s, g.font + 2)} y={final.y} textAnchor="end" fontSize={g.font + 2} className="fill-ink font-bold stroke-canvas tabular-nums [paint-order:stroke]" strokeWidth="3.5">{final.s}</text>}</g>
      {line.map(p => <rect key={p.n} x={x(p.n) - cell / 2} y={top} width={cell} height={g.plot} fill="transparent" style={{ pointerEvents: stops.some(s => s.n === p.n) || passes.some(q => q.n === p.n) ? 'none' : undefined }} {...tip({ who: `Lap ${p.n}`, big: `${Math.abs(p.v).toFixed(1)} s`, say: `${p.v > 0 ? a.code : b.code} ahead` })}/>)}

      <text x="0" y={below} className="fill-ink font-[650]" fontSize="13.5">Who was quicker, lap by lap</text>
      {phases.map(p => { const from = x(p.from), to = x(p.to), room = to - from + cell - 10, who = p.by > 0 ? a : b, by = Math.abs(p.by), level = by < LEVEL
          const bold = level ? 'Level' : `${who.code} ${by.toFixed(2)} s`, rest = level ? ` on pace: ${by.toFixed(2)} s apart` : ' a lap quicker', fits = wide(bold + rest, g.font) < room ? rest : wide(bold, g.font) < room ? '' : null
          return <g key={p.from} {...tip({ who: p.from === p.to ? `Lap ${p.from}` : `Laps ${p.from} to ${p.to}`, side: count(p.n, 'lap') + ' both clean', duel: { a: a.code, b: b.code, to: Math.max(-1, Math.min(1, p.by)), tones: [tint(a), tint(b)] }, say: level ? `level: ${by.toFixed(3)} s a lap apart` : `${who.code} quicker by ${by.toFixed(3)} s a lap`,
            rows: [[`${a.code}: average · best`, `${fmtLap(mean(p.ta))} · ${fmtLap(Math.min(...p.ta))}`], [`${b.code}: average · best`, `${fmtLap(mean(p.tb))} · ${fmtLap(Math.min(...p.tb))}`], ['Laps won', `${p.wonA} : ${p.wonB}`]] })}>
            <rect x={from} y={below + 8} width={Math.max(4, to - from)} height="28" fill="transparent"/><path d={`M${from} ${below + 38}v-8H${to}v8`} fill="none" className="stroke-quiet" opacity=".6" strokeWidth="1.5"/>
            {fits != null && <text x={(from + to) / 2} y={below + 22} textAnchor="middle" className="fill-muted"><tspan className="fill-ink font-bold">{bold}</tspan>{fits}</text>}</g> })}
      <path d={`M${g.left} ${mid}H${g.W - g.right}`} stroke="var(--line)"/>
      {quick.map(({ n, v }) => <rect key={n} className="tint fill-(--series)" style={tint(v > 0 ? a : b)} x={x(n) - cell * .32} width={cell * .64} y={v > 0 ? mid - Math.max(1.5, high(v)) : mid} height={Math.max(1.5, high(v))} rx={Math.min(3, cell * .2)}
        {...tip({ who: `Lap ${n}`, duel: { a: a.code, b: b.code, to: Math.max(-1, Math.min(1, v / far)), tones: [tint(a), tint(b)] }, say: `${v > 0 ? a.code : b.code} quicker by ${Math.abs(v).toFixed(3)} s`, rows: [[a.code, fmtLap(a.byLap.get(n)!.time!)], [b.code, fmtLap(b.byLap.get(n)!.time!)]] })}/>)}
      {!quick.length && <text x={(g.left + g.W - g.right) / 2} y={mid - 12} textAnchor="middle" className="fill-muted">No lap that both drove clean</text>}
      {axis.map(n => <text key={n} x={x(n)} y={H - 6} textAnchor={n === 1 ? 'start' : 'middle'} fontSize="12" className="fill-muted tabular-nums">{n === 1 ? 'lap 1' : n}</text>)}
    </svg>
    <Method m={storyStints} lead="The gap on the road, both cars’ tyres and every lap both drove clean, all on the same laps." notes={[
      road && ['The order on the road', `${(last.v > 0 ? a : b).code} crossed the line first. A penalty or a disqualification after the race put ${(last.v > 0 ? b : a).code} ahead in the result.`],
      !phases.length && ['No stretch compared', 'In none of them did both drive three clean laps.']]}/>
  </>
}
