// Live timing for the Weekend page: the latest snapshot from /api/live/stream, and each car's recent position trail kept in
// this page only (the current and the previous lap). Nothing is stored anywhere.
import { useEffect, useRef, useState } from 'react'
import { getJson } from '../api/client'

export type LiveDriver = {
  number: string; code: string; name: string; team: string; colour: string | null; position: number
  gap: string | null; interval: string | null; last: string | null; best: string | null
  laps: number | null; in_pit: boolean; retired: boolean; stopped: boolean; knocked_out: boolean
  car: { x: number; y: number; status?: string } | null
  trail: [string, number, number][]
  best_sectors: (string | null)[]
}
export type Fastest = { driver: string; time: string; s: number } | null
export type LiveSnapshot = {
  /** the feed's last message */
  received_at: string
  session: { name: string; type: string; start: string | null; end: string | null; gmt_offset: string | null; meeting: string; location: string; country: string; circuit: string; status: string }
  track_status: { code: string | null; message: string | null }
  clock: { remaining: string | null; running: boolean; utc: string | null }
  /** the part of qualifying that runs, and what each part so far stands at; null in other sessions */
  qualifying?: { part: number; parts: { part: number; cars: number; on: number | null; fastest: string | null }[] } | null
  lap: { current: number | null; total: number | null }
  weather: { air: number | null; track: number | null; humidity: number | null; pressure: number | null; rain: boolean; wind_speed: number | null; wind_dir: number | null }
  drivers: LiveDriver[]
  fastest: { lap: Fastest; sectors: Fastest[] }
  next_session: NextSession | null
  event: EventInfo | null
}
/** What the weekend's sessions ended with or stand at, as the feed gave it; `start` in the circuit's local time. */
export type WeekendSoFar = { meeting: string; sessions: { name: string; type: string; start: string; top: { code: string; name: string; team: string; best: string | null; gap: string | null }[]
  drivers: number; laps: number; air: number | null; wet: boolean }[] }
/** Round of the season (counted from the schedule) and the circuit's facts. */
export type EventInfo = { round: number; rounds: number; season: number; circuit: string; city: string; country: string; laps: number | null; length_km: number | null; turns: number | null }
export type NextSession = { name: string; start_utc: string; meeting: string; location: string; country: string; round: number; season: number; event: EventInfo | null }

/** A trail point: page time (ms), position x and y (feed units, 1/10 m), and the driver's completed laps when it arrived. */
export type TrailPoint = { t: number; x: number; y: number; lap: number }

/** How long the feed may be silent before the page says so. */
const SILENT = 120_000

/** The latest live snapshot (null until one arrives), the trails of every car, and the time of the feed's last message once it has
 *  been silent for two minutes (null while it is heard). */
export function useLive() {
  const [snap, setSnap] = useState<LiveSnapshot | null>(null)
  const trails = useRef(new Map<string, TrailPoint[]>())
  // how far the feed's position times run behind this browser's clock (smoothed), for smooth playback
  const lag = useRef<number | null>(null)
  const [lost, setLost] = useState<number | null>(null)
  useEffect(() => {
    let session = ''
    // the last message by its own time, and when this browser heard it: the two clocks are never compared
    let message = '', heard = Date.now()
    const take = (s: LiveSnapshot, age = 0) => {
      if (s.received_at !== message) { message = s.received_at; heard = Date.now() - age }
      else if (age) heard = Math.min(heard, Date.now() - age)
      const key = s.session?.name + s.session?.start
      if (key !== session) { trails.current.clear(); session = key }
      let newest = 0
      for (const d of s.drivers) {
        if (!d.trail?.length) continue
        newest = Math.max(newest, Date.parse(d.trail[d.trail.length - 1][0]))
        const lap = d.laps ?? 0
        const list = trails.current.get(d.number) ?? []
        for (const [when, x, y] of d.trail) list.push({ t: Date.parse(when), x, y, lap })
        // keep the lap in progress and the last completed one
        trails.current.set(d.number, list.filter(p => p.lap >= lap - 1))
      }
      if (newest) {
        const l = Date.now() - newest
        lag.current = lag.current === null ? l : lag.current * .9 + l * .1
      }
      setSnap(s)
    }
    let es: EventSource, again: ReturnType<typeof setTimeout>
    const listen = () => {
      es = new EventSource('/api/live/stream')
      es.onmessage = e => take(JSON.parse(e.data))
      // the browser comes back by itself after a dropped connection, but not after an error answer
      es.onerror = () => { if (es.readyState === EventSource.CLOSED) { clearTimeout(again); again = setTimeout(listen, 5000) } }
    }
    listen()
    // the server's clock gives the age of the snapshot the page opens on
    fetch('/api/live').then(async r => { const s = await r.json(), sent = Date.parse(r.headers.get('Date') ?? '')
      // the stream may have brought a newer one already
      if (s.live !== false && !(Date.parse(s.received_at) < Date.parse(message))) take(s, Math.max(0, sent - Date.parse(s.received_at)) || 0) }).catch(() => {})
    const watch = setInterval(() => setLost(message && Date.now() - heard > SILENT ? Date.parse(message) : null), 1000)
    return () => { es.close(); clearTimeout(again); clearInterval(watch) }
  }, [])
  return { snap, trails: trails.current, lag, lost }
}

/** The driver's last completed lap if the page saw it, else the lap in progress. */
export function lastLap(trails: Map<string, TrailPoint[]>, d: LiveDriver): TrailPoint[] {
  const list = trails.get(d.number) ?? []
  const done = list.filter(p => p.lap === (d.laps ?? 0) - 1)
  return done.length > 20 ? done : list.filter(p => p.lap === (d.laps ?? 0))
}

/** The weekend's sessions so far, asked for again when the feed's session changes and every minute while one runs. */
export function useWeekendSoFar(snap: LiveSnapshot | null): WeekendSoFar | null {
  const [got, setGot] = useState<WeekendSoFar | null>(null)
  const minute = Math.floor(useNow(10_000) / 60_000)
  useEffect(() => {
    const ctl = new AbortController()
    getJson<WeekendSoFar>('/api/live/weekend', ctl.signal).then(setGot, () => {})
    return () => ctl.abort()
  }, [minute, snap?.session.name, snap?.session.status])
  return got
}

export function useNow(ms = 500) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t) }, [ms])
  return now
}

/** Session clock: seconds left, counting down between updates while the clock runs. */
export function secondsLeft(c: LiveSnapshot['clock'], now: number): number | null {
  if (!c.remaining) return null
  const [h, m, s] = c.remaining.split(':').map(Number)
  let left = h * 3600 + m * 60 + s
  if (c.running && c.utc) left = Math.max(0, left - (now - Date.parse(c.utc)) / 1000)
  return left
}

/** A Grand Prix or a sprint (the feed calls both a race). */
export const isRace = (s: LiveSnapshot) => s.session.type === 'Race'
/** The session is running (clock or laps counting). */
export const isLive = (s: LiveSnapshot) => s.session.status === 'Started' || s.session.status === 'Aborted'
/** The feed is on a session that has not finished yet (e.g. cars going to the grid before the start). */
export const isCurrent = (s: LiveSnapshot) => !!s.session.status && s.session.status !== 'Ends' && s.session.status !== 'Finalised'

const trackStatus: Record<string, [string, string]> = {
  '1': ['Track clear', 'Green flag'], '2': ['Yellow flag', 'Yellow flag'], '4': ['Safety car', 'Safety car'],
  '5': ['Red flag', 'Red flag'], '6': ['Virtual safety car', 'Virtual safety car'], '7': ['VSC ending', 'VSC ending'],
}
const trackTone: Record<string, string> = { '1': 'clear', '2': 'yellow', '4': 'yellow', '5': 'red', '6': 'yellow', '7': 'yellow' }

/** [chip text, headline text, tone] of the track status. */
export function trackState(code: string | null): [string, string, string] {
  const [chip, head] = trackStatus[code ?? ''] ?? ['Track status unknown', 'Track status unknown']
  return [chip, head, trackTone[code ?? ''] ?? 'clear']
}

/** Playback delay behind the newest position sample, so there is always a later sample to move towards. */
export const PLAYBACK_DELAY = 1500

/** A car's position at time t (feed clock, ms), between its two samples around t; null without samples. */
export function positionAt(points: TrailPoint[] | undefined, t: number): [number, number] | null {
  if (!points?.length) return null
  if (t <= points[0].t) return [points[0].x, points[0].y]
  for (let i = points.length - 1; i > 0; i--) {
    const a = points[i - 1], b = points[i]
    if (a.t <= t && t <= b.t) {
      const f = b.t > a.t ? (t - a.t) / (b.t - a.t) : 1
      return [a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f]
    }
  }
  const last = points[points.length - 1]
  return [last.x, last.y]
}
