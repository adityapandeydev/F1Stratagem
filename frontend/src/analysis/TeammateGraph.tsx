import { useMemo, useState } from 'react'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { teammateGraph } from '../methods/drivers'
import type { TeammateGraph as Graph } from '../api/types/teammate-graph'
import type { CompareRoute } from '../api/types/driver-compare'
import { surname } from './picked'

/* The teammate graph: every driver since 1996 linked to the teammates they were measured against, with the route compared. */

export type Kind = 'qualifying' | 'race'
export const span = (a: number, b: number) => a === b ? String(a) : `${a}–${b}`
export const FIRST_FULL = 2018
const W = 1400, H = 600, PX = 40, PT = 34, PB = 34

/** A deterministic number in [0, 1) from a driver id (the layout's starting point). */
function seed(id: string) {
  let h = 2166136261
  for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  return ((h >>> 0) % 10000) / 10000
}

type Node = { id: string; name: string; first: number; last: number; starts: number; x: number; y: number }
type Pair = { a: string; b: string; n: number; seasons: number[] }

/** Pairs over all seasons, and the layout: x = the middle of the career, y = pulled together along teammate links. */
function layout(g: Graph, kind: Kind) {
  const pairs = new Map<string, Pair>()
  for (const l of g[kind].links) {
    const k = l.a + '|' + l.b
    const p = pairs.get(k) ?? { a: l.a, b: l.b, n: 0, seasons: [] }
    p.n += l.comparisons; p.seasons.push(l.season)
    pairs.set(k, p)
  }
  const linked = new Set([...pairs.values()].flatMap(p => [p.a, p.b]))
  const y0 = Math.min(...g.drivers.map(d => d.first)), y1 = Math.max(...g.drivers.map(d => d.last))
  const nodes: Node[] = g.drivers.filter(d => linked.has(d.driver.id)).map(d => ({
    id: d.driver.id, name: d.driver.name, first: d.first, last: d.last, starts: d.starts,
    x: PX + ((d.first + d.last) / 2 - y0) / Math.max(1, y1 - y0) * (W - 2 * PX), y: seed(d.driver.id) * 2 - 1,
  }))
  const at = new Map(nodes.map((n, i) => [n.id, i]))
  const edges = [...pairs.values()].map(p => ({ ...p, i: at.get(p.a)!, j: at.get(p.b)! }))
  const ys = nodes.map(n => n.y), xs = nodes.map(n => (n.x - PX) / (W - 2 * PX))
  for (let it = 0; it < 360; it++) {
    const f = new Array(ys.length).fill(0)
    for (let i = 0; i < ys.length; i++) for (let j = i + 1; j < ys.length; j++) {
      const dx = (xs[i] - xs[j]) * 2.2, dy = ys[i] - ys[j], d2 = dx * dx + dy * dy + 1e-4
      if (d2 > .25) continue
      const push = .0009 * dy / d2
      f[i] += push; f[j] -= push
    }
    for (const e of edges) { const pull = (ys[e.j] - ys[e.i]) * .012 * Math.min(Math.sqrt(e.n), 6); f[e.i] += pull; f[e.j] -= pull }
    for (let i = 0; i < ys.length; i++) ys[i] = Math.max(-1, Math.min(1, ys[i] + Math.max(-.04, Math.min(.04, f[i] - ys[i] * .002))))
  }
  nodes.forEach((n, i) => { n.y = PT + (ys[i] + 1) / 2 * (H - PT - PB) })
  return { nodes, edges, at, y0, y1, X: (y: number) => PX + (y - y0) / Math.max(1, y1 - y0) * (W - 2 * PX) }
}

export function GraphCard({ g, kind, route, onPick }: { g: Graph; kind: Kind; route?: CompareRoute; onPick: (id: string) => void }) {
  const L = useMemo(() => layout(g, kind), [g, kind])
  const [hover, setHover] = useState<string | null>(null)
  const points = route?.points ?? []
  const onChain = new Set(points.map(p => p.driver.id))
  const chainEdges = new Set((route?.legs ?? []).flatMap((l, i) => l.teammates ? [[points[i].driver.id, points[i + 1].driver.id].sort().join('|')] : []))
  const labelled = new Set([...[...L.nodes].sort((x, y) => y.starts - x.starts).slice(0, 30).map(n => n.id), ...onChain])
  const h = hover ? L.nodes[L.at.get(hover)!] : null
  const mates = h ? L.edges.filter(e => e.a === h.id || e.b === h.id) : []
  const curve = (i: number, j: number) => {
    const p = L.nodes[i], q = L.nodes[j]
    return `M${p.x},${p.y} Q${(p.x + q.x) / 2},${(p.y + q.y) / 2 - Math.abs(p.x - q.x) * .12} ${q.x},${q.y}`
  }
  const years = []
  for (let y = Math.ceil(L.y0 / 5) * 5; y <= L.y1; y += 5) years.push(y)
  return <Card className="champ-full swap-card" eyebrow={`${L.nodes.length} drivers · ${L.edges.length} teammate pairs · ${kind === 'race' ? 'race pace' : 'qualifying'}`}
    title="The teammate graph" actions={<div className="gap-4 flex flex-wrap text-muted text-[12px]">
      <span><i className="old mr-1.5 size-2.5 rounded-circle inline-block align-[-1px] bg-[#7c8cff] fill-[#7c8cff]"/>career ended before {FIRST_FULL}</span><span><i className="new mr-1.5 size-2.5 rounded-circle inline-block align-[-1px] bg-[#14b89a] fill-[#14b89a]"/>raced in {FIRST_FULL} or later</span>
      <span><i className="chain mr-1.5 size-2.5 rounded-[2px] inline-block align-[-1px] bg-[#e0a21a]"/>the route above</span></div>}>
    <div className="px-1 py-1.5 rounded-[18px] border border-line relative bg-surface-2 upto-700:overflow-x-auto upto-700:[overscroll-behavior-x:contain]">
      <svg viewBox={`0 0 ${W} ${H}`} className="block w-full h-auto upto-700:max-w-none [&&]:upto-700:w-[980px]" role="img" aria-label="Every driver since 1996, linked to their teammates; drivers placed at the middle of their career"
        onPointerLeave={() => setHover(null)}>
        <rect className="fill-[color-mix(in_srgb,#14b89a_6%,transparent)]" x={L.X(FIRST_FULL)} y={4} width={W - PX + 12 - L.X(FIRST_FULL)} height={H - PB} rx={14}/>
        <text className="fill-[#7c8cff] text-[12px] font-[650]" x={PX} y={18}>{L.y0}–{FIRST_FULL - 1} · times only</text>
        <text className="fill-[#14b89a] text-[12px] font-[650]" x={L.X(FIRST_FULL) + 10} y={22}>{FIRST_FULL}+ · laps and telemetry</text>
        {years.map(y => <g key={y}><line className="stroke-line" x1={L.X(y)} x2={L.X(y)} y1={PT - 8} y2={H - PB + 4}/>
          <text className="fill-quiet text-[12px] [text-anchor:middle]" x={L.X(y)} y={H - 10}>{y}</text></g>)}
        {L.edges.map(e => {
          const on = chainEdges.has(e.a + '|' + e.b), near = h && (e.a === h.id || e.b === h.id)
          return on ? null : <path key={e.a + e.b} d={curve(e.i, e.j)} className={'fill-none stroke-[color-mix(in_srgb,#8f9bff_30%,transparent)] [&.near]:stroke-ink-70' + (near ? ' near' : '')}
            style={{ strokeWidth: Math.min(3, .6 + e.n / 40) }}/>
        })}
        {L.edges.filter(e => chainEdges.has(e.a + '|' + e.b)).map(e => <path key={'c' + e.a + e.b} d={curve(e.i, e.j)} className="chain fill-none stroke-[#e0a21a] stroke-[number:3.5] [filter:drop-shadow(0_0_5px_color-mix(in_srgb,#e0a21a_60%,transparent))]"/>)}
        {L.nodes.map(n => {
          const on = onChain.has(n.id)
          return <g key={n.id} className={'tg-node cursor-pointer' + (on ? ' chain' : '') + (n.last >= FIRST_FULL ? ' new' : ' old') + (hover === n.id ? ' hover' : '')}
            onPointerEnter={() => setHover(n.id)} onClick={() => onPick(n.id)}>
            <circle cx={n.x} cy={n.y} r={14} className="fill-transparent"/>
            <circle cx={n.x} cy={n.y} r={on ? 7.5 : 2.4 + Math.sqrt(n.starts) / 3.4} className="dot"/>
            {labelled.has(n.id) && <text className="fill-muted text-[11.5px] font-[550] [paint-order:stroke] stroke-surface-2 stroke-[3px] [.tg-node.chain_&]:fill-ink [.tg-node.chain_&]:text-[13.5px] [.tg-node.chain_&]:font-[750]" x={n.x + (on ? 11 : 7)} y={n.y + 4}>{surname(n.name)}</text>}
          </g>
        })}
      </svg>
      {h && <div className="px-3 py-2.25 gap-0.5 rounded-xl border border-line absolute transform-[translate(12px,-50%)] grid [background:var(--glass),var(--canvas)] shadow-(--card-shadow) text-[12.5px] pointer-events-none whitespace-nowrap z-5" style={{ left: `${h.x / W * 100}%`, top: `${h.y / H * 100}%` }}>
        <b>{h.name}</b><span className="text-muted">{span(h.first, h.last)} · {h.starts} starts</span>
        <span className="text-muted">{mates.length} teammate{mates.length === 1 ? '' : 's'} measured · {mates.reduce((s, e) => s + e.n, 0)} comparisons</span>
        <small className="text-quiet">click to compare</small>
      </div>}
    </div>
    <Method m={teammateGraph} lead="Each dot is a driver, each line two teammates. Click a driver to compare them."/>
  </Card>
}
