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

const csChartLi = 'gap-2.5 grid grid-cols-[22px_minmax(110px,170px)_minmax(60px,1fr)_96px] items-center min-h-8.5'

const s3 = (v: number) => v.toFixed(3) + ' s'

const RULE = 'Every lap at racing speed counts, in clear air or behind another car: not the start, not an in-lap or out-lap, not a lap ' +
  'under yellow flags, the safety car, VSC or red flag, not the restart lap after one, and not a lap the whole field ran slowly. From each lap ' +
  'we take off what the whole field felt on that lap (fuel, track, wind, a drying line: the median of everyone’s time on it), then the ' +
  'driver’s own drift through each run of laps between stops (a straight line through the run: his tyres wearing). The figure is the ' +
  'spread of what is left. Lower is more consistent. Needs 10 such laps.'

type Row = { key: string; code: string; team: string; sd?: number | null; detail: string; note?: string }

/** Every measured driver as a bar of lap scatter, steadiest first (as the traffic card beside it); unmeasured drivers below with why. */
function Bars({ rows, year }: { rows: Row[]; year: number }) {
  const measured = rows.filter(r => r.sd != null).sort((a, b) => a.sd! - b.sd!)
  const rest = rows.filter(r => r.sd == null)
  const max = Math.max(...measured.map(r => r.sd!), .1) * 1.05
  return <ol className="cs-chart">
    {measured.map((r, i) => <li key={r.key} className={`tint ${csChartLi}`} style={{ ...colour(r.team, year), '--i': Math.min(i, 24) } as CSSProperties}>
      <span className="fl-num pit-n">{i + 1}</span>
      <span className="pace-team"><i className="bg-(color:--series)"/>{r.code}<small>{teamDisplayName(r.team, year)}</small></span>
      <span className="rounded-[5px] relative h-2.5 bg-ink-6"><b className="right-auto left-0 inset-y-0 rounded-[5px] absolute bg-(color:--series)" style={{ width: `${r.sd! / max * 100}%` }}/></span>
      <span className={'fl-num' + (i === 0 ? ' fl-best' : '')}>{s3(r.sd!)}<small className="pit-n text-[10.5px] block">{r.detail}</small></span>
    </li>)}
    {rest.map(r => <li key={r.key} className={`tint ${csChartLi}`} style={colour(r.team, year)}>
      <span className="fl-num pit-n">–</span>
      <span className="pace-team"><i className="bg-(color:--series)"/>{r.code}<small>{teamDisplayName(r.team, year)}</small></span>
      <small className="pit-n col-[3/-1]">{r.note || 'Not measured.'}</small>
    </li>)}
  </ol>
}

/** One race: each driver's spread of racing laps around their own expected pace, most consistent first. */
export function RaceConsistency({ year, round, session }: { year: number; round: number; session: 'race' | 'sprint' }) {
  const state = useApi(signal => api.traffic(eventKey(year, round), session, signal), [year, round, session])
  return <Card className="champ-full" eyebrow="Consistency" title="Who drove the steadiest laps" actions={<span className="chip">lap scatter, seconds · lower is steadier</span>}>
    {state.status === 'loading' ? <Loading/>
      : state.status === 'error' ? <Empty>{year < 2018 ? 'Consistency is measured from 2018, when full lap data starts.' : 'Not measured for this session.'}</Empty>
      : <Bars year={year} rows={state.data.drivers.map(d => ({ key: d.driver.id, code: d.driver.code, team: d.driver.team.name,
        sd: d.consistency_sd_s, detail: count(d.consistency_laps, 'lap'), note: d.consistency_note }))}/>}
    <Method>{RULE}</Method>
  </Card>
}

/** A season: each driver's typical race (the median of their races' figures). */
export function SeasonConsistency({ year }: { year: number }) {
  const state = useApi(signal => api.seasonTraffic(year, signal), [year])
  if (state.status !== 'ok') return null
  return <Card className="champ-full cons-season mb-(--section-gap)" eyebrow="Consistency" title="Most consistent drivers" actions={<span className="chip">typical race, lap scatter in seconds · lower is steadier</span>}>
    <Bars year={year} rows={state.data.drivers.map(d => ({ key: d.driver!.id, code: d.driver!.code, team: d.team.name,
      sd: d.consistency_sd_s, detail: count(d.consistency_races, 'race'), note: 'No race with 10 measured laps.' }))}/>
    <Method>A driver’s typical race: the median of their races’ figures. {RULE}</Method>
  </Card>
}
