import { useState, type ReactNode } from 'react'
import { getJson } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty } from '../ui/States'
import { Method } from '../ui/Method'
import { Segments } from '../championship/Segments'
import { CircuitMapView } from '../history/CircuitMapView'
import type { CircuitMap } from '../api/types/circuit-map'
import type { EventRaceEvents, PassPlaceTurn } from '../api/types/event-race-events'

/** Where the passes were made: a bubble on each numbered turn, at this race or at every race on the layout up to it. */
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
    <div className="pp-body">
      <div className="pp-map">
        {map.status === 'loading' ? <div className="pp-map-ph"/> : map.status === 'error' ? <Empty>No map of this layout.</Empty>
          : <CircuitMapView map={map.data} zones={zones} marks={marks} className="circuit pp-circuit"/>}
      </div>
      <div className="pp-list">
        <p className="pp-sub">{placed} of {passes} passes placed · {what}</p>
        <table className="rows-pill pp-table">
          <thead><tr><th>Turn</th><th>Passes</th><th className="pp-bar-h">Share</th></tr></thead>
          <tbody>{turns.slice(0, 8).map(t => <tr key={t.turn}>
            <td><b>T{t.turn}</b></td><td className="fl-num">{t.passes}</td>
            <td className="pp-bar-cell"><span className="pp-bar" style={{ width: `${100 * t.passes / most}%` }}/>
              <small>{Math.round(100 * t.passes / Math.max(1, placed))} %</small></td>
          </tr>)}</tbody>
        </table>
        {turns.length > 8 && <p className="pp-sub">{turns.length - 8} more turns with {turns.slice(8).reduce((a, t) => a + t.passes, 0)} passes</p>}
      </div>
    </div>
    <Method>Each pass counted above is placed from the cars' positions: the moment the passer's distance into the race went past the
      other car's for good, put at the numbered turn it led into (or the turn just behind, when it came on the exit). Bubble area follows the
      number of passes; the pale bands are the {zones === 'drs' ? 'DRS' : 'straight mode'} zones. Passes the positions do not show (an
      order change with no crossing on track, such as at a restart) are left unplaced.</Method>
  </>, many ? <Segments label="Races" options={scopes} value={scope} change={setScope}/> : undefined)
}
