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
import type { EventCorners } from '../api/types/event-corners'

const tsTiles = 'gap-(--section-gap) grid grid-cols-4 [&&]:upto-900:grid-cols-2'
const tsGrid = 'stroke-line stroke-1 opacity-45'
const tsDot = 'fill-(color:--series) stroke-surface stroke-2'
const tsKey = 'mr-1.5 bg-ink fill-ink inline-block'
const tsKeyClass = 'mr-1.5 border-[1.3px] border-muted fill-none stroke-muted stroke-[number:1.3] inline-block'
const tsMid = 'stroke-muted stroke-1 [stroke-dasharray:4_4]'
const tsTowTrack = 'overflow-hidden rounded-[5px] h-2.5 bg-surface'
const tsTowTrackI = 'rounded-[5px] block h-full bg-(color:--series)'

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
  const teams = state.data.teams
  const quickest = teams.reduce((x, r) => r.delta_kmh > x.delta_kmh ? r : x, teams[0]), slowest = teams.reduce((x, r) => r.delta_kmh < x.delta_kmh ? r : x, teams[0])
  const record = teams.reduce((x, r) => r.best > x.best ? r : x, teams[0])
  return <>
    {teams.length > 1 && <div className={tsTiles}>
      <Tile label="Quickest on the straights" value={`${signed(quickest.delta_kmh)} km/h`} detail={`${teamDisplayName(quickest.team.name, year)} · against the median team`}/>
      <Tile label="Slowest on the straights" value={`${signed(slowest.delta_kmh)} km/h`} detail={`${teamDisplayName(slowest.team.name, year)} · against the median team`}/>
      <Tile label="Spread" value={`${(quickest.delta_kmh - slowest.delta_kmh).toFixed(1)} km/h`} detail="quickest team to slowest, typical session"/>
      <Tile label="Season's top speed" value={`${Math.round(record.best)} km/h`} detail={`${teamDisplayName(record.team.name, year)} · qualifying`}/>
    </div>}
    <Card className="champ-full" eyebrow="Top speed" title={`${year} qualifying top speed`}>
      <div className="story-bar"><Segments label="Show" options={['Teams', 'Drivers'] as const} value={who} change={setWho}/></div>
      <ol className="gap-1 grid">{rows.map(r => {
        const name = r.driver ? r.driver.code : teamDisplayName(r.team.name, year)
        return <li className="gap-2.5 grid grid-cols-[minmax(130px,1.2fr)_minmax(120px,2fr)_90px_150px] items-center" key={r.driver?.id ?? r.team.id + r.team.name}>
          <span className="pace-team tint" style={colour(r.team.name, year)}><i/>{name}{r.driver && <small>{teamDisplayName(r.team.name, year)}</small>}</span>
          <span className="border-l-0 relative h-3.5 before:left-[50%] before:-inset-y-0.75 before:border-l before:border-l-line before:absolute before:content-['']"><i className={'tint inset-y-0 absolute bg-(color:--series) [&.up]:rounded-l-none [&.up]:rounded-r-sm [&&]:[&.down]:rounded-l-sm [&&]:[&.down]:rounded-r-none ' + (r.delta_kmh >= 0 ? 'up' : 'down')} style={{ ...colour(r.team.name, year),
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
    <svg className="ts-trade w-full h-auto block" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Qualifying top speed against the gap in corners">
      {xt.map(v => <g key={'x' + v}><line x1={sx(v)} x2={sx(v)} y1={T} y2={H - B} className={`[&.ts-mid]:stroke-1 [&.ts-mid]:[stroke-dasharray:4_4] [&.ts-grid]:stroke-line [&.ts-grid]:stroke-1 [&.ts-grid]:opacity-45 [&&]:[&.ts-mid]:stroke-muted ${v === 0 ? 'ts-mid' : 'ts-grid'}`}/>
        <text x={sx(v)} y={H - B + 22} textAnchor="middle" className="cp-axis">{v === 0 ? '0 (median)' : signed(v, Number.isInteger(v) ? 0 : 1)}</text></g>)}
      {yt.map(v => <g key={'y' + v}><line x1={L} x2={W - R} y1={sy(v)} y2={sy(v)} className={`ts-grid ${tsGrid}`}/>
        <text x={L - 8} y={sy(v) + 4} textAnchor="end" className="cp-axis">{v.toFixed(v < 1 ? 2 : 1)} %</text></g>)}
      <text x={(L + W - R) / 2} y={H - 14} textAnchor="middle" className="cp-axis">Top speed against the median {who === 'Teams' ? 'team' : 'driver'} (km/h) — faster on the straights →</text>
      <text transform={`translate(22 ${(T + H - B) / 2}) rotate(-90)`} textAnchor="middle" className="cp-axis">↑ quicker in corners (gap to the quickest)</text>
      <text x={W - R - 6} y={T + 14} textAnchor="end" className="cp-axis italic opacity-80">quick on both</text>
      <text x={L + 6} y={H - B - 8} className="cp-axis italic opacity-80">slow on both</text>
      {placed.map(q => <g key={q.r.driver?.id ?? q.r.team.name} className="tint" style={colour(q.r.team.name, year)}>
        {Math.abs(q.ly - q.py) > 3 && <line x1={q.px} y1={q.py} x2={q.left ? q.x + q.w : q.x} y2={q.ly - 4} className="stroke-(color:--series) stroke-1 opacity-60"/>}
        <circle cx={q.px} cy={q.py} r={7} className={tsDot}><title>{`${name(q.r)}: ${signed(q.r.delta_kmh)} km/h, corners ${pts.find(p => p.r === q.r)!.y.toFixed(2)} % off the quickest`}</title></circle>
        <text x={q.left ? q.x + q.w : q.x} y={q.ly + 4} textAnchor={q.left ? 'end' : 'start'} className="fill-ink text-[14px]">{name(q.r)}</text>
      </g>)}
    </svg>
    <Method>Across: qualifying top speed against the median {who === 'Teams' ? 'team' : 'driver'} (km/h, as in the card above).
      Up: the typical gap through slow, medium and fast corners to the quickest (the average of the three Car profile columns; higher
      = closer to the quickest). A car trimmed for low drag sits to the right and lower; one with more wing to the left and higher; the
      best cars are high and to the right.</Method>
  </Card>
}

/** A session: headline tiles, every lap's top speed per driver (chart or table), top speed against corner speed, and the tow. */
function RaceTopSpeeds({ year, round, race }: { year: number; round: number; race?: RaceSummary }) {
  const names = (race?.event.has_sprint ? ['Qualifying', 'Sprint qualifying', 'Sprint', 'Race'] : ['Qualifying', 'Race']) as (keyof typeof SESSIONS)[]
  const [session, setSession] = useState<keyof typeof SESSIONS>('Qualifying')
  const [by, setBy] = useState('free')
  const [view, setView] = useState<'Chart' | 'Table'>('Chart')
  const id = SESSIONS[session]
  const quali = id === 'qualifying' || id === 'sprint_qualifying'
  const state = useApi(signal => api.topSpeeds(eventKey(year, round), id, signal), [year, round, id])
  const corners = useApi(signal => quali ? api.corners(eventKey(year, round), id as 'qualifying', signal) : Promise.resolve(null), [year, round, id])
  const bar = <div className="story-bar"><Segments label="Session" options={names} value={session} change={setSession}/></div>
  if (state.status === 'loading') return <>{bar}<Loading/></>
  if (state.status === 'error') return <>{bar}<Card className="champ-full" eyebrow="Top speed" title={session}><Empty>No speed-trap data for this session.</Empty></Card></>
  const key = (r: TopSpeedDriver) => by === 'best' ? r.best : by === 'median' ? r.median : by === 'rpm' ? r.top_rpm ?? -1 : r.best_free ?? -1
  const rows = [...state.data.drivers].sort((a, b) => key(b) - key(a))
  const top = (f: (r: TopSpeedDriver) => number | null | undefined) => Math.max(...rows.map(r => f(r) ?? -Infinity))
  const all = rows.flatMap(r => r.speeds.map(s => s.speed))
  const lo = Math.min(...all), hi = Math.max(...all)
  const steps = shades(rows)
  const tows = towGains(rows)
  const fastest = rows.reduce((a, r) => r.best > a.best ? r : a, rows[0])
  const fastestFree = rows.filter(r => r.best_free != null).reduce<TopSpeedDriver | null>((a, r) => !a || r.best_free! > a.best_free! ? r : a, null)
  const towed = rows.reduce((a, r) => a + r.followed, 0), laps = rows.reduce((a, r) => a + r.laps, 0)
  const scatter = corners.status === 'ok' && corners.data?.measured ? corners.data : null
  return <>{bar}
    <div className={tsTiles}>
      <Tile label="Top speed" value={`${Math.round(fastest.best)} km/h`} detail={`${fastest.driver.code} · ${teamDisplayName(fastest.driver.team.name, year)}${fastest.speeds.find(s => s.speed === fastest.best)?.followed ? ' · towed' : ''}`}/>
      <Tile label="Without a tow" value={fastestFree ? `${Math.round(fastestFree.best_free!)} km/h` : '–'} detail={fastestFree ? `${fastestFree.driver.code} · ${teamDisplayName(fastestFree.driver.team.name, year)}` : 'every lap towed'}/>
      <Tile label="Biggest tow" value={tows.length ? `${signed(tows[0].gain)} km/h` : '–'} detail={tows.length ? `${tows[0].r.driver.code} · ${tows[0].n} towed laps` : 'too few towed laps to compare'}/>
      <Tile label="Laps counted" value={String(laps)} detail={`${towed} within 1 s of the car ahead (${laps ? Math.round(towed / laps * 100) : 0} %)`}/>
    </div>
    <Card className="champ-full" eyebrow="Top speed" title={view === 'Chart' ? 'Every lap at the speed trap' : `${session} top speeds`}
      actions={<Segments label="View" options={['Chart', 'Table'] as const} value={view} change={setView}/>}>
      {view === 'Chart' ? <LapSwarm rows={rows} year={year} steps={steps} quali={quali} by={by} setBy={setBy} top={top}/> : <>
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
          <td className="min-w-55"><svg className="w-full h-4.5 block" viewBox="0 0 300 18" preserveAspectRatio="none" role="img"
            aria-label={`${r.laps} laps, ${r.followed} behind another car`}>
            {r.speeds.map(s => <circle key={s.lap} cx={6 + (s.speed - lo) / Math.max(hi - lo, 1) * 288} cy={9} r={3.2}
              className={`[&.ts-free]:fill-ink [&.ts-towed]:stroke-muted [&.ts-towed]:stroke-[number:1.3] [&&]:[&.ts-towed]:fill-none ${s.followed ? 'ts-towed' : 'ts-free'}`}><title>{`Lap ${s.lap}: ${Math.round(s.speed)} km/h${s.followed ? ', within 1 s of the car ahead' : ''}`}</title></circle>)}
          </svg><small className="pit-n">{r.laps} laps{r.followed ? `, ${r.followed} towed` : ''}</small></td>
        </tr>)}</tbody>
      </table></div>
      <p className="pace-legend"><span><i className={`ts-free ${tsKey}`}/>clear air</span><span><i className={`ts-towed ${tsKeyClass}`}/>within 1 s of the car ahead</span>
        <span className="pit-n">strip: {Math.round(lo)}–{Math.round(hi)} km/h</span></p></>}
      <Method>Top speed: the highest of a lap's four speed traps (first and second intermediate, finish line, speed trap).
        No tow: laps more than 1 s behind the car ahead at every timing line; a tow{year <= 2025 ? ' (and DRS, in races)' : ''} can add 10 km/h
        or more. {quali ? 'Laps within 107 % of the session’s fastest. Gear and rpm: at the top speed of the driver’s measured lap (Car profile), from car telemetry.'
          : 'Green laps after the first, without a pit stop.'} Click a column to rank by it; the quickest in each column in purple.</Method>
    </Card>
    {(() => {
      const gears = quali && rows.some(r => r.top_rpm != null)
      const cards = [scatter && <CornerTrade key="trade" d={scatter} rows={rows} year={year} steps={steps}/>,
        tows.length > 0 && <TowCard key="tow" tows={tows} year={year} steps={steps}/>,
        gears && (!scatter || !tows.length) && <GearCard key="gear" rows={rows} year={year} steps={steps}/>].filter(Boolean)
      return cards.length ? <div className={`[&.ts-two]:gap-(--section-gap) [&.ts-two]:grid [&.ts-two]:grid-cols-2 [&.ts-one]:grid [&.ts-one]:empty:hidden [&.ts-two]:empty:hidden [&&]:upto-1100:[&.ts-two]:grid-cols-[minmax(0,1fr)] ${cards.length > 1 ? 'ts-two' : 'ts-one'}`}>{cards.slice(0, 2)}</div> : null
    })()}
  </>
}

const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : null }

/** Each driver's shade of the team colour: the team's faster driver here first. */
function shades(rows: TopSpeedDriver[]) {
  const seen = new Map<string, number>(), out = new Map<string, number>()
  for (const r of rows) { const n = seen.get(r.driver.team.id) ?? 0; out.set(r.driver.id, n); seen.set(r.driver.team.id, n + 1) }
  return out
}

/** What a tow gave each driver: the median towed lap against the median lap in clear air, with at least 3 of each. */
function towGains(rows: TopSpeedDriver[]) {
  return rows.flatMap(r => {
    const t = r.speeds.filter(s => s.followed).map(s => s.speed), f = r.speeds.filter(s => !s.followed).map(s => s.speed)
    return t.length >= 3 && f.length >= 3 ? [{ r, gain: median(t)! - median(f)!, n: t.length }] : []
  }).sort((a, b) => b.gain - a.gain)
}

function Tile({ label, value, detail }: { label: string; value: string; detail: string }) {
  return <div className="card ts-tile"><p className="eyebrow">{label}</p><b className="text-[clamp(26px,2.6vw,36px)] font-light tracking-[-.04em] tabular-nums whitespace-nowrap">{value}</b><small className="text-muted text-[12.5px]">{detail}</small></div>
}

/** One row per driver: every lap's top speed on a shared scale, towed laps hollow, the clear-air median as a tick. */
function LapSwarm({ rows, year, steps, quali, by, setBy, top }: { rows: TopSpeedDriver[]; year: number; steps: Map<string, number>; quali: boolean;
  by: string; setBy: (v: string) => void; top: (f: (r: TopSpeedDriver) => number | null | undefined) => number }) {
  // the scale leaves out the slowest 3 % of laps (aborted or lifting laps), which sit at the left edge
  const all = rows.flatMap(r => r.speeds.map(s => s.speed)).sort((a, b) => a - b)
  const lo = Math.floor((all[Math.floor(all.length * 0.03)] ?? all[0]) - 2), hi = Math.ceil(all[all.length - 1] + 1)
  const x = (v: number) => Math.max(0, Math.min(100, (v - lo) / Math.max(hi - lo, 1) * 100))
  const tick = hi - lo > 40 ? 10 : 5
  const ticks = Array.from({ length: Math.floor(hi / tick) - Math.ceil(lo / tick) + 1 }, (_, i) => (Math.ceil(lo / tick) + i) * tick)
  const bestFree = top(r => r.best_free), best = top(r => r.best)
  return <div className="ts-swarm overflow-x-auto [--cols:minmax(110px,170px)_minmax(0,1fr)_62px_52px_84px]">
    <div className="ts-swarm-head pb-2 gap-3 grid grid-cols-[var(--cols)] items-center min-w-[640px] text-[11px]"><span/><span className="pace-legend"><span><i className={`ts-free ${tsKey}`}/>clear air</span>
      <span><i className={`ts-towed ${tsKeyClass}`}/>within 1 s of the car ahead</span><span><i className="mr-1.5 rounded-[1px] w-0.5 h-3 bg-ink inline-block"/>median in clear air</span></span>
      <SortHead id="free" by={by} set={setBy}>No tow</SortHead><SortHead id="best" by={by} set={setBy}>Best</SortHead>
      {quali ? <SortHead id="rpm" by={by} set={setBy}>Gear · rpm</SortHead> : <SortHead id="median" by={by} set={setBy}>Median</SortHead>}</div>
    <ol className="min-w-[640px]">{rows.map(r => {
      const free = median(r.speeds.filter(s => !s.followed).map(s => s.speed))
      return <li key={r.driver.id} className="tint gap-3 border-t border-t-[color-mix(in_srgb,var(--line)_50%,transparent)] grid grid-cols-[var(--cols)] items-center min-w-[640px] min-h-7.5" style={colour(r.driver.team.name, year, steps.get(r.driver.id))}>
        <span className="pace-team"><i className="bg-(color:--series)"/>{r.driver.code}<small>{teamDisplayName(r.driver.team.name, year)}</small></span>
        <span className="relative h-6.5" role="img" aria-label={`${r.laps} laps, ${r.followed} behind another car`}>
          {ticks.map(t => <i key={t} className="inset-y-0 absolute w-px bg-line opacity-50" style={{ left: `${x(t)}%` }}/>)}
          {r.speeds.map((s, k) => <i key={s.lap} className={'ml-[-3.5px] mt-[-3.5px] size-1.75 rounded-circle absolute bg-(color:--series) opacity-75 [&.towed]:bg-transparent [&.towed]:opacity-95 [&.towed]:[box-shadow:inset_0_0_0_1.5px_var(--series)]' + (s.followed ? ' towed' : '')} style={{ left: `${x(s.speed)}%`, top: `${50 + ((k % 3) - 1) * 22}%` }}
            title={`Lap ${s.lap}: ${Math.round(s.speed)} km/h${s.followed ? ', within 1 s of the car ahead' : ''}`}/>)}
          {free != null && <i className="-ml-px inset-y-0.75 rounded-[1px] absolute w-0.5 bg-ink" style={{ left: `${x(free)}%` }} title={`Median in clear air: ${Math.round(free)} km/h`}/>}
        </span>
        <span className={'fl-num' + (r.best_free != null && r.best_free === bestFree ? ' fl-best' : '')}>{r.best_free != null ? Math.round(r.best_free) : <small className="pit-n">all towed</small>}</span>
        <span className={'fl-num' + (r.best === best ? ' fl-best' : '')}>{Math.round(r.best)}</span>
        {quali ? <span className="fl-num pit-n">{r.top_gear != null ? `${r.top_gear} · ${Math.round(r.top_rpm ?? 0).toLocaleString('en-GB')}` : '–'}</span>
          : <span className="fl-num pit-n">{Math.round(r.median)}</span>}
      </li>
    })}</ol>
    <div className="ts-swarm-axis gap-3 grid grid-cols-[var(--cols)] items-center min-w-[640px]"><span/><span className="relative h-4.5">{ticks.map(t => <small className="absolute transform-[translateX(-50%)] text-muted text-[10.5px]" key={t} style={{ left: `${x(t)}%` }}>{t}</small>)}</span><span className="pit-n">km/h</span></div>
  </div>
}

/** Straight-line speed against corner speed in the session: each driver's best top speed without a tow against their average apex speed. */
function CornerTrade({ d, rows, year, steps }: { d: EventCorners; rows: TopSpeedDriver[]; year: number; steps: Map<string, number> }) {
  const turns = d.turns.filter(t => t.kind !== 'flat')
  const pts = rows.flatMap(r => {
    const k = d.drivers.findIndex(x => x.driver.code === r.driver.code)
    const v = k < 0 ? [] : turns.map(t => t.speeds[k]).filter((s): s is number => s != null)
    const sp = r.best_free ?? r.best
    return v.length >= turns.length * 0.7 ? [{ r, x: sp, y: v.reduce((a, b) => a + b, 0) / v.length }] : []
  })
  if (pts.length < 4) return null
  const [W, H, L, R, T, B] = [720, 470, 56, 24, 20, 46]
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y)
  const x0 = Math.min(...xs) - 1.5, x1 = Math.max(...xs) + 1.5, y0 = Math.min(...ys) - 1, y1 = Math.max(...ys) + 1
  const sx = (v: number) => L + (v - x0) / (x1 - x0) * (W - L - R), sy = (v: number) => H - B - (v - y0) / (y1 - y0) * (H - T - B)
  const mx = median(xs)!, my = median(ys)!
  // labels to the right of their dots, nudged apart vertically where they would overlap
  const placed: { p: typeof pts[number]; ly: number }[] = []
  for (const p of [...pts].sort((a, b) => sy(a.y) - sy(b.y))) {
    let ly = sy(p.y) + 4
    for (let k = 0; k < 30 && placed.some(q => Math.abs(q.ly - ly) < 12 && Math.abs(sx(q.p.x) - sx(p.x)) < 40); k++) ly += 6
    placed.push({ p, ly })
  }
  const xt: number[] = []; for (let v = Math.ceil(x0 / 2) * 2; v <= x1; v += 2) xt.push(v)
  const yt: number[] = []; for (let v = Math.ceil(y0 / 2) * 2; v <= y1; v += 2) yt.push(v)
  return <Card eyebrow="Straights against corners" title="Low drag or high downforce">
    <svg className="ts-trade w-full h-auto block" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Top speed against average apex speed">
      {xt.map(v => <g key={'x' + v}><line x1={sx(v)} x2={sx(v)} y1={T} y2={H - B} className={`ts-grid ${tsGrid}`}/><text x={sx(v)} y={H - B + 18} textAnchor="middle" className="cp-axis">{v}</text></g>)}
      {yt.map(v => <g key={'y' + v}><line x1={L} x2={W - R} y1={sy(v)} y2={sy(v)} className={`ts-grid ${tsGrid}`}/><text x={L - 8} y={sy(v) + 4} textAnchor="end" className="cp-axis">{v}</text></g>)}
      <line x1={sx(mx)} x2={sx(mx)} y1={T} y2={H - B} className={`ts-mid ${tsMid}`}/><line x1={L} x2={W - R} y1={sy(my)} y2={sy(my)} className={`ts-mid ${tsMid}`}/>
      <text x={W - R - 4} y={T + 12} textAnchor="end" className="cp-axis italic opacity-80">quick on both ↗</text>
      <text x={(L + W - R) / 2} y={H - 6} textAnchor="middle" className="cp-axis">best top speed without a tow, km/h →</text>
      <text transform={`translate(14 ${(T + H - B) / 2}) rotate(-90)`} textAnchor="middle" className="cp-axis">average apex speed, km/h →</text>
      {placed.map(({ p, ly }) => <g key={p.r.driver.id} className="tint" style={colour(p.r.driver.team.name, year, steps.get(p.r.driver.id))}>
        <circle cx={sx(p.x)} cy={sy(p.y)} r={7} className={tsDot}><title>{`${p.r.driver.code}: ${Math.round(p.x)} km/h, apex ${p.y.toFixed(1)} km/h`}</title></circle>
        <text x={sx(p.x) + 11} y={ly} className="fill-ink text-[14px]">{p.r.driver.code}</text></g>)}
    </svg>
    <Method>Across: the driver's best top speed on a lap without a tow (their best if every lap was towed). Up: the average apex speed over
      the session's corners on their measured lap (Car profile), flat-out turns left out. Dashed lines: the field's medians. Right: quicker on
      the straight; up: quicker through the corners.</Method>
  </Card>
}

/** What running within 1 s of another car added to each driver's top speed. */
function TowCard({ tows, year, steps }: { tows: ReturnType<typeof towGains>; year: number; steps: Map<string, number> }) {
  const max = Math.max(...tows.map(t => t.gain), 1)
  return <Card eyebrow="The tow" title="What the tow gave">
    <ol className="ts-tow">{tows.map((t, i) => <li key={t.r.driver.id} className="tint gap-2.5 grid grid-cols-[22px_minmax(110px,160px)_minmax(60px,1fr)_100px] items-center min-h-9" style={colour(t.r.driver.team.name, year, steps.get(t.r.driver.id))}>
      <span className="fl-num pit-n">{i + 1}</span>
      <span className="pace-team"><i className="bg-(color:--series)"/>{t.r.driver.code}<small>{teamDisplayName(t.r.driver.team.name, year)}</small></span>
      <span className={tsTowTrack}><i className={tsTowTrackI} style={{ width: `${Math.max(0, t.gain) / max * 100}%` }}/></span>
      <span className="fl-num">{signed(t.gain)} km/h<small className="pit-n text-[10.5px] block">{t.n} towed laps</small></span>
    </li>)}</ol>
    <Method>The median top speed on laps within 1 s of the car ahead at a timing line, minus the median on laps in clear air; drivers with at
      least 3 laps of each. A tow{year <= 2025 ? ' (and DRS, in races)' : ''} cuts the drag of the car behind.</Method>
  </Card>
}

/** Gear and engine speed at each driver's top speed on their measured lap: how each car is geared for the straight. */
function GearCard({ rows, year, steps }: { rows: TopSpeedDriver[]; year: number; steps: Map<string, number> }) {
  const r = rows.filter(x => x.top_rpm != null).sort((a, b) => b.top_rpm! - a.top_rpm!)
  const lo = Math.min(...r.map(x => x.top_rpm!)), hi = Math.max(...r.map(x => x.top_rpm!))
  return <Card eyebrow="Gearing" title="Gear and rpm at top speed" actions={<span className="pit-n">rpm · gear</span>}>
    <ol className="ts-tow ts-gear">{r.map((x, i) => <li key={x.driver.id} className="tint gap-2.5 grid grid-cols-[22px_minmax(110px,160px)_minmax(60px,1fr)_56px_50px] items-center min-h-6.5" style={colour(x.driver.team.name, year, steps.get(x.driver.id))}>
      <span className="fl-num pit-n">{i + 1}</span>
      <span className="pace-team"><i className="bg-(color:--series)"/>{x.driver.code}<small>{teamDisplayName(x.driver.team.name, year)}</small></span>
      <span className={tsTowTrack}><i className={tsTowTrackI} style={{ width: `${12 + (x.top_rpm! - lo) / Math.max(hi - lo, 1) * 88}%` }}/></span>
      <span className="fl-num">{Math.round(x.top_rpm!).toLocaleString('en-GB')}</span>
      <span className="fl-num pit-n" title={`best ${Math.round(x.best)} km/h`}>gear {x.top_gear ?? '–'}</span>
    </li>)}</ol>
    <Method>At the top speed of the driver's measured lap (Car profile), from car telemetry. A car reaching its top speed at high rpm is
      geared short, or is still pulling at the end of the straight; low rpm in top gear points to a long gear or a car that has run out of push.</Method>
  </Card>
}
