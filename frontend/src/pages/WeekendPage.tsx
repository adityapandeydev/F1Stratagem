import { SessionCard } from '../components/SessionCard'
import { TrackCard } from '../components/TrackCard'

/** Weekend: still the approved mock-up with illustrative data; wired last (live feed, forecasts, weather, map). */
export function WeekendPage() {
  return (
    <main id="weekend" className="weekend-grid">
      <SessionCard />
      <TrackCard />
    </main>
  )
}
