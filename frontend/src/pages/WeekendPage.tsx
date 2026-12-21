import { useTitle } from '../ui/title'
import { TrackCard } from '../components/TrackCard'
import { useLive } from '../weekend/live'
import { useNextWeekend } from '../weekend/calendar'
import { SEASON_OPENING } from '../weekend/seasonOpening'
import { useRain } from '../weekend/rain'
import { BetweenCards, BigCountdown, ScheduleCards, TimingCard, WeekendHead, WeekendTiles, weekendState } from '../weekend/WeekendTop'
import '../weekend/weekend.css'

/** Weekend: the event as the page head, the clock and weather, the live track and the top ten, from the live timing feed;
 *  the next weekend from the official calendar when no session is on the feed. The forecast cards follow once the
 *  predictor's forecasts reach the site. */
export function WeekendPage() {
  const { snap, trails, lag, lost } = useLive()
  const upcoming = useNextWeekend()
  const state = weekendState(snap, upcoming, lost)
  const rain = useRain(upcoming)
  useTitle(state.kind === 'calendar' && state.upcoming.weekend.name, 'Weekend')
  return (
    <main id="weekend" className="weekend gap-[clamp(16px,1.5vw,22px)] grid" aria-labelledby="weekend-title">
      <WeekendHead state={state}/>
      {state.kind === 'opening' ? <><BigCountdown to={Date.parse(SEASON_OPENING.start_utc)}/><BetweenCards loading={false} opening/></>
        : state.kind === 'calendar' ? <><WeekendTiles state={state} rain={rain}/>{state.upcoming.weekend.sessions.length ? <ScheduleCards upcoming={state.upcoming}/> : <BetweenCards loading={false} opening/>}</>
        : state.kind === 'between' ? <BetweenCards loading={state.loading}/> : <>
        <WeekendTiles state={state} rain={rain}/>
        <div className="gap-[clamp(16px,1.5vw,22px)] grid grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] [&&]:upto-960:grid-cols-[1fr]">
          <TrackCard snap={snap} trails={trails} lag={lag} lost={state.lost}/>
          <TimingCard state={state}/>
        </div>
      </>}
    </main>
  )
}
