import type { CSSProperties } from 'react'
import { Method } from '../ui/Method'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Segments } from '../championship/Segments'
import { Empty, Loading } from '../ui/States'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { eventKey } from '../seasons/shared'
import { count } from './Tyre'
import type { TrafficDriver } from '../api/types/event-traffic'
import type { SeasonTraffic1 as SeasonRow } from '../api/types/season-traffic'

const s1 = (v: number) => v.toFixed(1) + ' s'
const pct = (v: number) => Math.round(v * 100) + ' %'

const RULE = 'Racing laps: green flag, after lap 1, no pit laps. Clear air: more than 2 s behind the car ahead at all three timing lines. ' +
  'Traffic: within 2 s at any of them, the car ahead a rival or a car being lapped; close: within 1 s. Time lost: each traffic lap against ' +
  'what that driver ran in clear air on that lap and those tyres, from their clear-air laps with the fuel burn, the track and tyre wear taken out. ' +
  'Following can also be quicker (the slipstream, DRS): those laps count as time gained.'

function LapBar({ clear, far, close, total }: { clear: number; far: number; close: number; total: number }) {
  const w = (n: number) => `${n / Math.max(total, 1) * 100}%`
  return <span className="gap-0.5 overflow-hidden rounded-[5px] inline-flex w-full h-2.5 bg-[color-mix(in_srgb,var(--line)_45%,transparent)]" title={`${count(clear, 'lap')} in clear air, ${far} within 1-2 s, ${close} within 1 s`}>
    <i className="block h-full bg-[color:var(--series,var(--text))]" style={{ width: w(clear) }}/><i className="block h-full bg-transparent bg-[repeating-linear-gradient(135deg,color-mix(in_srgb,var(--text)_55%,transparent)_0_2px,color-mix(in_srgb,var(--text)_14%,transparent)_2px_5px)]" style={{ width: w(far) }}/><i className="block h-full bg-ink" style={{ width: w(close) }}/>
  </span>
}

const Legend = () => <p className="pace-legend">
  <span><i className="rounded-[3px] w-4.5 h-2.5 bg-transparent bg-[linear-gradient(90deg,#3671c6_0_33%,#e8002d_33%_66%,#27f4d2_66%)] inline-block"/>Clear air: more than 2 s behind the car ahead (in the team colour)</span>
  <span><i className="rounded-[3px] w-4.5 h-2.5 bg-transparent bg-[repeating-linear-gradient(135deg,color-mix(in_srgb,var(--text)_55%,transparent)_0_2px,color-mix(in_srgb,var(--text)_14%,transparent)_2px_5px)] inline-block"/>Following: 1–2 s behind (hatched)</span><span><i className="rounded-[3px] w-4.5 h-2.5 bg-ink inline-block"/>In traffic: within 1 s (solid)</span>
</p>

/** One race: each driver's racing laps in clear air and in traffic, and the time traffic cost them. */
export function RaceTraffic({ year, round, session, view = 'Table', setView }: { year: number; round: number; session: 'race' | 'sprint';
  view?: 'Chart' | 'Table'; setView?: (v: 'Chart' | 'Table') => void }) {
  const state = useApi(signal => api.traffic(eventKey(year, round), session, signal), [year, round, session])
  return <Card className="champ-full" eyebrow="Clear air and traffic" title={view === 'Chart' ? 'Who raced in traffic' : 'Who was held up, and how much it cost'}
    actions={setView && <Segments label="View" options={['Chart', 'Table'] as const} value={view} change={setView}/>}>
    {state.status === 'loading' ? <Loading/>
      : state.status === 'error' ? <Empty>{year < 2018 ? 'Traffic is measured from 2018, when full lap data starts.' : 'Not measured for this session.'}</Empty>
      : view === 'Chart' ? <TrafficChart rows={state.data.drivers} year={year}/>
      : <>
        <Legend/>
        <div className="tg-table-wrap"><table className="tg-table tr-table">
          <thead><tr><th>Driver</th><th>Racing laps</th><th>Clear air</th><th>Time lost in traffic</th><th>Per lap</th><th>Within 1 s</th><th>1–2 s</th></tr></thead>
          <tbody>{state.data.drivers.map((d, i) => <Row key={d.driver.id} d={d} year={year} i={i}/>)}</tbody>
        </table></div>
      </>}
    <Method>{RULE}</Method>
  </Card>
}

/** Each driver's racing laps as clear air, 1-2 s and within 1 s, most time lost first; the table has every figure. */
function TrafficChart({ rows, year }: { rows: TrafficDriver[]; year: number }) {
  const sorted = [...rows].sort((a, b) => (b.lost_s ?? -Infinity) - (a.lost_s ?? -Infinity))
  return <><Legend/>
    <ol className="tr-chart gap-0.5 grid">{sorted.map((d, i) => <li key={d.driver.id} className="tint gap-2.5 grid grid-cols-[22px_minmax(110px,160px)_minmax(60px,1fr)_120px] items-center min-h-8.5" style={{ ...colour(d.driver.team.name, year), '--i': Math.min(i, 24) } as CSSProperties}>
      <span className="fl-num pit-n">{i + 1}</span>
      <span className="pace-team"><i className="bg-(color:--series)"/>{d.driver.code}<small>{teamDisplayName(d.driver.team.name, year)}</small></span>
      <LapBar clear={d.clear_laps} far={d.traffic_laps - d.close_laps} close={d.close_laps} total={d.racing_laps}/>
      <span className="fl-num">{d.lost_s != null ? s1(d.lost_s) : '–'}<small className="pit-n text-[10.5px] block">{d.traffic_laps} of {d.racing_laps} laps in traffic</small></span>
    </li>)}</ol></>
}

function Row({ d, year, i }: { d: TrafficDriver; year: number; i: number }) {
  const per = (lost?: number | null, laps?: number) => lost != null && laps ? s1(lost / laps) : '–'
  return <tr style={{ '--i': Math.min(i, 24) } as CSSProperties}>
    <td><span className="pace-team tint" style={colour(d.driver.team.name, year)}><i/>{d.driver.code}<small>{teamDisplayName(d.driver.team.name, year)}</small></span></td>
    <td><span className="tr-laps tint" style={colour(d.driver.team.name, year)}><LapBar clear={d.clear_laps} far={d.traffic_laps - d.close_laps} close={d.close_laps} total={d.racing_laps}/>
      <small className="fl-num">{d.racing_laps}</small></span></td>
    <td className="fl-num">{pct(d.clear_laps / Math.max(d.racing_laps, 1))}</td>
    <td className="fl-num">{d.lost_s != null ? s1(d.lost_s) : '–'}{d.note && <small className="pit-note">{d.note}</small>}</td>
    <td className="fl-num">{per(d.lost_s, d.measured_laps)}</td>
    <td className="fl-num">{d.lost_close_s != null ? s1(d.lost_close_s) : '–'}</td>
    <td className="fl-num">{d.lost_far_s != null ? s1(d.lost_far_s) : '–'}</td>
  </tr>
}

/** A season: drivers and teams by time lost in traffic in a typical race, and their share of laps in clear air. */
export function SeasonTraffic({ year }: { year: number }) {
  const state = useApi(signal => api.seasonTraffic(year, signal), [year])
  if (state.status === 'loading') return <Loading/>
  if (state.status === 'error') return null
  const d = state.data
  return <>
    <div className="pace-pair">
      <Card eyebrow="Clear air and traffic" title="Drivers"><Table rows={d.drivers} year={year}/></Card>
      <Card eyebrow="Clear air and traffic" title="Teams"><Table rows={d.teams} year={year}/></Card>
    </div>
    <p className="dir-foot wear-foot">Typical race: the median over the season’s races, so one race stuck in a train does not set the season (a team’s race:
      both cars together). {RULE}</p>
  </>
}

function Table({ rows, year }: { rows: SeasonRow[]; year: number }) {
  return <div className="tg-table-wrap"><table className="tg-table">
    <thead><tr><th>{rows[0]?.driver ? 'Driver' : 'Team'}</th><th>Clear air</th><th>Lost, typical race</th><th>Per traffic lap</th><th>Season</th></tr></thead>
    <tbody>{rows.map(r => <tr key={r.driver?.id ?? r.team.id}>
      <td><span className="pace-team tint" style={colour(r.team.name, year)}><i/>{r.driver ? r.driver.code : teamDisplayName(r.team.name, year)}
        {r.driver && <small>{teamDisplayName(r.team.name, year)}</small>}</span></td>
      <td className="fl-num">{pct(r.clear_share)}</td>
      <td className="fl-num">{s1(r.lost_median_race_s)}</td>
      <td className="fl-num">{r.lost_per_lap_s != null ? s1(r.lost_per_lap_s) : '–'}</td>
      <td className="fl-num">{s1(r.lost_s)}<small className="pit-n"> · {count(r.races, 'race')}</small></td>
    </tr>)}</tbody>
  </table></div>
}
