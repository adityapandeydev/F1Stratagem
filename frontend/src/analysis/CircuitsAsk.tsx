import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import type { CircuitProfile } from '../api/types/season-corners'
import type { RaceSummary } from '../api/types/season-races'
import { Segments } from '../championship/Segments'
import { raceCode } from '../championship/season'
import { circuitsAsk } from '../methods/car'
import { eventKey, shortName } from '../seasons/shared'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { Empty } from '../ui/States'
import { tip } from '../ui/tip'
import { usePhone } from '../ui/phone'
import { KIND_NAMES } from './CarProfileViews'
import { circuitsAskTable } from './tables'
import { count } from './Tyre'

const KINDS = ['straight', 'slow', 'medium', 'fast'] as const
const SPEEDS: Record<string, string> = { straight: '', slow: 'under 120 km/h', medium: '120 to 200', fast: '200 and over' }
const SHORT: Record<string, string> = { straight: 'Straight', slow: 'Slow', medium: 'Medium', fast: 'Fast' }
const pct = (v: number | undefined) => Math.round((v ?? 0) * 100)

/** The lap drawn in its kinds of section. The outline comes in a box from -100 to 100. */
function Outline({ c, scale, width, road }: { c: CircuitProfile; scale: number; width: number; road?: number }) {
  const line = (p: number[][]) => p.map(([x, y]) => `${(x * scale).toFixed(1)},${(y * scale).toFixed(1)}`).join(' ')
  return <g fill="none" strokeLinejoin="round" strokeLinecap="round">
    {road && c.outline.map((o, i) => <polyline key={i} points={line(o.points)} className="stroke-[#1a1d26] light:stroke-[#d9dbe2]" strokeWidth={width + road}/>)}
    {c.outline.map((o, i) => <polyline key={i} points={line(o.points)} className={'cpx-kind-' + o.kind} strokeWidth={width}/>)}</g>
}

type Placed = { c: CircuitProfile; /** where the figures put it */ at: [number, number]; /** where it is drawn */ to: [number, number] }

/** Places the drawings; those that would lie on each other are pushed apart, as little as it takes. */
function place(list: { c: CircuitProfile; at: [number, number] }[], w: number, h: number, box: readonly [number, number, number, number]): Placed[] {
  const all = list.map(p => ({ ...p, to: [...p.at] as [number, number] }))
  for (let turn = 0; turn < 400; turn++) {
    for (const [i, a] of all.entries()) for (const b of all.slice(i + 1)) {
      let dx = (b.to[0] - a.to[0]) / w, dy = (b.to[1] - a.to[1]) / h
      const d = Math.hypot(dx, dy)
      if (d >= 1) continue
      if (d < .001) { dx = .7; dy = .7 }
      const by = (1 - d) * .5 / Math.max(d, .001)
      a.to[0] -= dx * by * w / 2; b.to[0] += dx * by * w / 2; a.to[1] -= dy * by * h / 2; b.to[1] += dy * by * h / 2
    }
    for (const p of all) {
      if (turn < 340) { p.to[0] += (p.at[0] - p.to[0]) * .03; p.to[1] += (p.at[1] - p.to[1]) * .03 }
      p.to[0] = Math.max(box[0], Math.min(box[2], p.to[0])); p.to[1] = Math.max(box[1], Math.min(box[3], p.to[1]))
    }
  }
  return all
}

const WIDE = { W: 900, H: 732, left: 66, right: 24, top: 30, foot: 56, draw: .43, stroke: 3.4, gap: [104, 104], code: 45, font: 12 }
const NARROW: typeof WIDE = { W: 440, H: 720, left: 30, right: 14, top: 34, foot: 52, draw: .28, stroke: 2.8, gap: [70, 68], code: 34, font: 12 }

function CircuitMap({ circuits, chosen, pick, code, name }: { circuits: CircuitProfile[]; chosen: string; pick: (key: string) => void; code: (key: string) => string; name: (key: string) => string }) {
  const g = usePhone() ? NARROW : WIDE
  const flat = circuits.map(c => (c.share.straight ?? 0) * 100), fast = circuits.map(c => c.corner_kmh!)
  const x0 = Math.min(...flat) - 4, x1 = Math.max(...flat) + 4, y0 = Math.min(...fast) - 4, y1 = Math.max(...fast) + 4
  const x = (v: number) => g.left + (v - x0) / (x1 - x0) * (g.W - g.left - g.right), y = (v: number) => g.H - g.foot - (v - y0) / (y1 - y0) * (g.H - g.foot - g.top)
  const placed = useMemo(() => place(circuits.map((c, i) => ({ c, at: [x(flat[i]), y(fast[i])] })), g.gap[0], g.gap[1], [g.left + g.gap[0] * .42, g.top + g.gap[1] * .62, g.W - g.right - g.gap[0] * .42, g.H - g.foot - g.gap[1] * .8]),
    [circuits, g]) // eslint-disable-line react-hooks/exhaustive-deps
  const ticks = [20, 30, 40, 50, 60, 70, 80].filter(t => t > x0 && t < x1)
  const corner = 'fill-ink font-bold'
  return <svg className="block w-full h-auto" viewBox={`0 0 ${g.W} ${g.H}`} role="group" aria-label="Circuits by the share of the lap flat out and the speed of their corners">
    <defs>{([['slow', '#e24d8b'], ['fast', '#00a888'], ['straight', '#338ced']] as const).map(([k, c]) => <radialGradient key={k} id={'ask-' + k}><stop stopColor={c} stopOpacity=".16"/><stop offset="1" stopColor={c} stopOpacity="0"/></radialGradient>)}</defs>
    <g aria-hidden="true">
      <ellipse cx={g.W * .16} cy={g.H * .76} rx={g.W * .3} ry={g.H * .36} fill="url(#ask-slow)"/><ellipse cx={g.W * .5} cy={g.H * .13} rx={g.W * .37} ry={g.H * .3} fill="url(#ask-fast)"/><ellipse cx={g.W * .87} cy={g.H * .68} rx={g.W * .28} ry={g.H * .36} fill="url(#ask-straight)"/>
      {ticks.map(t => <g key={t}><path d={`M${x(t)} ${g.top - 4}V${g.H - g.foot + 6}`} stroke="var(--line)"/><text x={x(t)} y={g.H - g.foot + 25} textAnchor="middle" className="fill-muted tabular-nums" fontSize={g.font}>{t} %</text></g>)}
      <g className="fill-muted" fontSize={g.font}><text x={g.W - g.right} y={g.H - 10} textAnchor="end">more of the lap flat out →</text><text transform={`translate(${g.left * .4 + 4} ${g.top + 14}) rotate(-90)`} textAnchor="end">faster corners →</text></g>
      <g fontSize={g.font + 1}><text x={g.left} y={g.top - 4} className={corner}>Flowing</text><text x={g.W - g.right} y={g.top - 4} textAnchor="end" className={corner}>Fast everywhere</text>
        <text x={g.left} y={g.H - g.foot} className={corner}>Slow and twisty</text><text x={g.W - g.right} y={g.H - g.foot} textAnchor="end" className={corner}>Straights and slow corners</text></g>
    </g>
    {placed.map(({ c, at, to }) => Math.hypot(at[0] - to[0], at[1] - to[1]) > 16 && <g key={'at' + c.layout} aria-hidden="true" className="stroke-quiet" opacity=".55"><path d={`M${at}L${to}`} strokeWidth="1"/><circle cx={at[0]} cy={at[1]} r="2.6" className="fill-quiet" stroke="none"/></g>)}
    {placed.map(({ c, to }) => { const on = c.event_key === chosen, low = Math.max(...c.outline.flatMap(o => o.points.map(p => p[1]))) * g.draw
      return <g key={c.layout} transform={`translate(${to[0].toFixed(1)} ${to[1].toFixed(1)})`} role="button" tabIndex={0} aria-pressed={on} aria-label={name(c.event_key)} className="group cursor-pointer outline-none"
        onClick={() => pick(c.event_key)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(c.event_key) } }}
        {...tip({ who: name(c.event_key), rows: [['Flat out', `${pct(c.share.straight)} %`], ['Average corner', `${Math.round(c.corner_kmh!)} km/h`]] })}>
        <circle r={g.code - 1} strokeWidth="1.5" className={on ? 'fill-canvas stroke-ink' : 'fill-transparent stroke-transparent group-hover:stroke-line group-focus-visible:stroke-ink'}/>
        <Outline c={c} scale={on ? g.draw * .82 : g.draw} width={g.stroke}/>
        <text y={on ? g.code + 14 : low + 17} textAnchor="middle" className="fill-ink font-bold" fontSize={g.font}>{code(c.event_key)}</text></g> })}
  </svg>
}

/** What each circuit asks of a car: how much of the lap is flat out, and how fast its corners are. */
export function CircuitsAsk({ year, circuits, races }: { year: number; circuits: CircuitProfile[]; races: RaceSummary[] }) {
  const race = (key: string) => races.find(r => eventKey(year, r.event.round) === key)?.event
  const name = (key: string) => { const e = race(key); return e ? shortName(e.name) : key }, code = (key: string) => { const e = race(key); return e ? raceCode(e) : key.slice(-2) }
  const [view, setView] = useState<'Map' | 'List'>('Map'), [picked, setPicked] = useState<string | null>(null)
  // a layout is drawn once: from qualifying where it was measured, else from the sprint's; the season's second race on it adds nothing
  const drawn = useMemo(() => { const by = new Map<string, CircuitProfile>()
    for (const c of circuits) if (c.measured && c.outline.length && c.corner_kmh != null) { const was = by.get(c.layout); if (!was || was.session === 'sprint_qualifying' && c.session !== was.session) by.set(c.layout, c) }
    return [...by.values()] }, [circuits])
  const layout = circuits.find(c => c.event_key === picked && c.measured)?.layout
  const c = drawn.find(d => d.layout === layout) ?? drawn.at(-1), missing = circuits.filter(c => !c.measured)
  const rounds = c ? [...new Set(circuits.filter(x => x.layout === c.layout).map(x => x.round))] : []
  return <Card className="champ-full" eyebrow={`${year} season · qualifying`} title="What each circuit asks for" table={circuitsAskTable(circuits, name)}
    actions={<><Link className="px-3.5 h-10 rounded-[13px] border border-line inline-flex items-center bg-surface text-ink text-[13px] font-[650] transition-colors duration-200 hover:bg-surface-hover" to={`/analysis/${year}/circuit-fit`}>Which cars it suits →</Link>
      <Segments label="View" options={['Map', 'List'] as const} value={view} change={setView}/></>}>
    {view === 'List' ? <>
      <p className="pace-legend mb-3">{KINDS.map(k => <span key={k}><i className={'cp-key cp-k-' + k}/>{KIND_NAMES[k]}</span>)}</p>
      <ul className="gap-1.5 grid">{circuits.map(c => <li className="gap-x-3 gap-y-1 grid grid-cols-[minmax(160px,1fr)_minmax(160px,3fr)_90px] items-center upto-700:grid-cols-[minmax(0,1fr)_auto]" key={c.event_key + c.session}>
        <span><small className="text-muted">R{c.round}</small> {name(c.event_key)}{c.session === 'sprint_qualifying' && <small className="pit-n text-muted"> · sprint qualifying</small>}</span>
        {c.measured ? <>
          <span className="cp-share m-0 gap-0.5 flex h-6 upto-700:order-3 upto-700:col-span-2">{KINDS.filter(k => c.share[k]).map(k => <i key={k} className={'px-1.75 overflow-hidden rounded-[3px] flex min-w-0.5 items-center not-italic text-[11px] font-[650] whitespace-nowrap text-[#0b0c0f] [&.cp-k-straight]:text-ink cp-k-' + k} style={{ flexGrow: c.share[k] }}
            {...tip({ who: KIND_NAMES[k], big: `${pct(c.share[k])} %`, say: `of the lap, in ${count(c.sections[k] ?? 0, 'section')}` })}>
            {c.share[k] >= 0.07 ? `${SHORT[k]} ${pct(c.share[k])} %` : ''}</i>)}</span>
          <span className="fl-num">{pct(c.share.straight)} % flat out</span>
        </> : <span className="pit-note upto-700:col-span-2">Not measured: {c.reason}.</span>}
      </li>)}</ul></>
      : !c ? <Empty>No qualifying measured this season.</Empty>
      : <div data-whole="" className="gap-6.5 grid grid-cols-[minmax(0,1fr)_minmax(300px,372px)] upto-1000:grid-cols-[minmax(0,1fr)]">
        <div className="self-start overflow-hidden rounded-[22px] border border-line bg-[#0a0c11] light:bg-[#fbfbfd]"><CircuitMap circuits={drawn} chosen={c.event_key} pick={setPicked} code={code} name={name}/></div>
        <div className="p-5.5 rounded-[22px] border border-line flex flex-col bg-surface-2">
          <p className="eyebrow">Round {rounds.join(' and ')}{c.session === 'sprint_qualifying' && ' · sprint qualifying'}</p>
          <h3 className="mt-1.25 text-[23px] font-bold tracking-[-.02em]">{name(c.event_key)}</h3>
          <svg className="my-4 w-full h-auto max-h-65 flex-auto" viewBox="-112 -78 224 156" aria-hidden="true"><Outline c={c} scale={Math.min(1, 74 / Math.max(...c.outline.flatMap(o => o.points.map(p => Math.abs(p[1])))))} width={4.4} road={4.6}/></svg>
          <p className="mb-3 gap-2.5 flex items-baseline"><b className="text-[52px] font-[250] tracking-[-.045em] leading-none"><span>{pct(c.share.straight)}</span> %</b><span className="text-muted text-[14px]">of the lap flat out</span></p>
          <div className="mb-3.5 gap-0.5 flex h-2.25" aria-hidden="true">{KINDS.map(k => <i key={k} className={'rounded-[3px] cp-k-' + k} style={{ flex: c.share[k] ?? 0 }}/>)}</div>
          <ul>{KINDS.map(k => <li key={k} className="py-2 gap-2.5 border-t border-line grid grid-cols-[12px_minmax(0,1fr)_auto] items-center text-[14px]" {...tip({ who: KIND_NAMES[k], big: `${pct(c.share[k])} %`, say: `of the lap, in ${count(c.sections[k] ?? 0, 'section')}` })}>
            <i className={'size-2.75 rounded-[4px] cp-k-' + k}/><span>{KIND_NAMES[k]} <small className="text-quiet text-[12px]">{SPEEDS[k]}</small></span><b className="text-[18px] font-semibold tabular-nums">{pct(c.share[k])} %</b></li>)}
            <li className="py-2 border-y border-line flex justify-between items-center text-[14px]"><span>Average through the corners</span><b className="text-[18px] font-semibold tabular-nums">{Math.round(c.corner_kmh!)} <small className="text-muted text-[12px] font-medium">km/h</small></b></li></ul>
          {c.like.length > 0 && <p className="mt-4 text-[13.5px] font-[650]">Most like it {c.like.map((k, i) => <span key={k} className="text-muted font-medium">{i > 0 && ' · '}<button type="button" className="cursor-pointer hover:text-ink hover:underline underline-offset-3" onClick={() => setPicked(k)}>{name(k)}</button></span>)}</p>}
        </div>
      </div>}
    <Method m={circuitsAsk} lead={view === 'Map' && c ? 'Each drawing is coloured by what the car is doing there. Click a circuit for its figures.' : undefined}
      notes={missing.map(m => [name(m.event_key) + (m.session === 'sprint_qualifying' ? ', sprint qualifying' : ''), `Not measured: ${m.reason}.`] as const)}/>
  </Card>
}
