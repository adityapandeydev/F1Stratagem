import { useState, type CSSProperties } from 'react'
import { api } from '../api/client'
import type { SeasonPointsFlow } from '../api/types/season-points-flow'
import { useApi } from '../api/useApi'
import { pointsFlow } from '../methods/championship'
import { sheet } from '../share/sheet'
import { teamDisplayName } from '../theme/teamColours'
import { Card } from '../ui/Card'
import { Method, type Note } from '../ui/Method'
import { usePhone } from '../ui/phone'
import { Empty, ErrorState, Loading } from '../ui/States'
import { tip } from '../ui/tip'
import { useWidth } from '../ui/width'
import { colour, fmt, type Entry } from './standings'

type Flow = SeasonPointsFlow['flows'][number]
type Kind = 'nation' | 'driver' | 'team' | 'engine'
const KINDS: Kind[] = ['nation', 'driver', 'team', 'engine'], HEADS = { nation: 'Nation', driver: 'Driver', team: 'Team', engine: 'Engine' }
const idOf = (f: Flow, k: Kind) => k === 'nation' ? f.nation : f[k].id || f[k].name
const sum = (fs: Flow[]) => fs.reduce((a, f) => a + f.points, 0)
/** A node of a column: its flows, and where it stands. */
type Node = { id: string; kind: Kind; flows: Flow[]; points: number; name: string; short: string; style: CSSProperties; y: number; h: number }
/** The least height of a node, so the smallest still has room for its name. */
const LEAST = 15

/** Every point of a season as a band from the nation through the driver and the team to the engine. */
export function PointsFlow({ year, event, drivers, teams, loading }: { year: number; event?: string; drivers: Entry[]; teams: Entry[]; loading: boolean }) {
  const state = useApi(signal => event ? api.pointsFlow(year, event, signal) : Promise.resolve(null), [year, event])
  const d = state.status === 'ok' ? state.data : null, title = 'Where every point went', eyebrow = `${year} season${d ? ` · after round ${d.as_of.round}` : ''}`
  if (state.status === 'error') return <Card className="champ-full" eyebrow={eyebrow} title={title}><ErrorState message="The points could not be loaded." retry={() => location.reload()}/></Card>
  if (!d) return <Card className="champ-full" eyebrow={eyebrow} title={title}>{loading || event ? <Loading shape="lines"/> : <Empty>No points yet in {year}.</Empty>}</Card>
  if (!d.flows.length) return <Card className="champ-full" eyebrow={eyebrow} title={title}><Empty>No points yet in {year}.</Empty></Card>
  // where the championship counts something else than the results add up to
  const differ = (list: Entry[], kind: 'driver' | 'team') => list.flatMap(e => { const p = sum(d.flows.filter(f => f[kind].id === e.id)); return Math.abs(p - e.points) > .01 ? [`${e.name} ${fmt(e.points)} instead of ${fmt(p)}`] : [] })
  const a = differ(drivers, 'driver'), b = differ(teams, 'team'), some = (l: string[]) => l.slice(0, 6).join(', ') + (l.length > 6 ? ` and ${l.length - 6} more` : '')
  const notes: Note[] = [...(a.length ? [["Drivers' championship", `It counts differently from the results: ${some(a)}.`] as const] : []), ...(b.length ? [["Constructors' championship", `It counts differently from the results: ${some(b)}.`] as const] : [])]
  const without = d.without.map(r => r.name), none = !without.length ? '' : without.length <= 6 ? ` Without a point: ${without.join(', ')}.` : ` ${without.length} drivers are without a point.`
  return <Card className="champ-full" eyebrow={eyebrow} title={title} table={sheet(d.flows, { Nation: f => f.nation, Driver: f => f.driver.name, Team: f => teamDisplayName(f.team.name, year), Engine: f => f.engine.name, Points: f => f.points })}>
    <Drawn flows={d.flows} year={year}/>
    <Method m={pointsFlow} notes={notes} lead={`Follow a driver to the left for the nation, to the right for the team and its engine. Hover a band to light up its whole way.${none}`}/>
  </Card>
}

function Drawn({ flows, year }: { flows: Flow[]; year: number }) {
  const phone = usePhone(), [el, W] = useWidth<HTMLDivElement>(280, 1500), [lit, setLit] = useState<Flow[] | null>(null)
  const columns = arrange(flows, year), gap = phone ? 7 : 10, room = phone ? 560 : 640, total = sum(flows)
  // as large as fits: every column has its least heights and gaps, the one that needs most sets the height
  const scale = room / total, tall = Math.max(...columns.map(c => c.reduce((s, n) => s + Math.max(LEAST, n.points * scale), 0) + gap * (c.length - 1))), wide = phone ? 7 : 12
  for (const c of columns) { const used = c.reduce((s, n) => s + (n.h = Math.max(LEAST, n.points * scale)), 0), between = c.length > 1 ? Math.min((tall - used) / (c.length - 1), phone ? 40 : 60) : 0
    let y = (tall - used - between * (c.length - 1)) / 2; for (const n of c) { n.y = y; y += n.h + between } }
  const x = phone ? [0, W * .3, W * .57, W - wide] : [Math.max(W * .115, 142), W * .37, W * .63, W * .875 - wide]
  const on = (fs: Flow[]) => !lit || fs.some(f => lit.includes(f))
  // each band leaves a node and enters the next one in the order of the nodes it joins, so bands cross as little as they can
  const bands = columns.slice(0, -1).flatMap((left, i) => { const right = columns[i + 1], entered = new Map<Node, number>()
    const links = left.flatMap(l => { let out = 0; return right.flatMap(r => { const fs = l.flows.filter(f => r.flows.includes(f)); if (!fs.length) return []
      const p = sum(fs), h1 = p / l.points * l.h, y1 = l.y + out; out += h1; return [{ l, r, fs, p, h1, y1 }] }) })
    return right.flatMap(r => links.filter(k => k.r === r).map(k => { const h2 = k.p / r.points * r.h, y2 = r.y + (entered.get(r) ?? 0); entered.set(r, (entered.get(r) ?? 0) + h2); return { ...k, h2, y2, i } })) })
  const shape = (b: typeof bands[number]) => { const a = x[b.i] + wide, z = x[b.i + 1], m = (a + z) / 2
    return `M${a} ${b.y1}C${m} ${b.y1} ${m} ${b.y2} ${z} ${b.y2}V${b.y2 + b.h2}C${m} ${b.y2 + b.h2} ${m} ${b.y1 + b.h1} ${a} ${b.y1 + b.h1}Z` }
  return <div ref={el} className="mt-2" onPointerLeave={() => setLit(null)}><svg width={W} height={tall + 34} viewBox={`0 -30 ${W} ${tall + 34}`} className="block max-w-full" role="img" aria-label="Points from nation to driver to team to engine">
    <defs>{bands.map((b, n) => <linearGradient key={n} id={`pf-${n}`} x1="0" x2="1"><stop offset="0" className="tint" style={{ ...b.l.style, stopColor: 'var(--series)' }} stopOpacity=".5"/><stop offset="1" className="tint" style={{ ...b.r.style, stopColor: 'var(--series)' }} stopOpacity=".62"/></linearGradient>)}</defs>
    {KINDS.map((k, i) => <text key={k} x={phone ? i === 3 ? W : x[i] : i ? x[i] : x[0] + wide} y="-14" textAnchor={i === (phone ? 3 : 0) ? 'end' : 'start'} className="fill-muted text-[12px] font-semibold">{HEADS[k]}</text>)}
    {bands.map((b, n) => <path key={`${b.i}-${b.l.id}-${b.r.id}`} d={shape(b)} fill={`url(#pf-${n})`} className="transition-[opacity,d] duration-400 motion-reduce:transition-none" opacity={on(b.fs) ? 1 : .13} onPointerEnter={() => setLit(b.fs)}
      {...tip({ who: `${b.l.name} → ${b.r.name}`, big: fmt(b.p), say: b.p === 1 ? 'point' : 'points' })}/>)}
    {columns.map((c, i) => c.map(n => { const back = phone ? i === 3 : i === 0, small = n.h < 24, tx = back ? x[i] - (phone ? 5 : 10) : x[i] + wide + (phone ? 5 : 10)
      return <g key={n.kind + n.id} className="tint transition-opacity duration-300" style={n.style} opacity={on(n.flows) ? 1 : .25} onPointerEnter={() => setLit(n.flows)} {...tip({ who: n.name, side: HEADS[n.kind], big: fmt(n.points), say: `points, ${(n.points / total * 100).toFixed(n.points / total < .1 ? 1 : 0)} % of all`, rows: rowsOf(n, year) })}>
        <rect x={x[i]} y={n.y} width={wide} height={n.h} rx="3.5" fill="var(--series)"/>
        <text x={tx} y={n.y + n.h / 2 + (phone ? 3.5 : 4.5)} textAnchor={back ? 'end' : 'start'} fontSize={phone ? 10.5 : small ? 12 : 14.5} className="fill-ink font-bold [paint-order:stroke] [stroke-linejoin:round]" stroke="var(--canvas)" strokeOpacity=".55" strokeWidth={phone ? 2 : 3}>
          {back && !phone ? <><tspan className="fill-muted font-medium">{fmt(n.points)}</tspan>{'  '}{n.name}</> : <>{phone ? n.short : n.kind === 'driver' ? n.short : n.name}{!phone && <tspan className="fill-muted font-medium">{'  '}{fmt(n.points)}</tspan>}</>}</text></g> }))}
  </svg></div>
}

/** What a node is made of, for its label: a driver's teams, everybody else's drivers or teams. */
function rowsOf(n: Node, year: number): [string, string][] {
  const by = new Map<string, number>()
  for (const f of n.flows) { const k = n.kind === 'driver' || n.kind === 'engine' ? teamDisplayName(f.team.name, year) : f.driver.name; by.set(k, (by.get(k) ?? 0) + f.points) }
  return by.size > 1 || n.kind !== 'driver' ? [...by].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => [k, fmt(v)]) : []
}

/** The four columns in an order that keeps what belongs together side by side: engines by points, their teams, the teams' drivers, and the nations near their drivers. */
function arrange(flows: Flow[], year: number): Node[][] {
  const group = (kind: Kind) => { const m = new Map<string, Flow[]>(); for (const f of flows) m.set(idOf(f, kind), [...(m.get(idOf(f, kind)) ?? []), f]); return m }
  const most = (fs: Flow[], kind: Kind) => { const m = new Map<string, number>(); for (const f of fs) m.set(idOf(f, kind), (m.get(idOf(f, kind)) ?? 0) + f.points); return [...m].sort((a, b) => b[1] - a[1])[0][0] }
  const make = (kind: Kind, id: string, fs: Flow[], style: CSSProperties, name: string, short = name): Node => ({ id, kind, flows: fs, points: sum(fs), name, short, style, y: 0, h: 0 })
  const by = (a: Node, b: Node) => b.points - a.points || a.name.localeCompare(b.name), teamName = (id: string) => flows.find(f => idOf(f, 'team') === id)!.team.name
  const engines = [...group('engine')].map(([id, fs]) => make('engine', id, fs, colour(teamName(most(fs, 'team')), year), fs[0].engine.name)).sort(by)
  const under = (kind: Kind, above: Node[], n: Node) => above.findIndex(a => a.id === most(n.flows, kind))
  const teams = [...group('team')].map(([id, fs]) => make('team', id, fs, colour(fs[0].team.name, year), teamDisplayName(fs[0].team.name, year))).sort((a, b) => under('engine', engines, a) - under('engine', engines, b) || by(a, b))
  const step = new Map<string, number>()
  const drivers = [...group('driver')].map(([id, fs]) => make('driver', id, fs, {}, fs[0].driver.name, fs[0].code || fs[0].driver.name.split(' ').pop()!)).sort((a, b) => under('team', teams, a) - under('team', teams, b) || by(a, b))
  for (const n of drivers) { const t = most(n.flows, 'team'), k = step.get(t) ?? 0; step.set(t, k + 1); n.style = colour(teamName(t), year, k) }
  // a nation stands at the weighted middle of its drivers
  const at = (n: Node) => n.flows.reduce((s, f) => s + drivers.findIndex(x => x.id === idOf(f, 'driver')) * f.points, 0) / n.points
  const nations = [...group('nation')].map(([id, fs]) => make('nation', id, fs, { '--team-dark': '#8b93a8', '--team-light': '#7d8599' } as CSSProperties, id)).sort((a, b) => at(a) - at(b))
  return [nations, drivers, teams, engines]
}
