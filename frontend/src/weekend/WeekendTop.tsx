import type { ReactNode } from 'react'
import { currentMode, teamColourByName } from '../theme/teamColours'
import { dayTime, fromCircuitLocal, timeRange } from '../ui/time'
import { isCurrent, isLive, isRace, secondsLeft, useNow, type LiveSnapshot, type NextSession } from './live'
import { useRoundCount, weekendStart, type NextWeekend } from './calendar'
import { SEASON_OPENING } from './seasonOpening'

const pad = (n: number) => String(Math.floor(n)).padStart(2, '0')
/** "Isack HADJAR" (the feed's style) -> "Isack Hadjar". */
const nice = (name?: string | null) => (name ?? '').split(' ').map(w => w.length > 1 && w === w.toUpperCase() ? w[0] + w.slice(1).toLowerCase() : w).join(' ')
const one = (v: number | null, unit: string, digits = 0) => v === null ? '–' : v.toFixed(digits) + unit

/** What the page shows: a session on the timing feed (running, about to start or just finished), the next weekend from the
 *  official calendar, or nothing scheduled. */
export type WeekendState =
  | { kind: 'feed'; snap: LiveSnapshot; current: boolean; live: boolean; next: NextSession | null }
  | { kind: 'calendar'; upcoming: NextWeekend }
  | { kind: 'opening' }
  | { kind: 'between'; loading: boolean }

export function weekendState(snap: LiveSnapshot | null, upcoming: NextWeekend | null | undefined): WeekendState {
  if (snap && (isCurrent(snap) || snap.next_session)) return { kind: 'feed', snap, current: isCurrent(snap), live: isLive(snap), next: snap.next_session }
  if (upcoming) return { kind: 'calendar', upcoming }
  if (upcoming === null && Date.parse(SEASON_OPENING.start_utc) > Date.now()) return { kind: 'opening' }
  return { kind: 'between', loading: upcoming === undefined }
}

/** The page head every page has: the event as the title, circuit and round above it, the session and its time below,
 *  the live (or next) chip on the right. */
export function WeekendHead({ state }: { state: WeekendState }) {
  const season = state.kind === 'feed' ? (state.current ? state.snap.event : state.next?.event)?.season
    : state.kind === 'calendar' ? state.upcoming.season : undefined
  const roundCount = useRoundCount(season)
  if (state.kind === 'between') return <Head eyebrow={`Weekend · ${new Date().getFullYear()} season`} title="Between weekends"
    sub={state.loading ? 'Loading the calendar…' : 'No session is scheduled. The next season’s calendar is not published yet; once it is, this page counts down to the first session and then shows the clock, weather, timing and the cars on track live.'}
    chips={<span className="chip">No session scheduled</span>}/>
  if (state.kind === 'opening') return <Head eyebrow={`Round 1 · ${SEASON_OPENING.circuit} · ${SEASON_OPENING.place} · ${SEASON_OPENING.season}`}
    title={SEASON_OPENING.name} sub={SEASON_OPENING.days}/>
  if (state.kind === 'calendar') {
    const { weekend: w, season } = state.upcoming
    return <Head eyebrow={[w.round && `Round ${w.round}`, w.circuit.name, [w.circuit.locality, w.circuit.country].filter(Boolean).join(', '), season].filter(Boolean).join(' · ')}
      title={w.name} sub={weekendDays(weekendStart(w), Date.parse(w.date + 'T12:00:00Z'))}/>
  }
  const { snap, current, live, next } = state
  const s = snap.session
  const ev = (current ? snap.event : next?.event) ?? null
  const rounds = roundCount ?? ev?.rounds
  const meeting = current ? s.meeting : next?.meeting ?? s.meeting
  const laps = ev?.laps ?? (current ? snap.lap.total : null)
  const facts = [laps && `${laps} laps`, ev?.length_km && `${ev.length_km.toFixed(3)} km`, ev?.turns && `${ev.turns} turns`].filter(Boolean).join(' · ')
  const start = current ? (s.start ? fromCircuitLocal(s.start, s.gmt_offset) : null) : next ? Date.parse(next.start_utc) : null
  const end = current && s.end ? fromCircuitLocal(s.end, s.gmt_offset) : null
  const when = start ? (end ? timeRange(start, end) : dayTime(start)) : ''
  const name = current ? s.name : next?.name ?? ''
  return <Head eyebrow={['Weekend', ev && `Round ${ev.round}${rounds ? ` of ${rounds}${ev.round === rounds ? ' · Finale' : ''}` : ''}`, ev?.circuit,
    ev && [ev.city, ev.country].filter(Boolean).join(', ')].filter(Boolean).join(' · ')}
    title={meeting || '–'} sub={[name, when, facts].filter(Boolean).join(' · ')}
    chips={<span className={live ? 'chip live' : 'chip'}>{live && <i className="dot"/>}{live ? `Live · ${s.name}` : current ? s.name : `Next · ${name}`}</span>}/>
}

/** "12–14 March" (or "30 May – 1 June" across a month end). */
function weekendDays(from: number, to: number) {
  const a = new Date(from), b = new Date(to)
  const month = (d: Date) => d.toLocaleDateString(undefined, { month: 'long', timeZone: 'UTC' })
  return month(a) === month(b) ? `${a.getUTCDate()}–${b.getUTCDate()} ${month(b)}` : `${a.getUTCDate()} ${month(a)} – ${b.getUTCDate()} ${month(b)}`
}

function Head({ eyebrow, title, sub, chips }: { eyebrow: string; title: string; sub: string; chips?: ReactNode }) {
  return <header className="wk-head">
    <div><p className="eyebrow">{eyebrow}</p><h1 id="weekend-title">{title}</h1><p className="wk-sub">{sub}</p></div>
    {chips && <div className="wk-chips">{chips}</div>}
  </header>
}

/** The session clock (or the countdown to the next session) and the weather readings, as one row of tiles. */
export function WeekendTiles({ state }: { state: WeekendState }) {
  const now = useNow()
  if (state.kind === 'between') return null
  const reading = state.kind === 'feed' && state.current
  const w = reading ? state.snap.weather : null
  const tiles: [string, string, string][] = [
    ['Track', one(w?.track ?? null, '°'), 'track temperature'], ['Air', one(w?.air ?? null, '°'), 'air temperature'],
    ['Humidity', one(w?.humidity ?? null, ' %'), 'relative'], ['Wind', one(w?.wind_speed ?? null, ' m/s', 1), 'speed'],
    ['Pressure', one(w?.pressure ?? null, ' hPa'), 'air pressure'], ['Rain', w ? (w.rain ? 'Raining' : 'Dry') : '–', 'on track now'],
  ]
  return <div className="wk-tiles">
    <ClockTile state={state} now={now}/>
    {tiles.map(([label, value, what]) => <div key={label} className="wk-tile"><small>{label}</small><b>{value}</b>
      <span>{reading ? what : 'during a session'}</span></div>)}
  </div>
}

function ClockTile({ state, now }: { state: WeekendState; now: number }) {
  if (state.kind === 'feed' && state.live) {
    const { snap } = state, s = snap.session
    if (isRace(snap) && snap.lap.total) {
      const lap = snap.lap.current ?? 0
      return <div className="wk-tile wk-clock"><small>Lap</small><b aria-label={`Lap ${lap} of ${snap.lap.total}`}>{lap}<em>/</em>{snap.lap.total}</b>
        <div className="progress" aria-hidden="true"><i style={{ width: `${Math.min(100, lap / snap.lap.total * 100)}%` }}/></div>
        <span>{snap.lap.total - lap} laps to go</span></div>
    }
    const left = secondsLeft(snap.clock, now)
    const total = s.start && s.end ? (Date.parse(s.end) - Date.parse(s.start)) / 1000 : null
    const elapsed = total !== null && left !== null ? Math.max(0, total - left) : null
    const mins = left === null ? null : left >= 3600 ? `${Math.floor(left / 3600)}:${pad((left % 3600) / 60)}` : pad(left / 60)
    return <div className="wk-tile wk-clock"><small>{s.name} · time left</small>
      <b aria-label={left === null ? 'No session clock' : `${Math.floor(left / 60)} minutes, ${Math.floor(left % 60)} seconds`}>{left === null ? '--' : <>{mins}<em>:</em>{pad(left % 60)}</>}</b>
      <div className="progress" aria-hidden="true"><i style={{ width: total && elapsed !== null ? `${elapsed / total * 100}%` : '0%' }}/></div>
      <span>{elapsed !== null ? `${pad(elapsed / 60)}:${pad(elapsed % 60)} elapsed` : ''}</span></div>
  }
  // between sessions: the countdown to the next one (from the feed, else the calendar's first session of the weekend)
  const next = state.kind === 'feed' ? state.next ? { name: state.next.name, at: Date.parse(state.next.start_utc) } : null
    : state.kind === 'calendar' ? { name: state.upcoming.weekend.sessions[0]?.name ?? 'The weekend', at: weekendStart(state.upcoming.weekend) } : null
  const left = next ? Math.max(0, (next.at - now) / 1000) : null
  return <div className="wk-tile wk-clock"><small>{next ? `${next.name} starts in` : 'Session finished'}</small>
    <b>{left === null ? '–' : <Countdown left={left}/>}</b>
    <div className="progress" aria-hidden="true"><i style={{ width: '0%' }}/></div>
    <span>{next ? dayTime(next.at) : 'the next session is not on the feed yet'}</span></div>
}

/** "91d 14h 03m 22s" (days left out on the last day). */
function Countdown({ left }: { left: number }) {
  const days = Math.floor(left / 86400)
  return <>{days > 0 && <>{days}<em>d </em></>}{pad((left % 86400) / 3600)}<em>h </em>{pad((left % 3600) / 60)}<em>m </em>{pad(left % 60)}<em>s</em></>
}

/** Before a race weekend: only the countdown, to its first session (or, before the schedule is out, to 00:00 UTC of its
 *  first day). */
export function BigCountdown({ to }: { to: number }) {
  const now = useNow()
  return <section className="card wk-opening" aria-label="Countdown"><p className="wk-opening-timer"><Countdown left={Math.max(0, (to - now) / 1000)}/></p></section>
}

/** Timing on the page: the fastest lap so far and the top ten (the site shows the top ten only). */
export function TimingCard({ state }: { state: WeekendState }) {
  const snap = state.kind === 'feed' ? state.snap : null
  const live = state.kind === 'feed' && state.live
  const top10 = (snap?.drivers ?? []).filter(d => d.position >= 1 && d.position <= 10).sort((a, b) => a.position - b.position)
  const season = snap?.event?.season ?? new Date().getFullYear()
  const fastest = snap?.fastest?.lap ?? null
  const fastestName = fastest ? nice(snap!.drivers.find(d => d.code === fastest.driver)?.name) : null
  const shown = !!snap && top10.length > 0
  const current = state.kind === 'feed' && state.current
  return <section className="card wk-timing" aria-labelledby="timing-title">
    <header className="card-head"><div><p className="eyebrow">{snap && shown ? `${snap.session.name} · ${live ? 'live' : current ? 'latest' : 'final'}` : 'Timing'}</p>
      <h2 id="timing-title">Timing</h2></div><span className="chip">Top 10</span></header>
    {!shown ? <p className="wk-empty">The top ten and the fastest lap appear here when a session starts.</p> : <>
      <div className="wk-fastest"><div><small>Fastest so far</small><strong>{fastest ? fastestName || fastest.driver : '–'}</strong></div>
        <b>{fastest?.time ?? '–'}</b></div>
      <table className="rows-pill wk-table"><thead><tr><th>P</th><th>Driver</th><th>Best lap</th><th>Gap</th></tr></thead>
        <tbody>{top10.map(d => <tr key={d.number}>
          <td className="wk-pos">{d.position}</td>
          <th scope="row"><span className="wk-driver"><i style={{ background: teamColourByName(d.team ?? '', season, currentMode()) }}/>{d.code}<small>{nice(d.name)}</small></span></th>
          <td className={d.best && d.best === fastest?.time ? 'wk-best' : undefined}>{d.best ?? '–'}</td>
          <td className="wk-gap">{d.position === 1 ? 'Leader' : d.gap ?? '–'}</td></tr>)}</tbody>
      </table></>}
  </section>
}

/** Between weekends: one empty-state card in the redesigned style, with why. */
export function BetweenCards({ loading, opening }: { loading: boolean; opening?: boolean }) {
  return <div className="weekend-grid">
    <section className="card"><header className="card-head"><div><p className="eyebrow">Live track</p><h2>No session running</h2></div></header>
      <p className="wk-empty wk-hatch">The circuit and the cars appear when a session's data arrives.</p></section>
    <section className="card"><header className="card-head"><div><p className="eyebrow">Next weekend</p><h2>{loading ? 'Loading the calendar…' : opening ? 'Session times not published' : 'Calendar not published'}</h2></div></header>
      <p className="wk-empty wk-hatch">{opening ? 'The weekend’s sessions and the countdown to the first one appear once the schedule is out.'
        : 'The countdown starts when the next season’s calendar is out.'}</p></section>
  </div>
}

/** Before a weekend whose session times are out: the live track placeholder and the weekend's sessions in the viewer's time. */
export function ScheduleCards({ upcoming }: { upcoming: NextWeekend }) {
  return <div className="weekend-grid">
    <section className="card"><header className="card-head"><div><p className="eyebrow">Live track</p><h2>No session running</h2></div></header>
      <p className="wk-empty wk-hatch">The circuit and the cars appear when a session's data arrives.</p></section>
    <section className="card"><header className="card-head"><div><p className="eyebrow">Sessions</p><h2>This weekend</h2></div></header>
      <table className="rows-pill wk-table"><tbody>{upcoming.weekend.sessions.map(s => <tr key={s.name + s.start_utc}>
        <th scope="row">{s.name}</th><td>{dayTime(s.start_utc)}</td></tr>)}</tbody></table></section>
  </div>
}
