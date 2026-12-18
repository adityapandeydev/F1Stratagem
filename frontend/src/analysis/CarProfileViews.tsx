import { useState, type CSSProperties, type ReactNode } from 'react'
import { Method } from '../ui/Method'
import { cpLeaders, cpLost, cpWon } from '../methods/car'
import { Card } from '../ui/Card'
import { Empty } from '../ui/States'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { H, W, projector } from '../components/TrackCard'
import type { CircuitMap } from '../api/types/circuit-map'
import type { CornerDriver, CornerSection, EventCorners } from '../api/types/event-corners'
import { tip } from '../ui/tip'
import { sheet } from '../share/sheet'

const tintClass = 'transition-[opacity] duration-250 [&.dim]:opacity-14'

export const KINDS = ['slow', 'medium', 'fast', 'straight'] as const
export const KIND_NAMES: Record<string, string> = { straight: 'Straights', slow: 'Slow corners', medium: 'Medium corners', fast: 'Fast corners', flat: 'Flat out' }
const KIND_SHORT: Record<string, string> = { straight: 'Straight', slow: 'Slow', medium: 'Medium', fast: 'Fast', flat: 'Flat out' }

export const sectionName = (s: CornerSection) => s.turns.length === 0 ? KIND_SHORT[s.kind]
  : `T${s.turns[0]}${s.turns.length > 1 ? '–' + s.turns[s.turns.length - 1] : ''}`

/** Each driver's shade of the team colour: the team's quicker driver in this session first. */
export function driverSteps(d: EventCorners) {
  const seen = new Map<string, number>(), steps = new Map<string, number>()
  for (const x of [...d.drivers].sort((a, b) => a.lap_time_s - b.lap_time_s)) {
    const n = seen.get(x.driver.team.id) ?? 0
    steps.set(x.driver.number, n); seen.set(x.driver.team.id, n + 1)
  }
  return steps
}

/** Each team's quicker driver in the session. */
function teamPicks(d: EventCorners) {
  const best = new Map<string, CornerDriver>()
  for (const x of d.drivers) { const b = best.get(x.driver.team.id); if (!b || x.lap_time_s < b.lap_time_s) best.set(x.driver.team.id, x) }
  return [...best.values()].sort((a, b) => a.lap_time_s - b.lap_time_s)
}

/** Who was quickest in each section: the section's fastest time, ties to the first listed. */
function owners(d: EventCorners) {
  return d.sections.map((_, i) => d.drivers.reduce<CornerDriver | null>((a, x) => x.times_s[i] != null && (!a || x.times_s[i] < a.times_s[i]) ? x : a, null))
}

/** The track with each section drawn in the colour of the driver quickest there, beside the lap's make-up and the sections won. */
export function SectionLeadersRow({ d, year, map, mapLoading }: { d: EventCorners; year: number; map: CircuitMap | null; mapLoading: boolean }) {
  const [focus, setFocus] = useState('')
  const [colourBy, setColourBy] = useState<'Drivers' | 'Kind of section'>('Drivers')
  const steps = driverSteps(d)
  const own = owners(d)
  const length = d.length_m ?? d.sections[d.sections.length - 1]?.end_m ?? 1
  // share of the reference lap's distance in each kind of section
  const share = Object.fromEntries(KINDS.map(k => [k, d.sections.filter(s => s.kind === k).reduce((a, s) => a + s.end_m - s.start_m, 0) / length]))
  const won = new Map<string, { x: CornerDriver; idx: number[] }>()
  own.forEach((x, i) => { if (!x) return; const w = won.get(x.driver.number) ?? { x, idx: [] }; w.idx.push(i); won.set(x.driver.number, w) })
  const winners = [...won.values()].sort((a, b) => b.idx.length - a.idx.length || a.x.lap_time_s - b.x.lap_time_s)
  return <div className="cpx-lead gap-(--section-gap) grid grid-cols-[minmax(0,1.55fr)_minmax(300px,1fr)] [&&]:upto-1100:grid-cols-[minmax(0,1fr)]">
    <Card eyebrow="The lap" title="Who was quickest in each section" table={sheet(d.sections.map((s, i) => ({ s, x: own[i] })), { Section: r => sectionName(r.s), Kind: r => KIND_NAMES[r.s.kind], 'From (m)': r => r.s.start_m, 'To (m)': r => r.s.end_m, Quickest: r => r.x?.driver.code, Team: r => r.x && teamDisplayName(r.x.driver.team.name, year) })}
      actions={<Segments label="Colour by" options={['Drivers', 'Kind of section'] as const} value={colourBy} change={setColourBy}/>}>
      {map && map.kind !== 'outline' && map.points.length > 2
        ? <SectionMap d={d} year={year} map={map} own={own} steps={steps} focus={focus} byKind={colourBy !== 'Drivers'}/>
        : <Empty>{mapLoading ? 'Loading the map…' : 'No map of this layout yet.'}</Empty>}
      <Method m={cpLeaders}/>
    </Card>
    <Card eyebrow="What the lap is made of" title={`${(length / 1000).toFixed(3)} km`}>
      <div className="mt-1.5 mb-4 gap-0.75 flex h-4" aria-hidden="true">{KINDS.filter(k => share[k] > 0).map(k => <i key={k} className={'rounded-md block cp-k-' + k} style={{ flexGrow: share[k] }}/>)}</div>
      <dl className="gap-x-4 gap-y-3 grid grid-cols-[1fr_1fr]">{KINDS.filter(k => share[k] > 0).map(k => <div key={k}>
        <dt className="text-muted text-[12.5px]"><i className={'cp-key cp-k-' + k}/>{KIND_NAMES[k]}</dt>
        <dd className="mt-0.5 text-[34px] font-light tracking-[-.03em] tabular-nums">{Math.round(share[k] * 100)}<small className="text-[12.5px] tracking-normal text-muted font-medium upto-600:mt-0.5 upto-600:block"> % · {Math.round(share[k] * length).toLocaleString('en-GB')} m · {d.sections.filter(s => s.kind === k).length} sections</small></dd>
      </div>)}</dl>
      <p className="eyebrow cpx-sub">Sections won</p>
      <ol className="cpx-won gap-0.5 grid" onMouseLeave={() => setFocus('')}>{winners.map(({ x, idx }) =>
        <li key={x.driver.number} className={`px-2 gap-2.5 rounded-[10px] grid grid-cols-[minmax(130px,170px)_1fr_28px] items-center min-h-8 [transition:opacity_.25s,background_.2s] [outline:none] hover:bg-surface-hover [&.dim]:opacity-35 [&&]:upto-600:grid-cols-[minmax(96px,120px)_1fr_24px] focus-visible:bg-surface-hover ${focus && focus !== x.driver.number ? 'dim' : ''}`} onMouseEnter={() => setFocus(x.driver.number)}
          onFocus={() => setFocus(x.driver.number)} onBlur={() => setFocus('')} tabIndex={0}>
          <span className="pace-team tint" style={colour(x.driver.team.name, year, steps.get(x.driver.number))}><i/>{x.driver.code}<small>{teamDisplayName(x.driver.team.name, year)}</small></span>
          <span className="gap-0.75 flex flex-wrap">{idx.map(i => <i key={i} className={'size-3.5 rounded-sm cp-k-' + d.sections[i].kind} {...tip(`${sectionName(d.sections[i])} · ${KIND_SHORT[d.sections[i].kind]}`)}/>)}</span>
          <b className="fl-num">{idx.length}</b>
        </li>)}</ol>
      <Method m={cpWon}/>
    </Card>
  </div>
}

function SectionMap({ d, year, map, own, steps, focus, byKind }: { d: EventCorners; year: number; map: CircuitMap; own: (CornerDriver | null)[];
  steps: Map<string, number>; focus: string; byKind: boolean }) {
  const project = projector(map.rotation, map.points.map(p => p[0]), map.points.map(p => p[1]))
  const pts = map.points.map(([x, y]) => project(x, y))
  // distance along the drawn line, scaled to the layout's length, so a section's metres find its stretch of road
  const cum = [0]; for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]))
  const scale = map.length_m / Math.max(cum[cum.length - 1], 1)
  const stretch = (a: number, b: number) => pts.filter((_, i) => cum[i] * scale >= a - 8 && cum[i] * scale <= b + 8)
  const line = (p: [number, number][]) => 'M' + p.map(q => q[0].toFixed(1) + ',' + q[1].toFixed(1)).join(' L')
  const path = line(pts) + ' Z'
  const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length, cy = pts.reduce((a, p) => a + p[1], 0) / pts.length
  const start = pts[0]
  return <svg className="circuit circuit-static rounded-2xl h-auto bg-(color:--map-bg)" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Circuit map, each section in the colour of the driver quickest there">
    <g fill="none" strokeLinejoin="round" strokeLinecap="round">
      <path d={path} className="road-edge" strokeWidth="22"/>
      {d.sections.map((s, i) => {
        const p = stretch(s.start_m, s.end_m), x = own[i]
        if (p.length < 2) return null
        const dim = focus && x?.driver.number !== focus
        return <g key={s.index} className={`${tintClass} tint` + (dim ? ' dim' : '')} style={x ? colour(x.driver.team.name, year, steps.get(x.driver.number)) : undefined} {...tip({ who: sectionName(s), side: KIND_SHORT[s.kind], big: x?.driver.code ?? '–', say: x ? `quickest here, ${teamDisplayName(x.driver.team.name, year)}` : 'nobody measured here' })}>
          <path d={line(p)} className={`[&.cpx-own]:stroke-(color:--series) [&.cpx-own]:[filter:drop-shadow(0_0_6px_var(--series))] ${byKind ? 'cpx-kind-' + s.kind : 'cpx-own'}`} strokeWidth="8"/>
          {!byKind && <path d={line(p)} className={'opacity-90 cpx-kind-' + s.kind} strokeWidth="2" strokeDasharray="2 6"/>}
        </g>
      })}
    </g>
    <rect x={start[0] - 3} y={start[1] - 10} width="6" height="20" rx="2" className="fill-white"/>
    {d.sections.map((s, i) => {
      const p = stretch(s.start_m, s.end_m), x = own[i]
      if (p.length < 2 || !x) return null
      const [mx, my] = p[p.length >> 1], a = Math.atan2(my - cy, mx - cx)
      const lx = mx + Math.cos(a) * 30, ly = my + Math.sin(a) * 22
      const label = `${x.driver.code} · ${sectionName(s)}`
      const w = label.length * 6.3 + 16
      return <g key={s.index} className={`${tintClass} tint` + (focus && x.driver.number !== focus ? ' dim' : '')} style={colour(x.driver.team.name, year, steps.get(x.driver.number))}
        transform={`translate(${lx.toFixed(1)} ${ly.toFixed(1)})`}>
        <rect className="fill-[rgb(10_11_16/88%)] stroke-(color:--series) stroke-[number:1.2]" x={-w / 2} y="-11" width={w} height="22" rx="11"/><text className="fill-white text-[11px] font-[750]" y="4">{label}</text>
      </g>
    })}
  </svg>
}

/** Time lost to the best in each kind of section: a team's quicker driver, or every driver; bars per kind, the least lost in purple. */
export function KindTable({ d, year }: { d: EventCorners; year: number }) {
  const [who, setWho] = useState<'Teams' | 'Drivers'>('Teams')
  const [by, setBy] = useState<string>('lap')
  const steps = driverSteps(d)
  const kinds = KINDS.filter(k => d.sections.some(s => s.kind === k))
  const total = (x: CornerDriver) => kinds.reduce((a, k) => a + (x.by_kind[k] ?? 0), 0)
  const base = who === 'Teams' ? teamPicks(d) : [...d.drivers]
  const val = (x: CornerDriver) => by === 'lap' ? x.lap_time_s : by === 'total' ? total(x) : x.by_kind[by] ?? Infinity
  const rows = [...base].sort((a, b) => val(a) - val(b))
  const worst = Math.max(...kinds.flatMap(k => base.map(x => x.by_kind[k] ?? 0)), 0.001)
  const least = Object.fromEntries(kinds.map(k => [k, Math.min(...base.map(x => x.by_kind[k] ?? Infinity))]))
  const quickest = Math.min(...base.map(x => x.lap_time_s))
  const head = (id: string, label: ReactNode, cls = '') => <th key={id} aria-sort={id === by ? 'ascending' : 'none'} className={cls}>
    <button type="button" className="cp-sort hover:text-ink aria-pressed:text-ink aria-pressed:font-extrabold" aria-pressed={id === by} onClick={() => setBy(id)}>{label}</button></th>
  return <Card className="champ-full" eyebrow={who === 'Teams' ? 'Cars' : 'Drivers'} title="Time lost to the best in each kind of section" table={sheet(rows, { Team: x => teamDisplayName(x.driver.team.name, year), Driver: x => x.driver.code, 'Lap (s)': x => x.lap_time_s, ...Object.fromEntries(kinds.map(k => [`${KIND_NAMES[k]}, time lost (s)`, (x: CornerDriver) => x.by_kind[k]])), 'Total lost (s)': total })}
    actions={<Segments label="Show" options={['Teams', 'Drivers'] as const} value={who} change={setWho}/>}>
    <div className="tg-table-wrap"><table className="tg-table cpx-kinds">
      <thead><tr><th>#</th><th>{who === 'Teams' ? 'Team' : 'Driver'}</th>{head('lap', 'Lap')}
        {kinds.map(k => head(k, <><i className={'cp-key cp-k-' + k}/>{KIND_NAMES[k]}</>, 'cpx-kcol'))}{head('total', 'Total lost')}</tr></thead>
      <tbody>{rows.map((x, i) => {
        const team = teamDisplayName(x.driver.team.name, year)
        return <tr key={x.driver.number} style={{ '--i': Math.min(i, 24) } as CSSProperties}>
          <td className="fl-num pit-n">{i + 1}</td>
          <td><span className="pace-team tint" style={colour(x.driver.team.name, year, who === 'Teams' ? 0 : steps.get(x.driver.number))}><i/>
            {who === 'Teams' ? team : x.driver.code}<small>{who === 'Teams' ? x.driver.code : team}</small></span></td>
          <td className={'fl-num' + (x.lap_time_s === quickest ? ' fl-best' : '')}>{x.lap_time_s === quickest
            ? `${Math.floor(x.lap_time_s / 60)}:${(x.lap_time_s % 60).toFixed(3).padStart(6, '0')}` : '+' + (x.lap_time_s - quickest).toFixed(3)}</td>
          {kinds.map(k => {
            const v = x.by_kind[k] ?? 0, best = v <= least[k] + 0.0005
            return <td key={k} className="cpx-kcol"><span className="cpx-bar gap-2 flex items-center">
              <i className={'rounded-[5px] flex-none block h-2.5 max-w-30 [&.soft]:opacity-55 cp-k-' + k + (best ? '' : ' soft')} style={{ width: `${Math.max(v / worst * 100, 2)}%` }}/>
              <b className={'fl-num' + (best ? ' fl-best' : '')}>{v < 0.0005 ? '0.000' : '+' + v.toFixed(3)}</b></span></td>
          })}
          <td className="fl-num"><b>{total(x).toFixed(3)}</b></td>
        </tr>
      })}</tbody>
    </table></div>
    <Method lead={`Seconds lost against the best time in each section, added up over each kind of section.${who === 'Teams' ? " A team's row: its quicker driver." : ''} Purple: the least lost.`} m={cpLost} notes={[d.left_out.length > 0 && ['Not measured', d.left_out.join('; ') + '.']]}/>
  </Card>
}

/** Every corner at once: drivers down, turns across, each cell the km/h lost to the quickest through that turn. */
export function CornerMatrix({ d, year, open }: { d: EventCorners; year: number; open: (turn: string) => void }) {
  const steps = driverSteps(d)
  const turns = d.turns.filter(t => t.speeds.some(v => v != null))
  const rows = d.drivers.map((x, k) => ({ x, k })).sort((a, b) => a.x.lap_time_s - b.x.lap_time_s)
  return <div className="tg-table-wrap"><table className="tg-table cpx-matrix">
    <thead><tr><th>Driver</th>{turns.map(t => <th key={t.turn}>
      <button type="button" className="cp-sort hover:text-ink" onClick={() => open(t.turn)} {...tip(`Open turn ${t.turn}`)}>T{t.turn}</button>
      <small className={'tracking-normal normal-case font-[650] block text-[9.5px] cpx-kind-' + t.kind}>{KIND_SHORT[t.kind]}</small></th>)}</tr></thead>
    <tbody>{rows.map(({ x, k }) => <tr key={x.driver.number}>
      <td><span className="pace-team tint" style={colour(x.driver.team.name, year, steps.get(x.driver.number))}><i/>{x.driver.code}</span></td>
      {turns.map(t => {
        const v = t.speeds[k]
        if (v == null) return <td key={t.turn}><span className="cpx-cell none">–</span></td>
        const g = t.best - v, top = g < 0.5
        return <td key={t.turn}><span className={'cpx-cell fl-num' + (top ? ' top' : '')} style={{ '--g': Math.min(1, g / 12) } as CSSProperties}
          {...tip({ who: x.driver.code, side: `Turn ${t.turn}`, big: `${Math.round(v)} km/h`, say: top ? 'the quickest here' : `${g.toFixed(1)} km/h below the quickest` })}>{top ? Math.round(t.best) : '−' + g.toFixed(1)}</span></td>
      })}
    </tr>)}
    <tr className="cpx-best"><td>Quickest</td>{turns.map(t => <td key={t.turn} className="fl-num">{Math.round(t.best)}</td>)}</tr></tbody>
  </table></div>
}
