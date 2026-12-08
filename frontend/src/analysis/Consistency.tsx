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

const s2 = (v: number) => v.toFixed(2) + ' s'

const RULE = 'Every racing lap counts (green flag, after lap 1, no in-laps or out-laps), in clear air or behind another car. From each lap ' +
  'we take off what is expected anyway: the fuel burning off and the track rubbering in (the same for every car), and that driver’s ' +
  'tyres and their age. The figure is the standard deviation of what is left: how far the driver’s laps wandered from their own expected pace. ' +
  'Lower is more consistent. Needs 10 such laps.'

type Row = { key: string; code: string; team: string; sd?: number | null; detail: string; note?: string }

function Bars({ rows, year }: { rows: Row[]; year: number }) {
  const measured = rows.filter(r => r.sd != null).sort((a, b) => a.sd! - b.sd!)
  const rest = rows.filter(r => r.sd == null)
  const max = Math.max(...measured.map(r => r.sd!), .1)
  return <ol className="pit-crews cons-bars">
    {measured.map((r, i) => <li key={r.key} className="tint" style={{ ...colour(r.team, year), '--i': Math.min(i, 24) } as CSSProperties}>
      <span className="pace-team"><i/>{r.code}<small>{teamDisplayName(r.team, year)}</small></span>
      <span className="tg-track cons-track"><span className="tg-bar" style={{ left: 0, width: `${r.sd! / max * 100}%` }}/></span>
      <span className={'fl-num' + (i === 0 ? ' fl-best' : '')}>{s2(r.sd!)}</span>
      <small>{r.detail}</small>
    </li>)}
    {rest.map(r => <li key={r.key} className="tint" style={colour(r.team, year)}>
      <span className="pace-team"><i/>{r.code}<small>{teamDisplayName(r.team, year)}</small></span>
      <small className="pit-note cons-note">{r.note}</small>
    </li>)}
  </ol>
}

/** One race: each driver's spread of racing laps around their own expected pace, most consistent first. */
export function RaceConsistency({ year, round, session }: { year: number; round: number; session: 'race' | 'sprint' }) {
  const state = useApi(signal => api.traffic(eventKey(year, round), session, signal), [year, round, session])
  return <Card className="champ-full" eyebrow="Consistency" title="Who drove the steadiest laps">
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
  return <Card className="champ-full cons-season" eyebrow="Consistency" title="Most consistent drivers">
    <Bars year={year} rows={state.data.drivers.map(d => ({ key: d.driver!.id, code: d.driver!.code, team: d.team.name,
      sd: d.consistency_sd_s, detail: count(d.consistency_races, 'race'), note: 'No race with 10 measured laps.' }))}/>
    <Method>A driver’s typical race: the median of their races’ figures. {RULE}</Method>
  </Card>
}
