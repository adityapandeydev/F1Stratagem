import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, ErrorState, Loading } from '../ui/States'
import { Segments } from '../championship/Segments'
import { ChampionshipPicker } from '../championship/ChampionshipPicker'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import type { TeammateGraph as Graph } from '../api/types/teammate-graph'
import type { DriverCompare, CompareGap } from '../api/types/driver-compare'
import { SearchPicker, type SearchChoice } from './SwapPicker'

const paceChip = 'px-3.5 py-1.75 ml-auto rounded-[99px] border border-line text-muted text-[12.5px] whitespace-nowrap'
const tgErasDiv = 'px-4 py-3.5 rounded-2xl border border-line bg-surface'
const tgErasP = 'text-muted text-[13px] leading-[1.5]'
const tgResultB = 'text-[26px] font-[650] tracking-[-.02em]'
const gClass = 'grid justify-items-end text-[14.5px] font-[650] tabular-nums'

/* The all-time teammate graph: every driver since 1996 linked by the teammates he was measured against, any two
   driver-seasons compared through the chain of teammates, link by link, and each driver's best season. */

type Kind = 'qualifying' | 'race'
type Skill = Graph['race']['skills'][number]
const Z80 = 1.2816
const signed = (v: number) => (v > 0.00005 ? '+' : v < -0.00005 ? '−' : '±') + Math.abs(v).toFixed(2) + ' %'
/** The family name with its particles (de la Rosa, de Vries, van der Garde). */
const surname = (name: string) => {
  const w = name.split(' '), i = w.findIndex((x, k) => k > 0 && /^(de|la|van|von|der|di|da|del|du|le)$/.test(x))
  return i > 0 ? w.slice(i).join(' ') : w[w.length - 1]
}
const span = (a: number, b: number) => a === b ? String(a) : `${a}–${b}`
const FIRST_FULL = 2018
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

/** Each driver's best season of a kind (at least 8 comparisons), the quickest first. */
function peaks(skills: Skill[]) {
  const best = new Map<string, Skill>()
  for (const s of skills) if (s.comparisons >= 8 && (!best.has(s.driver) || s.mean_pct < best.get(s.driver)!.mean_pct)) best.set(s.driver, s)
  return [...best.values()].sort((a, b) => a.mean_pct - b.mean_pct)
}

export function TeammateGraphView() {
  const [search, setSearch] = useSearchParams()
  const set = (changes: Record<string, string | undefined>) => {
    const next = new URLSearchParams(search)
    for (const [k, v] of Object.entries(changes)) if (v) next.set(k, v); else next.delete(k)
    setSearch(next, { replace: true, preventScrollReset: true })
  }
  const graph = useApi(signal => api.teammateGraph(signal), [])
  const kind: Kind = search.get('kind') === 'race' ? 'race' : 'qualifying'
  if (graph.status === 'loading') return <Card className="champ-full"><Loading/></Card>
  if (graph.status === 'error') return <Card className="champ-full">{graph.error.status === 404
    ? <Empty>Driver skills from every teammate comparison are not measured yet.</Empty>
    : <ErrorState message="The teammate graph could not be loaded." retry={() => location.reload()}/>}</Card>
  return <GraphBody g={graph.data} kind={kind} search={search} set={set}/>
}

function GraphBody({ g, kind, search, set }: { g: Graph; kind: Kind; search: URLSearchParams; set: (c: Record<string, string | undefined>) => void }) {
  const skills = g[kind].skills
  const skill = useMemo(() => new Map(skills.map(s => [s.driver + '|' + s.season, s])), [skills])
  const best = useMemo(() => peaks(skills), [skills])
  const bestOf = (id: string) => peaks(skills.filter(s => s.driver === id))[0]?.season ?? skills.filter(s => s.driver === id).slice(-1)[0]?.season
  const has = (id: string) => skills.some(s => s.driver === id)
  const a = has(search.get('a') ?? '') ? search.get('a')! : 'michael_schumacher'
  const b = has(search.get('b') ?? '') ? search.get('b')! : 'max_verstappen'
  const seasonOf = (id: string, key: string) => { const y = Number(search.get(key)); return skill.has(id + '|' + y) ? y : bestOf(id) }
  const as = seasonOf(a, 'a_season'), bs = seasonOf(b, 'b_season')
  const cmp = useApi(signal => as && bs ? api.driverCompare(a, as, b, bs, signal) : Promise.resolve(null), [a, as, b, bs])
  const c = cmp.status === 'ok' ? cmp.data : null
  const keep = { a, b, a_season: String(as), b_season: String(bs), kind: kind === 'race' ? 'race' : undefined }
  const names = useMemo(() => new Map(g.drivers.map(d => [d.driver.id, d.driver.name])), [g])
  return <>
    <div className="gap-3 flex items-center flex-wrap">
      <Segments label="Skill" options={['Qualifying', 'Race pace'] as const} value={kind === 'race' ? 'Race pace' : 'Qualifying'}
        change={v => set({ ...keep, kind: v === 'Race pace' ? 'race' : undefined })}/>
      <span className={paceChip}>each driver-season its own skill</span>
    </div>
    <section className="tg-vs gap-4.5 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_minmax(0,1.1fr)] items-stretch [&&]:upto-1100:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] [&&&]:upto-700:grid-cols-[1fr]" aria-label="The two drivers compared">
      <Who g={g} skills={skills} id={a} season={as} tone="a" onPick={(id, y) => set({ ...keep, a: id, a_season: String(y ?? bestOf(id)) })}/>
      <span className="swap-arrow size-15 rounded-circle border border-line self-center grid items-center justify-items-center bg-surface text-[22px] font-semibold [box-shadow:0_0_44px_-8px_#8a5cff90]" aria-hidden="true">vs</span>
      <Who g={g} skills={skills} id={b} season={bs} tone="b" onPick={(id, y) => set({ ...keep, b: id, b_season: String(y ?? bestOf(id)) })}/>
      <Result c={c} kind={kind} stale={cmp.status === 'ok' && !!cmp.stale}/>
    </section>
    <GraphCard g={g} kind={kind} chain={c?.chain ?? []} onPick={id => set({ ...keep, b: id, b_season: String(bestOf(id)) })}/>
    <div className="gap-5 grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] items-stretch [&&]:upto-1100:grid-cols-[1fr]">
      <ChainCard c={c} kind={kind} skill={skill}/>
      <Card className="swap-card" eyebrow={`Best season of each driver · ${kind === 'race' ? 'race pace' : 'qualifying'}`} title="Peak seasons"
        actions={<span className={paceChip}>against the average driver</span>}>
        <PeakList best={best.slice(0, 12)} names={names} onPick={(id, y) => set({ ...keep, b: id, b_season: String(y) })}/>
        <p className="swap-note">Each driver's quickest season with at least 8 teammate comparisons, in % of lap time against the average
          driver of the whole graph (lower is quicker). The line is the 80 % range: drivers far from the rest of the graph, or with
          few comparisons, get wider ranges. Click a season to compare it.</p>
      </Card>
    </div>
    <Card className="champ-full swap-card" eyebrow="What the comparison stands on" title="Two eras of data">
      <div className="gap-3.5 grid grid-cols-[1fr_1fr] [&&]:upto-1100:grid-cols-[1fr]">
        <div className={tgErasDiv}><b className="mb-1 block">1996 – 2017 · times only</b><p className={tgErasP}>Qualifying: the teammates' times in the furthest session both set a valid time in. Race: each
          driver's lap times with lap 1, stop laps, the lap after a stop, neutralised laps and laps within 2 s of another car left out;
          one term per lap number and a tyre-age slope taken out. These gaps carry extra uncertainty, measured against the full method.</p></div>
        <div className={tgErasDiv}><b className="mb-1 block">2018 – 2026 · laps and telemetry</b><p className={tgErasP}>The full method: clean laps with tyre compound and age, fuel and track evolution
          accounted for, the teammates compared in the same car on the same day.</p></div>
      </div>
      <p className="swap-note">Across eras this compares speed against teammates, not who would win in the same car: cars, tyres and rules
        changed between the seasons. A range wider than the gap means the data cannot separate the two drivers, and it says so.</p>
    </Card>
  </>
}

/** One side of the comparison: a driver (search) and only his seasons. */
function Who({ g, skills, id, season, tone, onPick }: {
  g: Graph; skills: Skill[]; id: string; season: number; tone: 'a' | 'b'; onPick: (id: string, season?: number) => void
}) {
  const choices: SearchChoice[] = useMemo(() => g.drivers.filter(d => skills.some(s => s.driver === d.driver.id))
    .map(d => ({ id: d.driver.id, label: d.driver.name, detail: span(d.first, d.last), last: d.last, current: d.last >= g.drivers.reduce((m, x) => Math.max(m, x.last), 0) })),
  [g, skills])
  const d = g.drivers.find(x => x.driver.id === id)
  const ys = skills.filter(s => s.driver === id).map(s => s.season)
  return <div className={'swap-pick px-6 py-5 gap-4.5 rounded-[22px] border border-[color-mix(in_srgb,var(--series,var(--line))_50%,var(--line))] relative flex items-center min-w-0 bg-transparent bg-[linear-gradient(135deg,color-mix(in_srgb,var(--series,transparent)_14%,transparent),var(--surface))] [--series:#e0a21a] [&.b]:[--series:#14b89a] ' + tone}>
    <div className="gap-1 grid min-w-0">
      <p className="eyebrow">Driver</p>
      <div className="gap-2.5 flex items-center flex-wrap">
        <SearchPicker label="Driver" caption={d?.driver.name ?? id} value={id} choices={choices} currentLabel="On the grid now" onChange={x => onPick(x)}/>
        <span className="swap-year">
          <ChampionshipPicker docked={false} label="Season" caption={String(season)} value={String(season)}
            options={[...ys].reverse().map(y => ({ id: String(y), label: String(y) }))} onChange={k => onPick(id, Number(k))}/>
        </span>
      </div>
      {d && <small className="text-muted text-[13px]">{span(d.first, d.last)} · {d.starts} starts{season < FIRST_FULL ? ' · this season from times only' : ''}</small>}
    </div>
  </div>
}

function Result({ c, kind, stale }: { c: DriverCompare | null; kind: Kind; stale: boolean }) {
  if (!c) return <div className="tg-result px-5.5 py-4.5 gap-1 rounded-[22px] border border-line grid content-center bg-surface"><Loading/></div>
  const g: CompareGap = c[kind]
  const A = `${surname(c.a.driver.name)} ${c.a.season}`, B = `${surname(c.b.driver.name)} ${c.b.season}`
  const links = c.chain.filter(x => x.link === 'teammates').length
  return <div className={'tg-result px-5.5 py-4.5 gap-1 rounded-[22px] border border-line grid content-center bg-surface [&.stale]:opacity-55' + (stale ? ' stale' : '')}>
    <p className="eyebrow">{kind === 'race' ? 'Race pace' : 'Qualifying'}, as teammates</p>
    {!g.available ? <><b className={`muted ${tgResultB}`}>—</b><small className="text-muted text-[12.5px]">{g.reason}</small></> : <>
      <b className={tgResultB}>{g.lo_pct! < 0 && g.hi_pct! > 0 ? 'Too close to call' : `${g.gap_pct! < 0 ? A : B} by ${Math.abs(g.gap_pct!).toFixed(2)} %`}</b>
      <small className="text-muted text-[12.5px]">{A} {signed(g.gap_pct!)} · 80 % range {signed(g.lo_pct!)} to {signed(g.hi_pct!)}</small>
      <small className="text-muted text-[12.5px]">{g.teammates ? 'teammates that season, compared directly' : `${links} teammate pairing${links === 1 ? '' : 's'} between them`}</small>
    </>}
  </div>
}

function GraphCard({ g, kind, chain, onPick }: { g: Graph; kind: Kind; chain: DriverCompare['chain']; onPick: (id: string) => void }) {
  const L = useMemo(() => layout(g, kind), [g, kind])
  const [hover, setHover] = useState<string | null>(null)
  const onChain = new Set(chain.map(s => s.driver.id))
  const chainEdges = new Set<string>()
  for (let i = 1; i < chain.length; i++) if (chain[i].link === 'teammates') chainEdges.add([chain[i - 1].driver.id, chain[i].driver.id].sort().join('|'))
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
      <span><i className="chain mr-1.5 size-2.5 rounded-[2px] inline-block align-[-1px] bg-[#e0a21a]"/>the chain compared</span></div>}>
    <div className="px-1 py-1.5 rounded-[18px] border border-line relative bg-surface-2 upto-700:overflow-x-auto upto-700:[overscroll-behavior-x:contain]">
      <svg viewBox={`0 0 ${W} ${H}`} className="block w-full h-auto upto-700:max-w-none [&&]:upto-700:w-[980px]" role="img" aria-label="Every driver since 1996, linked to his teammates; drivers placed at the middle of their career"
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
    <p className="swap-note">Each dot is a driver at the middle of his career, sized by starts; each line two teammates measured against
      each other, thicker for more races together. Drivers who never had a measured teammate link to the rest are left out.</p>
  </Card>
}

/** The chain link by link: each teammate pairing with its gap, a driver's own seasons joined as one step. */
function ChainCard({ c, kind, skill }: { c: DriverCompare | null; kind: Kind; skill: Map<string, Skill> }) {
  if (!c) return <Card className="swap-card"><Loading/></Card>
  const steps: { from: DriverCompare['chain'][number]; to: DriverCompare['chain'][number]; mates: boolean; n: number }[] = []
  const ch = c.chain
  for (let i = 1; i < ch.length; i++) {
    const mates = ch[i].link === 'teammates', last = steps[steps.length - 1]
    if (!mates && last && !last.mates && last.to.driver.id === ch[i].driver.id) last.to = ch[i]
    else steps.push({ from: ch[i - 1], to: ch[i], mates, n: ch[i].comparisons })
  }
  const val = (s: DriverCompare['chain'][number]) => skill.get(s.driver.id + '|' + s.season)?.mean_pct
  const g = c[kind]
  const A = `${surname(c.a.driver.name)} ${c.a.season}`, B = `${surname(c.b.driver.name)} ${c.b.season}`
  return <Card className="swap-card" eyebrow={`How ${A} reaches ${B}`} title="The chain, link by link"
    actions={<span className={paceChip}>the best-measured route</span>}>
    {steps.length === 0 ? <Empty>The same driver-season.</Empty> : <ol className="tg-steps grid">
      {steps.map((s, i) => {
        const p = val(s.from), q = val(s.to), d = p != null && q != null ? p - q : null
        return <li className="py-3 gap-3.5 border-t border-t-line grid grid-cols-[28px_minmax(0,1fr)_auto] items-center first:border-t-0" key={i}>
          <span className="n">{i + 1}</span>
          <div className="gap-0.5 grid min-w-0">
            <b className="text-[14.5px]">{s.mates ? `${surname(s.from.driver.name)} → ${surname(s.to.driver.name)}`
              : `${surname(s.from.driver.name)} ${s.from.season} → ${s.to.season}`}</b>
            <small className="text-muted text-[12.5px]">{s.mates ? <><span className="tint" style={colour(s.to.team?.name, s.to.season)}><i className="mr-1.5 size-2 rounded-[2px] inline-block bg-(color:--series)"/></span>
              {s.to.team ? teamDisplayName(s.to.team.name, s.to.season) : ''} {s.to.season} · {s.n} races compared{s.to.season < FIRST_FULL ? ' · times only' : ''}</>
              : `his own change over ${Math.abs(s.to.season - s.from.season)} season${Math.abs(s.to.season - s.from.season) === 1 ? '' : 's'}`}</small>
          </div>
          <span className={gClass}>{d == null ? '—' : signed(d)}</span>
        </li>
      })}
      <li className="total py-3 gap-3.5 border-t border-t-[color:var(--text-quiet,var(--line))] grid grid-cols-[28px_minmax(0,1fr)_auto] items-center"><span className="n">=</span><div className="gap-0.5 grid min-w-0"><b className="text-[14.5px]">{A} vs {B}</b><small className="text-muted text-[12.5px]">the links added up, with the range from every link's uncertainty</small></div>
        <span className={gClass}>{g.available ? <>{signed(g.gap_pct!)}<small className="text-quiet text-[12.5px] font-medium">{signed(g.lo_pct!)} to {signed(g.hi_pct!)}</small></> : '—'}</span></li>
    </ol>}
    <p className="swap-note">Each figure is the first driver's skill minus the second's (minus = the first quicker), in % of lap time. The links
      are the fit's figures; the total comes from all comparisons at once, so it can differ a little from their sum.</p>
  </Card>
}

function PeakList({ best, names, onPick }: { best: Skill[]; names: Map<string, string>; onPick: (id: string, season: number) => void }) {
  if (!best.length) return <Empty>No driver has 8 comparisons in a season yet.</Empty>
  const lo = Math.min(...best.map(s => s.mean_pct - Z80 * s.sd_pct)), hi = Math.max(...best.map(s => s.mean_pct + Z80 * s.sd_pct))
  const x = (v: number) => (v - lo) / Math.max(1e-6, hi - lo) * 100
  return <ol className="gap-0.5 grid">
    {best.map((s, i) => <li key={s.driver}>
      <button className="px-1.5 py-1.75 gap-3 rounded-[10px] w-full grid grid-cols-[22px_minmax(0,1fr)_minmax(0,1fr)_64px] items-center text-left text-[13.5px] hover:bg-surface-hover" type="button" onClick={() => onPick(s.driver, s.season)} title={`80 % range ${signed(s.mean_pct - Z80 * s.sd_pct)} to ${signed(s.mean_pct + Z80 * s.sd_pct)} · ${s.comparisons} comparisons`}>
        <span className="r text-quiet font-bold text-right">{i + 1}</span>
        <span className="truncate">{names.get(s.driver) ?? s.driver} <small className="text-quiet">{s.season}</small></span>
        <span className="relative h-3.5"><i className="top-1.25 rounded-[2px] absolute h-1 bg-line" style={{ left: `${x(s.mean_pct - Z80 * s.sd_pct)}%`, width: `${x(s.mean_pct + Z80 * s.sd_pct) - x(s.mean_pct - Z80 * s.sd_pct)}%` }}/>
          <em className="top-px size-3 rounded-circle absolute transform-[translateX(-50%)] bg-[#e0a21a]" style={{ left: `${x(s.mean_pct)}%` }}/></span>
        <span className="text-right text-muted tabular-nums">{signed(s.mean_pct)}</span>
      </button>
    </li>)}
  </ol>
}
