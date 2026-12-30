import { Frames } from '../ui/Frames'
import { useState, type CSSProperties } from 'react'
import { Method } from '../ui/Method'
import { traffic, trafficSeason } from '../methods/race'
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
import { tip } from '../ui/tip'
import { barRight } from './bar'
import { raceTrafficTable, trafficTable } from './tables'

const s1 = (v: number) => v.toFixed(1) + ' s'
const pct = (v: number) => Math.round(v * 100) + ' %'

function LapBar({ clear, far, close, total }: { clear: number; far: number; close: number; total: number }) {
  const w = (n: number) => `${n / Math.max(total, 1) * 100}%`
  return <span className="gap-0.5 overflow-hidden rounded-[5px] inline-flex w-full h-2.5 bg-[color-mix(in_srgb,var(--line)_45%,transparent)]" {...tip({ who: 'Laps', rows: [['In clear air', clear], ['Within 1 to 2 s', far], ['Within 1 s', close]] })}>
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
  return <Card className="champ-full" eyebrow="Clear air and traffic" title={view === 'Chart' ? 'Who raced in traffic' : 'Who was held up, and how much it cost'} table={view === 'Chart' && state.status === 'ok' ? raceTrafficTable(state.data) : undefined}
    actions={setView && <Segments label="View" options={['Chart', 'Table'] as const} value={view} change={setView}/>}>
    {state.status === 'loading' ? <Loading shape="bars" rows={20}/>
      : state.status === 'error' ? <Empty>{year < 2018 ? 'Traffic is measured from 2018, when full lap data starts.' : 'Not measured for this session.'}</Empty>
      : view === 'Chart' ? <TrafficChart rows={state.data.drivers} year={year}/>
      : <>
        <Legend/>
        <div className="tg-table-wrap"><table className="tg-table tr-table">
          <thead><tr><th>Driver</th><th>Racing laps</th><th>Clear air</th><th>Time lost in traffic</th><th>Per lap</th><th>Within 1 s</th><th>1–2 s</th></tr></thead>
          <tbody>{state.data.drivers.map((d, i) => <Row key={d.driver.id} d={d} year={year} i={i}/>)}</tbody>
        </table></div>
      </>}
    <Method m={traffic}/>
  </Card>
}

/** Each driver's racing laps as clear air, 1-2 s and within 1 s, most time lost first; the table has every figure. */
function TrafficChart({ rows, year }: { rows: TrafficDriver[]; year: number }) {
  const sorted = [...rows].sort((a, b) => (b.lost_s ?? -Infinity) - (a.lost_s ?? -Infinity))
  return <><Legend/>
    <ol className="tr-chart gap-0.5 grid">{sorted.map((d, i) => <li key={d.driver.id} data-driver={d.driver.id} className="tint gap-2 grid grid-cols-[22px_minmax(110px,160px)_minmax(60px,1fr)_120px] items-center min-h-8.5" style={{ ...colour(d.driver.team.name, year), '--i': Math.min(i, 24) } as CSSProperties}>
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

/** A season: who drove in clear air and who lost time behind other cars, for the drivers and for the teams. */
export function SeasonTraffic({ year }: { year: number }) {
  const state = useApi(signal => api.seasonTraffic(year, signal), [year])
  if (state.status === 'loading') return <Frames of="traffic" year={year}/>
  if (state.status === 'error') return null
  return <div className="pace-pair"><SeasonList title="Drivers" rows={state.data.drivers} year={year}/><SeasonList title="Teams" rows={state.data.teams} year={year}/></div>
}

const ORDERS = ['Time lost', 'Clear air'] as const
const HATCH = 'bg-[repeating-linear-gradient(135deg,color-mix(in_srgb,var(--text)_55%,transparent)_0_2px,color-mix(in_srgb,var(--text)_14%,transparent)_2px_5px)]'
const FADE = 'bg-[linear-gradient(90deg,color-mix(in_srgb,var(--series)_45%,transparent),var(--series))]'
const SOLID = 'bg-[color-mix(in_srgb,var(--text)_88%,transparent)]'
const seasonRow = 'px-2 -mx-2 gap-x-3 grid grid-cols-[138px_minmax(0,1fr)_100px_50px] items-center rounded-lg upto-560:grid-cols-[52px_minmax(0,1fr)_64px_46px] upto-560:data-[long=true]:grid-cols-[92px_minmax(0,1fr)_44px_46px] upto-560:gap-x-2'
const named = (r: SeasonRow, year: number) => r.driver?.code ?? teamDisplayName(r.team.name, year)

/** A car from above, driving to the right. */
function Car({ x, fill, faint = 1 }: { x: number; fill: string; faint?: number }) {
  return <g transform={`translate(${x} 23)`} opacity={faint}><rect x="-17" y="-5" width="34" height="10" rx="5" fill={fill}/>
    {[[-14, 8], [7, 7]].map(([at, w]) => [-9, 5].map(y => <rect key={`${at} ${y}`} x={at} y={y} width={w} height="4" rx="1.5" fill="var(--quiet)"/>))}
    <rect x="18" y="-8" width="3" height="16" rx="1.5" fill={fill}/><rect x="-21" y="-7" width="3" height="14" rx="1.5" fill={fill}/></g>
}

/** One end of the list as a stretch of road: a car alone, or one behind a queue. */
function Road({ label, r, year, figure, say, queue }: { label: string; r: SeasonRow; year: number; figure: string; say: string; queue?: boolean }) {
  return <div className="tint min-w-0 px-4 py-3 rounded-2xl border border-line bg-[radial-gradient(ellipse_120%_120%_at_100%_0,color-mix(in_srgb,var(--series)_20%,transparent),transparent_65%)] bg-surface-2" style={colour(r.team.name, year)}>
    <small className="block text-[10.5px] font-bold tracking-[.12em] uppercase text-muted">{label}</small>
    <svg viewBox="0 0 250 46" className="block w-full h-11.5 mt-2.5 mb-1.5" aria-hidden="true"><rect width="250" height="46" rx="10" fill="var(--surface)"/><path d="M10 23H240" stroke="var(--quiet)" strokeWidth="1.5" strokeDasharray="10 9" opacity=".45"/>
      <Car x={queue ? 60 : 48} fill="var(--series)"/>{queue && [112, 164, 216].map((x, i) => <Car key={x} x={x} fill="var(--quiet)" faint={.8 - i * .17}/>)}</svg>
    <p className="gap-x-3 flex flex-wrap items-baseline justify-between"><span className="pace-team [&&]:text-[16px] [&&]:font-bold"><i/>{named(r, year)}</span><span className="text-[13px] text-muted"><b className="text-[17px] text-ink tabular-nums">{figure}</b> {say}</span></p>
  </div>
}

function SeasonList({ title, rows, year }: { title: string; rows: SeasonRow[]; year: number }) {
  const [order, setOrder] = useState<typeof ORDERS[number]>('Time lost')
  const sorted = [...rows].sort((a, b) => order === 'Time lost' ? b.lost_median_race_s - a.lost_median_race_s : b.clear_share - a.clear_share)
  const regular = rows.filter(r => r.regular), worst = Math.max(.1, ...rows.map(r => r.lost_median_race_s))
  const clear = regular.reduce<SeasonRow | undefined>((a, b) => a && a.clear_share >= b.clear_share ? a : b, undefined)
  const held = regular.reduce<SeasonRow | undefined>((a, b) => a && a.lost_median_race_s >= b.lost_median_race_s ? a : b, undefined)
  const long = !rows[0]?.driver, bar = long ? 'h-3.75' : 'h-2.25'
  return <Card className="flex flex-col" eyebrow="Clear air and traffic" title={title} table={trafficTable(sorted, year)} actions={<Segments label="Order" options={ORDERS} value={order} change={setOrder}/>}>
    {clear && held && <div className="mb-3 gap-2 grid grid-cols-2 upto-560:grid-cols-[minmax(0,1fr)]">
      <Road label="Most clear air" r={clear} year={year} figure={pct(clear.clear_share)} say="of the laps"/>
      <Road label="Most time in traffic" r={held} year={year} figure={s1(held.lost_median_race_s)} say="lost a race" queue/></div>}
    <ol className="flex flex-1 flex-col">
      <li className={`${seasonRow} min-h-6.5 text-[12px] text-muted`} data-long={long} aria-hidden="true"><span/><span className="gap-2 flex justify-between"><span className="truncate upto-560:hidden">share of the racing laps</span><span className="ml-auto whitespace-nowrap">clear air</span></span><span className="col-span-2 text-right"><span className="upto-560:hidden">lost in a typical race</span><span className="hidden upto-560:inline">lost a race</span></span></li>
      {sorted.map((r, i) => <li key={r.driver?.id ?? r.team.id} data-driver={r.driver?.id} data-team={r.driver ? undefined : r.team.id} data-long={long} className={`tint ${seasonRow} flex-1 min-h-7.75 [&&]:items-stretch *:self-center text-[13px] tabular-nums transition-colors hover:bg-surface`} style={{ ...colour(r.team.name, year), '--i': Math.min(i, 24) } as CSSProperties}
        {...tip({ who: named(r, year), side: r.driver ? teamDisplayName(r.team.name, year) : undefined, big: s1(r.lost_median_race_s), say: 'lost in a typical race',
          rows: [['In clear air', pct(r.clear_share)], ['1 to 2 s behind a car', pct(1 - r.clear_share - r.close_share)], ['Within 1 s', pct(r.close_share)], ['Lost a lap in traffic', r.lost_per_lap_s != null ? s1(r.lost_per_lap_s) : '–'], ['Lost in the season', s1(r.lost_s)]], foot: count(r.races, 'race') })}>
        <span className="pace-team [&&]:gap-2 min-w-0"><i className="flex-none"/><span className="truncate">{named(r, year)}{r.driver && <small className="upto-560:hidden">{teamDisplayName(r.team.name, year)}</small>}</span></span>
        <span className="gap-2 flex items-center"><span className={`flex-1 gap-0.5 flex overflow-hidden rounded-[5px] *:h-full ${long ? 'h-4.5' : 'h-3'}`}><i className={FADE} style={{ flex: r.clear_share }}/><i className={HATCH} style={{ flex: 1 - r.clear_share - r.close_share }}/><i className={SOLID} style={{ flex: r.close_share }}/></span>
          <b className="w-8.5 text-right text-[12.5px]">{pct(r.clear_share)}</b></span>
        <span className="relative [&&]:self-stretch" style={{ '--series': 'var(--worse)' } as CSSProperties}>{r.lost_median_race_s > 0 && <span className={`${barRight} left-0 ${bar}`} style={{ width: `${r.lost_median_race_s / worst * 100}%` }}/>}</span>
        <b className="text-right">{s1(r.lost_median_race_s)}</b>
      </li>)}
    </ol>
    <p className="mt-3 gap-x-6 gap-y-2 flex flex-wrap text-[12.5px] text-muted *:inline-flex *:items-center *:gap-2">
      <span><i className={`w-6 h-2.75 rounded-[3px] [--series:var(--quiet)] ${FADE}`}/>clear air</span><span><i className={`w-6 h-2.75 rounded-[3px] ${HATCH}`}/>1 to 2 s behind a car</span><span><i className={`w-6 h-2.75 rounded-[3px] ${SOLID}`}/>within 1 s</span></p>
    <Method m={trafficSeason}/>
  </Card>
}
