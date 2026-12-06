import { useRef } from 'react'
import { timing, weather } from '../data/weekend'

export function SessionCard() {
  const timingDialog = useRef<HTMLDialogElement>(null)
  return (
    <section className="card session" aria-labelledby="event-title">
      <div className="flex flex-wrap items-center gap-2">
        <span className="chip live"><i className="dot" />Live · Practice 1</span>
        <span className="chip">Round 24 of 24 · Finale</span>
      </div>
      <div className="event">
        <p className="eyebrow">Yas Marina Circuit · Abu Dhabi</p>
        <h1 id="event-title">Abu Dhabi<br />Grand Prix</h1>
        <p className="event-details">58 laps · 5.281 km · 16 turns · Friday 4 – Sunday 6 December</p>
      </div>
      <div className="clock">
        <p className="eyebrow">Time remaining</p>
        <p className="timer" aria-label="38 minutes, 12 seconds">38<span>:</span>12</p>
        <div className="progress" aria-hidden="true"><i /></div>
        <div className="clock-labels"><span>13:30 local · GST</span><span>21:48 elapsed</span><span>14:30</span></div>
      </div>
      <dl className="weather">
        {weather.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      <div className="session-foot">
        <div className="fastest"><small>Fastest so far</small><strong>{timing[0][0]} <span>· {timing[0][1]}</span></strong></div>
        <button className="timing-button" onClick={() => timingDialog.current?.showModal()}>Live timing <span aria-hidden="true">→</span></button>
      </div>
      <dialog ref={timingDialog} aria-labelledby="timing-title">
        <div className="flex items-start justify-between gap-3">
          <div><p className="eyebrow">Practice 1 · Snapshot</p><h2 id="timing-title">Live timing</h2></div>
          <form method="dialog"><button className="close" aria-label="Close timing">×</button></form>
        </div>
        <table><thead><tr>{['P', 'Driver', 'Best lap', 'Gap'].map(label => <th key={label}>{label}</th>)}</tr></thead>
          <tbody>{timing.map(([name, lap, gap], i) => <tr key={name}><td>{i + 1}</td><th scope="row">{name}</th><td>{lap}</td><td>{gap}</td></tr>)}</tbody>
        </table>
      </dialog>
    </section>
  )
}
