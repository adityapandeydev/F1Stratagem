import { useMemo, useState, type ReactNode } from 'react'
import { getJson } from '../api/client'
import type { WeekendStakes } from '../api/types/weekend-stakes'
import { useApi } from '../api/useApi'
import { Hold } from '../motion/Hold'
import { useTitle } from '../ui/title'
import { sessionOver, useNextWeekend } from '../weekend/calendar'
import { comingWeekend, Hero, type Clock } from '../weekend/Hero'
import { isCurrent, isLive, useLive, useNow, useWeekendSoFar } from '../weekend/live'
import { PoleForecast, RaceForecast, useForecast, useTitleChances } from '../weekend/Forecasts'
import { TitleForecast } from '../weekend/TitleForecast'
import { raceDay, RaceHead, Sessions, Stakes, TrackFacts } from '../weekend/RaceWeek'
import { useRains } from '../weekend/rain'
import { Five } from '../weekend/five/Five'
import { Reach } from '../weekend/Reach'
import { shadesOf } from '../weekend/shades'
import { Stage } from '../weekend/Stage'

/** The first forecast is made three days before the first session: from then on the forecasts are fetched, and shown below the countdown. */
const AHEAD = 72 * 3_600_000

/** Weekend. Between two race weekends: the next Grand Prix, its countdown and circuit, its sessions with their chance of rain once
 *  their times are out, what the last race showed, and the records that can fall. From the end of the countdown until the race is over: the live stage, every session, the forecasts and what is
 *  at stake. */
export function WeekendPage() {
  const { snap, trails, lag, lost } = useLive(), now = useNow(1000)
  const next = useNextWeekend(), rains = useRains(next), soFar = useWeekendSoFar(snap)
  const [clock, setClock] = useState<Clock>('Your time')
  const current = !!snap && isCurrent(snap), sessions = next?.weekend.sessions ?? []
  const first = sessions.length ? Date.parse(sessions[0].start_utc) : Infinity, started = now >= first, near = now >= first - AHEAD
  // a session of something else on the feed (a test) is shown without the calendar's weekend
  const own = next && (!current || !snap.event || snap.event.season === next.season && snap.event.round === next.weekend.round) ? next : null
  const season = own?.season, round = own?.weekend.round
  // the sprint's official result comes some hours after it: asked for every quarter of an hour until the race
  const sprint = sessions.find(s => s.name === 'Sprint'), sprintRun = !!sprint && sessionOver(sprint, now)
  const turn = sprintRun && !sessions.some(s => s.name === 'Race' && Date.parse(s.start_utc) <= now) ? Math.floor(now / 900_000) : 0
  const stakes = useApi(async signal => near && season && round ? await getJson<WeekendStakes>(`/api/v1/seasons/${season}/rounds/${round}/stakes`, signal) : null, [near, season, round, turn])
  const shades = useMemo(() => shadesOf(stakes.status === 'ok' ? stakes.data : null, snap), [stakes, snap])
  const forecast = useForecast(near ? season : undefined, round), titles = useTitleChances(near ? season : undefined)
  useTitle(next?.weekend.name, 'Weekend')
  const w = own?.weekend, begun = (name: string) => { const s = sessions.find(s => s.name === name); return !!s && Date.parse(s.start_utc) <= now }
  /** The forecasts, the circuit's facts and what is at stake; `places`: where the drivers run now. */
  const outlook = (places: Map<string, number>, first?: string) => own && w && <>
    <RaceForecast day={raceDay(own)} forecast={forecast} shades={shades} season={own.season} now={places} started={begun('Race')}/>
    <div className="gap-[inherit] grid grid-cols-2 upto-960:grid-cols-[minmax(0,1fr)]"><PoleForecast forecast={forecast} shades={shades} season={own.season} frozen={begun('Qualifying')} first={first}/><TrackFacts circuit={w.circuit.id} place={w.circuit.locality} day={raceDay(own)}/>
      {w.round && <Stakes got={stakes.status === 'ok' ? stakes.data ? { status: 'ok', data: stakes.data } : { status: 'loading' } : stakes} shades={shades} season={own.season} day={raceDay(own)} forecast={forecast} sprintRun={sprintRun}/>}<TitleForecast chances={titles} shades={shades} season={own.season} round={w.round} day={raceDay(own)}/></div>
  </>
  const page = (id: string, cards: ReactNode) => <main id="weekend" className="weekend" aria-labelledby="weekend-title"><Hold id={id}>{cards}</Hold></main>
  // the feed turns to the first session before it starts: the countdown runs to its end all the same
  if (started || current && !(own && now < first)) {
    const coming = w?.sessions.find(s => Date.parse(s.start_utc) > now), at = coming ? { name: coming.name, at: Date.parse(coming.start_utc) } : null
    // its time has come and the feed has nothing of it yet: a late start
    const late = current ? undefined : w?.sessions.find(s => Date.parse(s.start_utc) <= now && !sessionOver(s, now) && !soFar?.sessions.some(x => x.name === s.name))?.name
    const session = current ? w?.sessions.find(s => s.name === snap.session.name) : w?.sessions.find(s => !sessionOver(s, now))
    // between two sessions the feed still holds the last one
    const shown = snap && (current || !!w && snap.event?.season === own!.season && snap.event.round === w.round) ? snap : null
    // places while qualifying or the race runs; the feed gives the first ten
    const places = new Map(shown && isLive(shown) && ['Qualifying', 'Race'].includes(shown.session.name) ? shown.drivers.filter(d => d.position >= 1 && d.position <= 10).map(d => [d.code, d.position]) : [])
    return page('weekend', <div className="gap-[clamp(16px,1.5vw,22px)] grid grid-cols-[minmax(0,1fr)]">
      <RaceHead snap={shown} next={own} lost={lost} coming={at} late={late}/>
      <Stage snap={shown} trails={trails} lag={lag} lost={lost} season={own?.season ?? snap?.event?.season} round={w?.round ?? snap?.event?.round} rain={session && rains.get(session.start_utc)} next={at} late={late} shades={shades}/>
      {own && w && <>
        <div className="mt-3"><Sessions next={own} snap={shown} soFar={soFar?.sessions.some(s => Math.abs(Date.parse(s.start + 'Z') - Date.parse(sessions[0].start_utc)) < 6 * 86_400_000) ? soFar : null} rains={rains} shades={shades} now={now} clock={clock} setClock={setClock} late={late}/></div>
        {outlook(places, shown?.session.name === 'Qualifying' ? [...places].find(([, p]) => p === 1)?.[0] : undefined)}
      </>}
    </div>)
  }
  const coming = next ? comingWeekend(next) : null
  const made = near && !!forecast?.race.some(m => m.state === 'made')
  return page('before', coming ? <><Hero coming={coming} next={next ?? undefined} rains={rains} clock={clock} setClock={setClock}/>
    <div className="mt-[clamp(22px,1.7vw,32px)]"><Five/></div>
    {next?.weekend.round && <div className="mt-[clamp(22px,1.7vw,32px)]"><Reach next={next}/></div>}
    {made && <div className="mt-[clamp(28px,3.4vw,52px)] gap-[clamp(16px,1.5vw,22px)] grid grid-cols-[minmax(0,1fr)]">{outlook(new Map())}</div>}</>
    : <header className="min-h-[calc(100svh-120px)]"><p className="eyebrow">Weekend</p><h1 className="mt-3 bg-none text-ink w-auto" id="weekend-title">Between weekends</h1>
        <p className="mt-3 text-muted text-[15px] max-w-[70ch]">{next === undefined ? 'Loading the calendar…' : 'No session is scheduled. The next season’s calendar is not published yet; once it is, this page counts down to its first session.'}</p></header>)
}
