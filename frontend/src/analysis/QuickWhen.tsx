import { useState, type CSSProperties, type ReactNode } from 'react'
import type { Neutralisation } from '../api/types/event-race-events'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { storyPace } from '../methods/race'
import { sheet } from '../share/sheet'
import { teamDisplayName } from '../theme/teamColours'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { Empty } from '../ui/States'
import { tip } from '../ui/tip'
import { TONES } from './LapTape'
import { fmtLap, type Driver, type Lap } from './RaceStoryViews'
import { TYRE_NAMES, count } from './Tyre'

const signed = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '±') + Math.abs(v).toFixed(2)
const NEUTRAL: Record<string, [name: string, tone: string]> = { sc: ['Safety car', 'var(--sc)'], vsc: ['Virtual safety car', 'var(--vsc)'], red: ['Red flag', 'var(--red)'] }
const hatch = (tone: string) => `repeating-linear-gradient(135deg, color-mix(in srgb, ${tone} 55%, transparent) 0 3px, transparent 3px 8px)`
const ring = (compound?: string | null) => `c-${(compound ?? 'unknown').toLowerCase()} grid place-items-center`
const row = 'grid grid-cols-[84px_minmax(0,1fr)_66px] gap-x-3 items-center min-w-[calc(180px_+_var(--n)_*_10px)]'
const cells = 'grid grid-cols-[repeat(var(--n),minmax(0,1fr))] gap-x-0.5'
// on a phone the laps slide under the names
const name = 'sticky left-0 z-2 bg-[color-mix(in_srgb,var(--text)_6%,var(--canvas))] min-[760px]:bg-transparent'

/** Every racing lap of every driver against the field on the same lap; a lap in traffic is drawn smaller. `children`: the same race as lines. */
export function QuickWhen({ drivers, neutral, year, focus, setFocus, children }: { drivers: Driver[]; neutral: Neutralisation[]; year: number; focus: string | null; setFocus: (id: string | null) => void; children: ReactNode }) {
  const [order, setOrder] = useState<'Finishing order' | 'Quickest first'>('Finishing order'), [view, setView] = useState<'Laps' | 'Lines'>('Laps')
  const laps = Math.max(1, ...drivers.map(d => d.laps.at(-1)?.lap ?? 0)), all = drivers.flatMap(d => d.laps.flatMap(l => l.vsField ?? []))
  const best = new Map<number, { d: Driver; l: Lap }>()
  for (const d of drivers) for (const l of d.laps) if (l.vsField != null && l.vsField < (best.get(l.lap)?.l.vsField ?? Infinity)) best.set(l.lap, { d, l })
  const firsts = (d: Driver) => [...best.values()].filter(b => b.d === d).length
  const sizes = all.map(Math.abs).sort((a, b) => a - b), full = Math.max(.3, sizes[Math.floor(sizes.length * .9)] ?? 1)
  const rows = order === 'Finishing order' ? drivers : [...drivers].sort((a, b) => (a.vsField ?? 1e9) - (b.vsField ?? 1e9))
  const fill = (v: number) => `color-mix(in srgb, var(${v <= 0 ? '--better' : '--worse'}) ${Math.round(14 + Math.min(1, Math.abs(v) / full) * 66)}%, var(--canvas))`
  const kinds = [...new Set(neutral.filter(n => n.from_lap != null).map(n => n.kind))]
  const ticks = [1, ...Array.from({ length: Math.floor(laps / 10) }, (_, i) => (i + 1) * 10).filter(l => l < laps - 2), laps]
  const table = sheet(drivers, { Place: d => d.place, Driver: d => d.code, Team: d => teamDisplayName(d.team, year), 'Against the field, middle of the clean laps (s)': d => d.vsField, 'Clean laps compared': d => d.laps.filter(l => l.vsField != null && l.clean).length, 'Quickest car of the lap': firsts })
  return <Card className={`champ-full ${TONES}`} eyebrow="Pace, lap by lap" title="Who was quick, and when" table={all.length > 0 && table}
    actions={<>{view === 'Laps' && <Segments label="Order" options={['Finishing order', 'Quickest first'] as const} value={order} change={setOrder}/>}<Segments label="View" options={['Laps', 'Lines'] as const} value={view} change={setView}/></>}>
    {view === 'Lines' ? children : !all.length ? <Empty>Too few clean laps to compare the field lap by lap.</Empty> : <>
      <p className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-2 text-[12.5px] text-muted *:inline-flex *:items-center *:gap-2">
        <span><i className="h-2.25 w-24 rounded-full bg-[linear-gradient(90deg,var(--better),color-mix(in_srgb,var(--text)_8%,var(--canvas)),var(--worse))]"/>quicker, slower than the field on that lap</span>
        <span><i className="size-3 rounded-[3px] shadow-[inset_0_0_0_2px_var(--fastest)]"/>quickest of the lap</span>
        <span><i className="h-1.75 w-3 rounded-[3px] bg-better opacity-70"/>in traffic, or a yellow flag</span>
        <span><i className="size-3 rounded-circle border-[2.5px] border-muted"/>stop, in the colour of the new tyres</span>
        {kinds.map(k => <span key={k}><i className="size-3 rounded-[3px]" style={{ background: hatch(NEUTRAL[k]?.[1] ?? 'var(--muted)') }}/>{NEUTRAL[k]?.[0].toLowerCase() ?? k}</span>)}</p>
      <div className="overflow-x-auto -mx-1 px-1 pb-1" style={{ '--n': laps } as CSSProperties}>
        <div className={row}><b className={`${name} py-1 text-[13px]`}>Quickest car</b>
          <span className={`${cells} h-5.5`}>{[...best].map(([lap, { d, l }]) => <i key={lap} className="tint rounded-[4px] bg-(--series)" style={{ ...colour(d.team, year, d.step), gridColumn: lap, gridRow: 1 }} {...tip({ who: d.code, side: `lap ${lap}`, big: `${signed(l.vsField!)} s`, say: 'the quickest of the lap' })}/>)}</span><span/></div>
        <div className={`${row} text-[12px] text-muted`} aria-hidden="true"><span className={name}/><span className={`${cells} h-6 items-center`}>{ticks.map(l => <span key={l} className="whitespace-nowrap justify-self-center w-0 flex justify-center" style={{ gridColumn: l, gridRow: 1 }}>{l === 1 ? 'lap 1' : l}</span>)}</span><span className="text-right">middle</span></div>
        <div className="relative">
          <div className={`${row} absolute inset-0`}><span/><span className={`${cells} h-full`}>{neutral.filter(n => n.from_lap != null).map((n, k) => { const a = n.from_lap!, b = n.to_lap ?? a
            return <i key={k} className="rounded-[4px]" style={{ gridColumn: `${a} / ${b + 1}`, gridRow: 1, background: hatch(NEUTRAL[n.kind]?.[1] ?? 'var(--muted)') }} {...tip({ who: NEUTRAL[n.kind]?.[0] ?? n.kind, big: a === b ? `Lap ${a}` : `Laps ${a}–${b}` })}/> })}</span><span/></div>
          <ol className="relative pointer-events-none">{rows.map((d, i) => <li key={d.id} data-driver={d.id} data-cells className={`tint ${row} h-6.75 rounded-lg transition-opacity ${focus === d.id ? 'shadow-[inset_0_0_0_1.5px_var(--text)]' : focus ? 'opacity-45' : ''}`} style={{ ...colour(d.team, year, d.step), '--i': Math.min(i, 24) } as CSSProperties}>
            <button type="button" data-pin aria-pressed={focus === d.id} onClick={() => setFocus(focus === d.id ? null : d.id)} {...tip(focus === d.id ? 'Show everyone again' : 'Highlight this driver')} className={`${name} pointer-events-auto h-full flex items-center gap-2 text-left text-[13px] font-bold`}><i className="w-0.75 h-4 rounded-[2px] bg-(--series)"/><small className="w-[2ch] text-right text-[11.5px] font-medium text-muted tabular-nums">{d.place ?? '–'}</small>{d.code}</button>
            <span className={`${cells} h-5.75`}>{d.laps.map(l => { const stop = l.pitIn && d.byLap.get(l.lap + 1), v = l.vsField
              if (stop) return <span key={l.lap} className={`${ring(stop.compound)} pointer-events-auto`} style={{ gridColumn: l.lap, gridRow: 1 }} {...tip({ who: d.code, side: 'pit stop', big: `Lap ${l.lap}`, tyre: { compound: stop.compound, used: stop.fresh == null ? null : !stop.fresh, text: 'the new set' } })}><i className="size-3 rounded-circle border-[2.5px] border-(color:--compound)"/></span>
              return v == null ? null : <i key={l.lap} className={`pointer-events-auto rounded-[4px] ${l.clean ? '' : 'h-2.5 self-center'} ${best.get(l.lap)?.l === l ? 'shadow-[inset_0_0_0_2px_var(--fastest)]' : ''}`} style={{ gridColumn: l.lap, gridRow: 1, background: fill(v) }}
                {...tip({ who: d.code, side: `lap ${l.lap}`, big: `${signed(v)} s`, say: `${v <= 0 ? 'quicker' : 'slower'} than the field${l.clean ? '' : ', in traffic or a yellow flag'}`, tyre: { compound: l.compound, text: `${TYRE_NAMES[l.compound ?? ''] ?? 'tyres'}${l.age != null ? `, ${count(l.age, 'lap')} old` : ''}` }, foot: l.time != null ? fmtLap(l.time) : undefined })}/> })}</span>
            <b className={`text-right text-[13px] tabular-nums ${d.vsField == null ? 'text-quiet' : d.vsField < 0 ? 'text-better' : 'text-worse'}`}>{d.vsField == null ? '–' : `${signed(d.vsField)} s`}</b></li>)}</ol>
        </div>
      </div></>}
    <Method m={storyPace} lead={view === 'Laps' ? 'Every lap against the middle of the field on the same lap, so fuel and track change nothing.' : undefined}/>
  </Card>
}
