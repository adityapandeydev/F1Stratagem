import type { CSSProperties } from 'react'
import { Method } from '../ui/Method'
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

const RULE = 'Each car’s qualifying pace and race pace (as on this page and the qualifying page), each against the median team of that ' +
  'day, so it does not matter which team was quickest on Saturday or on Sunday. Shift: Sunday minus Saturday. Left of the line: the car ' +
  'was relatively quicker in the race than in qualifying; right: it fell back on Sunday. Only races with a dry qualifying and a measured race.'

type Row = { key: string; team: string; quali: number; race: number; shift: number; detail?: string }

function Shifts({ rows, year }: { rows: Row[]; year: number }) {
  const span = Math.max(...rows.map(r => Math.abs(r.shift)), .2)
  return <ol className="pit-crews gap-1.5 grid">
    <li className="gap-3 grid grid-cols-[minmax(150px,1fr)_minmax(120px,1.6fr)_62px_62px_66px] items-center text-[10.5px] text-muted tracking-[.06em]"><span className={ssHeadSpan}/><span className={ssHeadSpan}><small>Better on Sunday</small><small>Better on Saturday</small></span><small>Saturday</small><small>Sunday</small><small>Shift</small></li>
    {rows.map((r, i) => <li key={r.key} className="tint gap-3 grid grid-cols-[minmax(150px,1fr)_minmax(120px,1.6fr)_62px_62px_66px] items-center text-[13px]" style={{ ...colour(r.team, year), '--i': Math.min(i, 24) } as CSSProperties}>
      <span className="pace-team"><i/>{teamDisplayName(r.team, year)}{r.detail && <small>{r.detail}</small>}</span>
      <span className="rounded-[5px] relative h-2.5 bg-[color-mix(in_srgb,var(--line)_45%,transparent)] after:left-[50%] after:-inset-y-0.5 after:absolute after:bg-muted after:content-[''] after:w-px after:opacity-60"><span className="inset-y-px rounded-sm absolute bg-(color:--series)" style={{ [r.shift < 0 ? 'right' : 'left']: '50%', width: `${Math.abs(r.shift) / span * 50}%` } as CSSProperties}/></span>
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
    <Method>Medians over the races. {RULE}</Method>
  </Card>
  if (!round) return season
  return <div className="pace-pair mt-(--section-gap)">
    <Card eyebrow="Saturday vs Sunday" title="This race">
      {race ? <Shifts year={year} rows={race.teams.map(t => ({ key: t.team.id, team: t.team.name, quali: t.quali_pct, race: t.race_pct, shift: t.shift_pct }))}/>
        : <Empty>Not compared here: this race needs a dry qualifying and a measured race.</Empty>}
      <Method>{RULE}</Method>
    </Card>
    {season}
  </div>
}
