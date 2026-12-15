import type { CSSProperties } from 'react'
import { Method } from '../ui/Method'
import { satSunRace, satSunSeason } from '../methods/car'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, Loading } from '../ui/States'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { eventKey } from '../seasons/shared'
import { tip } from '../ui/tip'
import { barLeft, barRight } from './bar'
import { count } from './Tyre'

const pct = (v: number) => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(2) + ' %'


/** On a phone the bar goes under the name; in the pair of cards of one race the names take less room. */
const shiftRow = 'grid items-center gap-x-4.5 px-3.5 -mx-3.5 rounded-[14px] grid-cols-[minmax(0,210px)_minmax(0,1fr)_66px_66px] data-[pair=true]:grid-cols-[112px_minmax(0,1fr)_58px_58px] data-[pair=true]:gap-x-2.5 upto-700:data-[pair=true]:grid-cols-[minmax(0,1fr)_62px_62px] upto-700:grid-cols-[minmax(0,1fr)_62px_62px] upto-700:gap-x-2'
const shiftLane = 'relative h-full upto-700:row-[2] upto-700:col-span-3 upto-700:h-7'
const side = 'absolute top-1/2 -translate-y-1/2 whitespace-nowrap text-[12px] font-[650] text-ink'

type Row = { key: string; team: string; quali: number; race: number; shift: number; detail?: string }

/** Each car's shift from Saturday to Sunday as a bar from the line in the middle, its figure at the tip. */
function Shifts({ rows, year, pair }: { rows: Row[]; year: number; pair?: boolean }) {
  const span = Math.max(...rows.map(r => Math.abs(r.shift)), .2)
  return <ol className="grid upto-700:gap-2">
    <li data-pair={pair} className={`${shiftRow} h-8.5 text-[11.5px] text-muted upto-700:h-auto`}><span/><span className={shiftLane}>
      <span className={side} style={{ right: 'calc(50% + 14px)' }}>← Better on Sunday</span><span className={side} style={{ left: 'calc(50% + 14px)' }}>Better on Saturday →</span></span>
      <span className="text-right upto-700:row-[1] upto-700:col-[2]">Saturday</span><span className="text-right upto-700:row-[1] upto-700:col-[3]">Sunday</span></li>
    {rows.map((r, i) => { const sunday = r.shift < 0, from = sunday ? 'right' : 'left', length = `${Math.abs(r.shift) / span} * (50% - 74px)`
      return <li key={r.key} data-pair={pair} className={`tint ${shiftRow} h-10.5 transition-colors hover:bg-surface upto-700:h-auto upto-700:py-1.5`} style={{ ...colour(r.team, year), '--i': Math.min(i, 24) } as CSSProperties}>
        <span className="pace-team min-w-0 text-[14px] [&>i]:flex-none" {...tip(pair && r.detail && { who: teamDisplayName(r.team, year), text: `The middle of ${r.detail}.` })}><i/><span className="truncate">{teamDisplayName(r.team, year)}</span>{r.detail && !pair && <small className="flex-none">{r.detail}</small>}</span>
        <span className={shiftLane}>
          <span className="absolute inset-0 opacity-75 [background:repeating-linear-gradient(90deg,var(--line)_0_1px,transparent_1px_12.5%)] [mask-image:linear-gradient(90deg,transparent,#000_12%,#000_88%,transparent)]"/>
          <span className="absolute inset-y-0 left-1/2 w-0.5 -ml-px bg-quiet opacity-55"/>
          <span className={`${sunday ? barLeft : barRight} h-3`} style={{ [from]: '50%', width: `calc(${length})` }}/>
          <b className="absolute top-1/2 -translate-y-1/2 text-[13.5px] font-bold tabular-nums whitespace-nowrap" style={{ [from]: `calc(50% + max(3px, ${length}) + 10px)` }}>{pct(r.shift)}</b>
        </span>
        <span className="text-[13px] text-muted text-right tabular-nums">{pct(r.quali)}</span>
        <span className="text-[13px] text-muted text-right tabular-nums">{pct(r.race)}</span>
      </li> })}
  </ol>
}

/** Saturday vs Sunday: each car's qualifying pace against its race pace, for one race and for the season so far. */
export function SaturdaySunday({ year, round }: { year: number; round?: number }) {
  const asOf = round ? eventKey(year, round) : undefined
  const state = useApi(signal => api.saturdaySunday(year, asOf, signal), [year, asOf])
  if (state.status === 'loading') return <Loading/>
  if (state.status === 'error') return <Card className="champ-full" eyebrow="Saturday vs Sunday" title="Qualifying pace against race pace">
    <Empty>{year < 2018 ? 'Race pace is measured from 2018, when full lap data starts, so there is no Sunday to compare with.'
      : state.error.status === 404 ? 'No race of this season has both a dry qualifying and a measured race yet.' : 'Could not be loaded.'}</Empty></Card>
  const d = state.data
  const race = round ? d.races.find(r => r.round === round) : undefined
  const season = <Card className={round ? undefined : 'champ-full'} eyebrow="Saturday vs Sunday" title={round ? 'The season to this race' : `${year}: qualifying pace against race pace`}>
    <Shifts year={year} pair={!!round} rows={d.teams.map(t => ({ key: t.team.id, team: t.team.name, quali: t.quali_pct, race: t.race_pct, shift: t.shift_pct,
      detail: count(t.races, 'race') }))}/>
    <Method m={satSunSeason}/>
  </Card>
  if (!round) return season
  return <div className="pace-pair mt-(--section-gap)">
    <Card eyebrow="Saturday vs Sunday" title="This race">
      {race ? <Shifts year={year} pair rows={race.teams.map(t => ({ key: t.team.id, team: t.team.name, quali: t.quali_pct, race: t.race_pct, shift: t.shift_pct }))}/>
        : <Empty>Not compared here: this race needs a dry qualifying and a measured race.</Empty>}
      <Method m={satSunRace}/>
    </Card>
    {season}
  </div>
}
