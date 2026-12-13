import type { CSSProperties } from 'react'
import { Method } from '../ui/Method'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, Loading } from '../ui/States'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import type { EventCorners } from '../api/types/event-corners'
import type { LapTrace } from '../api/types/event-lap-traces'
import { HeatLegend } from './HeatLegend'

/** Straights at least this long are shown (m). */
const MIN_STRAIGHT = 400
/** Full throttle (%). */
const FULL = 98

type Loss = { kmh: number; from: number; to: number; over: number } | 'lift' | null

/** On one straight: the speed lost between the highest point and the end of full throttle, with the throttle held flat all
 *  the way; 'lift' when the driver came off the throttle after the highest point. */
function lossOn(t: LapTrace, from: number, to: number): Loss {
  const a = Math.max(0, Math.floor(from / t.step_m)), b = Math.min(t.speed.length - 1, Math.floor(to / t.step_m))
  let e = -1
  for (let i = a; i <= b; i++) if (t.throttle[i] >= FULL) e = i
  if (e < 0) return null
  let p = a
  for (let i = a; i <= e; i++) if (t.speed[i] > t.speed[p]) p = i
  for (let i = p; i <= e; i++) if (t.throttle[i] < FULL) return 'lift'
  return { kmh: t.speed[p] - t.speed[e], from: t.speed[p], to: t.speed[e], over: (e - p) * t.step_m }
}

/** Speed lost at full throttle on each long straight, one row per team (its quicker driver's measured lap). */
export function EnergyCard({ d, year, session }: { d: EventCorners; year: number; session: 'qualifying' | 'sprint_qualifying' }) {
  const best = new Map<string, number>()
  d.drivers.forEach((x, k) => { const t = x.driver.team.id, j = best.get(t); if (j == null || d.drivers[j].lap_time_s > x.lap_time_s) best.set(t, k) })
  const codes = [...best.values()].map(k => d.drivers[k].driver.code.toLowerCase())
  const traces = useApi(signal => api.lapTraces(d.event.event_key, session, codes, signal), [d.event.event_key, session, codes.join(',')])
  const length = d.length_m ?? 0
  const straights = d.sections.map((s, k) => ({ s, next: d.sections[k + 1] })).filter(({ s }) => s.kind === 'straight' && s.end_m - s.start_m >= MIN_STRAIGHT)
    .map(({ s, next }) => ({ ...s, label: next?.turns[0] ? `Into T${next.turns[0]}` : length && s.end_m >= length - 20 ? 'To the line' : `Straight ${s.index + 1}` }))
  if (traces.status === 'loading') return <Card className="champ-full" eyebrow="Car profile" title="Speed lost at full throttle"><Loading/></Card>
  if (traces.status === 'error' || !straights.length) return null
  const rows = traces.data.traces.map(t => {
    const losses = straights.map(s => lossOn(t, s.start_m, s.end_m))
    const total = losses.reduce((sum, l) => sum + (l && l !== 'lift' ? l.kmh : 0), 0)
    return { t, losses, total, line: t.speed[t.speed.length - 1] - t.speed[0] }
  }).sort((p, q) => p.total - q.total)
  const top = Math.max(...rows.flatMap(r => r.losses.map(l => l && l !== 'lift' ? l.kmh : 0)), 1)
  const topTotal = Math.max(...rows.map(r => r.total), 1)
  const topLine = Math.max(...rows.map(r => Math.abs(r.line)), 1)
  const leastTotal = Math.min(...rows.map(r => r.total)), bestLine = Math.max(...rows.map(r => r.line))
  const lost = (v: number, max: number) => ({ '--h': Math.min(1, v / max) } as CSSProperties)
  const sessionName = session === 'qualifying' ? 'qualifying' : 'sprint qualifying'
  return <Card className="champ-full" eyebrow={`This race · ${sessionName} · energy`} title="Speed lost at full throttle" actions={<HeatLegend/>}>
    <p className="card-sub">On each straight of {MIN_STRAIGHT} m or more: how far the speed fell from its highest point while the throttle stayed fully open (km/h). The last column: speed crossing the line at the end of the lap minus at its start.</p>
    {!rows.length ? <Empty>No measured laps.</Empty> : <div className="tg-table-wrap"><table className="tg-table vt border-separate w-full [border-spacing:4px]">
      <thead><tr><th>Team</th>{straights.map(s => <th key={s.index}>{s.label} <small>{Math.round(s.end_m - s.start_m)} m</small></th>)}
        <th>All straights <small>sum</small></th><th title="Speed crossing the line at the end of the lap minus at its start">Line to line <small>end − start</small></th></tr></thead>
      <tbody>{rows.map(({ t, losses, total, line }) => <tr key={t.driver.code}>
        <td><span className="pace-team tint" style={colour(t.driver.team.name, year)}><i/>{teamDisplayName(t.driver.team.name, year)}<small className="ml-1.5">{t.driver.code}</small></span></td>
        {losses.map((l, k) => l == null || l === 'lift'
          ? <td key={k} className="v-none" title={l === 'lift' ? 'The driver came off the throttle after the highest speed' : 'Not at full throttle here'}>{l === 'lift' ? 'lift' : '–'}</td>
          : <td key={k} className="fl-num v-heat worse" style={lost(l.kmh, top)} title={`${Math.round(l.from)} → ${Math.round(l.to)} km/h over the last ${Math.round(l.over)} m at full throttle`}>
            {l.kmh < 1 ? '0' : '−' + Math.round(l.kmh)}</td>)}
        <td className={'fl-num v-heat worse' + (total === leastTotal ? ' fl-best' : '')} style={lost(total, topTotal)}>{total < 1 ? '0' : '−' + Math.round(total)}</td>
        <td className={'fl-num v-heat' + (line < 0 ? ' worse' : '') + (line === bestLine ? ' fl-best' : '')} style={lost(Math.abs(line), topLine)}>{Math.abs(line) < 0.5 ? '±0' : (line > 0 ? '+' : '−') + Math.abs(Math.round(line))}</td>
      </tr>)}</tbody>
    </table></div>}
    <Method lead="One row per team, from its quicker driver's measured lap. Stronger rose = more speed lost; lift: the driver came off the throttle after the highest speed, so the straight does not count for him.">The measured lap is the driver's fastest clean lap in
      free air, put on the session's reference lap every 10 m. On each straight, the highest speed is found, then the speed where the
      driver last had the throttle at {FULL} % or more; the difference is shown when the throttle stayed fully open between the two
      (“lift” when the driver came off it first, which is a driving choice, not the car). From 2026 the cars run out of electrical
      energy on long straights, so their speed falls while the driver is still flat out; before 2026 this is close to zero. We have
      no battery data: this is read from speed and throttle only. Line to line: the speed crossing the line at the end of the lap
      minus at its start; a car that saved energy early can finish faster than it began.</Method>
  </Card>
}
