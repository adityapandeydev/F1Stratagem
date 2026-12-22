import { useState, type CSSProperties, type ReactNode } from 'react'
import { Method } from '../ui/Method'
import { cpLeaders, cpLost, cpWon } from '../methods/car'
import { Card } from '../ui/Card'
import { Empty } from '../ui/States'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { Track, type Flag } from '../components/Track'
import type { CircuitMap } from '../api/types/circuit-map'
import type { CornerDriver, CornerSection, EventCorners } from '../api/types/event-corners'
import { tip } from '../ui/tip'
import { sheet } from '../share/sheet'

export const KINDS = ['slow', 'medium', 'fast', 'straight'] as const
export const KIND_NAMES: Record<string, string> = { straight: 'Straights', slow: 'Slow corners', medium: 'Medium corners', fast: 'Fast corners', flat: 'Flat out' }
/** The four kinds of section as line colours. */
export const KIND_TONES: Record<string, string> = { slow: '#e24d8b', medium: '#d28e05', fast: '#00a888', straight: '#338ced', flat: '#8fc1f5' }
const KIND_SHORT: Record<string, string> = { straight: 'Straight', slow: 'Slow', medium: 'Medium', fast: 'Fast', flat: 'Flat out' }

export const sectionName = (s: CornerSection) => s.turns.length === 0 ? KIND_SHORT[s.kind]
  : `T${s.turns[0]}${s.turns.length > 1 ? '–' + s.turns[s.turns.length - 1] : ''}`

/** Each driver's shade of the team colour: the team's quicker driver in this session first. */
function driverSteps(d: EventCorners) {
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

/** A section with more level than this is nobody's. */
export const MOST_LEVEL = 3
/** Who was quickest in each section, the quickest first: up to three when they are too close to tell apart, nobody when more are. */
function owners(d: EventCorners) {
  const by = new Map(d.drivers.map(x => [x.driver.number, x]))
  return d.sections.map(s => s.best.length > MOST_LEVEL ? [] : s.best.flatMap(n => by.get(n) ?? []))
}
const codes = (own: CornerDriver[]) => own.map(x => x.driver.code).join(', ')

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
  own.forEach((level, i) => { for (const x of level) { const w = won.get(x.driver.number) ?? { x, idx: [] }; w.idx.push(i); won.set(x.driver.number, w) } })
  const winners = [...won.values()].sort((a, b) => b.idx.length - a.idx.length || a.x.lap_time_s - b.x.lap_time_s)
  return <div className="cpx-lead gap-(--section-gap) grid grid-cols-[minmax(0,1.55fr)_minmax(300px,1fr)] [&&]:upto-1100:grid-cols-[minmax(0,1fr)]">
    <Card eyebrow="The lap" title="Who was quickest in each section" table={sheet(d.sections.map((s, i) => ({ s, x: own[i] })), { Section: r => sectionName(r.s), Kind: r => KIND_NAMES[r.s.kind], 'From (m)': r => r.s.start_m, 'To (m)': r => r.s.end_m, Quickest: r => codes(r.x) || `${r.s.best.length} level`, Team: r => [...new Set(r.x.map(x => teamDisplayName(x.driver.team.name, year)))].join(', ') })}
      actions={<Segments label="Colour by" options={['Drivers', 'Kind of section'] as const} value={colourBy} change={setColourBy}/>}>
      {map && map.kind !== 'outline' && map.points.length > 2
        ? <SectionMap d={d} year={year} map={map} own={own} steps={steps} focus={focus} byKind={colourBy !== 'Drivers'}/>
        : <Empty>{mapLoading ? 'Loading the map…' : 'No map of this layout yet.'}</Empty>}
      <Method m={cpLeaders} c={{ level: d.level_s, most: MOST_LEVEL }}/>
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
          <span className="gap-0.75 flex flex-wrap">{idx.map(i => <i key={i} className={'size-3.5 rounded-sm cp-k-' + d.sections[i].kind} {...tip(`${sectionName(d.sections[i])} · ${KIND_SHORT[d.sections[i].kind]}${own[i].length > 1 ? ` · level with ${codes(own[i].filter(o => o !== x))}` : ''}`)}/>)}</span>
          <b className="fl-num">{idx.length}</b>
        </li>)}</ol>
      <Method m={cpWon} c={{ level: d.level_s, most: MOST_LEVEL }}/>
    </Card>
  </div>
}

function SectionMap({ d, year, map, own, steps, focus, byKind }: { d: EventCorners; year: number; map: CircuitMap; own: CornerDriver[][];
  steps: Map<string, number>; focus: string; byKind: boolean }) {
  const length = d.length_m ?? map.length_m
  const look = (x: CornerDriver) => colour(x.driver.team.name, year, steps.get(x.driver.number))
  const dim = (level: CornerDriver[]) => !!focus && !level.some(x => x.driver.number === focus)
  // a section shared by several has the colour of the driver pointed at, else of the quickest
  const shown = (level: CornerDriver[]) => level.find(x => x.driver.number === focus) ?? level[0]
  // one flag for each run of sections with the same quickest drivers, in the middle of the run
  const flags: Flag[] = []
  for (let i = 0; i < own.length;) {
    const level = own[i], x = shown(level); let j = i + 1
    while (j < own.length && codes(own[j]) === codes(level)) j++
    if (x) flags.push({ at: (d.sections[i].start_m + d.sections[j - 1].end_m) / 2 / length, label: level.length > 1 ? `${x.driver.code} +${level.length - 1}` : x.driver.code, style: look(x), dim: dim(level) })
    i = j
  }
  return <Track map={map} label={byKind ? 'Circuit map: straights, slow, medium and fast corners' : 'Circuit map, each section in the colour of the driver quickest there'} flags={byKind ? undefined : flags}
    stretches={d.sections.flatMap((s, i) => { const level = own[i], x = shown(level)
      return [{ id: s.index, from: s.start_m / length, to: Math.min(1, s.end_m / length), dim: dim(level), ...(byKind ? { tone: KIND_TONES[s.kind] } : x ? { style: look(x) } : { tone: 'var(--text-quiet)' }),
        tip: { who: sectionName(s), side: KIND_SHORT[s.kind], big: x ? codes(level) : `${s.best.length} level`, say: !x ? 'too close to name anybody' : level.length > 1 ? 'too close to tell apart' : `quickest here, ${teamDisplayName(x.driver.team.name, year)}` } }] })}/>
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
/** This many km/h from the middle car give the full colour. */
export const HEAT_FULL = 12

export function CornerMatrix({ d, year, open }: { d: EventCorners; year: number; open: (turn: string) => void }) {
  const steps = driverSteps(d)
  const turns = d.turns.filter(t => t.speeds.some(v => v != null))
  const rows = d.drivers.map((x, k) => ({ x, k })).sort((a, b) => a.x.lap_time_s - b.x.lap_time_s)
  const middles = new Map(turns.map(t => { const v = t.speeds.filter(s => s != null).sort((a, b) => a - b); return [t.turn, (v[(v.length - 1) >> 1] + v[v.length >> 1]) / 2] }))
  return <div className="tg-table-wrap"><table className="tg-table vt cpx-matrix">
    <thead><tr><th>Driver</th>{turns.map(t => <th key={t.turn}>
      <button type="button" className="cp-sort hover:text-ink" onClick={() => open(t.turn)} {...tip(`Open turn ${t.turn}`)}>T{t.turn}</button>
      <small className={'tracking-normal normal-case font-[650] block text-[9.5px] cpx-kind-' + t.kind}>{KIND_SHORT[t.kind]}</small></th>)}</tr></thead>
    <tbody>{rows.map(({ x, k }) => <tr key={x.driver.number}>
      <td><span className="pace-team tint" style={colour(x.driver.team.name, year, steps.get(x.driver.number))}><i/>{x.driver.code}</span></td>
      {turns.map(t => {
        const v = t.speeds[k]
        if (v == null) return <td key={t.turn} className="v-none">–</td>
        const g = t.best - v, top = g < 0.5, by = v - middles.get(t.turn)!
        return <td key={t.turn} className={'fl-num v-heat' + (by < 0 ? ' worse' : '') + (top ? ' fl-best' : '')} style={{ '--h': Math.min(1, Math.abs(by) / HEAT_FULL) } as CSSProperties}
          {...tip({ who: x.driver.code, side: `Turn ${t.turn}`, big: `${Math.round(v)} km/h`, say: top ? 'the quickest here' : `${g.toFixed(1)} km/h below the quickest`, foot: `${Math.abs(by).toFixed(1)} km/h ${by < 0 ? 'below' : 'above'} the middle car` })}>{top ? Math.round(t.best) : '−' + g.toFixed(1)}</td>
      })}
    </tr>)}
    <tr className="cpx-best"><td>Quickest</td>{turns.map(t => <td key={t.turn} className="fl-num">{Math.round(t.best)}</td>)}</tr></tbody>
  </table></div>
}
