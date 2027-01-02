import type { CSSProperties, ReactNode } from 'react'
import { CarOutline, RaceCar } from '../../analysis/RaceCar'
import { at, paint, pct } from '../../analysis/turning/figures'
import { ordinal, TYRE_NAMES } from '../../analysis/Tyre'
import { named, placeAt, tenths, tight, type Driver, type Race, type Thing } from './words'

/* The small picture of each kind of finding, drawn on a sheet of 270 by 132. */

const W = 270
/** The colour of a team as `--series`, for what is painted in it. */
export const TINT = '[--series:var(--team-dark)] light:[--series:var(--team-light)]'
const SMALL = 'fill-muted text-[14px] font-semibold', FIGURE = 'fill-ink text-[23px] font-[350]', BOLD = 'fill-ink text-[14.5px] font-bold', ROAD = 'stroke-line', INSIDE = 'fill-(--ink-dark) light:fill-(--ink-light) text-[16px] font-[760]'

const Car = ({ d, year, x, y, k, faint }: { d: Driver; year: number; x: number; y: number; k: number; faint?: boolean }) =>
  <g transform={`translate(${x} ${y}) scale(${k})`} className={TINT} style={{ ...paint(d, year), opacity: faint ? .38 : 1 }}><RaceCar season={year}/></g>

/** A driver's place after every lap, as steps. */
function Steps({ d, race, from, label }: { d: Driver; race: Race; from: number; label: string }) {
  const year = race.event.season, places = d.places.slice(0, race.laps + 1), low = Math.max(4, ...places), Y = (p: number) => 14 + (p - 1) * 104 / (low - 1), X = (l: number) => 10 + l / race.laps * 212
  const start = places[from] || d.grid || 1, last = d.finish ?? places.at(-1) ?? 1
  let path = `M${X(0)} ${Y(places[0] || d.grid || low)}`
  places.forEach((p, l) => { if (l && p) path += `H${X(l).toFixed(1)}V${Y(p).toFixed(1)}` })
  // its words above the mark, below it at the very top, and never over the line on the right
  const high = Y(start) < 30
  return <g className={TINT} style={paint(d, year)}><path d={`${path}V122H10Z`} className="fill-(--series)" opacity=".24"/><path d={path} fill="none" className="stroke-(--series)" strokeWidth="4" strokeLinejoin="round"/>
    <circle cx={X(from)} cy={Y(start)} r="5.5" className="fill-(--series)"/><text x={X(from) + (from > race.laps * .7 ? -10 : 12)} y={high ? Y(start) - 9 : Y(start) + 5} textAnchor={from > race.laps * .7 ? 'end' : 'start'} className={SMALL + ' [paint-order:stroke] stroke-canvas [stroke-width:3px]'}>{label}</text>
    <text x="229" y={Y(last) + 8} className={FIGURE}>P{last}</text></g>
}

/** Two cars on a line before and after: who was ahead, and by how much. */
const Gap = ({ rows, year }: { rows: [label: string, back: Driver, front: Driver, gap: string][]; year: number }) => <>{rows.map(([label, back, front, gap], i) => <g key={i} transform={`translate(0 ${i * 68})`}>
  <text y="14" className={SMALL}>{label}</text><path d="M0 44H270" className={ROAD} strokeWidth="1.5"/><Car d={front} year={year} x={250} y={44} k={.62}/><Car d={back} year={year} x={118} y={44} k={.62}/><text x="151" y="35" textAnchor="middle" className={BOLD}>{gap}</text></g>)}</>

/** Two bars on one scale: the usual above, this one below in colour. */
function Bars({ usual, mine, style }: { usual: [label: string, value: number, text: string]; mine: [label: string, value: number, text: string, inside?: string]; style?: CSSProperties }) {
  const most = Math.max(usual[1], mine[1], 1), w = (v: number) => Math.max(8, v / most * 205)
  return <g className={TINT} style={style}><text y="20" className={SMALL}>{usual[0]}</text><rect y="28" width={w(usual[1])} height="26" rx="7" className="fill-ink" opacity=".18"/><text x={w(usual[1]) + 9} y="47" className={BOLD}>{usual[2]}</text>
    <text y="80" className={SMALL}>{mine[0]}</text><rect y="88" width={w(mine[1])} height="34" rx="8" className={style ? 'fill-(--series)' : 'fill-ink'}/>{mine[3] && w(mine[1]) > 96 && <text x="12" y="111" className={INSIDE}>{mine[3]}</text>}<text x={w(mine[1]) + 11} y="112" className={FIGURE}>{mine[2]}</text></g>
}

/** The order of the cars on the road, lap by lap; the one it is about in full colour. */
function Order({ t, race }: { t: Thing; race: Race }) {
  const year = race.event.season, a = t.lap! - 1, n = t.figures.laps ?? 3, low = Math.max(4, t.figures.after ?? 4), step = 244 / low
  return <>{Array.from({ length: n + 1 }, (_, i) => <g key={i}><text y={20 + i * 34} className={SMALL}>{a + i}</text>
    {race.drivers.filter(d => { const p = placeAt(d, a + i); return p && p <= low }).map(d => <Car key={d.driver.id} d={d} year={year} x={268 - (placeAt(d, a + i)! - 1) * step} y={16 + i * 34} k={.47 * 4 / low} faint={d !== t.who}/>)}</g>)}</>
}

/** The chances of the one who won and the one who lost it, around the turn. */
function Chances({ t, race }: { t: Thing; race: Race }) {
  const lap = t.lap!, to = Math.min(race.laps, lap + 4), from = Math.max(0, to - 9), X = (l: number) => (l - from) / (to - from) * 225, Y = (v: number) => 120 - v * 106, year = race.event.season
  const line = (d: Driver) => Array.from({ length: to - from + 1 }, (_, i) => `${i ? 'L' : 'M'}${X(from + i).toFixed(1)} ${Y(at(d, from + i)).toFixed(1)}`).join('')
  const w = t.who!, v = at(w, lap), before = at(w, lap - 1), side = X(lap) > 90
  // beside the other line there is no room to the left: below the line on the right instead
  const under = v >= .8 && !!t.than && Math.abs(at(t.than, lap - 1) - v) < .25
  return <><path d="M0 120H270" className={ROAD} strokeWidth="1.5"/>
    {t.than && <path d={line(t.than)} fill="none" className={`${TINT} stroke-(--series)`} style={paint(t.than, year)} strokeWidth="4.5" strokeLinejoin="round"/>}
    <g className={TINT} style={paint(w, year)}><path d={line(w)} fill="none" className="stroke-(--series)" strokeWidth="5.5" strokeLinejoin="round"/><circle cx={X(lap)} cy={Y(v)} r="6.5" className="fill-(--series) stroke-canvas" strokeWidth="2"/></g>
    <text x={X(lap) + (under ? 14 : side ? -12 : 12)} y={Y(v) + (under ? 36 : v < .8 ? -10 : 5)} textAnchor={side && !under ? 'end' : 'start'} className={FIGURE}>{Math.round(Math.min(.99, v) * 100)} %</text>
    {v - before > .25 && before > .1 && <text x={X(lap - 1) - 4} y={Y(before) + 20} textAnchor="end" className={SMALL}>{pct(before)}</text>}</>
}

/** The car behind at the line, lap by lap: under the two cars the gap between them. */
function Attack({ t, race }: { t: Thing; race: Race }) {
  const laps = t.figures.on_laps ?? [], gaps = t.figures.gaps ?? [], year = race.event.season, near = Math.min(...gaps), most = Math.max(1, ...gaps), a = laps[0], b = laps.at(-1)!, X = (l: number) => b > a ? 6 + (l - a) / (b - a) * 222 : 117, Y = (g: number) => 78 + g / most * 34
  return <><path d="M0 24H270" className={ROAD} strokeWidth="1.5"/><Car d={t.who!} year={year} x={250} y={24} k={.68}/><Car d={t.than!} year={year} x={165} y={24} k={.68}/>
    <text y="64" className={SMALL}>gap at the line</text><g className={TINT} style={paint(t.than!, year)}><path d={laps.map((l, i) => `${i ? 'L' : 'M'}${X(l).toFixed(1)} ${Y(gaps[i]).toFixed(1)}`).join('')} fill="none" className="stroke-(--series)" strokeWidth="4" strokeLinejoin="round" strokeLinecap="round"/>{laps.map((l, i) => <circle key={l} cx={X(l)} cy={Y(gaps[i])} r={gaps[i] === near ? 5.5 : laps.length > 15 ? 0 : 3} className="fill-(--series)"/>)}</g>
    <text x="270" y="64" textAnchor="end" className={BOLD}>{tight(near)} at the nearest</text><text x="2" y="132" className={SMALL}>lap {a}</text>{b > a && <text x="232" y="132" textAnchor="end" className={SMALL}>{b}</text>}</>
}

/** One mark for every lap, those that count in colour, and what they came to. */
function Ticks({ n, of, big, d, year, label }: { n: number; of: number; big: string; d: Driver; year: number; label: string }) {
  const gap = 252 / of
  return <g className={TINT} style={paint(d, year)}><text y="44" className="fill-ink text-[46px] font-[250] tracking-[-.04em]">{big}</text><text y="68" className={SMALL}>{label}</text>
    {Array.from({ length: of }, (_, i) => <rect key={i} x={i * gap} y="82" width={Math.max(1.6, gap * .62)} height="38" rx={Math.min(2, gap * .3)} className={i < n ? 'fill-(--series)' : 'fill-ink'} opacity={i < n ? 1 : .16}/>)}</g>
}

/** The cars passed on the first lap as rings along the road, and the car ahead of them. */
function Start({ t, race }: { t: Thing; race: Race }) {
  const a = t.figures.before ?? 1, b = t.figures.after ?? 1, n = a - b, year = race.event.season
  return <><path d="M0 76H270" className={ROAD} strokeWidth="1.5"/><g transform="translate(52 76) scale(.42)" className="text-muted opacity-70"><CarOutline season={year}/></g>
    {Array.from({ length: n }, (_, i) => <circle key={i} cx={68 + (i + .5) * 112 / n} cy="76" r={Math.min(4.5, 40 / n)} className="fill-ink" opacity=".32"/>)}
    <Car d={t.who!} year={year} x={268} y={76} k={.68}/><text x="2" y="46" className={SMALL}>{ordinal(a)}</text><text x="268" y="46" textAnchor="end" className={FIGURE}>{ordinal(b)}</text></>
}

/** One set of tyres as a part of the race. */
function Stint({ t, race }: { t: Thing; race: Race }) {
  const from = t.figures.from ?? 1, to = t.figures.to ?? race.laps, X = (l: number) => l / race.laps * 266, n = to - from + 1, kind = t.figures.compound
  return <g className={TINT} style={paint(t.who!, race.event.season)}><text y="44" className="fill-ink text-[46px] font-[250] tracking-[-.04em]">{n}<tspan className="fill-muted text-[15px] font-semibold tracking-normal" dx="7">of {race.laps} laps</tspan></text>
    <rect y="72" width="266" height="26" rx="8" className="fill-ink" opacity=".16"/><rect x={X(from - 1)} y="68" width={X(to) - X(from - 1)} height="34" rx="9" className="fill-(--series)"/>
    {kind && X(n) > 90 && <text x={X(from - 1) + 12} y="91" className={INSIDE}>{TYRE_NAMES[kind] ?? ''}</text>}<text y="122" className={SMALL}>lap 1</text><text x="266" y="122" textAnchor="end" className={SMALL}>{race.laps}</text></g>
}

/** Every car that started; those that did not finish as outlines. */
function Cars({ out, of, year }: { out: number; of: number; year: number }) {
  return <g className="text-ink">{Array.from({ length: of }, (_, i) => { const gone = i >= of - out
    return <g key={i} transform={`translate(${40 + i % 6 * 45} ${14 + Math.floor(i / 6) * 32}) scale(.33)`} style={{ '--series': 'var(--muted)' } as CSSProperties} className={gone ? '' : 'opacity-35'}>{gone ? <CarOutline season={year}/> : <RaceCar season={year}/>}</g> })}</g>
}

export function Picture({ t, race }: { t: Thing; race: Race }): ReactNode {
  const g = t.figures, year = race.event.season, me = t.who && paint(t.who, year), n = named(t.who)
  switch (t.kind) {
    case 'turn': return <Chances t={t} race={race}/>
    case 'slump': return (g.after ?? 0) > 6 ? <Steps d={t.who!} race={race} from={t.lap! - 1} label={`P${g.before}`}/> : <Order t={t} race={race}/>
    case 'pole': return <Steps d={t.who!} race={race} from={0} label="pole"/>
    case 'climb': return <Steps d={t.who!} race={race} from={g.at ?? 0} label={`P${g.from}`}/>
    case 'held_off': return <Attack t={t} race={race}/>
    case 'undercut': return <Gap year={year} rows={[[`Lap ${t.lap! - 1}`, t.who!, t.than!, tenths(g.before ?? 0)], [`Lap ${t.lap! + (g.earlier ?? 1) + 1}`, t.than!, t.who!, tenths(g.after ?? 0)]]}/>
    case 'neutral': return <Bars style={me} usual={['Others, racing', g.usual ?? 0, `${Math.round(g.usual ?? 0)} s`]} mine={[n, g.cost ?? 0, `${Math.round(g.cost ?? 0)} s`, `P${g.before} → P${g.after}`]}/>
    case 'stop': return <Bars style={me} usual={['A usual stop', g.usual ?? 0, `${Math.round(g.usual ?? 0)} s`]} mine={[n, g.cost ?? 0, `${Math.round(g.cost ?? 0)} s`]}/>
    case 'start': return <Start t={t} race={race}/>
    case 'pace': return <Ticks d={t.who!} year={year} n={g.quickest ?? 0} of={g.compared ?? 1} big={`${(g.ahead ?? 0).toFixed(2)} s`} label="a lap ahead of the next"/>
    case 'traffic': return <Ticks d={t.who!} year={year} n={g.behind ?? 0} of={g.racing ?? 1} big={`${Math.round(g.lost ?? 0)} s`} label="lost in traffic"/>
    case 'stint': return <Stint t={t} race={race}/>
    case 'out': return <Cars out={g.out ?? 0} of={g.started ?? 0} year={year}/>
    default: return <Bars usual={['A usual race', g.usual ?? 0, String(Math.round(g.usual ?? 0))]} mine={['This race', g.passes ?? 0, String(g.passes)]}/>
  }
}

export const Sheet = ({ children }: { children: ReactNode }) => <svg viewBox={`-2 -4 ${W + 4} 140`} className="block mt-5 mb-4 w-full max-w-[330px] h-auto overflow-visible @max-[560px]:max-w-65.5" aria-hidden="true">{children}</svg>
