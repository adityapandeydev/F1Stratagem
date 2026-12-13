import { useId, useState, type CSSProperties } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import { Card } from '../ui/Card'
import { Empty, Loading } from '../ui/States'
import { colour, fmt, teammateSteps, type Entry } from './standings'
import type { Round } from './season'
import { Segments } from './Segments'

const seriesEnd = '[transform-box:fill-box] origin-[center] animate-[series-pop_360ms_cubic-bezier(.2,.9,.3,1.35)_calc(var(--i)_*_55ms_+_780ms)_both] [&&]:motion-reduce:animate-none'

type Metric = 'Points' | 'Gap to leader' | 'Position'
type Point = [number, number]
const left = 55, right = 945, top = 38, bottom = 388, width = 1000
/** An event's label on charts: its country's code, the same for every race in a country (USA, USA, USA in 2026; GBR, GBR
 *  in 2020); the full name shows on hover and in the round picker. */
/** A round's label: its circuit's three-letter code (SIL, MON, LVG). */
export function raceCode(event: { circuit_code?: string; name: string }): string {
  return event.circuit_code || event.name.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase()
}

const valueAt = (entry: Entry, round: number, metric: Metric) => {
  const sample = entry.series[round]
  if (!sample) return null
  return metric === 'Position' ? sample.position : metric === 'Points' ? sample.points : sample.gap
}

// Limit tangents at changes in direction so the curve stays within the published scores.
export function curve(points: Point[]) {
  const slopes = points.slice(1).map(([x,y],i) => (y-points[i][1]) / (x-points[i][0]))
  const tangent = (i: number) => {
    if (i === 0) return slopes[0]
    if (i === points.length-1) return slopes[i-1]
    const a = slopes[i-1], b = slopes[i]
    return a*b <= 0 ? 0 : 2*a*b/(a+b)
  }
  return points.reduce((path, [x, y], i) => {
    if (!i) return 'M' + x + ' ' + y
    const [px, py] = points[i - 1], dx = (x-px)/3
    return path + ' C' + (px+dx) + ' ' + (py+dx*tangent(i-1)) + ' ' + (x-dx) + ' ' + (y-dx*tangent(i)) + ' ' + x + ' ' + y
  }, '')
}

function Plot({ entries, rounds, metric, year }: { entries: Entry[]; rounds: Round[]; metric: Metric; year: number }) {
  const [cursor, setCursor] = useState(0)
  const [inspecting, setInspecting] = useState(false)
  const gradientId = useId()
  const values = entries.flatMap(entry => rounds.flatMap((_, i) => valueAt(entry, i, metric) ?? []))
  if (!values.length) return <Empty>No progression published for these rounds.</Empty>
  const min = metric === 'Position' ? 1 : Math.min(0,...values)
  const max = metric === 'Position' ? Math.max(2,...values) : Math.max(0,...values)
  const rough = Math.max(1,(max-min)/4)
  const unit = 10 ** Math.floor(Math.log10(rough))
  const step = ([1,2,2.5,5,10].find(n => n*unit >= rough) ?? 10)*unit
  const lo = metric === 'Position' ? 1 : Math.floor(min/step)*step
  const hi = Math.max(lo+1,Math.ceil(max/step)*step)
  const x = (i: number) => rounds.length === 1 ? width / 2 : left + i / Math.max(rounds.length - 1, 1) * (right - left)
  const y = (v: number) => metric === 'Position' ? top + (v - lo) / (hi - lo) * (bottom - top)
    : bottom - (v - lo) / (hi - lo) * (bottom - top)
  const at = Math.min(cursor, rounds.length - 1)
  const ticks = Array.from({length:Math.floor((hi-lo)/step)+1}, (_,i) => lo+i*step)
  if (metric === 'Position' && ticks.at(-1) !== hi) ticks.push(hi)
  // teammates: the team colour for the first, lighter shades for the next (as the constructors bars split points)
  const steps = teammateSteps(entries)
  const lines = entries.map(entry => {
    const runs: Point[][] = []
    let run: Point[] = []
    entry.series.forEach((_, i) => {
      const v = valueAt(entry, i, metric)
      if (v === null) { run = []; return }
      if (!run.length) runs.push(run)
      run.push([x(i), y(v)])
    })
    const last = valueAt(entry, rounds.length - 1, metric)
    return { entry, runs, last, style: colour(entry.team, year, steps.get(entry.id) ?? 0) }
  })
  // every line is labelled at its end; labels keep apart (tighter and smaller when many) and a thin leader joins a
  // label pushed off its line
  // at most as many as fit 9 apart (the leaders first; e.g. 1950s seasons list over 50 drivers)
  const labelTop = top - 8, labelBottom = bottom + 2, fits = Math.floor((labelBottom - labelTop) / 9) + 1
  const ends = lines.filter(l => l.last !== null).slice(0, fits).sort((a,b) => y(a.last!) - y(b.last!))
  const gap = Math.min(15, (labelBottom - labelTop) / Math.max(ends.length - 1, 1))
  const labelSize = Math.min(13, gap - 1.5)
  const labelY = new Map<string, number>()
  let prev = labelTop - gap
  ends.forEach(({entry,last}, i) => {
    const pos = Math.min(labelBottom - (ends.length - 1 - i) * gap, Math.max(prev + gap, y(last!)))
    labelY.set(entry.id, pos); prev = pos
  })
  const tip = lines.filter(l => valueAt(l.entry, at, metric) !== null).slice(0,3)
  function onMove(e: PointerEvent<SVGSVGElement>) {
    const svg = e.currentTarget, matrix = svg.getScreenCTM()
    if (!matrix) return
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse())
    if (p.x < left || p.x > right || p.y < top || p.y > bottom) {
      setInspecting(false)
      return
    }
    setInspecting(true)
    setCursor(Math.max(0, Math.min(rounds.length - 1, Math.round((p.x - left) / (right - left) * (rounds.length - 1)))))
  }
  function onKey(e: KeyboardEvent<SVGSVGElement>) {
    if (e.key === 'Escape') setInspecting(false)
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault()
      setInspecting(true)
      setCursor(Math.max(0, Math.min(rounds.length - 1, at + (e.key === 'ArrowLeft' ? -1 : 1))))
    }
  }
  return <svg className="progression-svg overflow-visible w-full block [touch-action:pan-y] upto-780:min-w-[570px]" viewBox={`0 0 ${width} 430`} tabIndex={0} role="group"
    aria-label={metric + ' by round. Use left and right arrow keys to inspect rounds.'}
    onPointerMove={onMove} onPointerLeave={() => setInspecting(false)} onPointerCancel={() => setInspecting(false)} onBlur={() => setInspecting(false)} onKeyDown={onKey}>
    <title>{metric} by round</title>
    {ticks.map(v => <g key={v}><line x1={left} x2={right} y1={y(v)} y2={y(v)} className="stroke-line"/>
      <text x={left-10} y={y(v)+4} textAnchor="end" className="fill-quiet text-[12px]">{fmt(v)}</text></g>)}
    {rounds.map(({event}, i) => <text key={event.event_key} x={x(i)} y={416} textAnchor="middle" className="fill-quiet text-[12px]"><title>{event.name}</title>{raceCode(event)}</text>)}
    <g>
      {lines.map(({entry, runs, last, style}, index) => <g className="tint series" key={entry.id} style={{...style, '--i': Math.min(index, 12)} as CSSProperties}>
        {index < 3 && <defs><linearGradient id={gradientId+'-'+index} x1="0" x2="0" y1="0" y2="1">
          <stop stopColor="var(--series)" stopOpacity=".14"/><stop offset="1" stopColor="var(--series)" stopOpacity="0"/>
        </linearGradient></defs>}
        {runs.map((run, n) => <g key={n}>
          {index < 3 && run.length > 1 && <path className="animate-[series-fill_520ms_ease-out_calc(var(--i)_*_55ms_+_420ms)_both] [&&]:motion-reduce:animate-none" d={curve(run) + ' V' + bottom + ' H' + run[0][0] + ' Z'} fill={`url(#${gradientId}-${index})`}/>}
          {run.length === 1 ? <circle className={seriesEnd} cx={run[0][0]} cy={run[0][1]} r="3" fill="var(--series)"/>
            : <path className="[stroke-dasharray:1] [stroke-dashoffset:1] animate-[series-draw_950ms_cubic-bezier(.5,.05,.2,1)_calc(var(--i)_*_55ms)_forwards] [&&]:motion-reduce:[stroke-dashoffset:0] [&&]:motion-reduce:animate-none" pathLength={1} d={curve(run)} fill="none" stroke="var(--series)" strokeWidth={index < 3 ? 3 : 2}
              opacity={index < 3 ? 1 : .72}/>}
        </g>)}
        {last !== null && <circle className={seriesEnd} cx={x(rounds.length-1)} cy={y(last)} r="4" fill="var(--series)"/>}
        {labelY.has(entry.id) && Math.abs(labelY.get(entry.id)! - y(last!)) > 3 &&
          <path className="fill-none stroke-(color:--series) stroke-1 opacity-55 [transform-box:fill-box] origin-[center] animate-[series-pop_360ms_cubic-bezier(.2,.9,.3,1.35)_calc(var(--i)_*_55ms_+_780ms)_both] [&&]:motion-reduce:animate-none" d={`M${x(rounds.length-1)+5},${y(last!)} L${x(rounds.length-1)+14},${labelY.get(entry.id)!}`}/>}
        {labelY.has(entry.id) && <text x={x(rounds.length-1)+(Math.abs(labelY.get(entry.id)! - y(last!)) > 3 ? 17 : 9)} y={labelY.get(entry.id)!+labelSize*.32}
          className="fill-(color:--series) text-[13px] font-bold [transform-box:fill-box] origin-[center] animate-[series-pop_360ms_cubic-bezier(.2,.9,.3,1.35)_calc(var(--i)_*_55ms_+_780ms)_both] [&&]:motion-reduce:animate-none" style={{fontSize: labelSize}}>{entry.label.slice(0,4)} {fmt(last!)}</text>}
      </g>)}
    </g>
    <g className="pointer-events-none opacity-0 transition-[opacity] [&&]:motion-reduce:transition-none data-[visible=true]:opacity-100" data-visible={inspecting} aria-hidden={!inspecting}>
    <line x1={x(at)} x2={x(at)} y1={top} y2={bottom} className="stroke-quiet [stroke-dasharray:3_5] opacity-60"/>
    <g transform={`translate(${Math.min(x(at)+12, right-172)},27)`}>
      <rect width="166" height={32+tip.length*20} rx="12" className="fill-dialog stroke-dialog-line"/>
      <text x="12" y="20" className="fill-muted text-[12px] font-semibold">{rounds[at].event.name.replace(/ Grand Prix$/,'')} · R{rounds[at].event.round}</text>
      {tip.map(({entry,style}, i) => <text key={entry.id} x="12" y={42+i*20} className="tint fill-(color:--series) text-[13px] font-bold" style={style}>{entry.label} {fmt(valueAt(entry, at, metric)!)}</text>)}
    </g>
    </g>
    {inspecting && <desc aria-live="polite">{rounds[at].event.name}: {tip.map(({entry}) => entry.name+' '+fmt(valueAt(entry,at,metric)!)).join(', ')}</desc>}
  </svg>
}

export function Progression({ entries, rounds, year, loading }: { entries: Entry[]; rounds: Round[]; year: number; loading: boolean }) {
  const [metric, setMetric] = useState<Metric>('Points')
  const [limit, setLimit] = useState<'Top 6'|'All'>('Top 6')
  const field = limit === 'All' ? entries : entries.slice(0,6)
  return <Card className="flex flex-col" eyebrow="Points progression" title="The championship race" actions={<>
    <Segments label="Chart metric" options={['Points','Gap to leader','Position'] as const} value={metric} change={setMetric}/>
    <Segments label="Chart field" options={['Top 6','All'] as const} value={limit} change={setLimit}/>
  </>}>
    <div className="chart-well overflow-visible rounded-[20px] border border-(color:--map-line) flex-1 grid items-center min-h-57.5 bg-(color:--map-bg) [&&]:upto-780:min-h-43.75 upto-780:[&:has(.progression-svg)]:overflow-x-auto">
      {loading ? <Loading label="Loading round history…"/> : rounds.at(-1)?.event.round === 1 ?
        <div className="p-6 justify-self-center max-w-[42ch] text-center"><strong className="block text-[18px] font-[650] tracking-[-.01em]">One round in.</strong><p className="mt-1.5 text-muted text-[14px] leading-[1.5]">The championship race takes shape from round 2. After one round, the standings are the whole story.</p></div>
        : entries.length && rounds.length ?
        <Plot key={metric+limit+rounds.at(-1)?.event.event_key} metric={metric} entries={field} rounds={rounds} year={year}/> :
        <Empty>No round history available.</Empty>}
    </div>
  </Card>
}
