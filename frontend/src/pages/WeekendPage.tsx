import { TrackCard } from '../components/TrackCard'
import { useLive } from '../weekend/live'
import { useNextWeekend, weekendStart } from '../weekend/calendar'
import { SEASON_OPENING } from '../weekend/seasonOpening'
import { BetweenCards, BigCountdown, ScheduleCards, TimingCard, WeekendHead, WeekendTiles, weekendState } from '../weekend/WeekendTop'
import '../weekend/weekend.css'

/** Weekend: the event as the page head, the clock and weather, the live track and the top ten, from the live timing feed;
 *  the next weekend from the official calendar when no session is on the feed. The forecast cards follow once the
 *  predictor's forecasts reach the site. */
export function WeekendPage() {
  const { snap, trails, lag } = useLive()
  const upcoming = useNextWeekend()
  const state = weekendState(snap, upcoming)
  return (
    <main id="weekend" className="weekend" aria-labelledby="weekend-title">
      <WeekendHead state={state}/>
      {state.kind === 'opening' ? <><BigCountdown to={Date.parse(SEASON_OPENING.start_utc)}/><BetweenCards loading={false} opening/></>
        : state.kind === 'calendar' ? <><BigCountdown to={weekendStart(state.upcoming.weekend)}/>{state.upcoming.weekend.sessions.length ? <ScheduleCards upcoming={state.upcoming}/> : <BetweenCards loading={false} opening/>}</>
        : state.kind === 'between' ? <BetweenCards loading={state.loading}/> : <>
        <WeekendTiles state={state}/>
        <div className="weekend-grid">
          <TrackCard snap={snap} trails={trails} lag={lag}/>
          <TimingCard state={state}/>
        </div>
      </>}
    </main>
  )
}
