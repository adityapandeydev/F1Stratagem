import type { CSSProperties } from 'react'
import { Link } from 'react-router'
import { Method } from '../ui/Method'
import { steadyRace, steadySeason } from '../methods/race'
import { api, getJson } from '../api/client'
import type { RatingsSeason } from '../api/types/ratings-season'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, Loading } from '../ui/States'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { eventKey } from '../seasons/shared'
import { count } from './Tyre'

const csChartLi = 'gap-2.5 grid grid-cols-[22px_minmax(110px,170px)_minmax(60px,1fr)_96px] items-center min-h-8.5'

const s3 = (v: number) => v.toFixed(3) + ' s'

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
    <Method m={steadyRace}/>
  </Card>
}

/** A season: each driver's consistency score as the ratings have it (every race moves him from the average driver towards his own
 *  races, so a few steady races do not beat a steady season), with the lap scatter of his typical race. */
export function SeasonConsistency({ year }: { year: number }) {
  const ratings = useApi(signal => getJson<RatingsSeason>(`/api/v1/ratings/${year}`, signal), [year])
  const state = useApi(signal => api.seasonTraffic(year, signal), [year])
  if (ratings.status !== 'ok') return null
  const typical = new Map(state.status === 'ok' ? state.data.drivers.map(d => [d.driver!.id, d] as const) : [])
  const rows = ratings.data.drivers.filter(d => d.scores.consistency != null).sort((a, b) => b.scores.consistency! - a.scores.consistency!)
  if (!rows.length) return null
  const top = rows[0].scores.consistency!, low = Math.min(60, ...rows.map(d => d.scores.consistency!)) - 2, rule = ratings.data.rules.find(r => r.key === 'consistency')
  return <Card className="champ-full cons-season mb-(--section-gap)" eyebrow="Consistency" title="Most consistent drivers" actions={<span className="chip">season score · higher is steadier</span>}>
    <ol className="cs-chart">{rows.map((d, i) => { const t = typical.get(d.driver.id)
      return <li key={d.driver.id} className={`tint ${csChartLi}`} style={{ ...colour(d.team.name, year), '--i': Math.min(i, 24) } as CSSProperties}>
        <span className="fl-num pit-n">{i + 1}</span>
        <span className="pace-team"><i className="bg-(color:--series)"/>{t?.driver?.code ?? d.driver.name.split(' ').slice(-1)[0]}<small>{teamDisplayName(d.team.name, year)}</small></span>
        <span className="rounded-[5px] relative h-2.5 bg-ink-6"><b className="right-auto left-0 inset-y-0 rounded-[5px] absolute bg-(color:--series)" style={{ width: `${(d.scores.consistency! - low) / (top - low) * 100}%` }}/></span>
        <span className={'fl-num' + (i === 0 ? ' fl-best' : '')}>{d.scores.consistency!.toFixed(1)}<small className="pit-n text-[10.5px] block">{count(d.races, 'race')}{t?.consistency_sd_s != null && ` · ${t.consistency_sd_s.toFixed(2)} s`}</small></span>
      </li> })}</ol>
    <Method m={steadySeason} c={{ rule }} lead={<>The same figure as on the <Link className="underline" to={`/ratings/${year}`}>Ratings</Link> page, with the lap scatter of a typical race.</>}/>
  </Card>
}
