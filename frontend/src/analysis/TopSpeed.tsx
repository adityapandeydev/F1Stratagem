import { useState } from 'react'
import { Method } from '../ui/Method'
import { api, type LapSession } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, Loading } from '../ui/States'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { eventKey } from '../seasons/shared'
import { PickRace } from './RaceStory'
import { SortHead } from './CarProfile'
import type { RaceSummary } from '../api/types/season-races'
import type { TopSpeedDriver } from '../api/types/event-top-speeds'
import type { SeasonTopSpeed } from '../api/types/season-top-speeds'
import type { SeasonCornerEntry } from '../api/types/season-corners'

const SESSIONS: Record<string, LapSession> = { Qualifying: 'qualifying', 'Sprint qualifying': 'sprint_qualifying', Sprint: 'sprint', Race: 'race' }
const signed = (v: number, digits = 1) => (v > 0 ? '+' : v < 0 ? '−' : '±') + Math.abs(v).toFixed(digits)

export function TopSpeed({ year, round, races }: { year: number; round?: number; races: RaceSummary[] }) {
  if (year < 2018) return <Card className="champ-full" eyebrow="Top speed" title={`${year}`}><Empty>Speed-trap data starts in 2018.</Empty></Card>
  if (round == null) return <><SeasonTopSpeeds year={year}/><PickRace year={year} view="top-speed" races={races}/></>
  return <RaceTopSpeeds year={year} round={round} race={races.find(r => r.event.round === round)}/>
}

/** The season: each team's qualifying top speed against the median team, and the trade against corner speed. */
function SeasonTopSpeeds({ year }: { year: number }) {
  const [who, setWho] = useState<'Teams' | 'Drivers'>('Teams')
  const state = useApi(signal => api.seasonTopSpeeds(year, signal), [year])
  const corners = useApi(signal => api.seasonCorners(year, signal), [year])
  if (state.status === 'loading') return <Loading/>
  if (state.status === 'error') return <Card className="champ-full" eyebrow="Top speed" title={`${year} season`}><Empty>No qualifying top speeds for {year} yet.</Empty></Card>
  const rows = who === 'Teams' ? state.data.teams : state.data.drivers
  const lo = Math.min(...rows.map(r => r.delta_kmh)), hi = Math.max(...rows.map(r => r.delta_kmh))
  const span = Math.max(Math.abs(lo), Math.abs(hi), 1)
  const cornerRows = corners.status === 'ok' ? (who === 'Teams' ? corners.data.teams : corners.data.drivers) : []
  return <>
    <Card className="champ-full" eyebrow="Top speed" title={`${year} qualifying top speed`}>
      <div className="story-bar"><Segments label="Show" options={['Teams', 'Drivers'] as const} value={who} change={setWho}/></div>
      <ol className="ts-bars">{rows.map(r => {
        const name = r.driver ? r.driver.code : teamDisplayName(r.team.name, year)
        return <li key={r.driver?.id ?? r.team.id + r.team.name}>
          <span className="pace-team tint" style={colour(r.team.name, year)}><i/>{name}{r.driver && <small>{teamDisplayName(r.team.name, year)}</small>}</span>
          <span className="ts-axis"><i className={'tint ' + (r.delta_kmh >= 0 ? 'up' : 'down')} style={{ ...colour(r.team.name, year),
            width: `${Math.abs(r.delta_kmh) / span * 50}%`, left: r.delta_kmh >= 0 ? '50%' : `${50 - Math.abs(r.delta_kmh) / span * 50}%` }}/></span>
          <span className="fl-num">{signed(r.delta_kmh)} km/h</span>
          <span className="fl-num pit-n">best {Math.round(r.best)} · {r.sessions} sessions</span>
        </li>
      })}</ol>
      <Method>In each qualifying session, the {who === 'Teams' ? "team's" : "driver's"} highest speed at any of the four speed traps on
        a lap run more than 1 s behind the car ahead at every timing line (no tow), against the median {who === 'Teams' ? 'team' : 'driver'}'s;
        the figure is the average of those over the season, leaving out each one's best and worst session (+ = faster than the median).
        Laps within 107 % of the session's fastest.
        Top speed shows the car's straight-line trim (wing level and engine), not only its power.</Method>
    </Card>
    {cornerRows.length > 0 && <TradeCard year={year} rows={rows} corners={cornerRows} who={who}/>}
  </>
}

/** Straight-line speed against corner pace: low-drag cars sit right, high-downforce cars low. */
function TradeCard({ year, rows, corners, who }: { year: number; rows: SeasonTopSpeed[]; corners: SeasonCornerEntry[]; who: string }) {
  const pts = rows.flatMap(r => {
    const c = corners.find(x => r.driver ? x.driver?.id === r.driver.id : x.team.name === r.team.name)
    const g = c ? ['slow', 'medium', 'fast'].map(k => c.gap_pct[k as 'slow']).filter((v): v is number => v != null) : []
    return g.length ? [{ r, x: r.delta_kmh, y: g.reduce((a, b) => a + b, 0) / g.length }] : []
  })
  if (pts.length < 3) return null
  const [W, H, L, R, T, B] = [1400, 560, 90, 40, 30, 70]
  // ticks covering every point with a margin: first tick at or below the lowest, last at or above the highest
  const ticks = (lo: number, hi: number, n: number) => {
    const pad = (hi - lo || 1) * 0.06
    lo -= pad
    hi += pad
    const raw = (hi - lo) / n, mag = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(m => m >= raw)!
    const out: number[] = []
    for (let k = Math.floor(lo / step); k <= Math.ceil(hi / step); k++) out.push(+(k * step).toFixed(6))
    return out
  }
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y)
  const xt = ticks(Math.min(0, ...xs), Math.max(0, ...xs), 8), yt = ticks(Math.min(...ys), Math.max(...ys), 6)
  const [x0, x1, y0, y1] = [xt[0], xt[xt.length - 1], yt[0], yt[yt.length - 1]]
  const sx = (v: number) => L + (v - x0) / (x1 - x0 || 1) * (W - L - R), sy = (v: number) => T + (v - y0) / (y1 - y0 || 1) * (H - T - B)
  const name = (r: SeasonTopSpeed) => r.driver?.code ?? teamDisplayName(r.team.name, year)
  // labels beside their dots, moved apart where they would overlap (a thin line back to the dot when moved)
  const placed: { x: number; y: number; w: number; left: boolean; ly: number; r: SeasonTopSpeed; px: number; py: number }[] = []
  for (const p of [...pts].sort((a, b) => a.y - b.y)) {
    const px = sx(p.x), py = sy(p.y), w = name(p.r).length * 8.5 + 6, left = px + 12 + w > W - R
    const x = left ? px - 12 - w : px + 12
    let ly = py
    const hits = (y: number) => placed.some(q => Math.abs(q.ly - y) < 18 && x < q.x + q.w && q.x < x + w)
      || pts.some(o => o !== p && Math.abs(sy(o.y) - y) < 9 && sx(o.x) > x - 6 && sx(o.x) < x + w + 6)
    for (let k = 1; hits(ly) && k < 40; k++) ly = py + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 9
    placed.push({ x, y: py, w, left, ly, r: p.r, px, py })
  }
  return <Card className="champ-full" eyebrow="Top speed" title="Straights against corners">
    <svg className="ts-trade" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Qualifying top speed against the gap in corners">
      {xt.map(v => <g key={'x' + v}><line x1={sx(v)} x2={sx(v)} y1={T} y2={H - B} className={v === 0 ? 'ts-mid' : 'ts-grid'}/>
        <text x={sx(v)} y={H - B + 22} textAnchor="middle" className="cp-axis">{v === 0 ? '0 (median)' : signed(v, Number.isInteger(v) ? 0 : 1)}</text></g>)}
      {yt.map(v => <g key={'y' + v}><line x1={L} x2={W - R} y1={sy(v)} y2={sy(v)} className="ts-grid"/>
        <text x={L - 8} y={sy(v) + 4} textAnchor="end" className="cp-axis">{v.toFixed(v < 1 ? 2 : 1)} %</text></g>)}
      <text x={(L + W - R) / 2} y={H - 14} textAnchor="middle" className="cp-axis ts-title">Top speed against the median {who === 'Teams' ? 'team' : 'driver'} (km/h) — faster on the straights →</text>
      <text transform={`translate(22 ${(T + H - B) / 2}) rotate(-90)`} textAnchor="middle" className="cp-axis ts-title">↑ quicker in corners (gap to the quickest)</text>
      <text x={W - R - 6} y={T + 14} textAnchor="end" className="cp-axis ts-quad">quick on both</text>
      <text x={L + 6} y={H - B - 8} className="cp-axis ts-quad">slow on both</text>
      {placed.map(q => <g key={q.r.driver?.id ?? q.r.team.name} className="tint" style={colour(q.r.team.name, year)}>
        {Math.abs(q.ly - q.py) > 3 && <line x1={q.px} y1={q.py} x2={q.left ? q.x + q.w : q.x} y2={q.ly - 4} className="ts-leader"/>}
        <circle cx={q.px} cy={q.py} r={7} className="ts-dot"><title>{`${name(q.r)}: ${signed(q.r.delta_kmh)} km/h, corners ${pts.find(p => p.r === q.r)!.y.toFixed(2)} % off the quickest`}</title></circle>
        <text x={q.left ? q.x + q.w : q.x} y={q.ly + 4} textAnchor={q.left ? 'end' : 'start'} className="ts-label">{name(q.r)}</text>
      </g>)}
    </svg>
    <Method>Across: qualifying top speed against the median {who === 'Teams' ? 'team' : 'driver'} (km/h, as in the card above).
      Up: the typical gap through slow, medium and fast corners to the quickest (the average of the three Car profile columns; higher
      = closer to the quickest). A car trimmed for low drag sits to the right and lower; one with more wing to the left and higher; the
      best cars are high and to the right.</Method>
  </Card>
}

/** A session: each driver's top speed per lap, the laps behind another car marked. */
function RaceTopSpeeds({ year, round, race }: { year: number; round: number; race?: RaceSummary }) {
  const names = (race?.event.has_sprint ? ['Qualifying', 'Sprint qualifying', 'Sprint', 'Race'] : ['Qualifying', 'Race']) as (keyof typeof SESSIONS)[]
  const [session, setSession] = useState<keyof typeof SESSIONS>('Qualifying')
  const [by, setBy] = useState('free')
  const state = useApi(signal => api.topSpeeds(eventKey(year, round), SESSIONS[session], signal), [year, round, session])
  const bar = <div className="story-bar"><Segments label="Session" options={names} value={session} change={setSession}/></div>
  if (state.status === 'loading') return <>{bar}<Loading/></>
  if (state.status === 'error') return <>{bar}<Card className="champ-full" eyebrow="Top speed" title={session}><Empty>No speed-trap data for this session.</Empty></Card></>
  const quali = SESSIONS[session].includes('qualifying')
  const key = (r: TopSpeedDriver) => by === 'best' ? r.best : by === 'median' ? r.median : by === 'rpm' ? r.top_rpm ?? -1 : r.best_free ?? -1
  const rows = [...state.data.drivers].sort((a, b) => key(b) - key(a))
  const top = (f: (r: TopSpeedDriver) => number | null | undefined) => Math.max(...rows.map(r => f(r) ?? -Infinity))
  const all = rows.flatMap(r => r.speeds.map(s => s.speed))
  const lo = Math.min(...all), hi = Math.max(...all)
  return <>{bar}
    <Card className="champ-full" eyebrow="Top speed" title={`${session} top speeds`}>
      <div className="tg-table-wrap"><table className="tg-table ts-table">
        <thead><tr><th>#</th><th>Driver</th>
          <SortHead id="free" by={by} set={setBy}>Best, no tow</SortHead><SortHead id="best" by={by} set={setBy}>Best</SortHead>
          <SortHead id="median" by={by} set={setBy}>Median</SortHead>
          {quali && <SortHead id="rpm" by={by} set={setBy}>Gear, rpm</SortHead>}
          <th>Every lap</th></tr></thead>
        <tbody>{rows.map((r, k) => <tr key={r.driver.id}>
          <td className="fl-num">{k + 1}</td>
          <td><span className="pace-team tint" style={colour(r.driver.team.name, year)}><i/>{r.driver.code}<small>{teamDisplayName(r.driver.team.name, year)}</small></span></td>
          <td className={'fl-num' + (r.best_free != null && r.best_free === top(x => x.best_free) ? ' fl-best' : '') + (by === 'free' ? ' cp-sorted' : '')}>
            {r.best_free != null ? Math.round(r.best_free) : <span className="pit-n" title="Every counted lap was within 1 s of the car ahead">all towed</span>}</td>
          <td className={'fl-num' + (r.best === top(x => x.best) ? ' fl-best' : '') + (by === 'best' ? ' cp-sorted' : '')}>{Math.round(r.best)}</td>
          <td className={'fl-num' + (by === 'median' ? ' cp-sorted' : '')}>{Math.round(r.median)}</td>
          {quali && <td className={'fl-num' + (by === 'rpm' ? ' cp-sorted' : '')}>{r.top_gear != null ? `${r.top_gear} · ${Math.round(r.top_rpm ?? 0).toLocaleString()}` : <span className="pit-n" title="No measured lap for this driver (see Car profile)">—</span>}</td>}
          <td className="ts-strip-cell"><svg className="ts-strip" viewBox="0 0 300 18" preserveAspectRatio="none" role="img"
            aria-label={`${r.laps} laps, ${r.followed} behind another car`}>
            {r.speeds.map(s => <circle key={s.lap} cx={6 + (s.speed - lo) / Math.max(hi - lo, 1) * 288} cy={9} r={3.2}
              className={s.followed ? 'ts-towed' : 'ts-free'}><title>{`Lap ${s.lap}: ${Math.round(s.speed)} km/h${s.followed ? ', within 1 s of the car ahead' : ''}`}</title></circle>)}
          </svg><small className="pit-n">{r.laps} laps{r.followed ? `, ${r.followed} towed` : ''}</small></td>
        </tr>)}</tbody>
      </table></div>
      <p className="pace-legend"><span><i className="ts-key ts-free"/>clear air</span><span><i className="ts-key ts-towed"/>within 1 s of the car ahead</span>
        <span className="pit-n">strip: {Math.round(lo)}–{Math.round(hi)} km/h</span></p>
      <Method>Top speed: the highest of a lap's four speed traps (first and second intermediate, finish line, speed trap).
        No tow: laps more than 1 s behind the car ahead at every timing line; a tow{year <= 2025 ? ' (and DRS, in races)' : ''} can add 10 km/h
        or more. {quali ? 'Laps within 107 % of the session’s fastest. Gear and rpm: at the top speed of the driver’s measured lap (Car profile), from car telemetry.'
          : 'Green laps after the first, without a pit stop.'} Click a column to rank by it; the quickest in each column in purple.</Method>
    </Card>
  </>
}
