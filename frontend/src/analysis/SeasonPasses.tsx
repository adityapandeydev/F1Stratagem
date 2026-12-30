import type { CSSProperties } from 'react'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import type { SeasonRaceEvents } from '../api/types/season-race-events'
import { tip } from '../ui/tip'
import { barLeft, barRight } from './bar'
import { Places } from './Places'
import { count } from './Tyre'

type Driver = SeasonRaceEvents['drivers'][number]
export const PASS_ORDERS = ['Net', 'Made', 'Passed by'] as const
export type PassOrder = typeof PASS_ORDERS[number]

const net = (d: Driver) => d.passes_made - d.passes_lost
const signed = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v)
const row = 'grid items-center gap-x-3 px-3 -mx-3 rounded-xl grid-cols-[150px_minmax(0,1fr)_56px] upto-560:grid-cols-[52px_minmax(0,1fr)_50px] upto-560:gap-x-2'
const lane = 'relative self-stretch mx-8.5 upto-560:mx-6'

function Leader({ label, d, year, big, say }: { label: string; d: Driver; year: number; big: string; say: string }) {
  return <div style={colour(d.driver.team.name, year)} className="tint min-w-0 px-4 py-3 rounded-2xl border border-line bg-[radial-gradient(ellipse_120%_120%_at_100%_0,color-mix(in_srgb,var(--series)_22%,transparent),transparent_65%)] bg-surface-2">
    <small className="text-[10.5px] font-bold tracking-[.12em] uppercase text-muted">{label}</small>
    <p className="mt-0.5 flex items-baseline justify-between"><span className="text-[38px] font-extralight tracking-[-.045em] leading-[1.15] tabular-nums">{big}</span><span className="pace-team [&&]:font-bold"><i/>{d.driver.code}</span></p>
    <p className="text-[12px] text-muted">{say}</p></div>
}

/** A season's passing: the three drivers at the head of it, then everyone's passes made (right, team colour) against the times they were
 *  passed (left, grey) on one scale, with the net. */
export function SeasonPasses({ d, year, order }: { d: SeasonRaceEvents; year: number; order: PassOrder }) {
  const rows = [...d.drivers].sort((a, b) => order === 'Made' ? b.passes_made - a.passes_made || net(b) - net(a)
    : order === 'Passed by' ? b.passes_lost - a.passes_lost || net(a) - net(b) : net(b) - net(a) || b.passes_made - a.passes_made)
  const lost = Math.max(1, ...rows.map(r => r.passes_lost)), all = lost + Math.max(1, ...rows.map(r => r.passes_made)), zero = lost / all * 100
  const lead = d.pass_leaders
  return <>
    {lead && <div className="mb-4 grid grid-cols-3 gap-3 upto-700:grid-cols-1">
      <Leader label="Most net" d={lead.net} year={year} big={signed(net(lead.net))} say={`${lead.net.passes_made} made, ${lead.net.passes_lost} passed by`}/>
      <Leader label="Most passes" d={lead.made} year={year} big={String(lead.made.passes_made)} say={`${lead.made_per_race.toFixed(1)} a race`}/>
      {lead.hardest && <Leader label="Hardest to pass" d={lead.hardest} year={year} big={String(lead.hardest.passes_lost)} say={`${lead.hardest.passes_lost === 1 ? 'time' : 'times'} passed in ${count(lead.hardest.races, 'race')}`}/>}
    </div>}
    <ol>
      <li className={`${row} h-6.5 text-[12px] text-muted`}><span/><span className={lane}>
        <span className="absolute inset-y-0 w-0.5 -ml-px bg-quiet opacity-55" style={{ left: `${zero}%` }}/>
        <span className="absolute top-1 whitespace-nowrap" style={{ right: `calc(${100 - zero}% + 12px)` }}>← passed by<span className="upto-560:hidden"> others</span></span>
        <b className="absolute top-1 whitespace-nowrap text-ink font-bold" style={{ left: `calc(${zero}% + 12px)` }}>passes made →</b></span><span className="text-right">Net</span></li>
      {rows.map((r, i) => <li key={r.driver.id} data-driver={r.driver.id} className={`tint ${row} h-7.25 transition-colors hover:bg-surface`} style={{ ...colour(r.driver.team.name, year), '--i': Math.min(i, 24) } as CSSProperties}
        {...tip({ who: r.driver.code, side: count(r.races, 'race'), rows: [['Passes made', r.passes_made], ['Passed by others', r.passes_lost], ['Net', signed(net(r))]] })}>
        <span className="pace-team min-w-0 text-[13.5px] [&&]:font-bold"><i className="flex-none"/>{r.driver.code}<small className="truncate font-medium upto-560:hidden">{teamDisplayName(r.driver.team.name, year)}</small></span>
        <span className={lane}>
          <span className="absolute inset-y-0 w-0.5 -ml-px bg-quiet opacity-55" style={{ left: `${zero}%` }}/>
          {r.passes_lost > 0 && <span className={`${barLeft} h-3 [--series:#7b808e]`} style={{ right: `${100 - zero}%`, width: `${r.passes_lost / all * 100}%` }}/>}
          <span className="absolute top-1/2 -translate-y-1/2 text-[12px] text-muted font-[650] tabular-nums" style={{ right: `calc(${100 - zero + r.passes_lost / all * 100}% + 8px)` }}>{r.passes_lost}</span>
          {r.passes_made > 0 && <span className={`${barRight} h-3`} style={{ left: `${zero}%`, width: `${r.passes_made / all * 100}%` }}/>}
          <b className="absolute top-1/2 -translate-y-1/2 text-[12px] font-bold tabular-nums" style={{ left: `calc(${zero + r.passes_made / all * 100}% + 8px)` }}>{r.passes_made}</b>
        </span>
        <Places n={net(r)} className="justify-self-end min-w-13 upto-560:min-w-11"/>
      </li>)}
    </ol>
  </>
}
