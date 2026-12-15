import type { CSSProperties } from 'react'
import { colour } from '../championship/standings'
import { tip, type Tip } from '../ui/tip'
import { barLeft, barRight } from './bar'

/** On a phone the bar goes under the name; in a pair of cards side by side the names take less room. */
const row = 'grid items-center gap-x-4.5 px-3.5 -mx-3.5 rounded-[14px] grid-cols-[minmax(0,210px)_minmax(0,1fr)_66px_66px] data-[pair=true]:grid-cols-[112px_minmax(0,1fr)_58px_58px] data-[pair=true]:gap-x-2.5 upto-700:data-[pair=true]:grid-cols-[minmax(0,1fr)_62px_62px] upto-700:grid-cols-[minmax(0,1fr)_62px_62px] upto-700:gap-x-2'
const lane = 'relative h-full upto-700:row-[2] upto-700:col-span-3 upto-700:h-7'
const side = 'absolute top-1/2 -translate-y-1/2 whitespace-nowrap text-[12px] font-[650] text-ink'

export type SidedRow = { key: string; team: string; step?: number; name: string; small?: string; tip?: Tip | false; value: number; label: string; figures: readonly [string, string]; best?: boolean }

/** Bars to both sides of a line in the middle, each with its figure at the tip and two more figures at the right.
 *  `best` marks the first of the two; `thin` is for a long list. */
export function TwoSided({ rows, year, left, right, heads, least, room = 74, pair, thin }: { rows: SidedRow[]; year: number; left: string; right: string
  heads: readonly [string, string]; least: number; room?: number; pair?: boolean; thin?: boolean }) {
  const span = Math.max(...rows.map(r => Math.abs(r.value)), least)
  return <ol className="grid upto-700:gap-2">
    <li data-pair={pair} className={`${row} h-8.5 text-[11.5px] text-muted upto-700:h-auto`}><span/><span className={lane}>
      <span className={side} style={{ right: 'calc(50% + 14px)' }}>← {left}</span><span className={side} style={{ left: 'calc(50% + 14px)' }}>{right} →</span></span>
      <span className="text-right upto-700:row-[1] upto-700:col-[2]">{heads[0]}</span><span className="text-right upto-700:row-[1] upto-700:col-[3]">{heads[1]}</span></li>
    {rows.map((r, i) => { const from = r.value < 0 ? 'right' : 'left', length = `${Math.abs(r.value) / span} * (50% - ${room}px)`
      return <li key={r.key} data-pair={pair} className={`tint ${row} ${thin ? 'h-7.75' : 'h-10.5'} transition-colors hover:bg-surface upto-700:h-auto upto-700:py-1.5`} style={{ ...colour(r.team, year, r.step), '--i': Math.min(i, 24) } as CSSProperties}>
        <span className={`pace-team min-w-0 [&>i]:flex-none ${thin ? 'text-[13px]' : 'text-[14px]'}`} {...tip(r.tip)}><i/><span className="truncate">{r.name}</span>{r.small && <small className="flex-none">{r.small}</small>}</span>
        <span className={lane}>
          <span className="absolute inset-0 opacity-75 [background:repeating-linear-gradient(90deg,var(--line)_0_1px,transparent_1px_12.5%)] [mask-image:linear-gradient(90deg,transparent,#000_12%,#000_88%,transparent)]"/>
          <span className="absolute inset-y-0 left-1/2 w-0.5 -ml-px bg-quiet opacity-55"/>
          <span className={`${r.value < 0 ? barLeft : barRight} ${thin ? 'h-2.25' : 'h-3'}`} style={{ [from]: '50%', width: `calc(${length})` }}/>
          <b className={`absolute top-1/2 -translate-y-1/2 font-bold tabular-nums whitespace-nowrap ${thin ? 'text-[12.5px]' : 'text-[13.5px]'}`} style={{ [from]: `calc(50% + max(3px, ${length}) + 10px)` }}>{r.label}</b>
        </span>
        <span className={`text-[13px] text-right tabular-nums ${r.best ? 'font-[750] text-(color:--fastest)' : 'text-muted'}`}>{r.figures[0]}</span>
        <span className="text-[13px] text-muted text-right tabular-nums">{r.figures[1]}</span>
      </li> })}
  </ol>
}
