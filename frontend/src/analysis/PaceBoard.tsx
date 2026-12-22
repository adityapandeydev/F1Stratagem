import { useEffect, useRef, useState, type CSSProperties } from 'react'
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

const GRAPH = 190, TOP = 14, FOOT = 14
/** Lines that are level at every race never pass above the fastest. */
const level = (p: (readonly [number, number])[]) => 'M' + p[0].map(v => v.toFixed(1)) + p.slice(1).map((q, i) => { const m = ((p[i][0] + q[0]) / 2).toFixed(1)
  return `C${m} ${p[i][1].toFixed(1)} ${m} ${q[1].toFixed(1)} ${q[0].toFixed(1)} ${q[1].toFixed(1)}` }).join('')
const spread = (ends: { id: string; y: number }[]) => { const out = [...ends].sort((a, b) => a.y - b.y).map(e => ({ ...e }))
  out.forEach((e, i) => { if (i) e.y = Math.max(e.y, out[i - 1].y + 16) }); return out }

/** Every team on one line: its place, its gap as a bar, and its gap at every race; under the same races, the gaps as lines. */
export function PaceBoard({ rows, events, unit, year, codes, selected, shows, head }: { rows: BoardRow[]; events: PaceSeasonEvent[]; unit: Unit; year: number
  codes: Map<string, string>; selected?: string; shows: Shows; head: string }) {
  const phone = usePhone()
  const [which, setWhich] = useState<'Top 4' | 'All'>('Top 4')
  const [hover, setHover] = useState<number | null>(null)
  const box = useRef<HTMLDivElement>(null), plot = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ box: 320, plot: 800 })
  useEffect(() => {
    const read = () => box.current && plot.current && setSize({ box: box.current.clientWidth, plot: plot.current.clientWidth })
    read()
    const watch = new ResizeObserver(read)
    if (box.current) watch.observe(box.current)
    if (plot.current) watch.observe(plot.current)
    return () => watch.disconnect()
  }, [])
  // on a phone the picked race starts in view
  const at = events.findIndex(e => e.event.event_key === selected)
  useEffect(() => { const b = box.current, p = plot.current
    if (b && p && b.scrollWidth > b.clientWidth) b.scrollTo({ left: at < 0 ? 0 : (at + .5) / events.length * p.clientWidth - p.clientWidth / events.length * 2 }) }, [at, events.length, phone])

  const own = shows === 'Against their own average'
  const find = (e: PaceSeasonEvent, id: string) => e.rows.find(r => r.team.id === id)
  const lows = events.map(e => Math.min(...e.rows.map(r => cellValue(r, unit)).filter((v): v is number => v != null)))
  const fastest = (e: number, id: string) => { const v = cellValue(find(events[e], id), unit); return v != null && v <= lows[e] }
  const all = events.flatMap(e => e.rows.map(r => own ? Math.abs(against(r, unit) ?? 0) : cellValue(r, unit) ?? 0))
  // the strongest colour is for the largest tenth, so one odd race does not wash out the others
  const full = [...all].sort((a, b) => a - b)[Math.floor(all.length * .9)] || 1
  const digits = unit === 'Percent' ? 1 : 2
  const most = Math.max(...rows.map(r => Math.max(r.value ?? 0, r.range?.[1] ?? 0)), .5)
  const columns = phone ? `102px 66px repeat(${events.length},38px) 76px`
    : `22px minmax(118px,138px) minmax(80px,186fr) 86px repeat(${events.length},minmax(${unit === 'Percent' && !own ? 28 : 34}px,38fr)) 92px`
  const first = phone ? 3 : 5
  const stuck = phone ? 'sticky left-0 z-2 col-span-2 grid grid-cols-subgrid bg-[color-mix(in_srgb,var(--text)_6%,var(--canvas))]' : 'contents'

  // the lines
  const drawn = (which === 'Top 4' ? rows.slice(0, 4) : rows).filter(r => events.some(e => cellValue(find(e, r.id), unit) != null))
  const vals = drawn.flatMap(r => events.map(e => cellValue(find(e, r.id), unit) ?? 0))
  const step = [.1, .2, .25, .5, 1, 2, 5].find(s => Math.max(...vals, .1) / s <= 3.2) ?? 10, ymax = Math.max(step, Math.ceil(Math.max(...vals, .1) / step - .15) * step)
  const cw = size.plot / events.length, x = (i: number) => (i + .5) * cw, y = (v: number) => TOP + v / ymax * (GRAPH - TOP - FOOT)
  const ticks = Array.from({ length: Math.round(ymax / step) + 1 }, (_, i) => i * step)
  const lines = drawn.map(r => {
    const runs: [number, number][][] = [[]]
    events.forEach((e, i) => { const v = cellValue(find(e, r.id), unit); if (v == null) runs.push([]); else runs.at(-1)!.push([x(i), Math.min(y(v), GRAPH - 2)]) })
    return { ...r, runs: runs.filter(p => p.length), end: runs.flat().at(-1)![1] }
  })
  const ends = spread(lines.map(l => ({ id: l.id, y: l.end })))
  const read = hover ?? (at >= 0 ? at : null)
  const heading = <div className={phone ? 'pt-6 pb-2 sticky left-0 col-span-full' : 'pr-4 pt-7 col-span-3'} style={phone ? { width: size.box } : undefined}>
    <h3 className="text-[15.5px] font-bold">Gap to the fastest, race by race</h3>
    {read == null ? <p className="mt-1 mb-3 text-muted text-[12.5px] leading-normal">Under the same races as the table above.<br/>Ringed in purple: the fastest that day.</p>
      : <div className="mt-1 mb-3 text-[12.5px] leading-normal"><p className="text-muted">{shortName(events[read].event.name)}</p>
        <p className="gap-x-3 flex flex-wrap">{drawn.map(r => ({ r, v: cellValue(find(events[read], r.id), unit) })).sort((a, b) => (a.v ?? 99) - (b.v ?? 99)).map(({ r, v }) =>
          <span key={r.id} className="tint gap-1.5 inline-flex items-center" style={colour(r.name, year)}><i className="size-2 rounded-[2px] bg-(color:--series)"/>{teamDisplayName(r.name, year)}
            <b className="font-[650] tabular-nums">{v == null ? '–' : v === 0 ? 'fastest' : fmtGap(v, unit)}</b></span>)}</p></div>}
    <Segments label="Teams" options={['Top 4', 'All'] as const} value={which} change={setWhich}/></div>

  return <div ref={box} className="overflow-x-auto [scrollbar-width:thin]"><div className="relative grid" style={{ gridTemplateColumns: columns }}>
    {/* the picked race, through the table and the lines */}
    {at >= 0 && <i className="rounded-[10px] border-[1.6px] border-ink bg-pressed pointer-events-none" style={{ gridColumn: first + at, gridRow: `1 / ${phone ? 5 : 4}` }}/>}
    <div className="h-8 col-span-full row-start-1 grid grid-cols-subgrid items-center text-[10.5px] text-muted">
      <div className={stuck}>{phone ? <span className="col-span-2 h-8 content-center">{head}</span> : <span className="col-span-2 col-start-3 whitespace-nowrap text-[11.5px]">{head}</span>}</div>
      {events.map(e => <span key={e.event.event_key} className={`text-center ${e.event.event_key === selected ? 'text-ink font-extrabold' : 'font-semibold'}`} {...tip(e.event.name)}>{codes.get(e.event.event_key) ?? 'R' + e.event.round}</span>)}
      <span className="text-center">fastest in</span></div>
    <ol className="col-span-full row-start-2 grid grid-cols-subgrid">{rows.map((r, i) => {
      const count = events.filter((_, e) => fastest(e, r.id)).length, name = teamDisplayName(r.name, year)
      return <li key={r.id} className={`tint col-span-full h-10 grid grid-cols-subgrid items-center text-[13.5px] animate-[standing-enter_.45s_calc(var(--i)_*_35ms)_both] ${r.faint ? 'opacity-60' : ''}`} style={{ ...colour(r.name, year), '--i': i } as CSSProperties}>
        <div className={`${stuck} [&&]:h-10 items-center`}>
          {!phone && <span className="text-muted text-[12.5px] font-light text-right pr-1">{i + 1}</span>}
          <span className="pace-team min-w-0 pl-1.5 [&&]:font-[680]"><i className="flex-none"/><span className="truncate">{name}</span></span>
          {!phone && <span className="relative h-3.5 rounded-[5px] bg-surface" {...(r.value == null ? tip({ who: name, why: r.why ?? 'No figure for this team.' }) : tip({ who: name, side: r.under, big: r.value === 0 ? 'Fastest' : fmtGap(r.value, unit), say: r.value === 0 ? 'the quickest team' : 'to the quickest team',
            range: r.range && { at: r.value, lo: r.range[0], hi: r.range[1] }, foot: r.foot }))}>
            {r.value == null ? <span className="pl-2 text-[11.5px] text-quiet whitespace-nowrap">not measured</span> : r.value > 0
              ? <span className="left-0 inset-y-0 rounded-[5px] absolute bg-[linear-gradient(90deg,color-mix(in_srgb,var(--series)_45%,transparent),var(--series))] origin-left animate-[bar-grow_.6s_ease-out_both]" style={{ width: r.value / most * 100 + '%' }}/>
              : <span className="left-0 top-0.5 size-2.5 rounded-circle absolute bg-(color:--series)"/>}
            {r.range && r.range[1] > r.range[0] && <span className="top-1.5 absolute h-0.5 bg-ink opacity-80 before:absolute before:left-0 before:-top-1 before:h-2.5 before:w-0.5 before:bg-ink before:content-[''] after:absolute after:right-0 after:-top-1 after:h-2.5 after:w-0.5 after:bg-ink after:content-['']"
              style={{ left: Math.max(0, r.range[0]) / most * 100 + '%', width: (r.range[1] - Math.max(0, r.range[0])) / most * 100 + '%' }}/>}</span>}
          <span className="pr-3 text-right leading-tight tabular-nums"><b className="font-[680] whitespace-nowrap">{r.value == null ? '–' : r.value === 0 ? 'Fastest' : fmtGap(r.value, unit)}</b>{r.under && <small className="block text-muted text-[10.5px]">{r.under}</small>}</span>
        </div>
        {events.map((e, k) => {
          const row = find(e, r.id), v = cellValue(row, unit), d = own ? against(row, unit) : v, best = fastest(k, r.id), where = shortName(e.event.name)
          if (v == null || d == null) return <span key={e.event.event_key} className="v-hatch m-px h-9 rounded-md grid place-items-center text-quiet" {...tip({ who: row ? 'Not counted' : 'Not measured', side: where, why: row ? row.flags.join(', ') || 'This race is left out of the season figure.' : 'No figure for this team at this race.' })}/>
          const h = Math.min(1, Math.abs(d) / full)
          return <span key={e.event.event_key} className={`m-px h-9 rounded-md grid place-items-center text-[12px] tabular-nums ${row!.counted ? '' : 'opacity-50'} ${best ? `font-[750] ${own ? '' : 'text-(color:--fastest)'} [box-shadow:inset_0_0_0_1.6px_var(--fastest)]` : 'font-semibold'}`}
            style={{ background: best && !own ? 'color-mix(in srgb, var(--fastest) 22%, var(--surface-2))' : `color-mix(in srgb, var(--${d < 0 ? 'better' : 'worse'}) ${(5 + h * 53).toFixed(0)}%, var(--surface-2))` }}
            {...tip({ who: name, side: where, big: v === 0 ? 'Fastest' : fmtGap(v, unit), say: v === 0 ? 'the quickest team' : 'to the quickest team',
              foot: [own && `${Math.abs(d).toFixed(unit === 'Percent' ? 2 : 3)} ${unit === 'Percent' ? '%' : 's'} ${d < 0 ? 'better' : 'worse'} than their season average`, !row!.counted && 'Left out of the season average', row!.flags.join(', ')].filter(Boolean).join(' · ') || undefined })}>{own ? signed(d, digits) : v.toFixed(digits)}</span> })}
        <span className={`text-center text-[14px] ${count ? 'font-bold text-(color:--fastest)' : 'text-quiet'}`} {...tip(count ? `Fastest at ${count} ${count === 1 ? 'race' : 'races'}` : 'Never the fastest')}>{count || '–'}</span>
      </li> })}</ol>
    {phone && <div className="col-span-full row-start-3 grid grid-cols-subgrid">{heading}</div>}
    <div className={`col-span-full ${phone ? 'row-start-4' : 'row-start-3'} grid grid-cols-subgrid`}>
      {!phone && heading}
      <div className={phone ? 'sticky left-0 z-2 col-span-2 relative bg-[color-mix(in_srgb,var(--text)_6%,var(--canvas))]' : 'relative mt-4'} style={{ height: GRAPH }} aria-hidden="true">{ticks.map(t => <span key={t} className="right-3 absolute -translate-y-1/2 text-muted text-[11px] whitespace-nowrap" style={{ top: y(t) }}>
        {t === 0 ? 'fastest' : unit === 'Percent' ? `+${+t.toFixed(2)} %` : `+${+t.toFixed(2)} s`}</span>)}</div>
      <div ref={plot} className={`min-w-0 ${phone ? '' : 'mt-4'}`} style={{ gridColumn: `span ${events.length}` }}>
        <svg width={size.plot} height={GRAPH} viewBox={`0 0 ${size.plot} ${GRAPH}`} className="pace-lines block max-w-full overflow-visible" role="img" aria-label="Gap to the fastest team at each race"
          onMouseLeave={() => setHover(null)} onMouseMove={e => { const b = e.currentTarget.getBoundingClientRect(); setHover(Math.max(0, Math.min(events.length - 1, Math.floor((e.clientX - b.left) / b.width * events.length)))) }}>
          <rect width={size.plot} height={GRAPH} fill="transparent"/>
          {ticks.map(t => <line key={t} x1={0} x2={size.plot} y1={y(t)} y2={y(t)} className="grid" opacity={t ? 1 : 2}/>)}
          {hover != null && <line x1={x(hover)} x2={x(hover)} y1={4} y2={GRAPH - 4} className="stroke-muted [stroke-dasharray:3_3]"/>}
          {[...lines].reverse().map(l => <g key={l.id} className="tint" style={colour(l.name, year)}>{l.runs.map((p, k) => p.length > 1 ? <path key={k} d={level(p)} fill="none" stroke="var(--series)" strokeWidth={which === 'All' ? 1.8 : 2.6} strokeLinecap="round" strokeLinejoin="round"/>
            : <circle key={k} cx={p[0][0]} cy={p[0][1]} r="2.6" fill="var(--series)"/>)}
            {hover != null && cellValue(find(events[hover], l.id), unit) != null && <circle cx={x(hover)} cy={Math.min(y(cellValue(find(events[hover], l.id), unit)!), GRAPH - 2)} r="4" fill="var(--series)" className="stroke-surface stroke-2"/>}</g>)}
          {lines.map(l => events.map((e, k) => fastest(k, l.id) && <circle key={l.id + e.event.event_key} className="tint" style={colour(l.name, year)} cx={x(k)} cy={y(0)} r="4.8" fill="var(--series)" stroke="var(--fastest)" strokeWidth="2"/>))}
        </svg></div>
      <div className={`relative ${phone ? '' : 'mt-4'}`} aria-hidden="true">{ends.map(e => lines.length <= 4 && <span key={e.id} className="left-2 absolute -translate-y-1/2 text-[12px] font-[680] whitespace-nowrap" style={{ top: e.y }}>{teamDisplayName(rows.find(r => r.id === e.id)!.name, year)}</span>)}</div>
    </div>
  </div>
  {which === 'All' && <p className="pace-legend mt-3 sticky left-0">{lines.map(l => <span key={l.id} className="tint" style={colour(l.name, year)}><i/>{teamDisplayName(l.name, year)}</span>)}</p>}
  </div>
}

const swatch = 'gap-2 inline-flex items-center'
/** What the colours of the board mean. */
export const BoardKey = ({ shows, uncounted }: { shows: Shows; uncounted: boolean }) => <span className="gap-x-4.5 gap-y-1 flex flex-wrap items-center">
  <span className={swatch}><i className="size-3 rounded-sm [box-shadow:inset_0_0_0_1.6px_var(--fastest)]"/>fastest</span>
  {shows === 'Gap to the fastest'
    ? <span className={swatch}><i className="h-2.25 w-24 rounded-[5px] bg-[linear-gradient(90deg,var(--surface-2),color-mix(in_srgb,var(--worse)_58%,var(--surface-2)))]"/>more time lost</span>
    : <span className={swatch}>better than usual<i className="h-2.25 w-28 rounded-[5px] bg-[linear-gradient(90deg,color-mix(in_srgb,var(--better)_58%,transparent),var(--surface-2),color-mix(in_srgb,var(--worse)_58%,transparent))]"/>worse than usual</span>}
  <span className={swatch}><i className="v-hatch size-3.5 rounded-sm"/>not measured</span>{uncounted && <span className={swatch}><i className="size-3.5 rounded-sm bg-[color-mix(in_srgb,var(--worse)_40%,var(--surface-2))] opacity-45"/>paler: not in the average</span>}</span>
