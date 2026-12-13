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
import { count } from './Tyre'

const ssHeadSpan = '[&:nth-child(2)]:flex [&:nth-child(2)]:justify-between'

const pct = (v: number) => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(2) + ' %'


/** On a phone the bar goes under the name and the figures. */
const shiftRow = 'gap-3 grid grid-cols-[minmax(150px,1fr)_minmax(120px,1.6fr)_62px_62px_66px] items-center upto-700:grid-cols-[minmax(0,1fr)_47px_47px_52px] upto-700:gap-x-1.5 upto-700:gap-y-1.25'
const shiftBar = 'upto-700:row-[2] upto-700:col-span-4'

type Row = { key: string; team: string; quali: number; race: number; shift: number; detail?: string }

function Shifts({ rows, year }: { rows: Row[]; year: number }) {
  const span = Math.max(...rows.map(r => Math.abs(r.shift)), .2)
  return <ol className="pit-crews gap-1.5 grid upto-700:gap-3.5">
    <li className={`${shiftRow} text-[10.5px] text-muted tracking-[.06em] upto-700:tracking-normal`}><span className={ssHeadSpan}/><span className={`${ssHeadSpan} ${shiftBar}`}><small>Better on Sunday</small><small>Better on Saturday</small></span><small>Saturday</small><small>Sunday</small><small>Shift</small></li>
    {rows.map((r, i) => <li key={r.key} className={`tint ${shiftRow} text-[13px]`} style={{ ...colour(r.team, year), '--i': Math.min(i, 24) } as CSSProperties}>
      <span className="pace-team min-w-0 upto-700:flex-wrap upto-700:gap-x-1.75 upto-700:gap-y-0 [&>i]:flex-none"><i/>{teamDisplayName(r.team, year)}{r.detail && <small className="upto-700:basis-full upto-700:ml-0 upto-700:pl-2.5">{r.detail}</small>}</span>
      <span className={`${shiftBar} rounded-[5px] relative h-2.5 bg-[color-mix(in_srgb,var(--line)_45%,transparent)] after:left-[50%] after:-inset-y-0.5 after:absolute after:bg-muted after:content-[''] after:w-px after:opacity-60`}><span className="inset-y-px rounded-sm absolute bg-(color:--series)" style={{ [r.shift < 0 ? 'right' : 'left']: '50%', width: `${Math.abs(r.shift) / span * 50}%` } as CSSProperties}/></span>
      <small className="fl-num">{pct(r.quali)}</small>
      <small className="fl-num">{pct(r.race)}</small>
      <span className="fl-num">{pct(r.shift)}</span>
    </li>)}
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
    <Shifts year={year} rows={d.teams.map(t => ({ key: t.team.id, team: t.team.name, quali: t.quali_pct, race: t.race_pct, shift: t.shift_pct,
      detail: count(t.races, 'race') }))}/>
    <Method m={satSunSeason}/>
  </Card>
  if (!round) return season
  return <div className="pace-pair mt-(--section-gap)">
    <Card eyebrow="Saturday vs Sunday" title="This race">
      {race ? <Shifts year={year} rows={race.teams.map(t => ({ key: t.team.id, team: t.team.name, quali: t.quali_pct, race: t.race_pct, shift: t.shift_pct }))}/>
        : <Empty>Not compared here: this race needs a dry qualifying and a measured race.</Empty>}
      <Method m={satSunRace}/>
    </Card>
    {season}
  </div>
}
