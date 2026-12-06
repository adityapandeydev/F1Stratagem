import { SessionCard } from '../components/SessionCard'
import { TrackCard } from '../components/TrackCard'
import { useLive } from '../weekend/live'

/** Weekend: the session and track cards from the live timing feed (tentative until forecasts and the predictor are wired). */
export function WeekendPage() {
  const { snap, trails, lag } = useLive()
  return (
    <main id="weekend" className="weekend-grid">
      <SessionCard snap={snap} />
      <TrackCard snap={snap} trails={trails} lag={lag} />
    </main>
  )
}
