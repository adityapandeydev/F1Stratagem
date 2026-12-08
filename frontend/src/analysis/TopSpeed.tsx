import { useState } from 'react'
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
      <p className="dir-foot">In each qualifying session, the {who === 'Teams' ? "team's" : "driver's"} highest speed at any of the four speed traps on
        a lap run more than 1 s behind the car ahead at every timing line (no tow), against the median {who === 'Teams' ? 'team' : 'driver'}'s;
        the figure is the median of those over the season (+ = faster than the median). Laps within 107 % of the session's fastest.
        Top speed shows the car's straight-line trim (wing level and engine), not only its power.</p>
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
  const [W, H, P] = [640, 340, 44]
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y)
  const [x0, x1] = [Math.min(...xs) - 0.5, Math.max(...xs) + 0.5], [y0, y1] = [Math.min(...ys) - 0.05, Math.max(...ys) + 0.05]
  const sx = (v: number) => P + (v - x0) / (x1 - x0) * (W - P - 16), sy = (v: number) => 14 + (v - y0) / (y1 - y0) * (H - P - 14)
  return <Card className="champ-full" eyebrow="Top speed" title="Straights against corners">
    <svg className="ts-trade" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Qualifying top speed against corner gap">
      <line x1={sx(0)} x2={sx(0)} y1={10} y2={H - P} className="cp-zero"/>
      <text x={W - 16} y={H - P + 28} textAnchor="end" className="cp-axis">faster on the straights →</text>
      <text x={P - 6} y={18} textAnchor="end" className="cp-axis" transform={`rotate(-90 ${P - 30} 18)`}>quicker in corners ↑</text>
      {pts.map(({ r, x, y }) => <g key={r.driver?.id ?? r.team.name} className="tint" style={colour(r.team.name, year)}>
        <circle cx={sx(x)} cy={sy(y)} r={6} className="ts-dot"><title>{`${r.driver?.code ?? teamDisplayName(r.team.name, year)}: ${signed(x)} km/h, corners ${signed(y, 2)} %`}</title></circle>
        <text x={sx(x) + 9} y={sy(y) + 4} className="ts-label">{r.driver?.code ?? teamDisplayName(r.team.name, year)}</text>
      </g>)}
    </svg>
    <p className="dir-foot">Across: qualifying top speed against the median {who === 'Teams' ? 'team' : 'driver'} (km/h, as above). Up: the
      typical gap through slow, medium and fast corners to the quickest (the average of the three Car profile columns, %; higher up =
      closer). A car trimmed for low drag sits right and lower; one with more wing sits left and higher; the best cars are both.</p>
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
      <p className="dir-foot">Top speed: the highest of a lap's four speed traps (first and second intermediate, finish line, speed trap).
        No tow: laps more than 1 s behind the car ahead at every timing line; a tow{year <= 2025 ? ' (and DRS, in races)' : ''} can add 10 km/h
        or more. {quali ? 'Laps within 107 % of the session’s fastest. Gear and rpm: at the top speed of the driver’s measured lap (Car profile), from car telemetry.'
          : 'Green laps after the first, without a pit stop.'} Click a column to rank by it; the quickest in each column in purple.</p>
    </Card>
  </>
}
