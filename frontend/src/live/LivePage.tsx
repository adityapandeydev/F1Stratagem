import { useEffect, useMemo, useRef, useState } from 'react'

type Car = { x: number; y: number; status?: string } | null
type Driver = {
  number: string; code: string; name: string; team: string; colour: string | null; position: number
  gap: string | null; interval: string | null; last: string | null; best: string | null; sectors: (string | null)[]
  laps: number | null; pits: number | null; in_pit: boolean; pit_out: boolean; retired: boolean; stopped: boolean
  knocked_out: boolean; tyre: { compound: string | null; age: number | null; new: boolean } | null; car: Car
}
type Snapshot = {
  live?: false; received_at: string
  session: { name: string; type: string; meeting: string; location: string; country: string; circuit: string; status: string; gmt_offset: string }
  track_status: { code: string; message: string }
  clock: { remaining: string | null; running: boolean; utc: string | null }
  lap: { current: number | null; total: number | null }
  weather: { air: number | null; track: number | null; humidity: number | null; pressure: number | null; rain: boolean; wind_speed: number | null; wind_dir: number | null }
  drivers: Driver[]
  race_control: { utc: string; lap: number | null; category: string; flag: string | null; message: string }[]
}

/** The latest snapshot from the live stream; null until one arrives. Nothing is kept beyond the page. */
function useLive() {
  const [snap, setSnap] = useState<Snapshot | null>(null)
  const [connected, setConnected] = useState(false)
  useEffect(() => {
    const es = new EventSource('/api/live/stream')
    es.onopen = () => setConnected(true)
    es.onerror = () => setConnected(false)
    es.onmessage = e => setSnap(JSON.parse(e.data))
    fetch('/api/live').then(r => r.json()).then(s => s.live === false || setSnap(s)).catch(() => {})
    return () => es.close()
  }, [])
  return { snap, connected }
}

function useNow(ms = 500) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t) }, [ms])
  return now
}

function clockText(c: Snapshot['clock'], now: number) {
  if (!c.remaining) return '--:--:--'
  const [h, m, s] = c.remaining.split(':').map(Number)
  let left = h * 3600 + m * 60 + s
  if (c.running && c.utc) left = Math.max(0, left - (now - Date.parse(c.utc)) / 1000)
  const p = (n: number) => String(Math.floor(n)).padStart(2, '0')
  return `${p(left / 3600)}:${p((left % 3600) / 60)}:${p(left % 60)}`
}

const trackColours: Record<string, string> = { '1': '#19b97c', '2': '#ffd60a', '4': '#ff9c1a', '5': '#f21d2f', '6': '#ff9c1a', '7': '#ff9c1a' }
const tyreColours: Record<string, string> = { SOFT: '#f21d2f', MEDIUM: '#ffd60a', HARD: '#f2f2f2', INTERMEDIATE: '#19b97c', WET: '#2f7dff' }

/** Test only: the outline of the last unsealed race at this circuit, in the live position frame. */
function useOutline() {
  const [pts, setPts] = useState<[number, number][] | null>(null)
  useEffect(() => { fetch('/test-yas-marina.json').then(r => r.json()).then(d => setPts(d.points)).catch(() => setPts([])) }, [])
  return pts
}

/** Car positions on the circuit outline (turned to landscape when the circuit is taller than wide). */
function TrackMap({ drivers }: { drivers: Driver[] }) {
  const outline = useOutline()
  const cars = drivers.filter(d => d.car && (d.car.x || d.car.y))
  const pts = outline?.length ? outline : cars.map(d => [d.car!.x, d.car!.y] as [number, number])
  if (!pts.length) return <p className="muted">Waiting for car positions…</p>
  const xs0 = pts.map(p => p[0]), ys0 = pts.map(p => p[1])
  const turn = Math.max(...ys0) - Math.min(...ys0) > Math.max(...xs0) - Math.min(...xs0)
  const rot = ([x, y]: [number, number]): [number, number] => turn ? [y, -x] : [x, y]
  const r = pts.map(rot), xs = r.map(p => p[0]), ys = r.map(p => p[1])
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys)
  const W = 600, pad = 30, k = (W - 2 * pad) / Math.max(maxX - minX, 1)
  const H = pad * 2 + (maxY - minY) * k
  const at = (p: [number, number]) => { const [x, y] = rot(p); return [pad + (x - minX) * k, pad + (maxY - y) * k] }
  const path = outline?.length ? 'M' + outline.map(p => at(p).map(v => v.toFixed(1)).join(',')).join(' L') + ' Z' : null
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="live-map" role="img" aria-label="Car positions">
      {path && <><path d={path} fill="none" stroke="#282b35" strokeWidth="14" strokeLinejoin="round" /><path d={path} fill="none" stroke="#868b9d" strokeWidth="3" strokeLinejoin="round" /></>}
      {cars.map(d => { const [x, y] = at([d.car!.x, d.car!.y]); return (
        <g key={d.number} transform={`translate(${x} ${y})`} opacity={d.in_pit || d.retired ? .4 : 1}>
          <title>{d.code}</title>
          <circle r="7" fill={d.colour ?? '#888'} stroke="#0a0b0e" strokeWidth="2" />
          <text y="-10" textAnchor="middle" className="live-code">{d.code}</text>
        </g>) })}
    </svg>
  )
}

export function LivePage() {
  const { snap, connected } = useLive()
  const now = useNow()
  const age = snap ? (now - Date.parse(snap.received_at)) / 1000 : null
  const rc = useMemo(() => [...(snap?.race_control ?? [])].reverse(), [snap])
  if (!snap) {
    return <section className="card live-page"><p className="eyebrow">Live timing</p><h1>No live session</h1>
      <p className="muted">{connected ? 'Connected; waiting for the timing feed.' : 'Not connected to the live feed.'}</p></section>
  }
  const s = snap.session, w = snap.weather, race = s.type === 'Race' || s.type === 'Sprint'
  const tsColour = trackColours[snap.track_status.code] ?? '#888'
  return (
    <div className="live-page">
      <section className="card live-head">
        <div>
          <p className="eyebrow">{s.circuit} · {s.location}, {s.country}</p>
          <h1>{s.meeting}</h1>
          <p className="muted">{s.name} · {s.status}{age !== null && age > 5 ? ` · last update ${Math.round(age)} s ago` : ''}</p>
        </div>
        <div className="live-clock">
          <p className="eyebrow">{race && snap.lap.total ? `Lap ${snap.lap.current ?? '-'} / ${snap.lap.total}` : 'Time remaining'}</p>
          <p className="timer">{clockText(snap.clock, now)}</p>
          <span className="chip" style={{ borderColor: tsColour, color: tsColour }}><i className="dot" style={{ background: tsColour }} />{snap.track_status.message ?? '—'}</span>
        </div>
        <dl className="weather">
          {([['Air', w.air, '°C'], ['Track', w.track, '°C'], ['Humidity', w.humidity, '%'], ['Wind', w.wind_speed, ' m/s'], ['Pressure', w.pressure, ' hPa']] as const)
            .map(([label, v, unit]) => <div key={label}><dt>{label}</dt><dd>{v ?? '—'}{v !== null ? unit : ''}</dd></div>)}
          <div><dt>Rain</dt><dd>{w.rain ? 'Yes' : 'No'}</dd></div>
        </dl>
      </section>
      <div className="live-grid">
        <section className="card">
          <h2>Timing</h2>
          <table className="live-table">
            <thead><tr><th>P</th><th>Driver</th><th>{race ? 'Gap' : 'Gap to best'}</th><th>Int</th><th>Last</th><th>Best</th><th>S1</th><th>S2</th><th>S3</th><th>Tyre</th><th>Pits</th></tr></thead>
            <tbody>{snap.drivers.map(d => (
              <tr key={d.number} className={d.retired || d.knocked_out ? 'out' : ''}>
                <td>{d.position}</td>
                <th scope="row"><i className="team-bar" style={{ background: d.colour ?? '#888' }} />{d.code} <span className="muted">{d.number}</span>{d.in_pit ? <span className="tag">PIT</span> : d.retired ? <span className="tag">OUT</span> : null}</th>
                <td>{d.gap ?? ''}</td><td>{d.interval ?? ''}</td><td>{d.last ?? ''}</td><td>{d.best ?? ''}</td>
                {[0, 1, 2].map(i => <td key={i}>{d.sectors[i] ?? ''}</td>)}
                <td>{d.tyre?.compound ? <span style={{ color: tyreColours[d.tyre.compound] ?? 'inherit' }}>{d.tyre.compound[0]}</span> : ''} <span className="muted">{d.tyre?.age ?? ''}</span></td>
                <td>{d.pits ?? ''}</td>
              </tr>))}
            </tbody>
          </table>
        </section>
        <div className="live-side">
          <section className="card"><h2>Track</h2><TrackMap drivers={snap.drivers} /></section>
          <section className="card"><h2>Race control</h2>
            <ul className="rc">{rc.map((m, i) => <li key={i}><span className="muted">{m.utc?.slice(11, 16)}{m.lap ? ` · L${m.lap}` : ''}</span> {m.message}</li>)}</ul>
          </section>
        </div>
      </div>
    </div>
  )
}
