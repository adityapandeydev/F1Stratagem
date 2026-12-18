import type { CSSProperties } from 'react'
import { Method } from '../ui/Method'
import { pitStops } from '../methods/race'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, Loading } from '../ui/States'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { eventKey } from '../seasons/shared'
import type { PitMedian } from '../api/types/event-pit-stops'
import { Tyre, count } from './Tyre'
import { RankedColumn } from './RankedColumn'
import { seconds as s1 } from './Undercuts'
import { tip } from '../ui/tip'

const subHeadH3 = 'text-[18px] font-bold tracking-[-.01em]'
const subHeadP = 'mt-0.75 text-muted text-[13px]'

const CONDITIONS: Record<string, string> = { green: 'Green flag', vsc: 'Virtual safety car', sc: 'Safety car', red: 'Red flag' }

/** What a stop cost at this race, by condition (long stops and stops with a penalty left out). */
function Medians({ medians }: { medians: PitMedian[] }) {
  if (!medians.length) return null
  return <div className="mb-3.5 gap-x-7 gap-y-3 flex flex-wrap">{medians.map(m => <div className="gap-0.5 grid" key={m.condition} {...tip(m.loss_s == null && { who: CONDITIONS[m.condition] ?? m.condition, why: `${m.priced || 'None'} of the ${count(m.stops, 'stop')} can be compared with cars that stayed out: too few for a figure. The list below says why, stop by stop.` })}>
    <span className="text-muted text-[10.5px] font-bold tracking-[.12em] uppercase">{CONDITIONS[m.condition] ?? m.condition}</span>
    <strong className="text-[22px] tabular-nums">{m.loss_s != null ? s1(m.loss_s) : '–'}</strong>
    <small className="text-muted text-[12px]">lost · {m.pit_lane_s != null ? s1(m.pit_lane_s) : '–'} in the pit lane · {count(m.stops, 'stop')}</small>
  </div>)}</div>
}

/** One race's pit stops, in lap order. */
export function RacePitStops({ year, round, session }: { year: number; round: number; session: 'race' | 'sprint' }) {
  const state = useApi(signal => api.pitStops(eventKey(year, round), session, signal), [year, round, session])
  return <Card className="champ-full" eyebrow="Pit stops" title="Every stop">
    {state.status === 'loading' ? <Loading shape="table" rows={20}/>
      : state.status === 'error' ? <Empty>{year < 2018 ? 'Pit stops are measured from 2018, when full lap data starts.'
        : state.error.status === 404 ? 'No pit stops in this session.' : 'The pit stops could not be loaded.'}</Empty>
      : <>
        <Medians medians={state.data.medians}/>
        <div className="mt-5.5 mb-2.5"><h3 className={subHeadH3}>Time in the pit lane</h3><p className={subHeadP}>Every stop, quickest first: from the pit entry line to the exit line</p></div>
        <RankedColumn year={year} show={s1} axis="Seconds in the pit lane" best="" height={Math.max(300, state.data.stops.filter(p => p.pit_lane_s != null && !p.long).length * 20)}
          items={state.data.stops.filter(p => p.pit_lane_s != null && !p.long).map(p => ({ key: p.driver.id + p.stop, code: p.driver.code, team: p.driver.team.name,
            value: p.pit_lane_s!, detail: `stop ${p.stop}, lap ${p.lap}${p.penalty ? ', with a penalty' : ''}` }))}/>
        <div className="mt-5.5 mb-2.5"><h3 className={subHeadH3}>Every stop in lap order</h3><p className={subHeadP}>Tyres fitted, time in the pit lane, time lost and the track conditions</p></div>
        <div className="tg-table-wrap"><table className="tg-table pit-table">
          <thead><tr><th>Lap</th><th>Driver</th><th>Stop</th><th>Tyres</th><th>Pit lane</th><th {...tip({ who: 'Time lost', text: 'The in-lap and the out-lap against the cars that did not stop on those two laps.' })}>Time lost</th><th {...tip({ who: 'Track', text: 'The state of the track when the car stopped: green, or behind a safety car.' })}>Track</th></tr></thead>
          <tbody>{state.data.stops.map((p, i) => <tr key={p.driver.id + p.stop} style={{ '--i': Math.min(i, 24) } as CSSProperties}>
            <td className="fl-num">{p.lap}</td>
            <td><span className="pace-team tint" style={colour(p.driver.team.name, year)}><i/>{p.driver.code}<small>{teamDisplayName(p.driver.team.name, year)}</small></span></td>
            <td className="fl-num">{p.stop}</td>
            <td className="pit-tyres gap-1.5 flex items-center"><Tyre compound={p.compound_from}/><span className="text-muted">→</span><Tyre compound={p.compound_to} used={p.fresh_tyre === false}/></td>
            <td className="fl-num">{p.pit_lane_s != null ? s1(p.pit_lane_s) : '–'}{(p.penalty || p.long) && <small className="block text-muted text-[11px] whitespace-normal max-w-60">{p.penalty ? 'a penalty served at the stop' : 'long stop: a repair or a problem'}</small>}</td>
            <td className="fl-num">{p.loss_s != null ? s1(p.loss_s) : <small className="pit-note">{p.note}</small>}</td>
            <td><span className={'px-2 py-0.5 rounded-pill border border-line inline-block text-[11.5px] text-muted [&.sc]:border-muted [&.sc]:text-ink [&.vsc]:border-muted [&.vsc]:text-ink [&.red]:border-muted [&.red]:text-ink ' + p.condition}>{CONDITIONS[p.condition] ?? p.condition}</span></td>
          </tr>)}</tbody>
        </table></div>
      </>}
    <Method m={pitStops}/>
  </Card>
}
