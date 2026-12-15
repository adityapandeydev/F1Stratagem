import type { CSSProperties } from 'react'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import type { EventRaceEvents, RaceEventDriver } from '../api/types/event-race-events'
import { count } from './Tyre'
import { tip } from '../ui/tip'

const ovLab = 'fill-muted text-[10.5px] font-semibold [.on_&]:fill-ink [.on_&]:font-extrabold'
const ovBarsHeadSpan = '[&:nth-last-child(-n+2)]:text-right'
const ovDualHB = 'font-bold last:pl-2 first:pr-2 first:text-right first:text-[#e5484d] [&&]:last:text-[#2f9e57]'
const ovDual = 'grid grid-cols-[1fr_1fr] items-center h-3'
const ovLost = 'gap-1.25 border-r-[1.5px] border-r-muted flex items-center h-full justify-end'
const ovDualSmall = 'text-muted text-[10.5px] tabular-nums'
const ovLostI = 'rounded-l-sm rounded-r-none h-2.25 bg-[#e5484d] opacity-85'
const ovMade = 'gap-1.25 flex items-center h-full'
const ovMadeI = 'rounded-l-none rounded-r-sm h-2.25 bg-(color:--series)'
const ovBarsHeadSpanClass = '[&:nth-last-child(-n+2)]:text-right [&&]:[&:nth-last-child(2)]:text-left'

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
  return <svg viewBox={`0 0 ${W} ${H}`} className="overflow-visible w-full h-auto" role="img" aria-label="Grid, lap 1 and finishing positions">
    {[['Grid', left], ['Lap 1', mid], ['Flag', right]].map(([t, x]) => <text key={t} x={x} y={12} textAnchor="middle" className="fill-muted text-[10.5px] font-bold tracking-[.1em] uppercase">{t}</text>)}
    {order.map(r => { const on = lit.has(r.driver.code), c = r.driver.code
      const pts = [[left, y(grid(r))], ...(r.lap1 != null ? [[mid, y(r.lap1)]] : []), ...(r.finish != null && !r.cause ? [[right, y(r.finish)]] : [])]
      return <g key={c} className={'tint cursor-pointer' + (on ? ' on' : '')} style={colour(r.driver.team.name, year)} onClick={() => pick(c)} {...tip({ who: c, side: r.cause ? undefined : change(grid(r) - (r.finish ?? grid(r))), steps: [[r.pit_lane_start ? 'Pit lane' : `P${grid(r)}`, 'grid'], [r.lap1 == null ? '–' : `P${r.lap1}`, 'after lap 1'], [r.cause ? 'Out' : `P${r.finish ?? '–'}`, 'finish']], foot: r.cause || undefined, go: 'follow this driver' })}>
        <polyline points={pts.map(p => p.join(',')).join(' ')} className="fill-none stroke-muted [stroke-opacity:.3] stroke-[number:1.2] [.on_&]:stroke-(color:--series) [.on_&]:[stroke-opacity:1] [.on_&]:stroke-[number:2.6]"/>
        {pts.map((p, k) => <circle key={k} cx={p[0]} cy={p[1]} r={on ? 4 : 2.5} className="fill-muted [fill-opacity:.5] [.on_&]:fill-(color:--series) [.on_&]:[fill-opacity:1]"/>)}
        <text x={left - 8} y={y(grid(r)) + 3.5} textAnchor="end" className={ovLab}>{r.pit_lane_start ? 'PL' : grid(r)} {c}</text>
        {r.finish != null && !r.cause ? <text x={right + 8} y={y(r.finish) + 3.5} className={ovLab}>{c} {r.finish}</text>
          : r.lap1 != null && <text x={mid + 6} y={y(r.lap1) - 5} className="fill-[#e5484d] text-[10px] font-bold">× {c}</text>}
      </g> })}
  </svg>
}

const change = (n: number) => n ? `${Math.abs(n)} ${Math.abs(n) === 1 ? 'place' : 'places'} ${n > 0 ? 'gained' : 'lost'}` : 'same place'

/** Per driver: passed by others to the left, passes made to the right, the places at the start and the net from passes. */
export function PassBars({ d, year, focus, pick }: { d: EventRaceEvents; year: number; focus: string; pick: (code: string) => void }) {
  const rows = d.drivers.filter(r => r.cause_group !== 'dns').map(r => ({ r, start: r.lap1 == null ? null : (r.pit_lane_start || !r.grid ? d.starters : r.grid) - r.lap1, net: r.passes_made - r.passes_lost }))
    .sort((a, b) => b.net - a.net || b.r.passes_made - a.r.passes_made)
  const max = Math.max(1, ...rows.flatMap(x => [x.r.passes_made, x.r.passes_lost]))
  return <div className="ov-bars">
    <div className="pb-1.5 gap-2.5 grid grid-cols-[22px_minmax(100px,150px)_minmax(0,1fr)_40px_40px] items-center text-muted text-[10.5px] font-bold tracking-[.08em] uppercase"><span className={ovBarsHeadSpan}/><span className={ovBarsHeadSpan}>Driver</span><span className="grid grid-cols-[1fr_1fr] [&:nth-last-child(-n+2)]:text-right"><b className={ovDualHB}>passed by others</b><b className={ovDualHB}>passes made</b></span><span className={ovBarsHeadSpan}>Start</span><span className={ovBarsHeadSpan}>Net</span></div>
    <ol>{rows.map(({ r, start, net }, i) => <li key={r.driver.number} className={'tint gap-2.5 rounded-md grid grid-cols-[22px_minmax(100px,150px)_minmax(0,1fr)_40px_40px] items-center min-h-6.25 text-[12.5px] cursor-pointer' + (focus === r.driver.code ? ' on' : '')} style={colour(r.driver.team.name, year)}
      onClick={() => pick(r.driver.code)} {...tip({ who: r.driver.code, side: teamDisplayName(r.driver.team.name, year), rows: [['Passes made', r.passes_made], ['Passed by others', r.passes_lost]], go: 'show every pass' })}>
      <span className="fl-num pit-n">{i + 1}</span>
      <span className="pace-team"><i className="bg-(color:--series)"/>{r.driver.code}<small>{teamDisplayName(r.driver.team.name, year)}</small></span>
      <span className={ovDual}>
        <span className={ovLost}>{r.passes_lost > 0 && <small className={ovDualSmall}>{r.passes_lost}</small>}<i className={ovLostI} style={{ width: `${r.passes_lost / max * 100}%` }}/></span>
        <span className={ovMade}><i className={ovMadeI} style={{ width: `${r.passes_made / max * 100}%` }}/>{r.passes_made > 0 && <small className={ovDualSmall}>{r.passes_made}</small>}</span>
      </span>
      <span className={'fl-num [&.re-down]:text-muted' + (start != null && start > 0 ? ' re-up' : start != null && start < 0 ? ' re-down' : '')}>{start == null ? '–' : signed(start)}</span>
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
    <div className="relative h-[calc(var(--rows)_*_14px_+_22px)]" style={{ '--rows': tall } as CSSProperties}>
      {d.neutral.filter(n => n.from_lap != null).map((n, k) => <i key={k} className={'-inset-y-0.5 absolute [&.sx-sc]:bg-[rgb(255_214_10/16%)] [&&]:[&.sx-vsc]:bg-[rgb(255_159_10/14%)] [&&&]:[&.sx-red]:bg-[rgb(229_72_77/18%)] sx-' + n.kind} {...tip({ who: NEUTRAL[n.kind], why: 'Passes on these laps are not counted.' })}
        style={{ left: `${x(n.from_lap!)}%`, width: `${((n.to_lap ?? n.from_lap!) - n.from_lap! + 1) / laps * 100}%` }}/>)}
      {by.map((list, k) => list.length > 0 && <span key={k} className="bottom-0 gap-0.5 absolute flex flex-col-reverse items-center" style={{ left: `${x(k + 1)}%`, width: `${100 / laps}%` }}>
        {[...list].sort((a, b) => Number(a.passer === focus) - Number(b.passer === focus)).map((p, j) => { const mine = focus && p.passer === focus
          return <i key={j} className={'ov-sq' + (mine ? ' on tint' : focus && p.passed === focus ? ' lost' : '')} style={mine ? colour(team(p.passer), year) : undefined}
            {...tip({ who: `Lap ${p.lap}`, big: `P${p.position}`, say: `${p.passer} passed ${p.passed}` })}>
            {mine && <b className="ov-tag left-[50%] bottom-[calc(100%_+_3px)] absolute transform-[translateX(-50%)] whitespace-nowrap text-[10px] font-[750] text-ink">on {p.passed} for P{p.position}</b>}</i> })}</span>)}
    </div>
    <div className="mt-1 relative h-4">{Array.from({ length: Math.floor(laps / step) + 1 }, (_, k) => Math.max(1, k * step)).map(l => <small className="absolute transform-[translateX(-50%)] text-muted text-[10.5px]" key={l} style={{ left: `${x(l)}%` }}>{l}</small>)}</div>
  </>
}

type SeasonDriver = { driver: { id: string; code: string; team: { name: string } }; races: number; passes_made: number; passes_lost: number; start_gained: number }

/** A season: each driver's passes made (right, team colour) against times passed (left), ranked by the net. */
export function SeasonPassBars({ rows, year }: { rows: SeasonDriver[]; year: number }) {
  const sorted = [...rows].sort((a, b) => (b.passes_made - b.passes_lost) - (a.passes_made - a.passes_lost))
  const max = Math.max(1, ...rows.flatMap(r => [r.passes_made, r.passes_lost]))
  return <div className="ov-bars">
    <div className="pb-1.5 gap-2.5 grid grid-cols-[minmax(90px,140px)_minmax(0,1fr)_44px] items-center text-muted text-[10.5px] font-bold tracking-[.08em] uppercase"><span className={ovBarsHeadSpanClass}>Driver</span><span className="grid grid-cols-[1fr_1fr] [&:nth-last-child(-n+2)]:text-right [&&]:[&:nth-last-child(2)]:text-left"><b className={ovDualHB}>← passed by others</b><b className={ovDualHB}>passes made →</b></span><span className={ovBarsHeadSpanClass}>Net</span></div>
    <ol>{sorted.map(r => <li key={r.driver.id} className="tint gap-2.5 rounded-md grid grid-cols-[minmax(90px,140px)_minmax(0,1fr)_44px] items-center min-h-6.25 text-[12.5px] cursor-default" style={colour(r.driver.team.name, year)}
      {...tip({ who: r.driver.code, side: count(r.races, 'race'), rows: [['Passes made', r.passes_made], ['Passed by others', r.passes_lost]] })}>
      <span className="pace-team"><i className="bg-(color:--series)"/>{r.driver.code}<small>{teamDisplayName(r.driver.team.name, year)}</small></span>
      <span className={ovDual}>
        <span className={ovLost}><small className={ovDualSmall}>{r.passes_lost}</small><i className={ovLostI} style={{ width: `${r.passes_lost / max * 100}%` }}/></span>
        <span className={ovMade}><i className={ovMadeI} style={{ width: `${r.passes_made / max * 100}%` }}/><small className={ovDualSmall}>{r.passes_made}</small></span>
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
    <div className="mt-3.5 gap-1 relative grid grid-cols-[repeat(var(--n),minmax(0,1fr))] h-45 items-end" style={{ '--n': gp.length } as CSSProperties}>
      <i className="inset-x-0 border-t-[1.5px] border-t-ink border-dashed absolute h-0 opacity-60 z-1" style={{ bottom: `${avg / max * 100}%` }} {...tip({ who: 'Season average', big: avg.toFixed(0), say: 'passes a race' })}/>
      {gp.map(r => <span className="gap-0.75 flex flex-col justify-end items-center h-full" key={r.event_key} {...tip({ who: name(r.event_key), big: String(r.passes), say: r.passes === 1 ? 'pass' : 'passes' })}><b className="text-[9.5px] text-muted font-[650]">{r.passes}</b><i className="rounded-t-sm rounded-b-none block w-full bg-[color-mix(in_srgb,#5b6cf0_75%,transparent)]" style={{ height: `${r.passes / max * 100}%` }}/></span>)}
    </div>
    <div className="mt-1 gap-1 grid grid-cols-[repeat(var(--n),minmax(0,1fr))]" style={{ '--n': gp.length } as CSSProperties}>{gp.map((r, k) => <small className="text-center text-muted text-[10px]" key={r.event_key}>{k + 1}</small>)}</div>
    <p className="pace-legend"><span><i className="rounded-none border-t-[1.5px] border-t-ink border-dashed w-4 h-0 bg-transparent"/>season average, {avg.toFixed(0)} a race</span><span className="pit-n">grands prix only</span></p>
  </>
}
