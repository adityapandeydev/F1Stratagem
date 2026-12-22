import { useMemo, useState, type CSSProperties } from 'react'
import { Link, useNavigate } from 'react-router'
import type { CircuitRace, HistoryCircuit, LayoutSpan } from '../api/types/history-circuit'
import { count } from '../analysis/Tyre'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { circuitYears } from '../methods/history'
import { shortName } from '../seasons/shared'
import { sheet } from '../share/sheet'
import { inkOn, teamDisplayName } from '../theme/teamColours'
import { Card } from '../ui/Card'
import { Drawing } from '../ui/Drawing'
import { Method } from '../ui/Method'
import { usePhone } from '../ui/phone'
import { Empty } from '../ui/States'
import { tip } from '../ui/tip'
import { useWidth } from '../ui/width'

const TYPE: Record<string, string> = { street: 'street circuit', race: 'permanent circuit', road: 'road circuit' }
const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const span = (a: number, b: number) => a === b ? String(a) : `${a}–${b}`
/** "albert_park/2022" -> "2022 layout", "monaco/monaco-5" (F1DB) -> "Layout 5". */
export function layoutName(id: string) {
  const part = id.split('/')[1] ?? id, f1db = part.match(/-(\d+)$/)
  if (f1db && !/^pre-/.test(part)) return 'Layout ' + f1db[1]
  if (/^\d{4}$/.test(part)) return part + ' layout'
  if (/^pre-\d{4}$/.test(part)) return 'Before ' + part.slice(4)
  return part === 'grand_prix' ? 'Grand Prix layout' : sentence(part.replace(/[_-]+/g, ' '))
}
const winners = (r: CircuitRace) => r.winners.map(w => w.driver.family_name).join(', ')
const fromPole = (r: CircuitRace) => r.pole != null && r.winners.some(w => w.driver.id === r.pole!.driver.id)
const paint = (r: CircuitRace) => { const team = r.winners[0]?.constructor.name ?? ''
  return { ...colour(team, r.season), '--ink-dark': inkOn(team, r.season, 'dark'), '--ink-light': inkOn(team, r.season, 'light') } as CSSProperties }
const about = (r: CircuitRace) => tip({ who: `${r.season} ${shortName(r.name)}`, big: r.winners.map(w => `${w.driver.given_name} ${w.driver.family_name}`).join(' and ') || undefined, say: r.winners.length ? teamDisplayName(r.winners[0].constructor.name, r.season) : undefined,
  foot: !r.pole ? undefined : fromPole(r) ? 'won from pole' : `pole: ${r.pole.driver.given_name} ${r.pole.driver.family_name}` })
const place = (r: CircuitRace) => `/history/seasons/${r.season}/${r.round}`

/** The layouts of a circuit over the years and the winner of every race on them. `shown`: the layout on the map above, `show` puts another there. */
export function CircuitYears({ d, shown, show }: { d: HistoryCircuit; shown?: string; show: (layout: string) => void }) {
  const [view, setView] = useState<'Years' | 'Table'>('Years'), phone = usePhone(), c = d.circuit, longer = d.longer_km
  const facts = [[String(c.races), c.races === 1 ? 'race' : 'races'],
    c.length_km != null && [`${c.length_km.toFixed(3)} km`, `a lap${c.active ? ' today' : ''}${longer != null && Math.abs(longer) >= .05 ? `, ${Math.abs(longer).toFixed(1)} km ${longer > 0 ? 'longer' : 'shorter'} than in ${c.first_season}` : ''}`],
    c.turns != null && [String(c.turns), 'turns'], c.direction && [sentence(c.direction.replace('-', '')), c.circuit_type ? TYPE[c.circuit_type] ?? c.circuit_type : 'direction'],
    d.with_pole > 0 && [`${d.pole_wins} of ${d.with_pole}`, 'won from pole']].filter(f => !!f) as [string, string][]
  if (!d.races.length) return <Card className="champ-full" eyebrow="History" title="First race to come"><Empty>No race has been run here yet.</Empty></Card>
  return <Card className="champ-full" eyebrow={`${span(c.first_season!, c.last_season!)} · ${count(d.layouts.length, 'layout')}`} title="How the circuit changed, and who won on it"
    table={sheet(d.races, { Season: r => r.season, Race: r => r.name, Layout: r => layoutName(r.layout_id), Winner: r => r.winners.map(w => `${w.driver.given_name} ${w.driver.family_name}`).join(' / '), Team: r => [...new Set(r.winners.map(w => teamDisplayName(w.constructor.name, r.season)))].join(' / '), Pole: r => r.pole ? `${r.pole.driver.given_name} ${r.pole.driver.family_name}` : null })}
    actions={<Segments label="View" options={['Years', 'Table'] as const} value={view} change={setView}/>}>
    <dl className="mb-7 gap-x-10 gap-y-4 flex flex-wrap upto-700:gap-x-7">{facts.map(([v, t]) => <div key={t} className="flex flex-col-reverse justify-end"><dt className="mt-1 text-[12.5px] text-muted">{t}</dt><dd className="text-[34px] font-extralight tracking-[-.045em] leading-none tabular-nums upto-700:text-[27px]">{v}</dd></div>)}</dl>
    {view === 'Table' ? <Tables d={d}/> : phone ? <Blocks d={d} shown={shown} show={show}/> : <Strip d={d} shown={shown} show={show}/>}
    {view === 'Years' && <p className="mt-3.5 gap-x-6 gap-y-1.5 flex flex-wrap text-[12.5px] text-muted"><span>a tile: the winner, in the colour of the team</span><span>● won from pole</span>{!phone && c.last_season! - c.first_season! >= d.races.length && <span>empty: no race here that year</span>}</p>}
    <Method m={circuitYears} lead={view === 'Years' ? `Click a winner to open the race${d.layouts.filter(l => l.map === 'telemetry').length > 1 ? '; click a layout with a map to see it above' : ''}.` : undefined}/>
  </Card>
}

function Layout({ l, on, show }: { l: LayoutSpan; on: boolean; show: (layout: string) => void }) {
  const map = l.map === 'telemetry', text = <><Drawing id={l.drawing} className={`[&&]:w-21 [&&]:aspect-square [&&]:mx-auto [&&]:mt-0 [&&]:mb-2 ${on ? '' : 'opacity-55'}`}/>
    <b className="block text-[13px] whitespace-nowrap">{span(l.first_season, l.last_season)}</b><small className="block text-[11.5px] leading-[1.45] text-muted">{l.length_km != null && `${l.length_km.toFixed(3)} km`}{l.turns != null && <><br/>{l.turns} turns</>}<br/>{count(l.races, 'race')}</small></>
  const box = 'relative z-1 min-w-0 px-1 py-2 rounded-2xl text-center', note = tip({ who: layoutName(l.layout_id), side: l.direction.replace('-', ''), why: map ? undefined : 'No map: maps are drawn from timing data, which starts in 2018.' })
  return map ? <button type="button" aria-pressed={on} onClick={() => show(l.layout_id)} className={`${box} cursor-pointer transition-colors duration-200 hover:bg-surface-hover`} {...note}>{text}</button> : <div className={box} {...note}>{text}</div>
}

const HIGH = 118

/** Every layout above the years it was raced, a tile a race. */
function Strip({ d, shown, show }: Parameters<typeof CircuitYears>[0]) {
  const go = useNavigate(), from = d.circuit.first_season!, years = d.circuit.last_season! - from + 1, layouts = d.layouts, n = layouts.length
  const [el, W] = useWidth<SVGSVGElement>(300, 1400), races = useMemo(() => [...d.races].reverse(), [d]), cell = Math.min(56, W / years), wide = Math.min(W, Math.max(years * cell, n * 130)), slot = wide / n
  // two races in a year share its place
  const seats = races.map(r => { const same = races.filter(x => x.season === r.season), wide = cell / same.length
    return { r, x: (r.season - from) * cell + same.indexOf(r) * wide, wide } })
  // the stretches of races in a row on one layout
  const runs: { layout: string; a: number; b: number }[] = []
  for (const s of seats) { const last = runs.at(-1); if (last?.layout === s.r.layout_id) last.b = s.x + s.wide; else runs.push({ layout: s.r.layout_id, a: s.x, b: s.x + s.wide }) }
  const every = [1, 2, 5, 10].find(k => k * cell >= 38) ?? 10
  return <div className="overflow-x-auto"><div style={{ minWidth: Math.max(years * 14, n * 92) }}>
    <div className="grid" style={{ width: `${wide / W * 100}%`, gridTemplateColumns: `repeat(${n}, minmax(0,1fr))` }}>{layouts.map(l => <Layout key={l.layout_id} l={l} on={shown ? l.layout_id === shown : l === layouts.at(-1)} show={show}/>)}</div>
    <svg ref={el} className="block w-full h-auto" viewBox={`0 0 ${W} ${HIGH + 104}`} role="group" aria-label="The winner of every race, by year">
      {runs.map((run, i) => { const k = layouts.findIndex(l => l.layout_id === run.layout), c = slot * (k + .5), on = shown ? run.layout === shown : k === n - 1, half = Math.min(26, slot / 3)
        return <path key={i} d={`M${c - half} 0C${c - half} 34 ${run.a + 1} 20 ${run.a + 1} 56H${run.b - 1}C${run.b - 1} 20 ${c + half} 34 ${c + half} 0Z`} className={on ? 'fill-ink' : 'fill-[#8d9bff]'} opacity={on ? .2 : k % 2 ? .1 : .18}/> })}
      {Array.from({ length: years }, (_, i) => races.some(r => r.season === from + i) ? null : <rect key={i} x={i * cell + 1} y={58} width={cell - 2} height={HIGH} rx={Math.min(5, cell / 3)} className="fill-ink" opacity=".045"/>)}
      {seats.map(({ r, x, wide }) => { const who = winners(r), tight = wide < 12, size = tight ? 8.5 : wide > 22 ? 13 : 11.5
        return <a key={r.event_key} href={place(r)} aria-label={`${r.season}: ${who}`} className="tint cursor-pointer" style={paint(r)} onClick={e => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); go(place(r)) }} {...about(r)}>
          <rect x={x + 1} y={58} width={Math.max(2, wide - 2)} height={HIGH} rx={Math.min(5, wide / 3)} className="fill-(color:--series)"/>
          <text transform={`translate(${x + wide / 2 + size * .35} ${50 + HIGH}) rotate(-90)`} fontSize={size} className="font-bold [fill:var(--ink-dark)] light:[fill:var(--ink-light)]">{who.length * size * .56 > HIGH - 12 ? `${who.slice(0, Math.floor((HIGH - 18) / size / .56))}…` : who}</text>
          {fromPole(r) && <circle cx={x + wide / 2} cy={HIGH + 69} r="3.5" className="fill-ink"/>}</a> })}
      {Array.from({ length: years }, (_, i) => from + i).filter(y => y % every === 0 || y === from && every === 1).map(y => <text key={y} x={Math.max(15, (y - from + .5) * cell)} y={HIGH + 95} textAnchor="middle" className="fill-muted text-[11.5px] tabular-nums">{y}</text>)}
    </svg></div></div>
}

/** On a phone: a block per layout, the newest first, with its winners. */
function Blocks({ d, shown, show }: Parameters<typeof CircuitYears>[0]) {
  return <ol className="gap-5 grid">{[...d.layouts].reverse().map((l, i) => <li key={l.layout_id} className="gap-3 grid grid-cols-[92px_minmax(0,1fr)] border-t border-line pt-3">
    <Layout l={l} on={shown ? l.layout_id === shown : i === 0} show={show}/>
    <span className="gap-1 flex flex-wrap content-start">{d.races.filter(r => r.layout_id === l.layout_id).map(r => <Link key={r.event_key} to={place(r)} style={paint(r)} {...about(r)}
      className="tint max-w-full px-2 py-1 rounded-lg bg-(color:--series) [color:var(--ink-dark)] light:[color:var(--ink-light)] no-underline text-[11.5px] font-bold truncate"><small className="mr-1.5 font-medium opacity-80 tabular-nums">{r.season}</small>{winners(r) || '–'}{fromPole(r) && ' ●'}</Link>)}</span></li>)}</ol>
}

function Tables({ d }: { d: HistoryCircuit }) {
  return <div className="gap-8 grid">
    <div className="overflow-x-auto"><table className="standings-table race-table layouts-table">
      <thead><tr><th aria-label="Drawing"/><th>Layout</th><th>Years</th><th>Races</th><th>Lap</th><th>Turns</th><th>Direction</th><th>Map</th></tr></thead>
      <tbody>{[...d.layouts].reverse().map(l => <tr key={l.layout_id}>
        <td className="layout-thumb w-16"><Drawing id={l.drawing}/></td><td>{layoutName(l.layout_id)}</td><td>{span(l.first_season, l.last_season)}</td><td>{l.races}</td>
        <td>{l.length_km != null ? l.length_km.toFixed(3) + ' km' : '–'}</td><td>{l.turns ?? '–'}</td><td>{l.direction.replace('-', '')}</td>
        <td>{l.map === 'telemetry' ? 'Drawn' : <span {...tip({ who: 'No map', why: 'Maps are drawn from timing data, which starts in 2018.' })}>–</span>}</td></tr>)}</tbody>
    </table></div>
    <div className="overflow-x-auto"><table className="standings-table race-table">
      <thead><tr><th>Year</th><th>Race</th><th>Winner</th><th>Team</th><th>Pole</th></tr></thead>
      <tbody>{d.races.map((r, i) => <tr key={r.event_key} className="standing-row tint" style={{ ...colour(r.winners[0]?.constructor.name, r.season), '--row-delay': Math.min(i, 20) * 18 + 'ms' } as CSSProperties}>
        <td><Link to={place(r)}>{r.season}</Link></td><td>{r.name}</td>
        <td><div className="gap-2.25 flex items-center font-[650]"><i className="rounded-[3px] w-1 h-6.5 bg-(color:--series)"/>{r.winners.length ? r.winners.map(w => `${w.driver.given_name} ${w.driver.family_name}`).join(' / ') : '–'}</div></td>
        <td>{r.winners.length ? [...new Set(r.winners.map(w => teamDisplayName(w.constructor.name, r.season)))].join(' / ') : '–'}</td><td>{r.pole ? r.pole.driver.family_name : '–'}</td></tr>)}</tbody>
    </table></div></div>
}
