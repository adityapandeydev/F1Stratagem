import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { shortName } from '../seasons/shared'
import { teamDisplayName } from '../theme/teamColours'
import { tip } from '../ui/tip'
import { usePhone } from '../ui/phone'
import type { PaceSeasonEvent, PaceSeasonEventRow as PaceRow } from '../api/types/analysis-pace-season-events'

export type Unit = 'Percent' | 'Seconds'
export type Shows = 'Gap to the fastest' | 'Against their own average'
/** One team's row: its place, its bar, and what the bar rests on. */
export type BoardRow = { id: string; name: string; value: number | null; under?: string; range?: [number, number]; why?: string; faint?: boolean; foot?: string }

export const fmtGap = (v: number, unit: Unit) => v === 0 ? (unit === 'Percent' ? '0.00 %' : '0.000 s')
  : '+' + (unit === 'Percent' ? v.toFixed(2) + ' %' : v.toFixed(3) + ' s')
export const cellValue = (r: PaceRow | undefined, unit: Unit) => r && r.gap_pct != null ? (unit === 'Percent' ? r.gap_pct : r.gap_s) : null
const against = (r: PaceRow | undefined, unit: Unit) => (r && (unit === 'Percent' ? r.own_pct : r.own_s)) ?? null
const signed = (v: number, digits: number) => (v.toFixed(digits) === (-v).toFixed(digits) || Math.abs(v) < .5 / 10 ** digits ? '' : v < 0 ? '−' : '+') + Math.abs(v).toFixed(digits)

const TOP = 14, FOOT = 14, CODES = 22
/** Lines that are level at every race never pass above the fastest. */
const level = (p: (readonly [number, number])[]) => 'M' + p[0].map(v => v.toFixed(1)) + p.slice(1).map((q, i) => { const m = ((p[i][0] + q[0]) / 2).toFixed(1)
  return `C${m} ${p[i][1].toFixed(1)} ${m} ${q[1].toFixed(1)} ${q[0].toFixed(1)} ${q[1].toFixed(1)}` }).join('')
const spread = (ends: { id: string; y: number }[]) => { const out = [...ends].sort((a, b) => a.y - b.y).map(e => ({ ...e }))
  out.forEach((e, i) => { if (i) e.y = Math.max(e.y, out[i - 1].y + 16) }); return out }

const label = 'text-center text-[11px] text-muted font-semibold'
const Heading = ({ title, sub, children }: { title: string; sub: ReactNode; children?: ReactNode }) => <div className="gap-x-6 gap-y-3 flex flex-wrap items-end justify-between">
  <div className="min-w-0"><h3 className="text-[16px] font-bold">{title}</h3><p className="mt-1 text-muted text-[12.5px] leading-normal">{sub}</p></div>{children}</div>

/** The teams in order: the place, the gap as a bar, and what it rests on. */
function Ranking({ rows, unit, year }: { rows: BoardRow[]; unit: Unit; year: number }) {
  const most = Math.max(...rows.map(r => Math.max(r.value ?? 0, r.range?.[1] ?? 0)), .5), under = rows.some(r => r.under)
  return <ol className="gap-x-2.5 grid" style={{ gridTemplateColumns: `20px minmax(0,max-content) minmax(40px,1fr) max-content${under ? ' max-content' : ''}` }}>{rows.map((r, i) => {
    const name = teamDisplayName(r.name, year)
    return <li key={r.id} data-team={r.id} className={`tint h-[35px] col-span-full grid grid-cols-subgrid items-center text-[13.5px] animate-[standing-enter_.45s_calc(var(--i)_*_35ms)_both] ${r.faint ? 'opacity-60' : ''}`} style={{ ...colour(r.name, year), '--i': i } as CSSProperties}>
      <span className="text-muted text-[12.5px] font-light text-right">{i + 1}</span>
      <span className="pace-team pr-2 min-w-0 [&&]:font-[680]"><i className="flex-none"/><span className="truncate">{name}</span></span>
      <span className="relative h-3.5 rounded-[5px] bg-surface" {...(r.value == null ? tip({ who: name, why: r.why ?? 'No figure for this team.' }) : tip({ who: name, side: r.under, big: r.value === 0 ? 'Fastest' : fmtGap(r.value, unit), say: r.value === 0 ? 'the quickest team' : 'to the quickest team',
        range: r.range && { at: r.value, lo: r.range[0], hi: r.range[1] }, foot: r.foot }))}>
        {r.value == null ? <span className="absolute inset-0 grid place-items-center pt-px text-[10.5px] leading-none text-quiet whitespace-nowrap">Not Measured</span> : r.value > 0
          ? <span className="left-0 inset-y-0 rounded-[5px] absolute bg-[linear-gradient(90deg,color-mix(in_srgb,var(--series)_45%,transparent),var(--series))] origin-left animate-[bar-grow_.6s_ease-out_both]" style={{ width: r.value / most * 100 + '%' }}/>
          : <span className="left-0 top-0.5 size-2.5 rounded-circle absolute bg-(color:--series)"/>}
        {r.range && r.range[1] > r.range[0] && <span className="top-1.5 absolute h-0.5 bg-ink opacity-80 before:absolute before:left-0 before:-top-1 before:h-2.5 before:w-0.5 before:bg-ink before:content-[''] after:absolute after:right-0 after:-top-1 after:h-2.5 after:w-0.5 after:bg-ink after:content-['']"
          style={{ left: Math.max(0, r.range[0]) / most * 100 + '%', width: (r.range[1] - Math.max(0, r.range[0])) / most * 100 + '%' }}/>}</span>
      <b className="pl-1 text-right font-[680] whitespace-nowrap tabular-nums">{r.value == null ? '–' : r.value === 0 ? 'Fastest' : fmtGap(r.value, unit)}</b>
      {under && <small className="text-muted text-[11.5px] whitespace-nowrap tabular-nums">{r.under}</small>}
    </li> })}</ol>
}

/** The teams in order beside their gaps as lines, and under both the gap of every team at every race. `average` and `colours`: the choices that
 *  change the order alone and the colours alone, each above what it changes. On a phone the lines are under the same races as the table. */
export function PaceBoard({ rows, events, unit, year, codes, selected, shows, head, noun, average, colours }: { rows: BoardRow[]; events: PaceSeasonEvent[]; unit: Unit; year: number
  codes: Map<string, string>; selected?: string; shows: Shows; head: string; noun: string; average: ReactNode; colours: ReactNode }) {
  const phone = usePhone()
  const [which, setWhich] = useState<'Top 4' | 'All'>('Top 4')
  const [hover, setHover] = useState<number | null>(null)
  const box = useRef<HTMLDivElement>(null), plot = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ box: 320, plot: 700 })
  useEffect(() => {
    const read = () => box.current && plot.current && setSize({ box: box.current.clientWidth, plot: plot.current.clientWidth })
    read()
    const watch = new ResizeObserver(read)
    if (box.current) watch.observe(box.current)
    if (plot.current) watch.observe(plot.current)
    return () => watch.disconnect()
  }, [phone])
  // on a phone the picked race starts in view
  const at = events.findIndex(e => e.event.event_key === selected)
  useEffect(() => { const b = box.current, p = plot.current
    if (phone && b && p && b.scrollWidth > b.clientWidth) b.scrollTo({ left: at < 0 ? 0 : (at + .5) / events.length * p.clientWidth - p.clientWidth / events.length * 2 }) }, [at, events.length, phone])

  const own = shows === 'Against their own average'
  const find = (e: PaceSeasonEvent, id: string) => e.rows.find(r => r.team.id === id)
  const code = (e: PaceSeasonEvent) => codes.get(e.event.event_key) ?? 'R' + e.event.round
  const lows = events.map(e => Math.min(...e.rows.map(r => cellValue(r, unit)).filter((v): v is number => v != null)))
  const fastest = (e: number, id: string) => { const v = cellValue(find(events[e], id), unit); return v != null && v <= lows[e] }
  const all = events.flatMap(e => e.rows.map(r => own ? Math.abs(against(r, unit) ?? 0) : cellValue(r, unit) ?? 0))
  // the strongest colour is for the largest tenth, so one odd race does not wash out the others
  const full = [...all].sort((a, b) => a - b)[Math.floor(all.length * .9)] || 1
  const digits = unit === 'Percent' ? 1 : 2

  // the lines
  const height = phone ? 190 : 384, bottom = height - (phone ? 0 : CODES)
  const drawn = (which === 'Top 4' ? rows.slice(0, 4) : rows).filter(r => events.some(e => cellValue(find(e, r.id), unit) != null))
  const vals = drawn.flatMap(r => events.map(e => cellValue(find(e, r.id), unit) ?? 0))
  const step = [.1, .2, .25, .5, 1, 2, 5].find(s => Math.max(...vals, .1) / s <= 3.2) ?? 10, ymax = Math.max(step, Math.ceil(Math.max(...vals, .1) / step - .15) * step)
  const cw = size.plot / events.length, x = (i: number) => (i + .5) * cw, y = (v: number) => TOP + v / ymax * (bottom - TOP - FOOT)
  const ticks = Array.from({ length: Math.round(ymax / step) + 1 }, (_, i) => i * step)
  const lines = drawn.map(r => {
    const runs: [number, number][][] = [[]]
    events.forEach((e, i) => { const v = cellValue(find(e, r.id), unit); if (v == null) runs.push([]); else runs.at(-1)!.push([x(i), Math.min(y(v), bottom - 2)]) })
    return { ...r, runs: runs.filter(p => p.length), end: runs.flat().at(-1)![1] }
  })
  const ends = spread(lines.map(l => ({ id: l.id, y: l.end })))
  const read = hover ?? (at >= 0 ? at : null)
  const teams = <Segments label="Teams" options={['Top 4', 'All'] as const} value={which} change={setWhich}/>
  const heading = <><Heading title="Gap to the fastest, race by race" sub="Ringed in purple: the fastest that day.">{teams}</Heading>
    <p className="mt-2 gap-x-3.5 flex min-h-10 flex-wrap content-start text-[12.5px] leading-[20px]">{read != null && <><span className="text-muted">{shortName(events[read].event.name)}</span>
      {drawn.map(r => ({ r, v: cellValue(find(events[read], r.id), unit) })).sort((a, b) => (a.v ?? 99) - (b.v ?? 99)).map(({ r, v }) =>
        <span key={r.id} className="tint gap-2 inline-flex items-center" style={colour(r.name, year)}><i className="size-2 rounded-[2px] bg-(color:--series)"/>{teamDisplayName(r.name, year)}
          <b className="font-[650] tabular-nums">{v == null ? '–' : v === 0 ? 'fastest' : fmtGap(v, unit)}</b></span>)}</>}</p></>
  const solid = 'bg-[color-mix(in_srgb,var(--text)_6%,var(--canvas))]'
  const chart = <div className={phone ? 'w-max grid' : 'grid'} style={{ gridTemplateColumns: phone ? `104px ${events.length * 40 - 2}px 78px` : '56px minmax(0,1fr) 84px' }}>
    <div className={phone ? `sticky left-0 z-2 ${solid}` : 'relative'} style={{ height }} aria-hidden="true">{ticks.map(t => <span key={t} className="right-3 absolute -translate-y-1/2 text-muted text-[11px] whitespace-nowrap" style={{ top: y(t) }}>
      {t === 0 ? 'fastest' : unit === 'Percent' ? `+${+t.toFixed(2)} %` : `+${+t.toFixed(2)} s`}</span>)}</div>
    <div ref={plot} className="min-w-0">
      <svg width={size.plot} height={height} viewBox={`0 0 ${size.plot} ${height}`} className="pace-lines block max-w-full overflow-visible" role="img" aria-label="Gap to the fastest team at each race"
        onMouseLeave={() => setHover(null)} onMouseMove={e => { const b = e.currentTarget.getBoundingClientRect(); setHover(Math.max(0, Math.min(events.length - 1, Math.floor((e.clientX - b.left) / b.width * events.length)))) }}>
        <rect width={size.plot} height={height} fill="transparent"/>
        {at >= 0 && <rect x={x(at) - cw / 2 + 1} y={1} width={cw - 2} height={height - 2} rx={8} className="fill-pressed stroke-ink [stroke-width:1.6]"/>}
        {ticks.map(t => <line key={t} x1={0} x2={size.plot} y1={y(t)} y2={y(t)} className="grid" opacity={t ? 1 : 2}/>)}
        {hover != null && <line x1={x(hover)} x2={x(hover)} y1={4} y2={bottom - 4} className="stroke-muted [stroke-dasharray:3_3]"/>}
        {[...lines].reverse().map(l => <g key={l.id} className="tint" style={colour(l.name, year)}>{l.runs.map((p, k) => p.length > 1 ? <path key={k} d={level(p)} fill="none" stroke="var(--series)" strokeWidth={which === 'All' ? 1.8 : 2.6} strokeLinecap="round" strokeLinejoin="round"/>
          : <circle key={k} cx={p[0][0]} cy={p[0][1]} r="2.6" fill="var(--series)"/>)}
          {hover != null && cellValue(find(events[hover], l.id), unit) != null && <circle cx={x(hover)} cy={Math.min(y(cellValue(find(events[hover], l.id), unit)!), bottom - 2)} r="4" fill="var(--series)" className="stroke-surface stroke-2"/>}</g>)}
        {lines.map(l => events.map((e, k) => fastest(k, l.id) && <circle key={l.id + e.event.event_key} className="tint" style={colour(l.name, year)} cx={x(k)} cy={y(0)} r="4.8" fill="var(--series)" stroke="var(--fastest)" strokeWidth="2"/>))}
        {!phone && events.map((e, k) => <text key={e.event.event_key} x={x(k)} y={height - 9} textAnchor="middle" className={k === at || k === hover ? 'fill-ink' : 'fill-muted'} fontSize={cw < 30 ? 9 : 10} fontWeight={k === at ? 800 : 600}>{code(e)}</text>)}
      </svg></div>
    <div className="relative" aria-hidden="true">{ends.map(e => lines.length <= 4 && <span key={e.id} className="left-2.5 absolute -translate-y-1/2 text-[12px] font-[680] whitespace-nowrap" style={{ top: e.y }}>{teamDisplayName(rows.find(r => r.id === e.id)!.name, year)}</span>)}</div>
  </div>
  const legend = which === 'All' && <p className="pace-legend mt-3">{lines.map(l => <span key={l.id} className="tint" style={colour(l.name, year)}><i/>{teamDisplayName(l.name, year)}</span>)}</p>

  const stuck = 'upto-1100:sticky upto-1100:left-0 upto-1100:z-2 upto-1100:bg-[color-mix(in_srgb,var(--text)_6%,var(--canvas))]'
  const matrix = <div className="relative gap-x-[clamp(2px,.32vw,6px)] grid" style={{ gridTemplateColumns: phone ? `102px repeat(${events.length},38px) 76px`
    : `minmax(104px,164fr) repeat(${events.length},minmax(${unit === 'Percent' ? (own ? 28 : 25) : own ? 32 : 29}px,49fr)) minmax(58px,84fr)` }}>
    {/* the picked race, through the table */}
    {at >= 0 && <i className="-mx-[3px] rounded-[10px] border-[1.6px] border-ink bg-pressed pointer-events-none" style={{ gridColumn: 2 + at, gridRow: '1 / 3' }}/>}
    <div className="h-8.5 col-span-full row-start-1 grid grid-cols-subgrid items-center">
      <span className={`${stuck} h-full`}/>
      {events.map(e => <span key={e.event.event_key} className={`${label} ${e.event.event_key === selected ? '[&&]:text-ink [&&]:font-extrabold' : ''}`} {...tip(e.event.name)}>{code(e)}</span>)}
      <span className={`${label} [&&]:font-normal whitespace-nowrap`}>fastest in</span></div>
    <ol className="pb-1 col-span-full row-start-2 grid grid-cols-subgrid">{rows.map((r, i) => {
      const count = events.filter((_, e) => fastest(e, r.id)).length, name = teamDisplayName(r.name, year)
      return <li key={r.id} data-team={r.id} data-cells className={`tint h-11 upto-1280:h-9.5 col-span-full grid grid-cols-subgrid items-center text-[13.5px] animate-[standing-enter_.45s_calc(var(--i)_*_35ms)_both] ${r.faint ? 'opacity-60' : ''}`} style={{ ...colour(r.name, year), '--i': i } as CSSProperties}>
        <span data-pin className={`pace-team ${stuck} h-full min-w-0 [&&]:font-[680]`}><i className="flex-none"/><span className="truncate">{name}</span></span>
        {events.map((e, k) => {
          const row = find(e, r.id), v = cellValue(row, unit), d = own ? against(row, unit) : v, best = fastest(k, r.id), where = shortName(e.event.name)
          const cell = 'h-9 upto-1280:h-8 rounded-lg grid place-items-center'
          if (v == null || d == null) return <span key={e.event.event_key} className={`v-hatch ${cell} text-quiet`} {...tip({ who: row ? 'Not counted' : 'Not measured', side: where, why: row ? row.flags.join(', ') || 'This race is left out of the season figure.' : 'No figure for this team at this race.' })}/>
          const h = Math.min(1, Math.abs(d) / full)
          return <span key={e.event.event_key} className={`${cell} text-[13px] upto-1280:text-[11.5px] tabular-nums ${row!.counted ? '' : 'opacity-50'} ${best ? `font-[750] ${own ? '' : 'text-(color:--fastest)'} [box-shadow:inset_0_0_0_1.6px_var(--fastest)]` : 'font-semibold'}`}
            style={{ background: best && !own ? 'color-mix(in srgb, var(--fastest) 22%, var(--surface-2))' : `color-mix(in srgb, var(--${d < 0 ? 'better' : 'worse'}) ${(5 + h * 53).toFixed(0)}%, var(--surface-2))` }}
            {...tip({ who: name, side: where, big: v === 0 ? 'Fastest' : fmtGap(v, unit), say: v === 0 ? 'the quickest team' : 'to the quickest team',
              foot: [own && `${Math.abs(d).toFixed(unit === 'Percent' ? 2 : 3)} ${unit === 'Percent' ? '%' : 's'} ${d < 0 ? 'better' : 'worse'} than their season average`, !row!.counted && 'Left out of the season average', row!.flags.join(', ')].filter(Boolean).join(' · ') || undefined })}>{own ? signed(d, digits) : v.toFixed(digits)}</span> })}
        <span className={`text-center text-[15px] ${count ? 'font-bold text-(color:--fastest)' : 'text-quiet'}`} {...tip(count ? `Fastest at ${count} ${count === 1 ? 'race' : 'races'}` : 'Never the fastest')}>{count || '–'}</span>
      </li> })}</ol>
  </div>

  return <div className="min-w-0">
    <div className="gap-x-[clamp(28px,3vw,52px)] gap-y-9 grid grid-cols-[minmax(0,606fr)_minmax(0,860fr)] upto-1280:grid-cols-1">
      <div className="min-w-0"><Heading title={at >= 0 ? shortName(events[at].event.name) : selected ? 'This race' : 'The season'} sub={head[0].toUpperCase() + head.slice(1)}/>
        <div className="mt-3.5 mb-4">{average}</div><Ranking rows={rows} unit={unit} year={year}/></div>
      {!phone && <div className="min-w-0 flex flex-col justify-between"><div>{heading}</div><div>{chart}{legend}</div></div>}
    </div>
    <div className="my-8 h-px bg-line"/>
    <Heading title={`Every ${noun}`} sub={`${own ? "Against each team's own average" : 'Gap to the fastest'}, in ${unit === 'Percent' ? 'percent' : 'seconds'}`}>{colours}</Heading>
    <div ref={box} className="mt-3 overflow-x-auto [scrollbar-width:thin]">{matrix}
      {phone && <><div className="pt-7 sticky left-0" style={{ width: size.box }}>{heading}</div>{chart}</>}</div>
    {phone && legend}
  </div>
}

const swatch = 'gap-2 inline-flex items-center'
/** What the colours of the board mean. */
export const BoardKey = ({ shows, uncounted }: { shows: Shows; uncounted: boolean }) => <span className="gap-x-4 gap-y-1 flex flex-wrap items-center">
  <span className={swatch}><i className="size-3 rounded-sm [box-shadow:inset_0_0_0_1.6px_var(--fastest)]"/>fastest</span>
  {shows === 'Gap to the fastest'
    ? <span className={swatch}><i className="h-2.25 w-24 rounded-[5px] bg-[linear-gradient(90deg,var(--surface-2),color-mix(in_srgb,var(--worse)_58%,var(--surface-2)))]"/>more time lost</span>
    : <span className={swatch}>better than usual<i className="h-2.25 w-28 rounded-[5px] bg-[linear-gradient(90deg,color-mix(in_srgb,var(--better)_58%,transparent),var(--surface-2),color-mix(in_srgb,var(--worse)_58%,transparent))]"/>worse than usual</span>}
  <span className={swatch}><i className="v-hatch size-3.5 rounded-sm"/>not measured</span>{uncounted && <span className={swatch}><i className="size-3.5 rounded-sm bg-[color-mix(in_srgb,var(--worse)_40%,var(--surface-2))] opacity-45"/>paler: not in the average</span>}</span>
