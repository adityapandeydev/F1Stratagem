import type { CSSProperties } from 'react'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import type { EventRaceEvents, RaceEventDriver } from '../api/types/event-race-events'
import { count } from './Tyre'

const signed = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '±') + Math.abs(v)
const NEUTRAL: Record<string, string> = { sc: 'Safety car', vsc: 'Virtual safety car', red: 'Red flag' }

/** Three columns: the grid, the end of lap 1 and the flag, a line per driver. The biggest movers (or the picked driver) in colour. */
export function GridFlag({ d, year, focus, pick }: { d: EventRaceEvents; year: number; focus: string; pick: (code: string) => void }) {
  const n = Math.max(d.starters, d.drivers.length)
  const W = 520, H = 40 + n * 22, top = 26, left = 70, right = W - 70, mid = (left + right) / 2
  const y = (p: number) => top + (p - 1) * (H - top - 14) / Math.max(1, n - 1)
  const grid = (r: RaceEventDriver) => r.pit_lane_start || !r.grid ? d.starters : r.grid
  const runners = d.drivers.filter(r => r.cause_group !== 'dns')
  const moved = [...runners].filter(r => r.finish != null).sort((a, b) => Math.abs(grid(b) - b.finish!) - Math.abs(grid(a) - a.finish!)).slice(0, 4).map(r => r.driver.code)
  const lit = new Set(focus ? [focus] : moved)
  const order = [...runners].sort((a, b) => Number(lit.has(a.driver.code)) - Number(lit.has(b.driver.code)))
  return <svg viewBox={`0 0 ${W} ${H}`} className="ov-slope" role="img" aria-label="Grid, lap 1 and finishing positions">
    {[['Grid', left], ['Lap 1', mid], ['Flag', right]].map(([t, x]) => <text key={t} x={x} y={12} textAnchor="middle" className="ov-col">{t}</text>)}
    {order.map(r => { const on = lit.has(r.driver.code), c = r.driver.code
      const pts = [[left, y(grid(r))], ...(r.lap1 != null ? [[mid, y(r.lap1)]] : []), ...(r.finish != null && !r.cause ? [[right, y(r.finish)]] : [])]
      return <g key={c} className={'tint' + (on ? ' on' : '')} style={colour(r.driver.team.name, year)} onClick={() => pick(c)}>
        <polyline points={pts.map(p => p.join(',')).join(' ')} className="ov-line"/>
        {pts.map((p, k) => <circle key={k} cx={p[0]} cy={p[1]} r={on ? 4 : 2.5} className="ov-dot"/>)}
        <text x={left - 8} y={y(grid(r)) + 3.5} textAnchor="end" className="ov-lab">{r.pit_lane_start ? 'PL' : grid(r)} {c}</text>
        {r.finish != null && !r.cause ? <text x={right + 8} y={y(r.finish) + 3.5} className="ov-lab">{c} {r.finish}</text>
          : r.lap1 != null && <text x={mid + 6} y={y(r.lap1) - 5} className="ov-out">× {c}</text>}
        <title>{c}: {r.pit_lane_start ? 'pit lane' : 'P' + grid(r)} → P{r.lap1 ?? '–'} after lap 1 → {r.cause ? r.cause : 'P' + (r.finish ?? '–')}</title>
      </g> })}
  </svg>
}

/** Per driver: passed by others to the left, passes made to the right, the places at the start and the net from passes. */
export function PassBars({ d, year, focus, pick }: { d: EventRaceEvents; year: number; focus: string; pick: (code: string) => void }) {
  const rows = d.drivers.filter(r => r.cause_group !== 'dns').map(r => ({ r, start: r.lap1 == null ? null : (r.pit_lane_start || !r.grid ? d.starters : r.grid) - r.lap1, net: r.passes_made - r.passes_lost }))
    .sort((a, b) => b.net - a.net || b.r.passes_made - a.r.passes_made)
  const max = Math.max(1, ...rows.flatMap(x => [x.r.passes_made, x.r.passes_lost]))
  return <div className="ov-bars">
    <div className="ov-bars-head"><span/><span>Driver</span><span className="ov-dual-h"><b>passed by others</b><b>passes made</b></span><span>Start</span><span>Net</span></div>
    <ol>{rows.map(({ r, start, net }, i) => <li key={r.driver.number} className={'tint' + (focus === r.driver.code ? ' on' : '')} style={colour(r.driver.team.name, year)}
      onClick={() => pick(r.driver.code)} title={`${r.driver.code}: ${count(r.passes_made, 'pass', 'passes')} made, passed ${r.passes_lost} times. Click to show every pass.`}>
      <span className="fl-num pit-n">{i + 1}</span>
      <span className="pace-team"><i/>{r.driver.code}<small>{teamDisplayName(r.driver.team.name, year)}</small></span>
      <span className="ov-dual">
        <span className="ov-lost">{r.passes_lost > 0 && <small>{r.passes_lost}</small>}<i style={{ width: `${r.passes_lost / max * 100}%` }}/></span>
        <span className="ov-made"><i style={{ width: `${r.passes_made / max * 100}%` }}/>{r.passes_made > 0 && <small>{r.passes_made}</small>}</span>
      </span>
      <span className={'fl-num' + (start != null && start > 0 ? ' re-up' : start != null && start < 0 ? ' re-down' : '')}>{start == null ? '–' : signed(start)}</span>
      <b className="fl-num">{signed(net)}</b>
    </li>)}</ol>
  </div>
}

/** Every pass as a square on its lap; the picked driver's passes highlighted and labelled. */
export function PassLaps({ d, focus, year }: { d: EventRaceEvents; focus: string; year: number }) {
  const laps = d.laps ?? Math.max(1, ...d.passes.map(p => p.lap))
  const by = Array.from({ length: laps }, (_, k) => d.passes.filter(p => p.lap === k + 1))
  const tall = Math.max(4, ...by.map(p => p.length))
  const x = (l: number) => (l - 1) / laps * 100
  const team = (code: string) => d.drivers.find(r => r.driver.code === code)?.driver.team.name
  const step = laps > 40 ? 10 : 5
  return <>
    <div className="ov-laps" style={{ '--rows': tall } as CSSProperties}>
      {d.neutral.filter(n => n.from_lap != null).map((n, k) => <i key={k} className={'sx-band sx-' + n.kind} title={`${NEUTRAL[n.kind]}: passes not counted`}
        style={{ left: `${x(n.from_lap!)}%`, width: `${((n.to_lap ?? n.from_lap!) - n.from_lap! + 1) / laps * 100}%` }}/>)}
      {by.map((list, k) => list.length > 0 && <span key={k} className="sx-col" style={{ left: `${x(k + 1)}%`, width: `${100 / laps}%` }}>
        {[...list].sort((a, b) => Number(a.passer === focus) - Number(b.passer === focus)).map((p, j) => { const mine = focus && p.passer === focus
          return <i key={j} className={'ov-sq' + (mine ? ' on tint' : focus && p.passed === focus ? ' lost' : '')} style={mine ? colour(team(p.passer), year) : undefined}
            title={`Lap ${p.lap}: ${p.passer} passed ${p.passed} for P${p.position}`}>
            {mine && <b className="ov-tag">on {p.passed} for P{p.position}</b>}</i> })}</span>)}
    </div>
    <div className="sx-stops-axis">{Array.from({ length: Math.floor(laps / step) + 1 }, (_, k) => Math.max(1, k * step)).map(l => <small key={l} style={{ left: `${x(l)}%` }}>{l}</small>)}</div>
  </>
}

type SeasonDriver = { driver: { id: string; code: string; team: { name: string } }; races: number; passes_made: number; passes_lost: number; start_gained: number }

/** A season: each driver's passes made (right, team colour) against times passed (left), ranked by the net. */
export function SeasonPassBars({ rows, year }: { rows: SeasonDriver[]; year: number }) {
  const sorted = [...rows].sort((a, b) => (b.passes_made - b.passes_lost) - (a.passes_made - a.passes_lost))
  const max = Math.max(1, ...rows.flatMap(r => [r.passes_made, r.passes_lost]))
  return <div className="ov-bars ov-season">
    <div className="ov-bars-head"><span>Driver</span><span className="ov-dual-h"><b>← passed by others</b><b>passes made →</b></span><span>Net</span></div>
    <ol>{sorted.map(r => <li key={r.driver.id} className="tint" style={colour(r.driver.team.name, year)}
      title={`${r.driver.code}: ${r.passes_made} made, passed ${r.passes_lost} times, ${count(r.races, 'race')}`}>
      <span className="pace-team"><i/>{r.driver.code}<small>{teamDisplayName(r.driver.team.name, year)}</small></span>
      <span className="ov-dual">
        <span className="ov-lost"><small>{r.passes_lost}</small><i style={{ width: `${r.passes_lost / max * 100}%` }}/></span>
        <span className="ov-made"><i style={{ width: `${r.passes_made / max * 100}%` }}/><small>{r.passes_made}</small></span>
      </span>
      <b className="fl-num">{signed(r.passes_made - r.passes_lost)}</b>
    </li>)}</ol>
  </div>
}

/** Passes on track at every race of the season, one bar each. */
export function PassesPerRace({ races, name }: { races: { event_key: string; session: string; passes: number }[]; name: (key: string) => string }) {
  const gp = races.filter(r => r.session !== 'sprint')
  const max = Math.max(1, ...gp.map(r => r.passes)), avg = gp.reduce((a, r) => a + r.passes, 0) / Math.max(1, gp.length)
  return <>
    <div className="ov-per" style={{ '--n': gp.length } as CSSProperties}>
      <i className="ov-avg" style={{ bottom: `${avg / max * 100}%` }} title={`Average ${avg.toFixed(0)} passes`}/>
      {gp.map(r => <span key={r.event_key} title={`${name(r.event_key)}: ${r.passes} passes`}><b>{r.passes}</b><i style={{ height: `${r.passes / max * 100}%` }}/></span>)}
    </div>
    <div className="ov-per-axis" style={{ '--n': gp.length } as CSSProperties}>{gp.map((r, k) => <small key={r.event_key}>{k + 1}</small>)}</div>
    <p className="pace-legend"><span><i className="ov-avg-key"/>season average, {avg.toFixed(0)} a race</span><span className="pit-n">grands prix only</span></p>
  </>
}
