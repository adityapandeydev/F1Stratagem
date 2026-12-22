import { useMemo, useState } from 'react'
import { Segments } from '../championship/Segments'
import { lapSaid, perLap, signOf, UNITS, type Unit } from './unit'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { Empty, ErrorState, Loading } from '../ui/States'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { teammatePairs } from '../methods/drivers'
import type { TeammatePair } from '../api/types/teammate-pairs'
import { KindSwitch } from './KindSwitch'
import { surname, TEAM_TONE } from './picked'
import type { Kind } from './TeammateGraph'
import { tip } from '../ui/tip'
import { sheet } from '../share/sheet'

/* Teammates with 15 sessions together or more, from level to one-sided. Every figure comes from the API. */

const ROWS = 5
const years = (p: TeammatePair) => p.first === p.last ? String(p.first) : `${p.first}–${Math.floor(p.first / 100) === Math.floor(p.last / 100) ? String(p.last).slice(2) : p.last}`
const teams = (p: TeammatePair) => [...new Set(p.teams.map(t => teamDisplayName(t.name, p.main_season)))].join(', ')

/** `onPick` compares the two in the season they met most. */
export function PairsCard({ kind, setKind, onPick }: { kind: Kind; setKind: (k: Kind) => void; onPick: (a: string, b: string, season: number) => void }) {
  const state = useApi(signal => api.teammatePairs(kind, signal), [kind])
  const title = 'Teammates, from level to one-sided', session = kind === 'race' ? 'race' : 'session'
  const [unit, setUnit] = useState<Unit>('Percent'), sign = signOf(unit)
  const pairs = useMemo(() => { if (state.status !== 'ok') return undefined
    const f = perLap(unit, state.data.lap_s)
    return state.data.pairs.map(p => ({ ...p, gap: { pct: p.gap.pct * f, lo: p.gap.lo * f, hi: p.gap.hi * f } })) }, [state, unit])
  // an initial where two drivers share the family name
  const short = useMemo(() => {
    const same = new Map<string, Set<string>>()
    for (const d of pairs?.flatMap(p => [p.a, p.b]) ?? []) same.set(surname(d.name), (same.get(surname(d.name)) ?? new Set()).add(d.id))
    return (name: string) => (same.get(surname(name))?.size ?? 0) > 1 ? `${name[0]}. ${surname(name)}` : surname(name)
  }, [pairs])
  if (state.status === 'loading') return <Card title={title}><Loading shape="dots"/></Card>
  if (state.status === 'error') return <Card title={title}>{state.error.status === 404 ? <Empty>The teammate pairs are not measured yet.</Empty> : <ErrorState message="The teammates could not be loaded." retry={() => location.reload()}/>}</Card>
  if (!pairs?.length) return <Card title={title}><Empty>No two teammates have 15 counted sessions together yet.</Empty></Card>
  const far = pairs.slice(0, ROWS), near = [...pairs].sort((a, b) => a.closest_rank - b.closest_rank).slice(0, ROWS)
  const hi = Math.max(...far.map(p => p.gap.hi)), lo = Math.min(0, ...near.map(p => p.gap.lo)), X = (v: number) => (v - lo) / (hi - lo) * 100
  const row = (p: TeammatePair, i: number, even: boolean) => <li key={p.a.id + p.b.id} className="border-t border-line">
    <button type="button" onClick={() => onPick(p.a.id, p.b.id, p.main_season)} style={colour(p.team.name, p.main_season)} {...tip('Compare the two at the top of the page')}
      className={`${TEAM_TONE} w-full min-h-14.5 px-1.5 py-1.5 gap-3.5 grid grid-cols-[18px_minmax(0,1fr)_150px_66px] items-center rounded-[10px] text-left cursor-pointer hover:bg-surface-hover upto-1100:grid-cols-[18px_minmax(0,1fr)_110px_62px] upto-640:gap-2.5 upto-640:grid-cols-[16px_minmax(0,1fr)_60px]`}>
      <span className="text-muted text-[13px]">{i + 1}</span>
      <span className="min-w-0"><span className="gap-2.5 flex items-start text-[14.5px] leading-[1.35]"><i className="mt-0.5 w-1 h-4 rounded-[3px] flex-none bg-(--c)"/><span><b className="font-[650]">{p.a.name}</b> <span className="text-muted">and</span> {even ? <b className="font-[650]">{p.b.name}</b> : <span className="text-muted">{p.b.name}</span>}</span></span>
        <small className="block mt-0.5 text-muted text-[12.5px]">{years(p)} · {teams(p)} · {even ? short(p.a.name) + ' ' : ''}ahead in {p.ahead} of {p.sessions}</small></span>
      <span className="h-5 relative upto-640:hidden" {...tip({ who: `${surname(p.a.name)} and ${surname(p.b.name)}`, big: `${p.gap.pct.toFixed(2)} ${sign}`, say: 'between them', range: { at: p.gap.pct, lo: p.gap.lo, hi: p.gap.hi }, foot: `80 % range: ${p.gap.lo.toFixed(2)} to ${p.gap.hi.toFixed(2)} ${sign}` })}><i className="absolute inset-x-0 top-2.25 h-0.5 bg-line"/><i className="absolute inset-y-0 w-0.5 bg-muted opacity-60" style={{ left: X(0) + '%' }}/>
        <i className="absolute top-1.5 h-2 rounded-sm bg-(--c) opacity-35" style={{ left: X(p.gap.lo) + '%', width: X(p.gap.hi) - X(p.gap.lo) + '%' }}/>
        <i className="absolute top-1 size-3 -translate-x-1/2 rounded-full bg-(--c)" style={{ left: X(p.gap.pct) + '%' }}/></span>
      <b className="text-right text-[17px] tabular-nums upto-640:text-[15px]">{p.gap.pct.toFixed(2)} {sign}</b>
    </button></li>
  const list = (name: string, text: string, rows: TeammatePair[], even: boolean) => <div className="min-w-0"><h3 className="text-[16px] font-bold">{name}</h3><p className="mb-2.5 text-muted text-[12.5px]">{text}</p><ol>{rows.map((p, i) => row(p, i, even))}</ol></div>
  return <Card eyebrow={`${pairs.length} pairs with 15 ${session}s together or more, since 1996 · ${kind === 'race' ? 'race pace' : 'qualifying'}`} title={title} table={sheet(pairs, { Driver: p => p.a.name, Teammate: p => p.b.name, 'From season': p => p.first, 'To season': p => p.last, Teams: teams, [`Gap between them (${sign})`]: p => p.gap.pct, [`80 % range from (${sign})`]: p => p.gap.lo, [`to (${sign})`]: p => p.gap.hi, 'First driver ahead': p => p.ahead, [kind === 'race' ? 'Races' : 'Sessions']: p => p.sessions })} actions={<><Segments label="Unit" options={UNITS} value={unit} change={setUnit}/><KindSwitch kind={kind} set={setKind}/></>}>
    <Dots pairs={pairs} sign={sign} closest={near[0]} label={p => `${short(p.a.name)} and ${short(p.b.name)}, ${years(p)}`} onPick={onPick}/>
    <div className="mt-6 gap-x-8.5 gap-y-7 grid grid-cols-2 upto-900:grid-cols-1">
      {list('The most one-sided', 'the quicker driver first', far, false)}
      {list('The closest', 'too close to say who was quicker, the surest first', near, true)}
    </div>
    <p className="gap-x-5 gap-y-2 mt-3.5 flex flex-wrap text-muted text-[12.5px]"><span>dot: the average gap</span><span className="upto-640:hidden">pale bar: the 80 % range · upright line: level</span><span>click a pair to compare the two at the top of the page</span></p>
    <Method m={teammatePairs} lead={`The order is a guide: neighbours in a list are often too close to separate.${unit === 'Seconds' && state.status === 'ok' ? ` Seconds on a lap of ${lapSaid(state.data.lap_s)}, the same for every pair and season.` : ''}`} notes={[
      ['Who is missing', `Teammates with fewer than 15 counted ${session}s together, and every pair before 1996.`],
      ['Ahead in fewer than half', `In a close pair the driver with the better average can be behind in more ${session}s: a few large gaps weigh more than many small ones.`],
      kind === 'race' && ['Races', 'Dry races and races whose weather could not be decided. Until 2017 race pace comes from lap times and stop laps only, so those gaps are less exact.']]}/>
  </Card>
}

/** Every pair as a dot, stacked by its gap. */
function Dots({ pairs, sign, closest, label, onPick }: { pairs: TeammatePair[]; sign: string; closest: TeammatePair; label: (p: TeammatePair) => string; onPick: (a: string, b: string, season: number) => void }) {
  const phone = matchMedia('(max-width: 640px)').matches, size = phone ? .05 : .025, far = pairs[0]
  const bin = (p: TeammatePair) => Math.round(p.gap.pct / size), n = bin(far) + 1
  const stacks = Array.from({ length: n }, () => [] as TeammatePair[])
  for (const p of pairs) if (p !== closest) stacks[bin(p)].push(p)
  stacks[bin(closest)].push(closest)  // on top of its stack, under its name
  const W = phone ? 400 : 1240, L = 24, dy = phone ? 12 : 14, r = phone ? 5 : 6, tall = Math.max(...stacks.map(s => s.length)), low = tall * dy + 34
  const X = (b: number) => L + b / Math.max(1, n - 1) * (W - 2 * L), y = (i: number) => low - 11 - i * dy
  const ticks = []; for (let v = 0; v <= (n - 1) * size + 1e-9; v += .2) ticks.push(v)
  // a name sits above every stack it passes over
  const name = (p: TeammatePair, right: boolean) => { const b = bin(p), top = y(stacks[b].length - 1) - r - 2, wide = label(p).length * 6.6
    const over = Math.max(...stacks.filter((_, i) => right ? X(i) > X(b) - wide : i === b).map(s => s.length)), at = right ? Math.min(top - 26, y(over - 1) - r - 6) : 18
    return <g><text x={X(b) + (right ? r : -r)} y={at - 5} textAnchor={right ? 'end' : 'start'} className="[&&]:fill-ink font-[650]">{label(p)}</text><path d={`M${X(b)},${at}V${top}`} className="stroke-muted" fill="none" strokeDasharray="2 3"/></g> }
  return <svg viewBox={`0 0 ${W} ${low + 26}`} width="100%" className="[&_text]:fill-muted [&_text]:text-[11.5px]" role="img" aria-label={`${pairs.length} pairs of teammates by the gap between them`}>
    <line x1={L - 14} x2={W - L + 14} y1={low} y2={low} className="stroke-line" strokeWidth="1.5"/>
    {ticks.map(v => <text key={v} x={X(v / size)} y={low + 19} textAnchor="middle">{v < 1e-9 ? 'level' : v.toFixed(1) + ' ' + sign}</text>)}
    {stacks.map((s, b) => s.map((p, i) => <g key={p.a.id + p.b.id} style={colour(p.team.name, p.main_season)} className={`${TEAM_TONE} group cursor-pointer`} onClick={() => onPick(p.a.id, p.b.id, p.main_season)} {...tip({ who: years(p), side: teams(p), duel: { a: p.a.name, b: p.b.name, to: p.gap.pct }, say: `${surname(p.a.name)} ahead by ${p.gap.pct.toFixed(2)} ${sign}`, foot: `80 % range: ${p.gap.lo.toFixed(2)} to ${p.gap.hi.toFixed(2)} ${sign}`, go: 'compare them' })}>
      <circle cx={X(b)} cy={y(i)} r={dy / 2} className="fill-transparent"/><circle cx={X(b)} cy={y(i)} r={r} strokeWidth="1.5" className="fill-(--c) stroke-canvas group-hover:stroke-ink"/></g>))}
    {name(closest, false)}{far !== closest && name(far, true)}
    {!phone && <text x={W * .62} y={low * .36} textAnchor="middle">each dot is one pair of teammates, in their team's colour</text>}
  </svg>
}
