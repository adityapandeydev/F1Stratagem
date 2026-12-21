import type { ReactNode } from 'react'
import { currentMode, teamColourByName } from '../theme/teamColours'
import { clockTime, dayTime, fromCircuitLocal, timeRange } from '../ui/time'
import { isCurrent, isLive, isRace, secondsLeft, useNow, type LiveSnapshot, type NextSession } from './live'
import { useRoundCount, weekendStart, type NextWeekend } from './calendar'
import { SEASON_OPENING } from './seasonOpening'
import { rainBox, type RainChance } from './rain'

const wkTileSmall = 'truncate block text-[10.5px] tracking-[.14em] uppercase text-quiet font-bold'
const wkTileB = 'mt-1.5 block text-[clamp(22px,1.9vw,30px)] font-light tracking-[-.03em] whitespace-nowrap tabular-nums'
const wkTileSpan = 'mt-0.75 truncate block text-[11.5px] text-quiet'
const wkTile = 'px-4 py-3.5 rounded-[18px] border border-line min-w-0 bg-surface-2 upto-1250:col-span-2'
const wkTableTh = 'px-2.5 pt-0 pb-0.5 text-[10.5px] tracking-[.12em] uppercase font-bold'
const thStyle = 'px-2.5 py-0 h-9 text-[13.5px]'
const weekendGrid = 'gap-[clamp(16px,1.5vw,22px)] grid grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] [&&]:upto-960:grid-cols-[1fr]'
const wkHatch = 'px-6 py-12 rounded-2xl border border-line text-center text-muted text-[14px] grid items-center justify-items-center min-h-75 bg-transparent bg-[repeating-linear-gradient(135deg,color-mix(in_srgb,var(--text)_4%,transparent)_0_3px,transparent_3px_9px)]'

const pad = (n: number) => String(Math.floor(n)).padStart(2, '0')
/** "Isack HADJAR" (the feed's style) -> "Isack Hadjar". */
const nice = (name?: string | null) => (name ?? '').split(' ').map(w => w.length > 1 && w === w.toUpperCase() ? w[0] + w.slice(1).toLowerCase() : w).join(' ')
const one = (v: number | null, unit: string, digits = 0) => v === null ? '–' : v.toFixed(digits) + unit

/** What the page shows: a session on the timing feed (running, about to start or just finished; `lost`: the feed's last message, once
 *  it went silent during a session), the next weekend from the
 *  official calendar, or nothing scheduled. */
export type WeekendState =
  | { kind: 'feed'; snap: LiveSnapshot; current: boolean; live: boolean; next: NextSession | null; lost: number | null }
  | { kind: 'calendar'; upcoming: NextWeekend }
  | { kind: 'opening' }
  | { kind: 'between'; loading: boolean }

/** "No signal since 18:42 IST" */
export const noSignal = (lost: number) => `No signal since ${clockTime(lost)}`

export function weekendState(snap: LiveSnapshot | null, upcoming: NextWeekend | null | undefined, lost: number | null): WeekendState {
  if (snap && (isCurrent(snap) || snap.next_session)) return { kind: 'feed', snap, current: isCurrent(snap), live: isLive(snap), next: snap.next_session, lost: isCurrent(snap) ? lost : null }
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
  const { snap, current, live, next, lost } = state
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
    chips={lost != null ? <span className="chip" role="status">{noSignal(lost)}</span> : <span className={live ? 'chip live' : 'chip'}>{live && <i className="dot"/>}{live ? `Live · ${s.name}` : current ? s.name : `Next · ${name}`}</span>}/>
}

/** "12–14 March" (or "30 May – 1 June" across a month end). */
function weekendDays(from: number, to: number) {
  const a = new Date(from), b = new Date(to)
  const month = (d: Date) => d.toLocaleDateString(undefined, { month: 'long', timeZone: 'UTC' })
  return month(a) === month(b) ? `${a.getUTCDate()}–${b.getUTCDate()} ${month(b)}` : `${a.getUTCDate()} ${month(a)} – ${b.getUTCDate()} ${month(b)}`
}

function Head({ eyebrow, title, sub, chips }: { eyebrow: string; title: string; sub: string; chips?: ReactNode }) {
  return <header className="gap-6 flex justify-between items-end upto-960:flex-col [&&]:upto-960:items-start">
    <div><p className="eyebrow">{eyebrow}</p><h1 className="mt-3 bg-transparent bg-none text-ink text-[clamp(40px,4.25vw,68px)] w-auto" id="weekend-title">{title}</h1><p className="mt-3 text-muted text-[14px] leading-[1.5] max-w-[90ch]">{sub}</p></div>
    {chips && <div className="wk-chips gap-2 flex flex-wrap justify-end [&&]:upto-960:justify-start">{chips}</div>}
  </header>
}

/** The session clock (or the countdown to the next session) and the weather readings, as one row of tiles. */
export function WeekendTiles({ state, rain }: { state: WeekendState; rain: RainChance | null }) {
  const now = useNow()
  if (state.kind === 'between') return null
  const reading = state.kind === 'feed' && state.current
  const w = reading ? state.snap.weather : null
  const wet = rainBox(rain, w ? w.rain : null)
  const tiles: [string, string, string][] = [
    ['Track', one(w?.track ?? null, '°'), 'track temperature'], ['Air', one(w?.air ?? null, '°'), 'air temperature'],
    ['Humidity', one(w?.humidity ?? null, ' %'), 'relative'], ['Wind', one(w?.wind_speed ?? null, ' m/s', 1), 'speed'],
    ['Pressure', one(w?.pressure ?? null, ' hPa'), 'air pressure'], ['Rain', wet.value, wet.what],
  ]
  return <div className="gap-3 grid grid-cols-[minmax(0,1.6fr)_repeat(6,minmax(0,1fr))] [&&]:upto-1250:grid-cols-4 [&&&]:upto-620:grid-cols-2">
    <ClockTile state={state} now={now}/>
    {tiles.map(([label, value, what]) => <div key={label} className="wk-tile px-4 py-3.5 rounded-[18px] border border-line min-w-0 bg-surface-2"><small className={wkTileSmall}>{label}</small><b className={wkTileB}>{value}</b>
      <span className={wkTileSpan}>{reading || label === 'Rain' ? what : 'during a session'}</span></div>)}
  </div>
}

function ClockTile({ state, now }: { state: WeekendState; now: number }) {
  if (state.kind === 'feed' && state.live) {
    // without a signal the clock stands where the feed left it
    const { snap } = state, s = snap.session, at = state.lost ?? now
    if (isRace(snap) && snap.lap.total) {
      const lap = snap.lap.current ?? 0
      return <div className={`wk-tile ${wkTile}`}><small className={wkTileSmall}>Lap</small><b className={wkTileB} aria-label={`Lap ${lap} of ${snap.lap.total}`}>{lap}<em>/</em>{snap.lap.total}</b>
        <div className="progress mt-2.5 h-1.5" aria-hidden="true"><i style={{ width: `${Math.min(100, lap / snap.lap.total * 100)}%` }}/></div>
        <span className={wkTileSpan}>{snap.lap.total - lap} laps to go</span></div>
    }
    const left = secondsLeft(snap.clock, at)
    const total = s.start && s.end ? (Date.parse(s.end) - Date.parse(s.start)) / 1000 : null
    const elapsed = total !== null && left !== null ? Math.max(0, total - left) : null
    const mins = left === null ? null : left >= 3600 ? `${Math.floor(left / 3600)}:${pad((left % 3600) / 60)}` : pad(left / 60)
    return <div className={`wk-tile ${wkTile}`}><small className={wkTileSmall}>{s.name} · time left</small>
      <b className={wkTileB} aria-label={left === null ? 'No session clock' : `${Math.floor(left / 60)} minutes, ${Math.floor(left % 60)} seconds`}>{left === null ? '--' : <>{mins}<em>:</em>{pad(left % 60)}</>}</b>
      <div className="progress mt-2.5 h-1.5" aria-hidden="true"><i style={{ width: total && elapsed !== null ? `${elapsed / total * 100}%` : '0%' }}/></div>
      <span className={wkTileSpan}>{elapsed !== null ? `${pad(elapsed / 60)}:${pad(elapsed % 60)} elapsed` : ''}</span></div>
  }
  // between sessions: the countdown to the next one (from the feed, else the calendar's first session of the weekend)
  const next = state.kind === 'feed' ? state.next ? { name: state.next.name, at: Date.parse(state.next.start_utc) } : null
    : state.kind === 'calendar' ? { name: state.upcoming.weekend.sessions[0]?.name ?? 'The weekend', at: weekendStart(state.upcoming.weekend) } : null
  const left = next ? Math.max(0, (next.at - now) / 1000) : null
  return <div className={`wk-tile ${wkTile}`}><small className={wkTileSmall}>{next ? `${next.name} starts in` : 'Session finished'}</small>
    <b className={wkTileB}>{left === null ? '–' : <Countdown left={left}/>}</b>
    <div className="progress mt-2.5 h-1.5" aria-hidden="true"><i style={{ width: '0%' }}/></div>
    <span className={wkTileSpan}>{next ? dayTime(next.at) : 'the next session is not on the feed yet'}</span></div>
}

/** "91d 14h 03m 22s" (days left out on the last day). */
function Countdown({ left }: { left: number }) {
  const days = Math.floor(left / 86400)
  return <>{days > 0 && <>{days}<em>d </em></>}{pad((left % 86400) / 3600)}<em>h </em>{pad((left % 3600) / 60)}<em>m </em>{pad(left % 60)}<em>s</em></>
}

/** Before the next season's schedule is out: only the countdown, to 00:00 UTC of its first weekend's first day. */
export function BigCountdown({ to }: { to: number }) {
  const now = useNow()
  return <section className="card text-left" aria-label="Countdown"><p className="wk-opening-timer mt-2.5 mb-1.5 text-[clamp(48px,6.5vw,104px)] font-[250] tracking-[-.045em] leading-none tabular-nums whitespace-nowrap"><Countdown left={Math.max(0, (to - now) / 1000)}/></p></section>
}

/** Timing on the page: the fastest lap so far and the top ten (the site shows the top ten only). */
export function TimingCard({ state }: { state: WeekendState }) {
  const snap = state.kind === 'feed' ? state.snap : null
  const live = state.kind === 'feed' && state.live && state.lost == null
  const top10 = (snap?.drivers ?? []).filter(d => d.position >= 1 && d.position <= 10).sort((a, b) => a.position - b.position)
  const season = snap?.event?.season ?? new Date().getFullYear()
  const fastest = snap?.fastest?.lap ?? null
  const fastestName = fastest ? nice(snap!.drivers.find(d => d.code === fastest.driver)?.name) : null
  const shown = !!snap && top10.length > 0
  const current = state.kind === 'feed' && state.current
  return <section className="card wk-timing flex flex-col" aria-labelledby="timing-title">
    <header className="card-head"><div><p className="eyebrow">{snap && shown ? `${snap.session.name} · ${live ? 'live' : current ? 'latest' : 'final'}` : 'Timing'}</p>
      <h2 id="timing-title">Timing</h2></div><span className="chip">Top 10</span></header>
    {!shown ? <p className="px-6 py-12 text-center text-muted text-[14px]">The top ten and the fastest lap appear here when a session starts.</p> : <>
      <div className="px-4 py-3.5 gap-3 rounded-[14px] border border-[color-mix(in_srgb,var(--fastest)_38%,transparent)] flex justify-between items-center bg-[color-mix(in_srgb,var(--fastest)_9%,transparent)]"><div><small className="block text-[10.5px] tracking-[.14em] uppercase text-quiet font-bold">Fastest so far</small><strong className="mt-1 block font-[650]">{fastest ? fastestName || fastest.driver : '–'}</strong></div>
        <b className="text-[22px] text-(color:--fastest) tabular-nums">{fastest?.time ?? '–'}</b></div>
      <table className="rows-pill wk-table mt-2.5 tabular-nums"><thead><tr><th className={wkTableTh}>P</th><th className={wkTableTh}>Driver</th><th className={wkTableTh}>Best lap</th><th className={wkTableTh}>Gap</th></tr></thead>
        <tbody>{top10.map(d => <tr key={d.number}>
          <td className="px-2.5 py-0 h-9 text-[13.5px] text-quiet w-7">{d.position}</td>
          <th className={thStyle} scope="row"><span className="gap-2.25 flex items-center font-bold whitespace-nowrap"><i className="rounded-[2px] flex-none w-1 h-4.5" style={{ background: teamColourByName(d.team ?? '', season, currentMode()) }}/>{d.code}<small className="overflow-hidden text-quiet font-medium text-[12px] text-ellipsis upto-620:hidden">{nice(d.name)}</small></span></th>
          <td className={`px-2.5 py-0 h-9 text-[13.5px] [&.wk-best]:text-(color:--fastest) [&.wk-best]:font-extrabold ${d.best && d.best === fastest?.time ? 'wk-best' : undefined}`}>{d.best ?? '–'}</td>
          <td className="px-2.5 py-0 h-9 text-[13.5px] text-muted">{d.position === 1 ? 'Leader' : d.gap ?? '–'}</td></tr>)}</tbody>
      </table></>}
  </section>
}

/** Between weekends: one empty-state card in the redesigned style, with why. */
export function BetweenCards({ loading, opening }: { loading: boolean; opening?: boolean }) {
  return <div className={weekendGrid}>
    <section className="card"><header className="card-head"><div><p className="eyebrow">Live track</p><h2>No session running</h2></div></header>
      <p className={wkHatch}>The circuit and the cars appear when a session's data arrives.</p></section>
    <section className="card"><header className="card-head"><div><p className="eyebrow">Next weekend</p><h2>{loading ? 'Loading the calendar…' : opening ? 'Session times not published' : 'Calendar not published'}</h2></div></header>
      <p className={wkHatch}>{opening ? 'The weekend’s sessions and the countdown to the first one appear once the schedule is out.'
        : 'The countdown starts when the next season’s calendar is out.'}</p></section>
  </div>
}

/** Before a weekend whose session times are out: the live track placeholder and the weekend's sessions in the viewer's time. */
export function ScheduleCards({ upcoming }: { upcoming: NextWeekend }) {
  return <div className={weekendGrid}>
    <section className="card"><header className="card-head"><div><p className="eyebrow">Live track</p><h2>No session running</h2></div></header>
      <p className={wkHatch}>The circuit and the cars appear when a session's data arrives.</p></section>
    <section className="card"><header className="card-head"><div><p className="eyebrow">Sessions</p><h2>This weekend</h2></div></header>
      <table className="rows-pill wk-table mt-2.5 tabular-nums"><tbody>{upcoming.weekend.sessions.map(s => <tr key={s.name + s.start_utc}>
        <th className={thStyle} scope="row">{s.name}</th><td className={thStyle}>{dayTime(s.start_utc)}</td></tr>)}</tbody></table></section>
  </div>
}
