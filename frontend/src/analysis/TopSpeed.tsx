import { Hold } from '../motion/Hold'
import { Frames } from '../ui/Frames'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Method } from '../ui/Method'
import { tsDrag, tsGear, tsLaps, tsSeason, tsTow, tsTrim } from '../methods/car'
import { api, type LapSession } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty } from '../ui/States'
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
import { tip } from '../ui/tip'
import { barRight } from './bar'
import { TwoSided } from './TwoSided'
import { useFamilyNames } from './names'
import { raceTopSpeedTable, topSpeedTable, tradeTable } from './tables'

const tsTiles = 'gap-(--section-gap) grid grid-cols-4 [&&]:upto-900:grid-cols-2'
const tsGrid = 'stroke-line stroke-1 opacity-45'
const tsDot = 'fill-(color:--series) stroke-surface stroke-2'
const tsKey = 'mr-1.5 bg-ink fill-ink inline-block'
const tsKeyClass = 'mr-1.5 border-[1.3px] border-muted fill-none stroke-muted stroke-[number:1.3] inline-block'
const tsMid = 'stroke-muted stroke-1 [stroke-dasharray:4_4]'
const tsTowTrack = 'overflow-hidden rounded-[5px] h-2.5 bg-surface'
const tsTowTrackI = 'rounded-[5px] block h-full bg-(color:--series)'

const SESSIONS: Record<string, LapSession> = { Qualifying: 'qualifying', 'Sprint qualifying': 'sprint_qualifying', Sprint: 'sprint', Race: 'race' }
const signed = (v: number, digits = 1) => { const r = +v.toFixed(digits); return (r > 0 ? '+' : r < 0 ? '−' : '±') + Math.abs(r).toFixed(digits) }

export function TopSpeed({ year, round, races }: { year: number; round?: number; races: RaceSummary[] }) {
  if (year < 2018) return <Card className="champ-full" eyebrow="Top speed" title={`${year}`}><Empty>Speed-trap data starts in 2018.</Empty></Card>
  return <Hold id={round == null ? 'season' : `${year}-${round}`}>{round == null
    ? <><SeasonTopSpeeds year={year}/><PickRace year={year} view="top-speed" races={races}/></>
    : <RaceTopSpeeds year={year} round={round} race={races.find(r => r.event.round === round)}/>}</Hold>
}

/** The season: each team's qualifying top speed against the median team, and the trade against corner speed. */
function SeasonTopSpeeds({ year }: { year: number }) {
  const [who, setWho] = useState<'Teams' | 'Drivers'>('Teams')
  const state = useApi(signal => api.seasonTopSpeeds(year, signal), [year])
  const corners = useApi(signal => api.seasonCorners(year, signal), [year])
  if (state.status === 'loading') return <Frames of="top-speed" year={year}/>
  if (state.status === 'error') return <Card className="champ-full" eyebrow="Top speed" title={`${year} season`}><Empty>No qualifying top speeds for {year} yet.</Empty></Card>
  const rows = who === 'Teams' ? state.data.teams : state.data.drivers
  const highest = Math.round(Math.max(...rows.map(r => r.best))), steps = shades(state.data.drivers.flatMap(r => r.driver ? [{ driver: r.driver }] : []))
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
    <Card className="champ-full" eyebrow="Top speed" title={`${year} qualifying top speed`} table={topSpeedTable(rows, year)} actions={<Segments label="Show" options={['Teams', 'Drivers'] as const} value={who} change={setWho}/>}>
      <TwoSided year={year} thin={who === 'Drivers'} left="Slower than the median" right="Faster than the median" heads={['Highest', 'Sessions']} least={1} room={92}
        rows={rows.map(r => { const team = teamDisplayName(r.team.name, year), best = Math.round(r.best)
          return { key: r.driver?.id ?? r.team.id + r.team.name, team: r.team.name, step: r.driver ? steps.get(r.driver.id) : undefined, name: r.driver?.code ?? team, small: r.driver ? team : undefined,
            value: r.delta_kmh, label: `${signed(r.delta_kmh)} km/h`, figures: [String(best), String(r.sessions)], best: best === highest } })}/>
      <Method m={tsSeason} c={{ who }}/>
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
  return <Card className="champ-full" eyebrow="Top speed" title="Straights against corners" table={tradeTable(pts, p => name(p.r), p => [p.x, p.y], ['Top speed against the median (km/h)', 'Lost in corners (%)'], who === 'Teams' ? 'Team' : 'Driver')}>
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
        <circle cx={q.px} cy={q.py} r={7} className={tsDot} {...tip({ who: name(q.r), rows: [['Top speed', `${signed(q.r.delta_kmh)} km/h`], ['In the corners', `${pts.find(p => p.r === q.r)!.y.toFixed(2)} %`]], foot: 'against the median, and off the quickest in the corners' })}/>
        <text x={q.left ? q.x + q.w : q.x} y={q.ly + 4} textAnchor={q.left ? 'end' : 'start'} className="fill-ink text-[14px]">{name(q.r)}</text>
      </g>)}
    </svg>
    <Method m={tsTrim} c={{ who }}/>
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
  if (state.status === 'loading') return <>{bar}<Frames of="top-speed-race" year={year}/></>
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
  return <>{bar}
    <div className={tsTiles}>
      <Tile label="Top speed" value={`${Math.round(fastest.best)} km/h`} detail={`${fastest.driver.code} · ${teamDisplayName(fastest.driver.team.name, year)}${fastest.speeds.find(s => s.speed === fastest.best)?.followed ? ' · towed' : ''}`}/>
      <Tile label="Without a tow" value={fastestFree ? `${Math.round(fastestFree.best_free!)} km/h` : '–'} detail={fastestFree ? `${fastestFree.driver.code} · ${teamDisplayName(fastestFree.driver.team.name, year)}` : 'every lap towed'}/>
      <Tile label="Biggest tow" value={tows.length ? `${signed(tows[0].gain)} km/h` : '–'} detail={tows.length ? `${tows[0].r.driver.code} · ${tows[0].n} towed laps` : 'too few towed laps to compare'}/>
      <Tile label="Laps counted" value={String(laps)} detail={`${towed} within 1 s of the car ahead (${laps ? Math.round(towed / laps * 100) : 0} %)`}/>
    </div>
    <Card className="champ-full" eyebrow="Top speed" title={view === 'Chart' ? 'Every lap at the speed trap' : `${session} top speeds`} table={view === 'Chart' ? false : undefined}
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
            {r.best_free != null ? Math.round(r.best_free) : <span className="pit-n" {...tip({ who: 'Always in a tow', why: 'Every counted lap was within 1 s of the car ahead.' })}>all towed</span>}</td>
          <td className={'fl-num' + (r.best === top(x => x.best) ? ' fl-best' : '') + (by === 'best' ? ' cp-sorted' : '')}>{Math.round(r.best)}</td>
          <td className={'fl-num' + (by === 'median' ? ' cp-sorted' : '')}>{Math.round(r.median)}</td>
          {quali && <td className={'fl-num' + (by === 'rpm' ? ' cp-sorted' : '')}>{r.top_gear != null ? `${r.top_gear} · ${Math.round(r.top_rpm ?? 0).toLocaleString()}` : <span className="pit-n" {...tip({ why: 'No measured lap for this driver (see Car profile).' })}>—</span>}</td>}
          <td className="min-w-55"><svg className="w-full h-4.5 block" viewBox="0 0 300 18" preserveAspectRatio="none" role="img"
            aria-label={`${r.laps} laps, ${r.followed} behind another car`}>
            {r.speeds.map(s => <circle key={s.lap} cx={6 + (s.speed - lo) / Math.max(hi - lo, 1) * 288} cy={9} r={3.2}
              className={`[&.ts-free]:fill-ink [&.ts-towed]:stroke-muted [&.ts-towed]:stroke-[number:1.3] [&&]:[&.ts-towed]:fill-none ${s.followed ? 'ts-towed' : 'ts-free'}`} {...tip({ who: `Lap ${s.lap}`, side: r.driver.code, big: `${Math.round(s.speed)} km/h`, flag: s.followed ? 'Within 1 s of the car ahead' : undefined })}/>)}
          </svg><small className="pit-n">{r.laps} laps{r.followed ? `, ${r.followed} towed` : ''}</small></td>
        </tr>)}</tbody>
      </table></div>
      <p className="pace-legend"><span><i className={`ts-free ${tsKey}`}/>clear air</span><span><i className={`ts-towed ${tsKeyClass}`}/>within 1 s of the car ahead</span>
        <span className="pit-n">strip: {Math.round(lo)}–{Math.round(hi)} km/h</span></p></>}
      <Method m={tsLaps} c={{ year, quali }}/>
    </Card>
    {quali ? corners.status !== 'loading' && <QualifyingCards rows={rows} tows={tows} corners={corners.status === 'ok' ? corners.data : null} event={state.data.event.event_key} year={year} steps={steps}/>
      : tows.length > 0 ? <div className="ts-one grid"><TowCard tows={tows} year={year} steps={steps}/></div>
      : <Strip eyebrow="The tow" title="What the tow gave" method={<Method m={tsTow} c={{ year }}/>}><NotShown why="Not shown for this session.">No driver had at least 3 laps within 1 s of the car ahead and 3 in clear air to compare.</NotShown></Strip>}
  </>
}

const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : null }

/** Each driver's shade of the team colour: the team's faster driver here first. */
function shades(rows: Pick<TopSpeedDriver, 'driver'>[]) {
  const seen = new Map<string, number>(), out = new Map<string, number>()
  for (const r of rows) { const n = seen.get(r.driver.team.id) ?? 0; out.set(r.driver.id, n); seen.set(r.driver.team.id, n + 1) }
  return out
}

/** What a tow gave each driver: the median towed lap against the median lap in clear air, with at least 3 of each. */
function towGains(rows: TopSpeedDriver[]) {
  return rows.flatMap(r => {
    const t = r.speeds.filter(s => s.followed).map(s => s.speed), f = r.speeds.filter(s => !s.followed).map(s => s.speed)
    return t.length >= 3 && f.length >= 3 ? [{ r, gain: median(t)! - median(f)!, n: t.length, free: f.length }] : []
  }).sort((a, b) => b.gain - a.gain)
}

type Tow = ReturnType<typeof towGains>[number]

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
      <SortHead as="div" className="text-right font-medium" id="free" by={by} set={setBy}>No tow</SortHead><SortHead as="div" className="text-right font-medium" id="best" by={by} set={setBy}>Best</SortHead>
      {quali ? <SortHead as="div" className="text-right font-medium" id="rpm" by={by} set={setBy}>Gear · rpm</SortHead> : <SortHead as="div" className="text-right font-medium" id="median" by={by} set={setBy}>Median</SortHead>}</div>
    <ol className="min-w-[640px]">{rows.map(r => {
      const free = median(r.speeds.filter(s => !s.followed).map(s => s.speed))
      return <li key={r.driver.id} className="tint gap-3 border-t border-t-[color-mix(in_srgb,var(--line)_50%,transparent)] grid grid-cols-[var(--cols)] items-center min-w-[640px] min-h-7.5" style={colour(r.driver.team.name, year, steps.get(r.driver.id))}>
        <span className="pace-team"><i className="bg-(color:--series)"/>{r.driver.code}<small>{teamDisplayName(r.driver.team.name, year)}</small></span>
        <span className="relative h-6.5" role="img" aria-label={`${r.laps} laps, ${r.followed} behind another car`}>
          {ticks.map(t => <i key={t} className="inset-y-0 absolute w-px bg-line opacity-50" style={{ left: `${x(t)}%` }}/>)}
          {r.speeds.map((s, k) => <i key={s.lap} className={'ml-[-3.5px] mt-[-3.5px] size-1.75 rounded-circle absolute bg-(color:--series) opacity-75 [&.towed]:bg-transparent [&.towed]:opacity-95 [&.towed]:[box-shadow:inset_0_0_0_1.5px_var(--series)]' + (s.followed ? ' towed' : '')} style={{ left: `${x(s.speed)}%`, top: `${50 + ((k % 3) - 1) * 22}%` }}
            {...tip({ who: `Lap ${s.lap}`, side: r.driver.code, big: `${Math.round(s.speed)} km/h`, flag: s.followed ? 'Within 1 s of the car ahead' : undefined })}/>)}
          {free != null && <i className="-ml-px inset-y-0.75 rounded-[1px] absolute w-0.5 bg-ink" style={{ left: `${x(free)}%` }} {...tip({ who: r.driver.code, big: `${Math.round(free)} km/h`, say: 'median in clear air' })}/>}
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

/** What stands under the lap chart in qualifying: the car's trim beside its gearing; the gearing alone, with the reason, where corner
 *  speeds are not compared; and a strip for the tow, which only a driver or two has enough laps for here. */
function QualifyingCards({ rows, tows, corners, event, year, steps }: { rows: TopSpeedDriver[]; tows: Tow[]; corners: EventCorners | null; event: string; year: number; steps: Map<string, number> }) {
  const pts = corners?.measured ? cornerPoints(corners, rows) : []
  const trade = pts.length >= 4, gears = rows.some(r => r.top_rpm != null), wet = !!corners?.reason.startsWith('wet')
  return <>
    {(trade || gears) && <div className={trade && gears ? 'gap-(--section-gap) grid grid-cols-2 [&&]:upto-1100:grid-cols-[minmax(0,1fr)]' : 'grid'}>
      {trade && <CornerTrade pts={pts} year={year} steps={steps}/>}
      {gears && <GearCard rows={rows} leftOut={corners?.left_out ?? []} event={event} year={year} steps={steps} wide={!trade} wet={wet}/>}
    </div>}
    {tows.length > 0 && <TowStrip tows={tows} year={year} steps={steps}/>}
    {!trade && <Strip eyebrow="Straights against corners" title="Low drag or high downforce" method={<Method m={tsDrag}/>}>
      {wet ? <NotShown why="Not shown for this session: it was wet.">Corner speeds are only compared in the dry, because in the rain they say more about the water than about the car.</NotShown>
        : <NotShown why="Not shown for this session.">Fewer than four drivers have both a top speed and measured corner speeds.</NotShown>}</Strip>}
  </>
}

/** A card of one or two lines across the page. */
function Strip({ eyebrow, title, method, children }: { eyebrow: string; title: string; method: ReactNode; children: ReactNode }) {
  return <section className="card grid grid-cols-[230px_minmax(0,1fr)_auto] gap-x-7.5 gap-y-3 items-center [&&]:py-4.5 upto-800:grid-cols-[minmax(0,1fr)]">
    <div><p className="eyebrow">{eyebrow}</p><h2 className="mt-0.5 text-[17px] font-[650] tracking-[-.01em]">{title}</h2></div>
    <div className="min-w-0">{children}</div>
    <div className="[&>div]:mt-0">{method}</div>
  </section>
}
const NotShown = ({ why, children }: { why: string; children: ReactNode }) => <p className="text-[13.5px] text-muted leading-normal"><b className="block text-ink font-[650]">{why}</b>{children}</p>

/** Each driver with a top speed and an apex speed in at least 70 % of the corners. */
function cornerPoints(d: EventCorners, rows: TopSpeedDriver[]) {
  const turns = d.turns.filter(t => t.kind !== 'flat')
  return rows.flatMap(r => {
    const k = d.drivers.findIndex(x => x.driver.code === r.driver.code)
    const v = k < 0 ? [] : turns.map(t => t.speeds[k]).filter((s): s is number => s != null)
    return v.length >= turns.length * 0.7 ? [{ r, x: r.best_free ?? r.best, y: v.reduce((a, b) => a + b, 0) / v.length }] : []
  })
}

/** The drivers of a session by their best top speed and their average speed in corners, in a chart 720 wide and as high as asked. */
function TradeChart({ pts, year, steps, H, className }: { pts: ReturnType<typeof cornerPoints>; year: number; steps: Map<string, number>; H: number; className: string }) {
  const [W, L, R, T, B] = [720, 56, 24, 20, 46]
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
  return <svg className={className} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Top speed against average apex speed">
      {xt.map(v => <g key={'x' + v}><line x1={sx(v)} x2={sx(v)} y1={T} y2={H - B} className={`ts-grid ${tsGrid}`}/><text x={sx(v)} y={H - B + 18} textAnchor="middle" className="cp-axis">{v}</text></g>)}
      {yt.map(v => <g key={'y' + v}><line x1={L} x2={W - R} y1={sy(v)} y2={sy(v)} className={`ts-grid ${tsGrid}`}/><text x={L - 8} y={sy(v) + 4} textAnchor="end" className="cp-axis">{v}</text></g>)}
      <line x1={sx(mx)} x2={sx(mx)} y1={T} y2={H - B} className={`ts-mid ${tsMid}`}/><line x1={L} x2={W - R} y1={sy(my)} y2={sy(my)} className={`ts-mid ${tsMid}`}/>
      <text x={W - R - 4} y={T + 12} textAnchor="end" className="cp-axis italic opacity-80">quick on both ↗</text>
      <text x={(L + W - R) / 2} y={H - 6} textAnchor="middle" className="cp-axis">best top speed without a tow, km/h →</text>
      <text transform={`translate(14 ${(T + H - B) / 2}) rotate(-90)`} textAnchor="middle" className="cp-axis">average apex speed, km/h →</text>
      {placed.map(({ p, ly }) => <g key={p.r.driver.id} className="tint" style={colour(p.r.driver.team.name, year, steps.get(p.r.driver.id))}>
        <circle cx={sx(p.x)} cy={sy(p.y)} r={7} className={tsDot} {...tip({ who: p.r.driver.code, rows: [['Top speed', `${Math.round(p.x)} km/h`], ['Average apex', `${p.y.toFixed(1)} km/h`]] })}/>
        <text x={sx(p.x) + 11} y={ly} className="fill-ink text-[14px]">{p.r.driver.code}</text></g>)}
    </svg>
}

/** Straight-line speed against corner speed in the session: each driver's best top speed without a tow against their average apex speed.
 *  The chart takes the height of the card beside it. */
function CornerTrade({ pts, year, steps }: { pts: ReturnType<typeof cornerPoints>; year: number; steps: Map<string, number> }) {
  const box = useRef<HTMLDivElement>(null)
  const [H, setH] = useState(890)
  useLayoutEffect(() => {
    const el = box.current!, read = () => { if (el.clientWidth) setH(Math.round(720 * el.clientHeight / el.clientWidth)) }
    const watch = new ResizeObserver(read)
    read(); watch.observe(el)
    return () => watch.disconnect()
  }, [])
  return <Card className="flex flex-col" eyebrow="Straights against corners" title="Low drag or high downforce" table={tradeTable(pts, p => p.r.driver.code, p => [p.x, p.y], ['Best top speed without a tow (km/h)', 'Average speed in corners (km/h)'])}>
    <div ref={box} data-screen="" className="relative flex-1 min-h-100 upto-1100:flex-none upto-1100:aspect-[720/470] upto-1100:min-h-0"><TradeChart pts={pts} year={year} steps={steps} H={H} className="absolute inset-0 size-full"/></div>
    {/* a picture has its own room: the chart lies flat in it */}
    <div className="hidden [.sp-slot_&]:block"><TradeChart pts={pts} year={year} steps={steps} H={470} className="w-full block"/></div>
    <Method m={tsDrag}/>
  </Card>
}

/** What running within 1 s of another car added to each driver's top speed. */
function TowCard({ tows, year, steps }: { tows: Tow[]; year: number; steps: Map<string, number> }) {
  const max = Math.max(...tows.map(t => t.gain), 1)
  return <Card eyebrow="The tow" title="What the tow gave">
    <ol className="ts-tow">{tows.map((t, i) => <li key={t.r.driver.id} className="tint gap-2.5 grid grid-cols-[22px_minmax(110px,160px)_minmax(60px,1fr)_100px] items-center min-h-9" style={colour(t.r.driver.team.name, year, steps.get(t.r.driver.id))}>
      <span className="fl-num pit-n">{i + 1}</span>
      <span className="pace-team"><i className="bg-(color:--series)"/>{t.r.driver.code}<small>{teamDisplayName(t.r.driver.team.name, year)}</small></span>
      <span className={tsTowTrack}><i className={tsTowTrackI} style={{ width: `${Math.max(0, t.gain) / max * 100}%` }}/></span>
      <span className="fl-num">{signed(t.gain)} km/h<small className="pit-n text-[10.5px] block">{t.n} towed laps</small></span>
    </li>)}</ol>
    <Method m={tsTow} c={{ year }}/>
  </Card>
}

/** The same in qualifying, where only a driver or two has the laps: one line each. */
function TowStrip({ tows, year, steps }: { tows: Tow[]; year: number; steps: Map<string, number> }) {
  const max = Math.max(...tows.map(t => t.gain), 1)
  return <Strip eyebrow="The tow" title="What the tow gave" method={<Method m={tsTow} c={{ year }}/>}>
    <ol>{tows.map(t => <li key={t.r.driver.id} className="tint grid grid-cols-[150px_minmax(0,1fr)_220px] gap-x-4 items-center min-h-7.5 text-[13.5px] upto-800:grid-cols-[minmax(0,1fr)_auto] upto-800:py-1.5" style={colour(t.r.driver.team.name, year, steps.get(t.r.driver.id))}>
      <span className="pace-team"><i/>{t.r.driver.code}<small>{teamDisplayName(t.r.driver.team.name, year)}</small></span>
      <span className="relative h-7.5 upto-800:col-span-2 upto-800:row-[2]">
        <span className={`${barRight} left-0 h-2.5`} style={{ width: `calc(${Math.max(0, t.gain) / max} * (100% - 96px))` }}/>
        <b className="absolute top-1/2 -translate-y-1/2 text-[12.5px] font-bold tabular-nums whitespace-nowrap" style={{ left: `calc(${Math.max(0, t.gain) / max} * (100% - 96px) + 10px)` }}>{signed(t.gain)} km/h</b></span>
      <span className="text-[12.5px] text-muted">{t.n} laps in a tow, {t.free} in clear air</span>
    </li>)}</ol>
    <p className="mt-1 text-[12.5px] text-muted">{tows.length === 1 ? 'The only driver' : `The only ${tows.length} drivers`} with at least 3 laps of each kind in this session.</p>
  </Strip>
}

const rpm = (v: number) => Math.round(v).toLocaleString('en-GB')
const nth = (n: number) => n + (n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th')

/** The field on a rev counter: each car a thin line where it runs at its top speed. */
function RevCounter({ cars, year, steps }: { cars: TopSpeedDriver[]; year: number; steps: Map<string, number> }) {
  const high = cars[0].top_rpm!, low = cars[cars.length - 1].top_rpm!
  const from = Math.min(10000, Math.floor(low / 500) * 500), to = Math.max(12000, Math.ceil(high / 500) * 500)
  const at = (v: number, r: number) => { const a = Math.PI * (1 - (v - from) / (to - from) * .999); return [120 + Math.cos(a) * r, 104 - Math.sin(a) * r] as const }
  const arc = (a: number, b: number) => `M${at(a, 92)} A92,92 0 0 1 ${at(b, 92)}`
  return <svg viewBox="0 0 240 116" className="w-full block overflow-visible" role="img" aria-label={`Engine speed at top speed, from ${rpm(low)} to ${rpm(high)} rpm`}>
    <path d={arc(from, to)} className="fill-none stroke-line stroke-12"/>
    <path d={arc(low, high)} className="fill-none stroke-ink stroke-12 [stroke-opacity:.16]"/>
    {Array.from({ length: (to - from) / 500 + 1 }, (_, i) => from + i * 500).map(v => { const [x1, y1] = at(v, 80), [x2, y2] = at(v, 85), [x, y] = at(v, 68)
      return <g key={v}><line x1={x1} y1={y1} x2={x2} y2={y2} className="stroke-quiet"/><text x={x} y={y + 4} textAnchor="middle" className="fill-muted text-[10.5px]">{v / 1000}</text></g> })}
    {[...cars].reverse().map(c => { const [x1, y1] = at(c.top_rpm!, 86), [x2, y2] = at(c.top_rpm!, 104)
      return <line key={c.driver.id} x1={x1} y1={y1} x2={x2} y2={y2} className="tint stroke-(color:--series) stroke-[2.2] [stroke-linecap:round]" style={colour(c.driver.team.name, year, steps.get(c.driver.id))}
        {...tip({ who: c.driver.code, big: `${rpm(c.top_rpm!)} rpm`, say: c.top_gear != null ? `in ${nth(c.top_gear)} gear` : undefined })}/> })}
    <text x="120" y="100" textAnchor="middle" className="fill-muted text-[10.5px]">thousand rpm</text>
  </svg>
}

/** Gear and engine speed at each driver's top speed on their measured lap: how each car is geared for the straight. `wide`: alone on its row. */
function GearCard({ rows, leftOut, event, year, steps, wide, wet }: { rows: TopSpeedDriver[]; leftOut: string[]; event: string; year: number; steps: Map<string, number>; wide: boolean; wet: boolean }) {
  const names = useFamilyNames(event)
  const cars = rows.filter(x => x.top_rpm != null).sort((a, b) => b.top_rpm! - a.top_rpm!)
  const first = cars[0], last = cars[cars.length - 1], high = first.top_rpm!, low = last.top_rpm!
  const step = [50, 100, 200, 500, 1000].find(s => (high - low) / s <= 4) ?? 2000
  const from = low - Math.max(high - low, 100) * .16, share = (v: number) => (v - from) / (high - from)
  const ticks = Array.from({ length: Math.floor(high / step) - Math.ceil(from / step) + 1 }, (_, i) => (Math.ceil(from / step) + i) * step)
  const left = (v: number) => `calc(${share(v)} * (100% - 64px))`
  // the gear most cars are in; any other stands out
  const inGear = (g: number | null) => cars.filter(c => c.top_gear === g).length
  const usual = cars.reduce((g, c) => inGear(c.top_gear) > inGear(g) ? c.top_gear : g, first.top_gear)
  // drivers with no figure, by reason ("GAS: their best clean lap …"), also those with no counted lap at all
  const why = new Map<string, string[]>(), measured = new Set(cars.map(c => c.driver.code))
  const reasons = new Map(leftOut.map(t => { const k = t.indexOf(': '); return [t.slice(0, k), t.slice(k + 2)] as const }))
  for (const code of new Set([...rows.map(r => r.driver.code), ...reasons.keys()])) if (!measured.has(code)) { const k = reasons.get(code) ?? 'no measured lap'; why.set(k, [...why.get(k) ?? [], code]) }
  const row = 'grid grid-cols-[18px_138px_minmax(0,1fr)_30px] gap-x-2.5 items-center upto-700:grid-cols-[18px_52px_minmax(0,1fr)_30px]'
  const name = (c: TopSpeedDriver) => names.get(c.driver.id) ?? c.driver.code
  return <Card eyebrow="Gearing" title="Gear and rpm at top speed" table={raceTopSpeedTable(cars, year)} actions={wet && <span className="inline-flex px-3.25 py-1.5 rounded-pill border border-[color-mix(in_srgb,#4aa8ff_45%,transparent)] bg-[color-mix(in_srgb,#4aa8ff_10%,transparent)] text-[12px] font-[650] text-[#4aa8ff] light:text-[#1769b5]">Wet session</span>}>
    <div className={wide ? 'grid grid-cols-[minmax(0,372px)_minmax(0,1fr)] gap-6.5 upto-900:grid-cols-[minmax(0,1fr)]' : ''}>
      <div className={'grid items-center rounded-[22px] border border-line bg-surface-2 ' + (wide ? 'gap-4 content-center text-center px-6.5 py-6' : 'mb-3.5 grid-cols-[minmax(0,250px)_minmax(0,1fr)] gap-6.5 px-5.5 pt-3.5 pb-3 upto-560:grid-cols-[minmax(0,1fr)] upto-560:text-center')}>
        <div className="w-full max-w-80 mx-auto"><RevCounter cars={cars} year={year} steps={steps}/></div>
        <div><p className="eyebrow">Highest revs</p>
          <b className="block text-[40px] font-light tracking-[-.035em] leading-[1.1] tabular-nums">{rpm(high)}<small className="ml-1.25 text-[15px] tracking-normal text-muted">rpm</small></b>
          <p className="text-[12.5px] text-muted"><b className="font-[650] text-ink">{name(first)}</b>{first.top_gear != null && `, ${nth(first.top_gear)} gear`}</p>
          <p className="mt-2 text-[12.5px] text-muted">Lowest: <b className="font-[650] text-ink">{name(last)}</b>, {rpm(low)}{last.top_gear != null && ` in ${nth(last.top_gear)}`}</p></div>
      </div>
      <div><ol>
        <li className={`${row} h-5.5 text-[11px] text-quiet`}><span/><span/><span className="relative h-full">{ticks.map(t => <span key={t} className="absolute top-0.75 -translate-x-1/2 tabular-nums upto-700:even:hidden" style={{ left: left(t) }}>{rpm(t)}</span>)}</span><span className="text-right">Gear</span></li>
        {cars.map((c, i) => <li key={c.driver.id} className={`tint ${row} h-7 text-[13px]`} style={colour(c.driver.team.name, year, steps.get(c.driver.id))}>
          <small className="text-[11.5px] text-quiet text-right tabular-nums">{i + 1}</small>
          <span className="pace-team [&&]:font-bold"><i/>{c.driver.code}<small className="upto-700:hidden">{teamDisplayName(c.driver.team.name, year)}</small></span>
          <span className="relative h-full">{ticks.map(t => <i key={t} className="absolute inset-y-0 w-px bg-line" style={{ left: left(t) }}/>)}
            <span className={`${barRight} left-0 h-2.5`} style={{ width: left(c.top_rpm!) }}/>
            <b className="absolute top-1/2 -translate-y-1/2 text-[12.5px] font-bold tabular-nums" style={{ left: `calc(${share(c.top_rpm!)} * (100% - 64px) + 9px)` }}>{rpm(c.top_rpm!)}</b></span>
          <span className={'justify-self-end w-6 h-5.25 rounded-[7px] border bg-surface grid place-items-center text-[12px] font-bold tabular-nums ' + (c.top_gear !== usual ? 'border-[#d99a00] text-[#f2a900] light:text-[#a87400]' : 'border-line')}
            {...tip({ who: c.driver.code, big: `${Math.round(c.best)} km/h`, say: 'best speed' })}>{c.top_gear ?? '–'}</span>
        </li>)}</ol>
        {why.size > 0 && <p className="mt-3 pt-2.75 border-t border-line text-[12.5px] text-muted"><b className="font-[650] text-ink">Not measured:</b> {[...why].map(([k, codes]) => `${codes.join(', ')} (${k})`).join('; ')}.</p>}
      </div>
    </div>
    <Method m={tsGear}/>
  </Card>
}
