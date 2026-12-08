import { useState, type CSSProperties } from 'react'
import { Method } from '../ui/Method'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, Loading } from '../ui/States'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { ChampionshipPicker } from '../championship/ChampionshipPicker'
import { H, W, projector } from '../components/TrackCard'
import type { CircuitMap } from '../api/types/circuit-map'
import type { EventCorners } from '../api/types/event-corners'
import type { LapTrace } from '../api/types/event-lap-traces'

/** Mini-sectors the lap is cut into for the map (equal lengths). */
const MINI = 25
const CW = 900, CH = 230, DH = 110, PAD = 34

const interp = (x: number, xs: number[], ys: number[]) => {
  if (x <= xs[0]) return ys[0]
  for (let k = 1; k < xs.length; k++) if (x <= xs[k]) return ys[k - 1] + (ys[k] - ys[k - 1]) * (x - xs[k - 1]) / (xs[k] - xs[k - 1] || 1)
  return ys[ys.length - 1]
}

/** Two drivers' measured laps on one distance axis: speed, the time gap building up, who was quicker in each mini-sector
 *  on the map, and the three sectors. */
export function LapCompare({ d, year, session, map }: { d: EventCorners; year: number; session: 'qualifying' | 'sprint_qualifying'; map: CircuitMap | null }) {
  const [pick, setPick] = useState<[string, string]>([d.drivers[0]?.driver.code ?? '', d.drivers[1]?.driver.code ?? ''])
  const state = useApi(signal => api.lapTraces(d.event.event_key, session, pick.map(p => p.toLowerCase()), signal), [d.event.event_key, session, pick[0], pick[1]])
  const options = d.drivers.map(o => ({ id: o.driver.code, label: `${o.driver.code} · ${teamDisplayName(o.driver.team.name, year)}` }))
  const set = (k: 0 | 1) => (code: string) => setPick(p => (k === 0 ? [code, p[1]] : [p[0], code]))
  const traces = state.status === 'ok' ? pick.map(c => state.data.traces.find(t => t.driver.code === c)).filter((t): t is LapTrace => !!t) : []
  return <Card className="champ-full" eyebrow="Car profile" title="Two laps compared">
    <div className="story-bar cp-compare-bar">{([0, 1] as const).map(k =>
      <div key={k} className="analysis-pickers cp-compare-pick"><ChampionshipPicker docked={false} label={k === 0 ? 'First driver' : 'Second driver'}
        caption={pick[k] || 'Pick a driver'} value={pick[k]} options={options.filter(o => o.id !== pick[1 - k])} onChange={set(k)}/></div>)}</div>
    {state.status === 'loading' ? <Loading/>
      : traces.length < 2 ? <Empty>Both laps are needed: pick two measured drivers.</Empty>
      : <Compare a={traces[0]} b={traces[1]} d={d} year={year} map={map}/>}
    <Method>Each driver's measured lap (their fastest clean lap in free air), laid on the session's reference lap. Gap: how
      far behind the first driver the second was at each point, building up through the lap (above the line: the second driver behind).
      Map: who was quicker in each of {MINI} equal stretches of the lap. Sectors: the official sector lines, where the measured laps
      crossed them; the times are from the car's telemetry, so they can differ from the official sector times by a few hundredths.</Method>
  </Card>
}

function Compare({ a, b, d, year, map }: { a: LapTrace; b: LapTrace; d: EventCorners; year: number; map: CircuitMap | null }) {
  const n = Math.min(a.speed.length, b.speed.length)
  const dist = Array.from({ length: n }, (_, k) => k * a.step_m)
  const length = dist[n - 1]
  const same = a.driver.team.name === b.driver.team.name
  const styles = [colour(a.driver.team.name, year), colour(b.driver.team.name, year, same ? 1 : 0)]
  const lo = Math.min(...a.speed.slice(0, n), ...b.speed.slice(0, n)), hi = Math.max(...a.speed.slice(0, n), ...b.speed.slice(0, n))
  const x = (m: number) => PAD + m / length * (CW - PAD - 8)
  const y = (v: number) => 8 + (hi - v) / (hi - lo || 1) * (CH - 30)
  const gap = dist.map((_, k) => b.time_s[k] - a.time_s[k])
  const gmax = Math.max(0.05, ...gap.map(Math.abs))
  const gy = (g: number) => DH / 2 - g / gmax * (DH / 2 - 8)
  const line = (v: number[], f: (v: number) => number) => 'M' + v.slice(0, n).map((s, k) => `${x(dist[k]).toFixed(1)},${f(s).toFixed(1)}`).join(' L')
  const sectors = [d.sector1_m, d.sector2_m].filter((s): s is number => s != null)
  // sector times from the traces (the last sector ends at the official lap time)
  const cuts = [0, ...sectors.map(s => s / (d.length_m ?? length) * length)]
  const sectorTimes = (t: LapTrace) => cuts.map((c, k) => (k + 1 < cuts.length ? interp(cuts[k + 1], dist, t.time_s.slice(0, n)) : t.lap_time_s) - interp(c, dist, t.time_s.slice(0, n)))
  const sa = sectorTimes(a), sb = sectorTimes(b)
  const turnMarks = d.turns.filter(t => t.kind !== 'flat').map(t => ({ name: t.turn, at: t.distance_m / (d.length_m ?? length) * length }))
  return <>
    <div className="cp-compare-grid">
      <svg className="cp-chart" viewBox={`0 0 ${CW} ${CH + DH + 16}`} role="img" aria-label={`Speed and gap, ${a.driver.code} against ${b.driver.code}`}>
        {sectors.map((s, k) => { const sx = x(s / (d.length_m ?? length) * length); return <g key={k}><line x1={sx} x2={sx} y1={0} y2={CH + DH + 10} className="cp-sector-line"/><text x={sx + 4} y={12} className="cp-axis">S{k + 2}</text></g> })}
        {turnMarks.map(t => <text key={t.name} x={x(t.at)} y={CH - 4} className="cp-axis cp-turn-tick" textAnchor="middle">{t.name}</text>)}
        {[a, b].map((t, k) => <g key={k} className="tint" style={styles[k]}><path d={line(t.speed, y)} className={'cp-trace' + (k === 1 && same ? ' dashed' : '')}/></g>)}
        <text x={2} y={y(hi) + 4} className="cp-axis">{Math.round(hi)}</text><text x={2} y={y(lo)} className="cp-axis">{Math.round(lo)}</text>
        <g transform={`translate(0 ${CH + 10})`}>
          <line x1={PAD} x2={CW - 8} y1={gy(0)} y2={gy(0)} className="cp-zero"/>
          <g className="tint" style={styles[1]}><path d={line(gap, gy)} className="cp-trace thin"/></g>
          <text x={2} y={gy(0) + 4} className="cp-axis">gap</text>
          <text x={CW - 8} y={12} className="cp-axis" textAnchor="end">{b.driver.code} {gap[n - 1] >= 0 ? '+' : '−'}{Math.abs(b.lap_time_s - a.lap_time_s).toFixed(3)} s at the line</text>
        </g>
      </svg>
      {map && map.kind !== 'outline' ? <MiniMap map={map} a={a} b={b} styles={styles} dist={dist}/> : <Empty>No map of this layout yet.</Empty>}
    </div>
    <p className="pace-legend">{[a, b].map((t, k) => <span key={k} className="tint" style={styles[k]}><i className={'cp-line-key' + (k === 1 && same ? ' dashed' : '')}/>{t.driver.code} · {t.lap_time_s.toFixed(3)}
      <small className="pit-n"> · top {Math.round(t.top_speed)} km/h{t.top_gear != null ? `, gear ${t.top_gear}` : ''}{t.top_rpm != null ? `, ${Math.round(t.top_rpm).toLocaleString()} rpm` : ''}</small></span>)}</p>
    {sectors.length === 2 && <div className="tg-table-wrap"><table className="tg-table cp-sector-table">
      <thead><tr><th>Driver</th><th>Sector 1</th><th>Sector 2</th><th>Sector 3</th><th>Lap</th></tr></thead>
      <tbody>{[[a, sa, sb], [b, sb, sa]].map(([t, mine, theirs]) => {
        const tr = t as LapTrace, m = mine as number[], o = theirs as number[]
        return <tr key={tr.driver.code}><td><span className="pace-team tint" style={colour(tr.driver.team.name, year)}><i/>{tr.driver.code}</span></td>
          {m.map((v, k) => <td key={k} className={'fl-num' + (v <= o[k] ? ' fl-best' : '')}>{v.toFixed(3)}</td>)}
          <td className={'fl-num' + (tr.lap_time_s <= (tr === a ? b : a).lap_time_s ? ' fl-best' : '')}>{tr.lap_time_s.toFixed(3)}</td></tr>
      })}</tbody>
    </table></div>}
  </>
}

/** The circuit cut into equal stretches, each in the colour of the driver quicker through it. */
function MiniMap({ map, a, b, styles, dist }: { map: CircuitMap; a: LapTrace; b: LapTrace; styles: CSSProperties[]; dist: number[] }) {
  const project = projector(map.rotation, map.points.map(p => p[0]), map.points.map(p => p[1]))
  const pts = map.points.map(([px, py]) => project(px, py))
  const length = dist[dist.length - 1]
  const at = (t: LapTrace, m: number) => interp(m, dist, t.time_s.slice(0, dist.length))
  const segs = Array.from({ length: MINI }, (_, k) => {
    const [m0, m1] = [k / MINI * length, (k + 1) / MINI * length]
    const ta = at(a, m1) - at(a, m0), tb = at(b, m1) - at(b, m0)
    const i0 = Math.floor(k / MINI * pts.length), i1 = Math.min(pts.length - 1, Math.ceil((k + 1) / MINI * pts.length))
    return { who: ta <= tb ? 0 : 1, d: 'M' + pts.slice(i0, i1 + 1).map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' L'), gain: Math.abs(ta - tb) }
  })
  const wins = [segs.filter(s => s.who === 0).length, segs.filter(s => s.who === 1).length]
  return <div className="cp-map">
    <svg className="circuit circuit-static cp-turn-map" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Who was quicker in each mini-sector">
      <g fill="none" strokeLinejoin="round" strokeLinecap="round">
        <path d={'M' + pts.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' L') + ' Z'} className="road-edge" strokeWidth="24"/>
        {segs.map((s, k) => <g key={k} className="tint" style={styles[s.who]}><path d={s.d} className="cp-mini" strokeWidth="12">
          <title>{`Stretch ${k + 1}: ${[a, b][s.who].driver.code} quicker by ${s.gain.toFixed(3)} s`}</title></path></g>)}
      </g>
    </svg>
    <p className="pace-legend cp-mini-key">{[a, b].map((t, k) => <span key={k} className="tint" style={styles[k]}><i className="cp-key cp-series"/>{t.driver.code} quicker in {wins[k]} of {MINI}</span>)}</p>
  </div>
}
