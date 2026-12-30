import { useState, type CSSProperties, type ReactNode } from 'react'
import type { LapDriver, StyleFigure } from '../api/types/event-cornering-style'
import { ChampionshipPicker } from '../championship/ChampionshipPicker'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { cornerStyle } from '../methods/drivers'
import { sheet } from '../share/sheet'
import { teamDisplayName } from '../theme/teamColours'
import { Card } from '../ui/Card'
import { Method, type Note } from '../ui/Method'
import { Empty } from '../ui/States'
import { usePhone } from '../ui/phone'
import { tip } from '../ui/tip'
import { TONES } from './LapTape'
import { count } from './Tyre'

/** Telemetry arrives about four times a second: a return to full throttle within this is "level" (m). */
export const LEVEL_M = 10
/** A teammate is named only when ahead in at least this share of the comparisons. */
const CLEAR = 0.6

export const signed = (v: number, digits = 1) => (v > 0 ? '+' : v < 0 ? '−' : '±') + Math.abs(v).toFixed(digits)
/** Teal for better, rose for worse; nothing within `tol` of zero. */
const tone = (v: number, tol: number) => Math.abs(v) < tol ? '' : v > 0 ? ' v-better' : ' v-worse'
const back = (v: number | null) => v == null ? 'not measured' : Math.abs(v) < LEVEL_M ? 'level' : v < 0 ? 'sooner' : 'later'

/** Each driver's shade of their team's colour: teammates in code order. */
export function steps(drivers: LapDriver[]) {
  const out = new Map<string, number>(), seen = new Map<string, number>()
  for (const d of [...drivers].sort((a, b) => a.code.localeCompare(b.code))) {
    const n = seen.get(d.team.id) ?? 0
    out.set(d.id, n)
    seen.set(d.team.id, n + 1)
  }
  return out
}

/** One driver against the field; `n`: the sessions or corners behind it, `few`: too few of them to be drawn. */
export type StyleRow = { driver: LapDriver; f: StyleFigure; n: number; few?: boolean }
/** Two teammates: the first minus the second in every session or corner both were measured in (`back`: metres sooner). */
export type StylePair = { a: LapDriver; b: LapDriver; min: number[]; gain: number[]; back: number[] }

const MEASURES = { 'Slowest point': 'min', 'Gained to the exit': 'gain', 'Full throttle': 'back' } as const
type Measure = keyof typeof MEASURES
const MORE: Record<Measure, string> = { 'Slowest point': 'km/h more at the slowest point', 'Gained to the exit': 'km/h more gained to the exit', 'Full throttle': 'sooner on full throttle' }

// the drawn corner: a way in, the bend, a way out
type P = readonly [number, number]
const ROAD: P[] = [[46, 392], [150, 326], [262, 250], [352, 172], [420, 106], [492, 92], [534, 134], [520, 196], [470, 260], [424, 326], [398, 404]]
const smooth = (p: P[]) => p.slice(0, -1).reduce((d, b, i) => { const a = p[i - 1] ?? b, c = p[i + 1], e = p[i + 2] ?? c
  return d + `C${[b[0] + (c[0] - a[0]) / 6, b[1] + (c[1] - a[1]) / 6, c[0] - (e[0] - b[0]) / 6, c[1] - (e[1] - b[1]) / 6, c[0], c[1]].map(v => v.toFixed(1)).join(' ')}` }, `M${p[0].join(' ')}`)
/** The road's points moved sideways by `by`, for the second driver's line. */
const beside = (by: number) => ROAD.map((q, i): P => { const a = ROAD[i - 1] ?? q, c = ROAD[i + 1] ?? q, l = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1; return [q[0] - (c[1] - a[1]) / l * by, q[1] + (c[0] - a[0]) / l * by] })
const road = smooth(ROAD), first = smooth(beside(-6)), second = smooth(beside(6))
const GATES: P[] = [[531, 126], [478, 250], [424, 326]]

function Bend({ a, b, tint }: { a: StyleRow; b: StyleRow; tint: (d: LapDriver) => CSSProperties }) {
  const says: [string, ReactNode][] = [['Slowest point', 'how much speed is kept'], ['Full throttle', <>{a.driver.code} {back(a.f.back_m)}, {b.driver.code} {back(b.f.back_m)}</>], ['Exit', 'how much speed is gained from 1']]
  return <div className={`relative self-center ${TONES}`}>
    <svg viewBox="0 0 600 460" className="w-full h-auto block" role="img" aria-label="A corner with its slowest point, the return to full throttle and the exit">
      <path d={road} transform="translate(0 32)" className="fill-none stroke-(color:--blue) stroke-[60px] opacity-30 blur-[17px]"/>
      <path d={road} transform="translate(0 12)" className="fill-none stroke-[color-mix(in_srgb,var(--text)_16%,var(--canvas))] stroke-[58px]"/>
      <path d={road} className="fill-none stroke-[color-mix(in_srgb,var(--text)_26%,var(--canvas))] stroke-[58px]"/>
      <path d={road} className="fill-none stroke-[color-mix(in_srgb,var(--text)_5%,var(--canvas))] stroke-[54px]"/>
      {([[second, b], [first, a]] as const).map(([d, r]) => <path key={r.driver.id} d={d} className="tint fill-none stroke-(color:--series) stroke-[6px] [stroke-linecap:round]" style={tint(r.driver)}/>)}
      {GATES.map(([x, y], i) => <g key={i}><circle cx={x} cy={y} r="17" className="fill-canvas stroke-ink stroke-2"/><text x={x} y={y + 5} textAnchor="middle" className="fill-ink text-[14px] font-bold">{i + 1}</text></g>)}
    </svg>
    <ol className="absolute left-[3%] top-[4%] grid gap-3.5 text-[13px] leading-[1.45] text-muted upto-560:static upto-560:mt-2 upto-560:gap-1.5">{says.map(([t, s], i) => <li key={t} className="flex gap-2"><b className="text-ink">{i + 1}</b><span><b className="block font-[650] text-ink text-[14px]">{t}</b>{s}</span></li>)}</ol>
  </div>
}

const LANES = [['1  Slowest point', 'keeps more speed'], ['Gained from 1 to 3', 'harder on the way out'], ['3  Exit', 'faster onto the straight']] as const
const figures = (r: StyleRow) => [r.f.min, r.f.gain, r.f.exit]
const WIDE = { W: 690, x: [84, 322, 560], H: 450, tag: 98 }, NARROW = { W: 380, x: [34, 162, 290], H: 430, tag: 82 }

/** Every driver through three lanes, the chosen two thick and named. */
function Lanes({ rows, a, b, tint, pick, unit }: { rows: StyleRow[]; a: StyleRow; b: StyleRow; tint: (d: LapDriver) => CSSProperties; pick: (id: string) => void; unit: string }) {
  const phone = usePhone(), g = phone ? NARROW : WIDE, top = 66, foot = g.H - 40, mid = (top + foot) / 2, X = g.x
  const most = [0, 1, 2].map(i => Math.max(1, ...rows.map(r => Math.abs(figures(r)[i]))))
  const Y = (i: number, v: number) => mid - v / most[i] * (mid - top - 10)
  const line = (r: StyleRow) => { const y = figures(r).map((v, i) => Y(i, v)), k = (X[1] - X[0]) * .45
    return `M${X[0]} ${y[0]}C${X[0] + k} ${y[0]} ${X[1] - k} ${y[1]} ${X[1]} ${y[1]}S${X[2] - k} ${y[2]} ${X[2]} ${y[2]}` }
  const chosen = (r: StyleRow) => r === a || r === b
  const order = [...rows].sort((p, q) => Number(chosen(p)) - Number(chosen(q)) || Number(p === a) - Number(q === a))
  // the two tags of a lane keep clear of each other
  const tags = [0, 1, 2].map(i => { const y = [a, b].map(r => Y(i, figures(r)[i])), gap = 27 - Math.abs(y[0] - y[1]), up = y[0] <= y[1] ? -1 : 1
    return gap > 0 ? [y[0] + up * gap / 2, y[1] - up * gap / 2] : y })
  return <svg viewBox={`0 0 ${g.W} ${g.H}`} className="w-full h-auto block" role="img" aria-label="Every driver at the slowest point, on the way out and at the exit, against the field">
    <line x1={8} x2={g.W - 8} y1={mid} y2={mid} className="stroke-ink opacity-25"/><text x={8} y={mid - 6} className="fill-muted text-[11px]">field</text>
    {LANES.map(([title, says], i) => <g key={title} textAnchor="middle"><line x1={X[i]} x2={X[i]} y1={top - 16} y2={foot + 8} className="stroke-ink stroke-2 opacity-15"/>
      <text x={X[i] + (phone ? 14 : 0)} y={16} className={`fill-ink font-bold ${phone ? 'text-[11.5px]' : 'text-[13.5px]'}`}>{title}</text><text x={X[i] + (phone ? 14 : 0)} y={33} className={`fill-muted ${phone ? 'text-[10.5px]' : 'text-[12px]'}`}>km/h</text>
      <text x={X[i] + (phone ? 14 : 0)} y={g.H - 10} className={`fill-muted ${phone ? 'text-[10px]' : 'text-[12px]'}`}>{phone ? '' : '▲ '}{says}</text></g>)}
    {order.map(r => { const on = chosen(r)
      return <g key={r.driver.id} className="tint cursor-pointer group" style={tint(r.driver)} onClick={() => pick(r.driver.id)}
        {...tip({ who: r.driver.code, side: 'against the field', rows: [['Slowest point', `${signed(r.f.min)} km/h`], ['Gained to the exit', `${signed(r.f.gain)} km/h`], ['Exit', `${signed(r.f.exit)} km/h`], ['Full throttle', back(r.f.back_m)]], foot: count(r.n, unit), go: 'put on the corner' })}>
        <path d={line(r)} className="fill-none stroke-transparent stroke-[12px]"/>
        <path d={line(r)} className={`fill-none stroke-(color:--series) ${on ? r === a ? 'stroke-[5px]' : 'stroke-4' : 'stroke-[1.5px] opacity-35 group-hover:opacity-100 group-hover:stroke-[3px]'}`}/>
        {figures(r).map((v, i) => <circle key={i} cx={X[i]} cy={Y(i, v)} r={on ? 8 : 4.5} className={`fill-(color:--series) ${on ? 'stroke-ink stroke-2' : 'stroke-canvas stroke-[1.5px]'}`}/>)}
      </g> })}
    {[a, b].map((r, k) => <g key={r.driver.id} className="tint pointer-events-none" style={tint(r.driver)}>{X.map((x, i) => <g key={i} transform={`translate(${x + 13} ${tags[i][k]})`}>
      <rect y={-12} width={g.tag - 5} height={24} rx={8} className="fill-canvas stroke-(color:--series) stroke-[1.4px]"/><text x={9} y={4.5} className="fill-ink text-[12px] font-bold">{r.driver.code}</text><text x={g.tag - 14} y={4.5} textAnchor="end" className="fill-ink text-[12px] font-semibold">{signed(figures(r)[i])}</text></g>)}</g>)}
  </svg>
}

const middle = (v: number[]) => v.length ? [...v].sort((p, q) => p - q)[Math.floor(v.length / 2)] : null

/** How often each teammate was ahead, and who clearly. */
function Mates({ p, measure, tol, on, tint, choose, unit }: { p: StylePair; measure: Measure; tol: number; on: boolean; tint: (d: LapDriver) => CSSProperties; choose: () => void; unit: string }) {
  const diffs = p[MEASURES[measure]], n = diffs.length, wa = diffs.filter(d => d > tol).length, wb = diffs.filter(d => d < -tol).length, md = middle(diffs) ?? 0
  const lead = wa >= wb ? p.a : p.b, clear = n > 0 && Math.max(wa, wb) / n >= CLEAR && Math.abs(md) >= tol
  return <button type="button" onClick={choose} aria-pressed={on} style={tint(p.a)}
    {...tip({ who: `${p.a.code} and ${p.b.code}`, side: measure, rows: [[`${p.a.code} ahead`, wa], ['Level', n - wa - wb], [`${p.b.code} ahead`, wb]], foot: `${count(n, unit)} counted`, go: 'put on the corner' })}
    className={`tint block min-w-0 text-left px-4 py-3 rounded-2xl border transition-colors ${on ? 'border-[color-mix(in_srgb,var(--series)_65%,transparent)] bg-[color-mix(in_srgb,var(--series)_13%,transparent)]' : 'border-line bg-surface-2 hover:bg-surface-hover'}`}>
    <span className="flex justify-between text-[13.5px] font-bold"><span>{p.a.code}</span><span>{p.b.code}</span></span>
    <span className="my-2 flex gap-0.5 h-1.75 *:rounded-[3px]">{!n ? <i className="flex-1 bg-ink-14"/> : <>{wa > 0 && <i className="bg-(--series)" style={{ flexGrow: wa }}/>}{n - wa - wb > 0 && <i className="bg-ink-14" style={{ flexGrow: n - wa - wb }}/>}{wb > 0 && <i className="tint bg-(--series)" style={{ ...tint(p.b), flexGrow: wb }}/>}</>}</span>
    <span className="flex justify-between text-[12.5px] text-muted tabular-nums"><span>{wa}</span><span>{wb}</span></span>
    <span className="mt-1 block text-[12.5px] leading-[1.4] text-muted min-h-9">{!n ? 'not measured' : !clear ? 'even' : <><b className="font-bold text-ink">{lead.code}</b> {measure === 'Full throttle' ? '' : `${Math.abs(md).toFixed(1)} `}{MORE[measure]}</>}</span>
  </button>
}

/** Everyone through a corner: a season's sessions or one session's corners (`unit`), the same card for both. `tol`: metres that count as
 *  level between teammates; `actions`: a switch of the page's own. */
export function ThroughCorner({ rows, pairs, year, eyebrow, unit, tol, fewest, actions }: { rows: StyleRow[]; pairs: StylePair[]; year: number; eyebrow: string; unit: 'session' | 'corner'; tol: number; fewest?: number; actions?: ReactNode }) {
  const [view, setView] = useState<'Chart' | 'Table'>('Chart'), [measure, setMeasure] = useState<Measure>('Slowest point'), [picked, setPicked] = useState<readonly [string, string] | null>(null)
  const drawn = rows.filter(r => !r.few), shade = steps(rows.map(r => r.driver)), tint = (d: LapDriver) => colour(d.team.name, year, shade.get(d.id) ?? 0)
  // the title names no one with fewer than half of the most sessions or corners
  const regular = drawn.filter(r => r.n * 2 >= Math.max(...drawn.map(d => d.n))), by = (f: (r: StyleRow) => number) => regular.reduce((p, r) => f(r) > f(p) ? r : p, regular[0])
  const mate = (id: string) => { const p = pairs.find(p => p.a.id === id || p.b.id === id); return p && (p.a.id === id ? p.b.id : p.a.id) }
  const find = (id?: string) => drawn.find(r => r.driver.id === id)
  if (drawn.length < 2) return <Card className="champ-full" eyebrow={eyebrow} title="Through a corner" actions={actions}><Empty>Too few drivers measured.</Empty></Card>
  const kept = by(r => r.f.min), found = by(r => r.f.gain)
  const a = find(picked?.[0]) ?? kept, other = find(picked?.[1]) ?? find(mate(a.driver.id)), b = other && other !== a ? other : drawn.find(r => r !== a)!
  const put = (id: string) => { if (id !== a.driver.id && id !== b.driver.id) setPicked([id, find(mate(id)) ? mate(id)! : a.driver.id]) }
  const options = [...drawn].sort((p, q) => p.driver.code.localeCompare(q.driver.code)).map(r => ({ id: r.driver.id, label: r.driver.code }))
  const against = (r: StyleRow, k: 'min' | 'gain' | 'back') => { const p = pairs.find(p => p.a.id === r.driver.id || p.b.id === r.driver.id), v = p && middle(p[k]); return v == null ? null : p!.a.id === r.driver.id ? v : -v }
  const units = unit === 'session' ? 'Sessions' : 'Corners', few = rows.filter(r => r.few), code = (id?: string) => rows.find(r => r.driver.id === id)?.driver.code ?? null
  const table = sheet(rows, { Driver: r => r.driver.code, Team: r => teamDisplayName(r.driver.team.name, year), [units]: r => r.n, 'Slowest point, against the field (km/h)': r => r.f.min, 'Gained to the exit (km/h)': r => r.f.gain, 'Exit (km/h)': r => r.f.exit, 'Back on full throttle (m)': r => r.f.back_m,
    Teammate: r => code(mate(r.driver.id)), 'Slowest point, against the teammate (km/h)': r => against(r, 'min'), 'Gained to the exit, against the teammate (km/h)': r => against(r, 'gain'), 'Metres sooner on full throttle than the teammate': r => against(r, 'back') })
  const notes: (Note | false)[] = [few.length > 0 && ['Only in the table', `${few.map(r => r.driver.code).join(', ')}: fewer than ${fewest} sessions.`]]
  return <Card className="champ-full" eyebrow={eyebrow} table={table} title={kept === found ? `${kept.driver.code} keeps the most speed and finds the most on the way out` : `${kept.driver.code} keeps the speed, ${found.driver.code} finds it again on the way out`}
    actions={<>{actions}{view === 'Chart' && ([[a, 'First driver'], [b, 'Second driver']] as const).map(([r, label], i) => <div key={label} className="analysis-pickers"><ChampionshipPicker docked={false} label={label} caption={r.driver.code} value={r.driver.id} options={options}
      onChange={id => setPicked(i ? [id === a.driver.id ? b.driver.id : a.driver.id, id] : [id, id === b.driver.id ? a.driver.id : b.driver.id])}/></div>)}<Segments label="View" options={['Chart', 'Table'] as const} value={view} change={setView}/></>}>
    {view === 'Chart' ? <div className="mt-2 grid grid-cols-[minmax(0,.86fr)_minmax(0,1fr)] gap-6 items-center upto-1100:grid-cols-[minmax(0,1fr)] upto-1100:*:max-w-[690px] upto-1100:*:w-full upto-1100:*:mx-auto">
      <Bend a={a} b={b} tint={tint}/><Lanes rows={drawn} a={a} b={b} tint={tint} pick={put} unit={unit}/></div>
      : <div className="tg-table-wrap mt-3"><table className="tg-table cst-table">
        <thead><tr><th>Driver</th><th>{units}</th><th>Slowest point</th><th {...tip({ who: 'Gained to the exit', text: 'The speed where the section ends minus the lowest speed in it.' })}>Gained to the exit</th><th>Exit</th><th {...tip({ who: 'Full throttle', text: 'Back on full throttle sooner or later than the field.' })}>Full throttle</th></tr></thead>
        <tbody>{[...rows].sort((p, q) => q.f.min - p.f.min).map(r => <tr key={r.driver.id} data-driver={r.driver.id}><td><span className="pace-team tint" style={tint(r.driver)}><i/>{r.driver.code}<small>{teamDisplayName(r.driver.team.name, year)}</small></span></td>
          <td className="fl-num">{r.n}</td>{[r.f.min, r.f.gain, r.f.exit].map((v, i) => <td key={i} className={'fl-num' + tone(v, 1)}>{signed(v)}</td>)}
          <td className={`fl-num ${back(r.f.back_m) === 'sooner' ? 'v-better' : back(r.f.back_m) === 'later' ? 'v-worse' : 'text-muted'}`}>{r.f.back_m == null ? '–' : back(r.f.back_m)}</td></tr>)}</tbody></table></div>}
    {pairs.length > 0 && <><div className="mt-6 mb-3 flex flex-wrap items-center justify-between gap-3"><h3 className="text-[15px] font-bold">Teammates: same car, two ways through a corner</h3><Segments label="Compare teammates by" options={Object.keys(MEASURES) as Measure[]} value={measure} change={setMeasure}/></div>
      <div className="grid grid-cols-6 gap-2 upto-1100:grid-cols-4 upto-900:grid-cols-3 upto-560:grid-cols-2">{pairs.map(p => <Mates key={p.a.id} p={p} measure={measure} tol={measure === 'Full throttle' ? tol : .3} unit={unit} tint={tint}
        on={view === 'Chart' && [a, b].every(r => r.driver.id === p.a.id || r.driver.id === p.b.id)} choose={() => { setPicked([p.a.id, p.b.id]); setView('Chart') }}/>)}
        <p className="px-4 py-3 text-[12.5px] leading-normal text-muted">The bar counts the {units.toLowerCase()} each was ahead; grey: level. A click puts the pair on the corner.</p></div></>}
    <Method m={cornerStyle} c={{ tol, clear: CLEAR, level: LEVEL_M, season: unit === 'session' }} notes={notes} lead={`${count(drawn.length, 'driver')}${fewest ? `, at least ${fewest} dry sessions each` : ''}`}/>
  </Card>
}
