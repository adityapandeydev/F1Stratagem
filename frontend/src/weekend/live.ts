// Live timing for the Weekend page: the latest snapshot from /api/live/stream, and each car's recent position trail kept in
// this page only (the current and the previous lap). Nothing is stored anywhere.
import { useEffect, useRef, useState } from 'react'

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
  received_at: string
  session: { name: string; type: string; start: string | null; end: string | null; gmt_offset: string | null; meeting: string; location: string; country: string; circuit: string; status: string }
  track_status: { code: string | null; message: string | null }
  clock: { remaining: string | null; running: boolean; utc: string | null }
  lap: { current: number | null; total: number | null }
  weather: { air: number | null; track: number | null; humidity: number | null; pressure: number | null; rain: boolean; wind_speed: number | null; wind_dir: number | null }
  drivers: LiveDriver[]
  fastest: { lap: Fastest; sectors: Fastest[] }
  next_session: NextSession | null
  event: EventInfo | null
}
/** Round of the season (counted from the schedule) and the circuit's facts. */
export type EventInfo = { round: number; rounds: number; season: number; circuit: string; city: string; country: string; laps: number | null; length_km: number | null; turns: number | null }
export type NextSession = { name: string; start_utc: string; meeting: string; location: string; country: string; round: number; season: number; event: EventInfo | null }

/** A trail point: page time (ms), position x and y (feed units, 1/10 m), and the driver's completed laps when it arrived. */
export type TrailPoint = { t: number; x: number; y: number; lap: number }

/** The latest live snapshot (null until one arrives) and the trails of every car. */
export function useLive() {
  const [snap, setSnap] = useState<LiveSnapshot | null>(null)
  const trails = useRef(new Map<string, TrailPoint[]>())
  useEffect(() => {
    let session = ''
    const take = (s: LiveSnapshot) => {
      const key = s.session?.name + s.session?.start
      if (key !== session) { trails.current.clear(); session = key }
      for (const d of s.drivers) {
        if (!d.trail?.length) continue
        const lap = d.laps ?? 0
        const list = trails.current.get(d.number) ?? []
        for (const [when, x, y] of d.trail) list.push({ t: Date.parse(when), x, y, lap })
        // keep the lap in progress and the last completed one
        trails.current.set(d.number, list.filter(p => p.lap >= lap - 1))
      }
      setSnap(s)
    }
    const es = new EventSource('/api/live/stream')
    es.onmessage = e => take(JSON.parse(e.data))
    fetch('/api/live').then(r => r.json()).then(s => { if (s.live !== false) take(s) }).catch(() => {})
    return () => es.close()
  }, [])
  return { snap, trails: trails.current }
}

/** The driver's last completed lap if the page saw it, else the lap in progress. */
export function lastLap(trails: Map<string, TrailPoint[]>, d: LiveDriver): TrailPoint[] {
  const list = trails.get(d.number) ?? []
  const done = list.filter(p => p.lap === (d.laps ?? 0) - 1)
  return done.length > 20 ? done : list.filter(p => p.lap === (d.laps ?? 0))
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
