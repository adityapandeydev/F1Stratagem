import { useId, useState, type CSSProperties } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import { Card } from '../ui/Card'
import { Empty, Loading } from '../ui/States'
import { colour, fmt, teammateSteps, type Entry } from './standings'
import type { Round } from './season'
import { Segments } from './Segments'

type Metric = 'Points' | 'Gap to leader' | 'Position'
type Point = [number, number]
const left = 55, right = 945, top = 38, bottom = 388, width = 1000
// Race abbreviations follow the calendar mockup, including distinct stops in Spain and the US.
export const raceCodes: Record<string, string> = {
  albert_park: 'AUS', shanghai: 'CHN', suzuka: 'JPN', bahrain: 'BHR', jeddah: 'SAU',
  miami: 'MIA', villeneuve: 'CAN', monaco: 'MON', catalunya: 'ESP', red_bull_ring: 'AUT',
  silverstone: 'GBR', spa: 'BEL', hungaroring: 'HUN', zandvoort: 'NED', monza: 'ITA',
  madring: 'MAD', baku: 'AZE', sepang: 'MYS', marina_bay: 'SGP', americas: 'USA',
  rodriguez: 'MEX', interlagos: 'BRA', vegas: 'LVG', las_vegas: 'LVG', losail: 'QAT', yas_marina: 'ABU',
}
// Events at circuits without a code: by the event's name (its first words before "Grand Prix").
const nameCodes: Record<string, string> = {
  british: 'GBR', german: 'GER', french: 'FRA', italian: 'ITA', spanish: 'ESP', belgian: 'BEL', dutch: 'NED', austrian: 'AUT',
  hungarian: 'HUN', brazilian: 'BRA', 'são paulo': 'BRA', 'sao paulo': 'BRA', mexican: 'MEX', 'mexico city': 'MEX', canadian: 'CAN',
  'united states': 'USA', 'united states grand prix west': 'USW', japanese: 'JPN', chinese: 'CHN', australian: 'AUS',
  malaysian: 'MYS', bahrain: 'BHR', monaco: 'MON', portuguese: 'POR', 'san marino': 'SMR', european: 'EUR', pacific: 'PAC',
  argentine: 'ARG', 'south african': 'RSA', swedish: 'SWE', swiss: 'SUI', luxembourg: 'LUX', korean: 'KOR', indian: 'IND',
  russian: 'RUS', turkish: 'TUR', 'abu dhabi': 'ABU', singapore: 'SGP', azerbaijan: 'AZE', styrian: 'STY',
  '70th anniversary': '70A', eifel: 'EIF', tuscan: 'TUS', 'emilia romagna': 'EMI', sakhir: 'SKH', 'saudi arabian': 'SAU',
  qatar: 'QAT', miami: 'MIA', 'las vegas': 'LVG', detroit: 'DET', dallas: 'DAL', 'caesars palace': 'CPL', moroccan: 'MAR',
  pescara: 'PES', 'indianapolis 500': 'IND', 'madrid': 'MAD',
}
/** A three-letter code for an event: its circuit's, else by its name, else the name's first letters. */
export function raceCode(event: { circuit_id: string; name: string }): string {
  const name = event.name.replace(/\s*Grand Prix.*$/i, '').trim().toLowerCase()
  return raceCodes[event.circuit_id] ?? nameCodes[name] ?? nameCodes[event.name.toLowerCase()] ??
    event.name.replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase()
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
  const ends = lines.filter(l => l.last !== null).slice(0, 6).sort((a,b) => y(a.last!) - y(b.last!))
  const labelY = new Map<string, number>()
  let prev = top - 14
  ends.forEach(({entry,last}, i) => {
    const pos = Math.min(bottom - (ends.length - 1 - i) * 15, Math.max(prev + 15, y(last!)))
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
  return <svg className="progression-svg" viewBox={`0 0 ${width} 430`} tabIndex={0} role="group"
    aria-label={metric + ' by round. Use left and right arrow keys to inspect rounds.'}
    onPointerMove={onMove} onPointerLeave={() => setInspecting(false)} onPointerCancel={() => setInspecting(false)} onBlur={() => setInspecting(false)} onKeyDown={onKey}>
    <title>{metric} by round</title>
    {ticks.map(v => <g key={v}><line x1={left} x2={right} y1={y(v)} y2={y(v)} className="axis-rule"/>
      <text x={left-10} y={y(v)+4} textAnchor="end" className="axis-text">{fmt(v)}</text></g>)}
    {rounds.map(({event}, i) => <text key={event.event_key} x={x(i)} y={416} textAnchor="middle" className="axis-text"><title>{event.name}</title>{raceCode(event)}</text>)}
    <g>
      {lines.map(({entry, runs, last, style}, index) => <g className="tint series" key={entry.id} style={{...style, '--i': Math.min(index, 12)} as CSSProperties}>
        {index < 3 && <defs><linearGradient id={gradientId+'-'+index} x1="0" x2="0" y1="0" y2="1">
          <stop stopColor="var(--series)" stopOpacity=".14"/><stop offset="1" stopColor="var(--series)" stopOpacity="0"/>
        </linearGradient></defs>}
        {runs.map((run, n) => <g key={n}>
          {index < 3 && run.length > 1 && <path className="series-area" d={curve(run) + ' V' + bottom + ' H' + run[0][0] + ' Z'} fill={`url(#${gradientId}-${index})`}/>}
          {run.length === 1 ? <circle className="series-end" cx={run[0][0]} cy={run[0][1]} r="3" fill="var(--series)"/>
            : <path className="series-line" pathLength={1} d={curve(run)} fill="none" stroke="var(--series)" strokeWidth={index < 3 ? 3 : 2}
              opacity={index < 3 ? 1 : .72}/>}
        </g>)}
        {last !== null && <circle className="series-end" cx={x(rounds.length-1)} cy={y(last)} r="4" fill="var(--series)"/>}
        {labelY.has(entry.id) && <text x={x(rounds.length-1)+9} y={labelY.get(entry.id)!+4} className="chart-end series-end">{entry.label.slice(0,13)} {fmt(last!)}</text>}
      </g>)}
    </g>
    <g className="chart-inspection" data-visible={inspecting} aria-hidden={!inspecting}>
    <line x1={x(at)} x2={x(at)} y1={top} y2={bottom} className="cursor-rule"/>
    <g transform={`translate(${Math.min(x(at)+12, right-172)},27)`}>
      <rect width="166" height={32+tip.length*20} rx="12" className="chart-tip"/>
      <text x="12" y="20" className="tip-heading">{rounds[at].event.name.replace(/ Grand Prix$/,'')} · R{rounds[at].event.round}</text>
      {tip.map(({entry,style}, i) => <text key={entry.id} x="12" y={42+i*20} className="tint chart-end" style={style}>{entry.label} {fmt(valueAt(entry, at, metric)!)}</text>)}
    </g>
    </g>
    {inspecting && <desc aria-live="polite">{rounds[at].event.name}: {tip.map(({entry}) => entry.name+' '+fmt(valueAt(entry,at,metric)!)).join(', ')}</desc>}
  </svg>
}

export function Progression({ entries, rounds, year, loading }: { entries: Entry[]; rounds: Round[]; year: number; loading: boolean }) {
  const [metric, setMetric] = useState<Metric>('Points')
  const [limit, setLimit] = useState<'Top 6'|'All'>('Top 6')
  const field = limit === 'All' ? entries : entries.slice(0,6)
  return <Card className="champ-progress" eyebrow="Points progression" title="The championship race" actions={<>
    <Segments label="Chart metric" options={['Points','Gap to leader','Position'] as const} value={metric} change={setMetric}/>
    <Segments label="Chart field" options={['Top 6','All'] as const} value={limit} change={setLimit}/>
  </>}>
    <div className="chart-well">
      {loading ? <Loading label="Loading round history…"/> : rounds.at(-1)?.event.round === 1 ?
        <div className="chart-note"><strong>One round in.</strong><p>The championship race takes shape from round 2. After one round, the standings are the whole story.</p></div>
        : entries.length && rounds.length ?
        <Plot key={metric+limit+rounds.at(-1)?.event.event_key} metric={metric} entries={field} rounds={rounds} year={year}/> :
        <Empty>No round history available.</Empty>}
    </div>
  </Card>
}
