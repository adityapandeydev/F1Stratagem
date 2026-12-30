import type { CSSProperties } from 'react'
import { colour } from '../championship/standings'
import { tyresWho } from '../methods/race'
import { teamDisplayName } from '../theme/teamColours'
import type { SeasonWear } from '../api/types/season-tyre-wear'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { Empty } from '../ui/States'
import { tip } from '../ui/tip'
import { barLeft, barRight } from './bar'
import { count } from './Tyre'
import { wearTable } from './tables'

/** 80 % interval: 1.28 standard errors either side. */
const Z = 1.2816
const signed = (v: number) => { const s = Math.abs(v).toFixed(3); return (Number(s) === 0 ? '' : v > 0 ? '+' : '−') + s + ' s' }

/** A wheel with much or little rubber left on it, the rim ringed in the team's colour. */
function Wheel({ rubber }: { rubber: number }) {
  return <svg viewBox="0 0 72 72" className="size-18 flex-none upto-560:size-14" aria-hidden="true">
    <circle cx="36" cy="36" r={34 - rubber / 2} fill="none" stroke="#5a5f6b" strokeWidth={rubber}/>
    <circle cx="36" cy="36" r={32.5 - rubber} fill="none" className="stroke-(color:--series)" strokeWidth="3"/>
    <circle cx="36" cy="36" r="14" fill="none" className="stroke-line" strokeWidth="2"/>
    {Array.from({ length: 5 }, (_, i) => <path key={i} d={`M36 22V${rubber + 5}`} className="stroke-quiet" strokeWidth="3" transform={`rotate(${i * 72} 36 36)`}/>)}
    <circle cx="36" cy="36" r="4" className="fill-quiet"/>
  </svg>
}

const row = 'grid items-center gap-x-3 px-3 -mx-3 rounded-xl grid-cols-[148px_minmax(0,1fr)_62px_48px] upto-560:grid-cols-[minmax(0,1fr)_66px_44px] upto-560:gap-x-2'
const lane = 'relative h-full upto-560:row-[2] upto-560:col-span-3 upto-560:h-6.5'

/** The season's teams or drivers against the average car: the easiest and the hardest on their tyres on top, then everyone from the line in the
 *  middle with the 80 % range behind the bar. `span`: the scale both cards share; a short list spreads over the height of the long one. */
export function TyreWho({ eyebrow, title, rows, year, span }: { eyebrow: string; title: string; rows: SeasonWear[]; year: number; span: number }) {
  const x = (v: number) => 50 + v / span * 50, drivers = rows.some(w => w.driver)
  const name = (w: SeasonWear) => w.driver ? w.driver.code : teamDisplayName(w.team.name, year)
  const regular = rows.filter(w => w.regular), ends = regular.length > 1 ? [['Easiest', regular[0], 15], ['Hardest', regular[regular.length - 1], 7]] as const : []
  return <Card className="flex flex-col" eyebrow={eyebrow} title={title} table={wearTable(rows, year)}>
    {!rows.length ? <Empty>No stints to compare yet.</Empty> : <>
      {ends.length > 0 && <div className="mb-4 grid grid-cols-2 gap-3">{ends.map(([label, w, rubber]) => <div key={label} style={colour(w.team.name, year)}
        className="tint min-w-0 px-4 py-3 gap-4 flex items-center rounded-3xl border border-line bg-[radial-gradient(ellipse_130%_110%_at_0_0,color-mix(in_srgb,var(--series)_20%,transparent),transparent_68%)] bg-surface-2 upto-560:flex-col upto-560:items-start upto-560:gap-2">
        <Wheel rubber={rubber}/>
        <p className="min-w-0 text-[13px] text-muted tabular-nums"><small className="block text-[10.5px] font-bold tracking-[.12em] uppercase">{label}</small>
          <b className="block truncate mt-0.5 text-[17px] text-ink font-bold">{name(w)}</b>{signed(w.vs_s)} a lap</p></div>)}</div>}
      <ol className="flex flex-1 flex-col">
        <li className={`${row} h-6.5 text-[12px] text-muted upto-560:h-auto`}><span/><span className={`${lane} flex items-center justify-between font-[650]`}><span>← easier</span><span>harder →</span></span>
          <span className="text-right upto-560:row-[1] upto-560:col-[2]">A lap</span><span className="text-right upto-560:row-[1] upto-560:col-[3]">Stints</span></li>
        {rows.map((w, i) => { const lo = w.vs_s - Z * w.se_s, hi = w.vs_s + Z * w.se_s, from = w.vs_s < 0 ? 'right' : 'left'
          return <li key={w.driver?.id ?? w.team.id} data-driver={w.driver?.id} data-team={w.driver ? undefined : w.team.id} className={`tint ${row} flex-1 ${drivers ? 'min-h-7.75' : 'min-h-10.5'} [&&]:items-stretch *:self-center transition-colors hover:bg-surface upto-560:py-1`} style={{ ...colour(w.team.name, year), '--i': Math.min(i, 24) } as CSSProperties}
            {...tip({ who: name(w), side: `${count(w.stints, 'stint')} · ${count(w.races, 'race')}`, big: signed(w.vs_s), say: 'a lap', range: { at: w.vs_s, lo, hi }, foot: `80 % range: ${signed(lo)} to ${signed(hi)}` })}>
            <span className={`pace-team min-w-0 [&&]:font-bold ${drivers ? 'text-[13.5px]' : 'text-[14px]'}`}><i className="flex-none"/><span className={drivers ? '' : 'truncate'}>{name(w)}</span>{w.driver && <small className="truncate font-medium">{teamDisplayName(w.team.name, year)}</small>}</span>
            <span className={`${lane} [&&]:self-stretch`}>
              <span className="absolute inset-y-0 left-1/2 w-0.5 -ml-px bg-quiet opacity-55"/>
              <span className={`absolute top-1/2 -translate-y-1/2 rounded-lg bg-[color-mix(in_srgb,var(--series)_17%,transparent)] ${drivers ? 'h-5' : 'h-6.5'}`} style={{ left: `${x(lo)}%`, width: `${(hi - lo) / span * 50}%` }}/>
              <span className={`${w.vs_s < 0 ? barLeft : barRight} ${drivers ? 'h-2.5' : 'h-4'}`} style={{ [from]: '50%', width: `${Math.abs(w.vs_s) / span * 50}%` }}/>
            </span>
            <b className="text-[13px] text-right tabular-nums whitespace-nowrap">{signed(w.vs_s)}</b>
            <span className="text-[12.5px] text-muted text-right tabular-nums">{w.stints}</span>
          </li> })}
      </ol>
      <p className="mt-3 gap-x-6 gap-y-2 flex flex-wrap items-center text-[12.5px] text-muted *:inline-flex *:items-center *:gap-2">
        <span><i className="w-6.5 h-2.25 rounded-[3px] bg-[linear-gradient(90deg,color-mix(in_srgb,var(--quiet)_25%,transparent),var(--quiet))]"/>against the average car</span>
        <span><i className="w-6.5 h-4.25 rounded-md bg-ink-20"/>80 % range</span></p>
    </>}
    <Method m={tyresWho}/>
  </Card>
}
