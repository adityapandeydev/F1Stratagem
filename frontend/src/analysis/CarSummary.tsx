import type { CSSProperties } from 'react'
import { Method } from '../ui/Method'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import type { EventCorners } from '../api/types/event-corners'
import { HeatLegend } from './HeatLegend'

type Col = { key: string; label: string; unit: string; high: boolean; digits: number }
const COLS: Col[] = [
  { key: 'lap', label: 'Lap', unit: 's', high: false, digits: 3 },
  { key: 'top', label: 'Top speed', unit: 'km/h', high: true, digits: 0 },
  { key: 'fast', label: 'Fast corners', unit: 'km/h', high: true, digits: 0 },
  { key: 'medium', label: 'Medium corners', unit: 'km/h', high: true, digits: 0 },
  { key: 'slow', label: 'Slow corners', unit: 'km/h', high: true, digits: 0 },
  { key: 'full', label: 'Full throttle', unit: '%', high: true, digits: 1 },
]

/** The session at a glance, one row per team (its quicker driver's measured lap), each column shaded best to worst. */
export function CarSummary({ d, year, session }: { d: EventCorners; year: number; session: 'qualifying' | 'sprint_qualifying' }) {
  const best = new Map<string, number>()
  d.drivers.forEach((x, k) => { const t = x.driver.team.id, j = best.get(t); if (j == null || d.drivers[j].lap_time_s > x.lap_time_s) best.set(t, k) })
  const picks = [...best.values()].sort((p, q) => d.drivers[p].lap_time_s - d.drivers[q].lap_time_s)
  const codes = picks.map(k => d.drivers[k].driver.code.toLowerCase())
  const traces = useApi(signal => api.lapTraces(d.event.event_key, session, codes, signal), [d.event.event_key, session, codes.join(',')])
  const avg = (k: number, kind: string) => { const v = d.turns.filter(t => t.kind === kind).map(t => t.speeds[k]).filter((s): s is number => s != null)
    return v.length ? v.reduce((p, q) => p + q, 0) / v.length : null }
  const rows = picks.map(k => {
    const x = d.drivers[k], tr = traces.status === 'ok' ? traces.data.traces.find(t => t.driver.code === x.driver.code) : undefined
    const thr = tr?.throttle ?? []
    return { x, v: { lap: x.lap_time_s, top: tr?.top_speed ?? null, fast: avg(k, 'fast'), medium: avg(k, 'medium'), slow: avg(k, 'slow'),
      full: thr.length ? thr.filter(t => t >= 98).length / thr.length * 100 : null } as Record<string, number | null> }
  })
  const cols = COLS.filter(c => rows.some(r => r.v[c.key] != null))
  const rank = (c: Col, v: number | null) => {
    const vals = rows.map(r => r.v[c.key]).filter((s): s is number => s != null)
    if (v == null || vals.length < 2) return null
    const lo = Math.min(...vals), hi = Math.max(...vals)
    return hi === lo ? 1 : c.high ? (v - lo) / (hi - lo) : (hi - v) / (hi - lo)
  }
  const lap0 = Math.min(...rows.map(r => r.v.lap ?? Infinity))
  const fmtv = (c: Col, v: number) => c.key === 'lap'
    ? v - lap0 < 0.0005 ? `${Math.floor(v / 60)}:${(v % 60).toFixed(3).padStart(6, '0')}` : '+' + (v - lap0).toFixed(3)
    : v.toFixed(c.digits)
  const sessionName = session === 'qualifying' ? 'qualifying' : 'sprint qualifying'
  return <Card className="champ-full" eyebrow={`This race · ${sessionName} · each team's quicker driver`} title="The cars at a glance" actions={<HeatLegend worse="weaker" none={false}/>}>
    <div className="tg-table-wrap"><table className="tg-table vt border-separate w-full [border-spacing:4px]">
      <thead><tr><th>Team</th>{cols.map(c => <th key={c.key}>{c.label} <small>{c.key === 'lap' ? 'gap, s' : c.key === 'full' ? '% of the lap' : c.unit}</small></th>)}</tr></thead>
      <tbody>{rows.map(({ x, v }) => <tr key={x.driver.team.id}>
        <td><span className="pace-team tint" style={colour(x.driver.team.name, year)}><i/>{teamDisplayName(x.driver.team.name, year)}<small className="ml-1.5">{x.driver.code}</small></span></td>
        {cols.map(c => { const r = rank(c, v[c.key])
          return <td key={c.key} className={v[c.key] == null ? 'v-none' : 'fl-num v-heat' + (r === 1 ? ' fl-best' : '')} style={{ '--h': r ?? 0 } as CSSProperties}>
            {v[c.key] == null ? '–' : fmtv(c, v[c.key]!)}</td> })}
      </tr>)}</tbody>
    </table></div>
    <Method lead="One row per team: its quicker driver's measured lap. Stronger teal = better in that column; the best is outlined.">Lap: the driver's measured lap
      (their fastest clean lap in free air); the quickest shows its time, the others their gap to it. Top speed: the highest speed on that lap. Corner columns: the average apex speed through the
      session's fast, medium or slow turns, as in “Every corner”. Full throttle: the share of the lap with the throttle at 98 % or more;
      a car that is quick through the corners reaches full throttle sooner, so a high share is not only the engine.</Method>
  </Card>
}
