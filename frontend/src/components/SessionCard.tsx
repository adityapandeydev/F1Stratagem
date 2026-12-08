import { useRef } from 'react'
import { FitTitle } from './FitTitle'
import { currentMode, teamColourByName } from '../theme/teamColours'
import { clockTime, dayTime, fromCircuitLocal } from '../ui/time'
import { isCurrent, isLive, isRace, secondsLeft, useNow, type LiveSnapshot, type NextSession } from '../weekend/live'
import { useNextWeekend, useRoundCount, weekendStart } from '../weekend/calendar'

const pad = (n: number) => String(Math.floor(n)).padStart(2, '0')

/** A session time from the feed (circuit-local plus offset), in the viewer's time zone. */
const viewerTime = (local: string | null, offset: string | null) => local ? clockTime(fromCircuitLocal(local, offset)) : ''

/** Between sessions: the countdown to the next session's start. */
function Countdown({ next }: { next: NextSession | null }) {
  const now = useNow()
  const left = next ? Math.max(0, (Date.parse(next.start_utc) - now) / 1000) : null
  const days = left === null ? 0 : Math.floor(left / 86400)
  const start = next ? new Date(next.start_utc) : null
  return (
    <div className="clock">
      <p className="eyebrow">{next ? `${next.name} starts in` : 'Next session'}</p>
      <p className="timer" aria-label={left === null ? 'No session scheduled' : `${Math.floor(left / 3600)} hours, ${Math.floor((left % 3600) / 60)} minutes`}>
        {left === null ? '--' : days > 0 ? <>{days}<span>d </span>{pad((left % 86400) / 3600)}<span>h</span></>
          : <>{pad(left / 3600)}<span>:</span>{pad((left % 3600) / 60)}<span>:</span>{pad(left % 60)}</>}
      </p>
      <div className="progress" aria-hidden="true"><i style={{ width: '0%' }} /></div>
      <div className="clock-labels">
        <span>{start ? dayTime(start) : ''}</span>
        <span>{next ? `Round ${next.round}` : ''}</span>
        <span>{next?.name ?? ''}</span>
      </div>
    </div>
  )
}

function Clock({ snap }: { snap: LiveSnapshot }) {
  const now = useNow()
  const s = snap.session
  if (isRace(snap) && snap.lap.total) {
    const lap = snap.lap.current ?? 0
    return (
      <div className="clock">
        <p className="eyebrow">Lap</p>
        <p className="timer" aria-label={`Lap ${lap} of ${snap.lap.total}`}>{lap}<span>/</span>{snap.lap.total}</p>
        <div className="progress" aria-hidden="true"><i style={{ width: `${Math.min(100, (lap / snap.lap.total) * 100)}%` }} /></div>
        <div className="clock-labels"><span>{viewerTime(s.start, s.gmt_offset)}</span><span>{snap.lap.total - lap} laps to go</span><span>{s.status === 'Started' ? 'Racing' : s.status}</span></div>
      </div>
    )
  }
  const left = secondsLeft(snap.clock, now)
  const total = s.start && s.end ? (Date.parse(s.end) - Date.parse(s.start)) / 1000 : null
  const elapsed = total !== null && left !== null ? Math.max(0, total - left) : null
  const mins = left === null ? null : left >= 3600 ? `${Math.floor(left / 3600)}:${pad((left % 3600) / 60)}` : pad(left / 60)
  return (
    <div className="clock">
      <p className="eyebrow">Time remaining</p>
      <p className="timer" aria-label={left === null ? 'No session clock' : `${Math.floor(left / 60)} minutes, ${Math.floor(left % 60)} seconds`}>
        {left === null ? '--' : <>{mins}<span>:</span>{pad(left % 60)}</>}
      </p>
      <div className="progress" aria-hidden="true"><i style={{ width: total && elapsed !== null ? `${(elapsed / total) * 100}%` : '0%' }} /></div>
      <div className="clock-labels">
        <span>{viewerTime(s.start, s.gmt_offset)}</span>
        <span>{elapsed !== null ? `${pad(elapsed / 60)}:${pad(elapsed % 60)} elapsed` : ''}</span>
        <span>{viewerTime(s.end, s.gmt_offset)}</span>
      </div>
    </div>
  )
}

/** "Isack HADJAR" (the feed's style) -> "Isack Hadjar". */
const nice = (name?: string | null) => (name ?? '').split(' ').map(w => w.length > 1 && w === w.toUpperCase() ? w[0] + w.slice(1).toLowerCase() : w).join(' ')

const one = (v: number | null, unit: string, digits = 0) => v === null ? '–' : v.toFixed(digits) + unit

export function SessionCard({ snap }: { snap: LiveSnapshot | null }) {
  const timingDialog = useRef<HTMLDialogElement>(null)
  const live = !!snap && isLive(snap)
  const current = !!snap && isCurrent(snap)
  const next = snap?.next_session ?? null
  // the event shown: the live session's, else the next session's
  const s = snap?.session
  const meeting = current ? s!.meeting : next?.meeting ?? s?.meeting ?? ''
  // the event's facts: the live session's, else the next session's
  const ev = (current ? snap!.event : next?.event) ?? null
  // "Abu Dhabi" / "Grand Prix", as in the approved design
  const gp = meeting.match(/^(.*?)\s*(Grand Prix)$/)
  const [first, second] = gp ? [gp[1], gp[2]] : [meeting, '']
  const top10 = (snap?.drivers ?? []).filter(d => d.position <= 10).slice(0, 10)
  const season = ev?.season ?? new Date().getFullYear()
  const laps = ev?.laps ?? (current ? snap!.lap.total : null)
  const details = [laps && `${laps} laps`, ev?.length_km && `${ev.length_km.toFixed(3)} km`, ev?.turns && `${ev.turns} turns`].filter(Boolean).join(' · ')
  const sessionName = current ? s!.name : next?.name
  // the round count from the official calendar: the weekends not cancelled ("of 23" after two cancellations)
  const roundCount = useRoundCount(ev?.season)
  const upcoming = useNextWeekend()
  // readings are shown only while a session runs; between sessions they would be stale
  const w = current ? snap!.weather : { air: null, track: null, humidity: null, pressure: null, wind_speed: null }
  const fastest = live ? snap!.fastest?.lap : null
  const fastestName = fastest ? nice(snap!.drivers.find(d => d.code === fastest.driver)?.name) : null
  const weather = [
    ['Track', one(w.track, '°')], ['Air', one(w.air, '°')], ['Humidity', one(w.humidity, '%')],
    ['Wind', one(w.wind_speed, '', 1)], ['Pressure', one(w.pressure, '')],
    // chance of rain comes from the forecast (not connected yet)
    ['Rain', '–'],
  ]
  // no session on the timing feed: the next weekend from the official calendar, counting down to its first session
  if (!current && !next && upcoming) {
    const w = upcoming.weekend
    const parts = w.name.match(/^(.*?)\s*(Grand Prix.*)$/)
    const first = w.sessions[0]
    const nextSession: NextSession = { name: first?.name ?? 'Race weekend', start_utc: new Date(weekendStart(w)).toISOString(),
      meeting: w.name, location: w.circuit.locality, country: w.circuit.country, round: w.round ?? 0, season: upcoming.season, event: null }
    return (
      <section className="card session" aria-labelledby="event-title">
        <div className="flex flex-wrap items-center gap-2">
          <span className="chip">Next · {nextSession.name}</span>
          {w.round && <span className="chip">Round {w.round} of {upcoming.rounds}{w.round === upcoming.rounds ? ' · Finale' : ''}</span>}
        </div>
        <div className="event">
          <p className="eyebrow">{w.circuit.name}</p>
          <p className="eyebrow eyebrow-2">{[w.circuit.locality, w.circuit.country].filter(Boolean).join(' · ')}</p>
          <FitTitle id="event-title">{parts ? <>{parts[1]}<br />{parts[2]}</> : w.name}</FitTitle>
        </div>
        <Countdown next={nextSession} />
      </section>
    )
  }
  // no session on the timing feed and none on the calendar: say so instead of a card of dashes
  if (!current && !next) return (
    <section className="card session session-empty" aria-labelledby="event-title">
      <div className="flex flex-wrap items-center gap-2"><span className="chip">No session scheduled</span></div>
      <div className="event">
        <p className="eyebrow">Weekend</p>
        <FitTitle id="event-title">Between<br />weekends</FitTitle>
        <p className="event-details">{upcoming === undefined ? 'Loading the calendar…' : 'The next season’s calendar is not published yet.'} This card
          counts down to the next weekend once its calendar is out, and shows the session clock, weather and timing live.</p>
      </div>
    </section>
  )
  return (
    <section className={live ? 'card session is-live' : 'card session'} aria-labelledby="event-title">
      <div className="flex flex-wrap items-center gap-2">
        <span className={live ? 'chip live' : 'chip'}>{live && <i className="dot" />}{live ? `Live · ${sessionName}` : sessionName ? `Next · ${sessionName}` : 'No session scheduled'}</span>
        {ev && <span className="chip">Round {ev.round} of {roundCount ?? ev.rounds}{ev.round === (roundCount ?? ev.rounds) ? ' · Finale' : ''}</span>}
      </div>
      <div className="event">
        <p className="eyebrow">{ev?.circuit ?? ''}</p>
        <p className="eyebrow eyebrow-2">{ev ? [ev.city, ev.country].filter(Boolean).join(' · ') : ''}</p>
        <FitTitle id="event-title">{first || '–'}{second && <><br />{second}</>}</FitTitle>
        <p className="event-details">{details}</p>
      </div>
      {live ? <Clock snap={snap!} /> : <Countdown next={next} />}
      <dl className="weather">
        {weather.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      <div className="session-foot">
        <div className="fastest"><small>Fastest so far</small>
          <strong>{fastest ? <>{fastestName ?? fastest.driver} <span>· {fastest.time}</span></> : '–'}</strong></div>
        <button className="timing-button" onClick={() => timingDialog.current?.showModal()}>Live timing <span aria-hidden="true">→</span></button>
      </div>
      <dialog ref={timingDialog} aria-labelledby="timing-title">
        <div className="flex items-start justify-between gap-3">
          <div><p className="eyebrow">{s ? `${s.name} · ${live ? 'Live' : 'Final'}` : 'No session'}</p><h2 id="timing-title">Live timing</h2></div>
          <form method="dialog"><button className="close" aria-label="Close timing">×</button></form>
        </div>
        <table><thead><tr>{['P', 'Driver', 'Best lap', 'Gap'].map(label => <th key={label}>{label}</th>)}</tr></thead>
          <tbody>{top10.map(d => (
            <tr key={d.number}><td>{d.position}</td>
              <th scope="row"><i className="team-bar" style={{ background: teamColourByName(d.team ?? '', season, currentMode()) }} />{nice(d.name)}</th><td>{d.best ?? '–'}</td>
              <td>{d.position === 1 ? 'Leader' : d.gap ?? '–'}</td></tr>))}
          </tbody>
        </table>
      </dialog>
    </section>
  )
}
