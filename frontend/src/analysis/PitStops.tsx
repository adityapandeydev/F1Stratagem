import type { CSSProperties } from 'react'
import { Method } from '../ui/Method'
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

const subHeadH3 = 'text-[18px] font-bold tracking-[-.01em]'
const subHeadP = 'mt-0.75 text-muted text-[13px]'

const CONDITIONS: Record<string, string> = { green: 'Green flag', vsc: 'Virtual safety car', sc: 'Safety car', red: 'Red flag' }
const s1 = (v: number) => v.toFixed(1) + ' s'

/** What a stop cost at this race, by condition (long stops left out). */
function Medians({ medians }: { medians: PitMedian[] }) {
  if (!medians.length) return null
  return <div className="mb-3.5 gap-x-7 gap-y-3 flex flex-wrap">{medians.map(m => <div className="gap-0.5 grid" key={m.condition}>
    <span className="text-muted text-[10.5px] font-bold tracking-[.12em] uppercase">{CONDITIONS[m.condition] ?? m.condition}</span>
    <strong className="text-[22px] tabular-nums">{m.loss_s != null ? s1(m.loss_s) : '–'}</strong>
    <small className="text-muted text-[12px]">lost · {m.pit_lane_s != null ? s1(m.pit_lane_s) : '–'} in the pit lane · {count(m.stops, 'stop')}</small>
  </div>)}</div>
}

/** One race's pit stops, in lap order. */
export function RacePitStops({ year, round, session }: { year: number; round: number; session: 'race' | 'sprint' }) {
  const state = useApi(signal => api.pitStops(eventKey(year, round), session, signal), [year, round, session])
  return <Card className="champ-full" eyebrow="Pit stops" title="Every stop">
    {state.status === 'loading' ? <Loading/>
      : state.status === 'error' ? <Empty>{year < 2018 ? 'Pit stops are measured from 2018, when full lap data starts.'
        : state.error.status === 404 ? 'No pit stops in this session.' : 'The pit stops could not be loaded.'}</Empty>
      : <>
        <Medians medians={state.data.medians}/>
        <div className="mt-5.5 mb-2.5"><h3 className={subHeadH3}>Time in the pit lane</h3><p className={subHeadP}>Every stop, quickest first: from the pit entry line to the exit line</p></div>
        <RankedColumn year={year} show={s1} axis="Seconds in the pit lane" best="" height={Math.max(300, state.data.stops.filter(p => p.pit_lane_s != null && !p.long).length * 20)}
          items={state.data.stops.filter(p => p.pit_lane_s != null && !p.long).map(p => ({ key: p.driver.id + p.stop, code: p.driver.code, team: p.driver.team.name,
            value: p.pit_lane_s!, detail: `stop ${p.stop}, lap ${p.lap}` }))}/>
        <div className="mt-5.5 mb-2.5"><h3 className={subHeadH3}>Every stop in lap order</h3><p className={subHeadP}>Tyres fitted, time in the pit lane, time lost and the track conditions</p></div>
        <div className="tg-table-wrap"><table className="tg-table pit-table">
          <thead><tr><th>Lap</th><th>Driver</th><th>Stop</th><th>Tyres</th><th>Pit lane</th><th>Time lost</th><th>Track</th></tr></thead>
          <tbody>{state.data.stops.map((p, i) => <tr key={p.driver.id + p.stop} style={{ '--i': Math.min(i, 24) } as CSSProperties}>
            <td className="fl-num">{p.lap}</td>
            <td><span className="pace-team tint" style={colour(p.driver.team.name, year)}><i/>{p.driver.code}<small>{teamDisplayName(p.driver.team.name, year)}</small></span></td>
            <td className="fl-num">{p.stop}</td>
            <td className="pit-tyres gap-1.5 flex items-center"><Tyre compound={p.compound_from}/><span className="text-muted">→</span><Tyre compound={p.compound_to} used={p.fresh_tyre === false}/></td>
            <td className="fl-num">{p.pit_lane_s != null ? s1(p.pit_lane_s) : '–'}{p.long && <small className="block text-muted text-[11px] whitespace-normal max-w-60">long stop: a repair, a penalty or a problem</small>}</td>
            <td className="fl-num">{p.loss_s != null ? s1(p.loss_s) : <small className="pit-note">{p.note}</small>}</td>
            <td><span className={'px-2 py-0.5 rounded-pill border border-line inline-block text-[11.5px] text-muted [&.sc]:border-muted [&.sc]:text-ink [&.vsc]:border-muted [&.vsc]:text-ink [&.red]:border-muted [&.red]:text-ink ' + p.condition}>{CONDITIONS[p.condition] ?? p.condition}</span></td>
          </tr>)}</tbody>
        </table></div>
      </>}
    <Method>Pit lane: from the pit entry line to the exit line. Time lost: the in-lap and the out-lap against what the cars that did not stop
      ran on those two laps (hatched tyre: a used set), with the driver's usual pace against the field taken out; under a safety car the field is slow too, so a stop costs
      less. Long stops (more than 10 s over the race's median pit lane time) are left out of the race's typical cost. When the whole field
      came through the pit lane together it is not a stop.</Method>
  </Card>
}

/** A season: each team's stops against the race median, and what a stop cost at every race. */
export function SeasonPitStops({ year }: { year: number }) {
  const state = useApi(signal => api.seasonPitStops(year, signal), [year])
  if (state.status === 'loading') return <Loading/>
  if (state.status === 'error') return <Card className="champ-full" title="Pit stops"><Empty>{year < 2018
    ? 'Pit stops are measured from 2018, when full lap data starts.' : 'No pit stops of this season measured yet.'}</Empty></Card>
  const d = state.data
  const span = Math.max(...d.teams.map(t => Math.abs(t.vs_race_s ?? 0)), .3)
  const loss = (ms: PitMedian[], c: string) => ms.find(m => m.condition === c)
  return <div className="pace-pair">
    <Card eyebrow="Pit crews" title="Time in the pit lane">
      <ol className="pit-crews gap-1.5 grid">{d.teams.map(t => { const v = t.vs_race_s ?? 0
        return <li key={t.team.id} className="tint gap-3 grid grid-cols-[minmax(150px,1fr)_minmax(120px,1.4fr)_70px_90px] items-center text-[13px]" style={colour(t.team.name, year)}>
          <span className="pace-team"><i/>{teamDisplayName(t.team.name, year)}</span>
          <span className="rounded-[5px] relative h-2.5 bg-[color-mix(in_srgb,var(--line)_45%,transparent)] after:left-[50%] after:-inset-y-0.5 after:absolute after:bg-muted after:content-[''] after:w-px after:opacity-60"><span className="inset-y-px rounded-sm absolute bg-(color:--series)" style={{ [v < 0 ? 'right' : 'left']: '50%', width: `${Math.abs(v) / span * 50}%` } as CSSProperties}/></span>
          <span className="fl-num">{(v >= 0 ? '+' : '−') + Math.abs(v).toFixed(2)} s</span>
          <small>{count(t.stops, 'stop')}{t.long_stops ? ` · ${t.long_stops} long` : ''}</small>
        </li> })}</ol>
      <Method>Each stop's pit lane time against the median of its race (pit lanes differ in length), the team's median over the season;
        left of the line is quicker. Long stops (repairs, penalties, problems) are counted apart. Red flags left out.</Method>
    </Card>
    <Card eyebrow="Tracks" title="What a stop cost, race by race">
      <div className="tg-table-wrap"><table className="tg-table">
        <thead><tr><th>Round</th><th>Green flag</th><th>Virtual safety car</th><th>Safety car</th></tr></thead>
        <tbody>{d.races.map(r => <tr key={r.event_key}>
          <td className="fl-num">R{r.round}</td>
          {['green', 'vsc', 'sc'].map(c => { const m = loss(r.medians, c)
            return <td key={c} className="fl-num">{m?.loss_s != null ? s1(m.loss_s) : '–'}{m && <small className="pit-n"> · {m.stops}</small>}</td> })}
        </tr>)}</tbody>
      </table></div>
      <Method>Median time lost per stop at each race, and the number of stops behind it. Pick a race above for every stop.</Method>
    </Card>
  </div>
}
