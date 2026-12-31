import { useMemo } from 'react'
import { api } from '../../api/client'
import { useApi } from '../../api/useApi'
import { Card } from '../../ui/Card'
import { Frames } from '../../ui/Frames'
import { Empty } from '../../ui/States'
import { eventKey } from '../../seasons/shared'
import { shorts } from '../strike/figures'
import { CloseCard } from './Close'
import { RiverCard } from './River'

/** One race: the chances lap by lap with the turn, and how close each driver came. */
export function RaceTurning({ year, round }: { year: number; round: number }) {
  const state = useApi(signal => api.turningPoint(eventKey(year, round), signal), [year, round])
  const names = useMemo(() => state.status === 'ok' ? shorts(state.data.drivers.map(d => d.driver)) : new Map<string, string>(), [state])
  if (state.status === 'loading') return <Frames of="turning-race"/>
  const why = state.status === 'error' ? state.error.status === 404 ? 'The chances of this race are not worked out yet.' : 'The chances could not be loaded.' : state.data.reason
  if (state.status === 'error' || why) return <Card className="champ-full" eyebrow="Turning point" title="No chances for this race"><Empty>{why}</Empty></Card>
  return <><RiverCard key={state.data.event.event_key} d={state.data} names={names}/><CloseCard key={'c' + state.data.event.event_key} d={state.data} names={names}/></>
}
