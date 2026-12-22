import { useState, type ReactNode } from 'react'
import { getJson } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty } from '../ui/States'
import { Method } from '../ui/Method'
import { passPlaces } from '../methods/race'
import { Segments } from '../championship/Segments'
import { usePhone } from '../ui/phone'
import { Track } from '../components/Track'
import type { CircuitMap } from '../api/types/circuit-map'
import type { EventRaceEvents, PassPlaceTurn } from '../api/types/event-race-events'

const ppSub = 'mb-2.5 text-muted text-[13px]'

/** The circuit with a column where passes were made, as high as their number; the overtaking zones as a thin line beside the road. */
export function PassMap({ map, zones, marks }: { map: CircuitMap; zones: 'drs' | 'straight_mode'; marks: Record<string, number> }) {
  const phone = usePhone()
  return <Track map={map} label="Circuit map: where the passes were made" turns={phone ? Object.keys(marks) : undefined} zones={map.zones.filter(z => z.kind === zones)}
    pins={map.corners.filter(c => marks[c.number + c.letter]).map(c => { const n = marks[c.number + c.letter]
      return { at: c.distance_m / map.length_m, value: n, tip: { who: `Turn ${c.number}${c.letter}`, big: String(n), say: n === 1 ? 'pass' : 'passes', tone: '#f2a900' } } })}/>
}

/** Where the passes were made: a column on each numbered turn, at this race or at every race on the layout up to it. */
export function PassPlacesCard({ d, session }: { d: EventRaceEvents; session: 'race' | 'sprint' }) {
  const map = useApi(signal => getJson<CircuitMap>(`/api/v1/circuits/${d.event.circuit_id}/map?event=${d.event.event_key}`, signal),
    [d.event.circuit_id, d.event.event_key])
  const p = d.places
  const many = p != null && p.layout.races > 1
  const scopes = many ? ['This ' + session, 'Every ' + session + ' here'] as const : ['This ' + session] as const
  const [scope, setScope] = useState<string>(scopes[0])
  const all = many && scope === scopes[1]
  const card = (body: ReactNode, actions?: ReactNode) =>
    <Card className="champ-full" eyebrow="Where" title="Passing places" actions={actions}>{body}</Card>
  if (p == null) return card(<Empty>Not measured for this {session}.</Empty>)
  if (p.reason) return card(<Empty>{p.reason.charAt(0).toUpperCase() + p.reason.slice(1)}: the passes cannot be placed on the lap.</Empty>)
  if (p.passes === 0) return card(<Empty>No passes on track at this {session}.</Empty>)
  const turns: PassPlaceTurn[] = all ? p.layout.turns : p.turns
  const placed = all ? p.layout.placed : p.placed, passes = all ? p.layout.passes : p.passes
  const marks = Object.fromEntries(turns.map(t => [t.turn, t.passes]))
  const most = Math.max(1, ...turns.map(t => t.passes))
  const zones = d.event.season >= 2026 ? 'straight_mode' as const : 'drs' as const
  const what = all ? `${p.layout.races} ${session}s on this layout, ${p.layout.first_season} to ${d.event.season}` : `the ${d.event.name}`
  return card(<>
    <div className="gap-5.5 grid grid-cols-[minmax(0,1.6fr)_minmax(260px,1fr)] items-center [&&]:upto-860:grid-cols-[1fr]">
      <div className="pp-map">
        {map.status === 'loading' ? <div className="rounded-[14px] h-[min(460px,52vw)] bg-[color:var(--hatch,var(--panel))] [&&]:upto-860:h-[72vw]"/> : map.status === 'error' ? <Empty>No map of this layout.</Empty>
          : <PassMap map={map.data} zones={zones} marks={marks}/>}
      </div>
      <div className="pp-list">
        <p className={ppSub}>{placed} of {passes} passes placed · {what}</p>
        <table className="rows-pill pp-table w-full">
          <thead><tr><th>Turn</th><th>Passes</th><th className="w-[50%]">Share</th></tr></thead>
          <tbody>{turns.slice(0, 8).map(t => <tr key={t.turn}>
            <td><b>T{t.turn}</b></td><td className="fl-num">{t.passes}</td>
            <td className="text-left whitespace-nowrap"><span className="mr-2 rounded-sm inline-block h-2 bg-[#f2a900] opacity-85 align-middle max-w-[calc(100%_-_48px)]" style={{ width: `${100 * t.passes / most}%` }}/>
              <small className="text-muted">{Math.round(100 * t.passes / Math.max(1, placed))} %</small></td>
          </tr>)}</tbody>
        </table>
        {turns.length > 8 && <p className={ppSub}>{turns.length - 8} more turns with {turns.slice(8).reduce((a, t) => a + t.passes, 0)} passes</p>}
      </div>
    </div>
    <Method m={passPlaces} c={{ drs: zones === 'drs' }}/>
  </>, many ? <Segments label="Races" options={scopes} value={scope} change={setScope}/> : undefined)
}
