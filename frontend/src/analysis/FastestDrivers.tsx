import { useMemo, useState } from 'react'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { Empty, ErrorState, Loading } from '../ui/States'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { eraStep, fastestDrivers } from '../methods/drivers'
import type { FastestDrivers } from '../api/types/fastest-drivers'
import { KindSwitch } from './KindSwitch'
import { surname, TEAM_TONE } from './picked'
import type { Kind } from './TeammateGraph'
import { tip, type TipParts } from '../ui/tip'
import { sheet } from '../share/sheet'

/* Every driver ranked by their speed against teammates, and how far apart drivers were in each era. Every figure comes from the API. */

const SPANS = ['Best three seasons', 'Whole career'] as const
const ROWS = 20
const MARK = {
  a: 'bg-[color-mix(in_srgb,var(--a)_15%,transparent)] shadow-[inset_3px_0_0_var(--a)]',
  b: 'bg-[color-mix(in_srgb,var(--b)_15%,transparent)] shadow-[inset_3px_0_0_var(--b)]',
}
const years = (a: number, b: number) => a === b ? String(a) : `${a}–${b}`
const steps = (v: number) => (v < -.05 ? '−' : '') + Math.abs(v).toFixed(1)

export const useFastest = (kind: Kind) => useApi(signal => api.fastestDrivers(kind, signal), [kind])
type State = ReturnType<typeof useFastest>

/** The state of the data when there is no card to draw yet. */
const waiting = (s: State) => s.status === 'loading' ? <Loading shape="bars" rows={20}/> : s.status === 'error'
  ? s.error.status === 404 ? <Empty>The fastest drivers are not measured yet.</Empty> : <ErrorState message="The fastest drivers could not be loaded." retry={() => location.reload()}/> : null

/** The ranking. `canCompare`: whether the teammate graph has the driver (from 1996); `onPick` compares them in their best of those seasons.
 *  `picked`: the two drivers compared, marked in their colours (`--a`, `--b`). */
export function FastestCard({ state, kind, setKind, picked, canCompare, onPick }: { state: State; kind: Kind; setKind: (k: Kind) => void; picked: readonly [a: string, b: string]; canCompare: (id: string) => boolean; onPick: (id: string, first: number, last: number) => void }) {
  const [span, setSpan] = useState<typeof SPANS[number]>(SPANS[0])
  const [all, setAll] = useState(false)
  // an initial where two drivers share the family name (Jos and Max Verstappen)
  const short = useMemo(() => {
    const all = state.status === 'ok' ? [...state.data.best3, ...state.data.career].flatMap(r => [r.driver, ...r.mates]) : []
    const same = new Map<string, Set<string>>()
    for (const d of all) same.set(surname(d.name), (same.get(surname(d.name)) ?? new Set()).add(d.id))
    return (name: string) => (same.get(surname(name))?.size ?? 0) > 1 ? `${name[0]}. ${surname(name)}` : surname(name)
  }, [state])
  if (state.status !== 'ok') return <Card title="The fastest drivers">{waiting(state)}</Card>
  const list = span === SPANS[0] ? state.data.best3 : state.data.career, rows = all ? list : list.slice(0, ROWS)
  const lo = Math.min(...rows.map(r => r.steps_lo)) - .15, hi = Math.max(...rows.map(r => r.steps_hi)), X = (v: number) => (v - lo) / (hi - lo) * 100
  const cols = 'p-2 gap-3.5 grid grid-cols-[28px_220px_minmax(0,1fr)_60px_110px_210px] items-center upto-900:gap-2.5 upto-900:grid-cols-[22px_minmax(0,1.25fr)_minmax(0,1fr)_42px]'
  const head = 'text-muted text-[10.5px] font-bold tracking-[.14em] uppercase'
  return <Card eyebrow={`${kind === 'race' ? 'Race pace' : 'Qualifying'} · every driver since ${state.data.first_season} with four seasons or more`} title="The fastest drivers" table={sheet(list, { Place: r => r.rank, 'Place could be from': r => r.rank_lo, to: r => r.rank_hi, Driver: r => r.driver.name, 'From season': r => r.first, 'To season': r => r.last, 'Steps ahead of the average driver': r => r.steps, '80 % range from (steps)': r => r.steps_lo, 'to (steps)': r => r.steps_hi, 'Comparisons with teammates': r => r.comparisons })}
    actions={<><Segments label="Seasons" options={SPANS} value={span} change={setSpan}/><KindSwitch kind={kind} set={setKind}/></>}>
    <p className="mb-3 max-w-[100ch] text-muted text-[14px] leading-normal">From gaps between teammates only, so a quick car does not help. One step is the usual gap between two drivers of that time, so every era counts the same.</p>
    <div className={`${cols} ${head} upto-900:hidden`}><span/><span>Driver, {span.toLowerCase()}</span><span>Ahead of the average driver of their time</span><span className="text-right">Steps</span><span className="text-right">Place could be</span><span>Measured against</span></div>
    <ol data-least="900">{rows.map(r => {
      const can = canCompare(r.driver.id)
      const cells = <>
        <span className="text-right text-muted font-bold">{r.rank}</span>
        <span className="min-w-0"><b className="block truncate font-[650]">{r.driver.name}</b><small className="block text-muted text-[12px]">{years(r.first, r.last)}</small></span>
        <span className="h-4 relative"><i className="h-1 top-1.5 rounded-[2px] absolute bg-line" style={{ left: X(r.steps_lo) + '%', width: X(r.steps_hi) - X(r.steps_lo) + '%' }}/>
          <em className="size-3 top-0.5 rounded-full absolute transform-[translateX(-50%)] bg-(--c)" style={{ left: X(r.steps) + '%' }}/></span>
        <b className="text-right tabular-nums">{steps(r.steps)}</b>
        <span className="text-right text-muted tabular-nums upto-900:hidden">{r.rank_lo === r.rank_hi ? r.rank_lo : `${r.rank_lo} to ${r.rank_hi}`}</span>
        <small className="text-muted text-[12.5px] upto-900:hidden">{r.mates.map(m => short(m.name)).join(', ')}</small></>
      const row = `${TEAM_TONE} ${cols} w-full rounded-[10px] text-left text-[14px] hover:bg-surface-hover upto-640:text-[13px] ${r.driver.id === picked[0] ? MARK.a : r.driver.id === picked[1] ? MARK.b : ''}`
      const say: TipParts = { who: r.driver.name, side: years(r.first, r.last), big: `${steps(r.steps)} steps`, say: 'ahead of the average driver of their time', range: { at: r.steps, lo: r.steps_lo, hi: r.steps_hi },
        foot: `80 % range: ${steps(r.steps_lo)} to ${steps(r.steps_hi)} steps · place ${r.rank_lo === r.rank_hi ? r.rank_lo : `${r.rank_lo} to ${r.rank_hi}`} · ${r.comparisons} comparisons` }
      return <li key={r.driver.id} className={`border-t border-line first:border-t-0 ${all ? '' : 'upto-640:nth-[n+13]:hidden'}`}>
        {can ? <button type="button" className={`${row} cursor-pointer`} style={colour(r.last_team.name, r.last_season)} {...tip({ ...say, go: 'compare them above' })} onClick={() => onPick(r.driver.id, r.first, r.last)}>{cells}</button>
          : <div className={row} style={colour(r.last_team.name, r.last_season)} {...tip({ ...say, foot: `${say.foot} · raced before the teammate graph begins in 1996` })}>{cells}</div>}</li>
    })}</ol>
    {list.length > ROWS && <button type="button" onClick={() => setAll(!all)}
      className="px-4.5 py-2.25 mx-auto mt-3.5 rounded-[99px] border border-line block bg-surface text-ink text-[13px] font-[650] cursor-pointer hover:bg-pressed">{all ? 'Show fewer' : `Show all ${list.length}`}</button>}
    <p className="gap-x-5 gap-y-2 mt-3.5 flex flex-wrap text-muted text-[12.5px]"><span>dot: the driver, in the colour of their last team · line: the 80 % range</span><span>click a driver who raced since 1996 to compare them above</span></p>
    <Method m={fastestDrivers} notes={[
      kind === 'race' && ['Before 1996', 'There are no lap times, so race pace starts in 1996. Qualifying goes back to 1950.'],
      kind === 'qualifying' && ['Before 1996', 'There is no weather record, so every Grand Prix counts, and each driver\'s gap comes from their best time of the weekend.'],
      ['Who is missing', 'Drivers with fewer than four measured seasons or fewer than 40 comparisons with a teammate. Best three seasons also needs three measured seasons close together.'],
      ['Close places', 'Most places cannot be told apart from the ones around them: read "Place could be" with the place.']]}/>
  </Card>
}

/** One step in each era, % of lap time. */
export function EraCard({ state, kind, setKind }: { state: State; kind: Kind; setKind: (k: Kind) => void }) {
  if (state.status !== 'ok') return <Card className="swap-card" title="How far apart the drivers were">{waiting(state)}</Card>
  const s: FastestDrivers['spread'] = state.data.spread
  if (!s.length) return <Card className="swap-card" title="How far apart the drivers were"><Empty>No season has enough teammates to measure this yet.</Empty></Card>
  const phone = matchMedia('(max-width: 640px)').matches, a = s[0], b = s[s.length - 1]
  const W = phone ? 400 : 1400, H = phone ? 290 : 400, L = 46, B = 34, high = Math.max(...s.map(e => e.step.hi)), tick = high > .6 ? .25 : .1, top = Math.ceil((high - tick * .1) / tick) * tick * 1.08
  const X = (y: number) => L + (y - a.season) / Math.max(1, b.season - a.season) * (W - L - 10), Y = (v: number) => 14 + (1 - v / top) * (H - 14 - B), w = X(a.season + 1) - X(a.season)
  const path = (get: (e: typeof a) => number, of = s) => of.map(e => `${X(e.season).toFixed(1)},${Y(get(e)).toFixed(1)}`).join('L')
  const every = b.season - a.season > 40 ? 20 : 10, marks = s.map(e => e.season).filter(y => y === a.season || y === b.season || (y % every === (a.season % every) && b.season - y > every / 3))
  const big = (e: typeof a, text: string) => <span><b className="block text-[28px] font-[760] tracking-[-.02em] leading-tight">{e.step.pct.toFixed(2)} %</b><small className="text-muted text-[12.5px]">{text} {e.season}</small></span>
  return <Card className="swap-card" eyebrow={`One step in each era · ${kind === 'race' ? 'race pace' : 'qualifying'}`} title="How far apart the drivers were" table={sheet(s, { Season: e => e.season, 'One step (%)': e => e.step.pct, '80 % range from (%)': e => e.step.lo, 'to (%)': e => e.step.hi })} actions={<KindSwitch kind={kind} set={setKind}/>}>
    <div className="gap-7 flex">{big(a, 'of lap time in')}{big(b, 'in')}</div>
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" className="[&_text]:fill-muted [&_text]:text-[11.5px]" role="img" aria-label={`How far apart drivers were, ${a.season} to ${b.season}`}>
      {Array.from({ length: Math.floor(top / tick) + 1 }, (_, i) => i * tick).map(v => <g key={v}><line x1={L} x2={W - 10} y1={Y(v)} y2={Y(v)} className="stroke-line"/><text x={L - 8} y={Y(v) + 4} textAnchor="end">{Number(v.toFixed(2))} %</text></g>)}
      <path d={`M${path(e => e.step.hi)}L${path(e => e.step.lo, [...s].reverse())}Z`} fill="#e0a21a" opacity=".18"/>
      <path d={`M${path(e => e.step.pct)}`} fill="none" stroke="#e0a21a" strokeWidth="2.5"/>
      {marks.map(y => <text key={y} x={X(y)} y={H - 10} textAnchor={y === b.season ? 'end' : 'middle'}>{y}</text>)}
      {s.map(e => <rect key={e.season} x={X(e.season) - w / 2} y={14} width={w} height={H - 14 - B} fill="transparent" className="hover:fill-ink-5" {...tip({ who: String(e.season), big: `${e.step.pct.toFixed(2)} %`, say: 'the usual gap between two drivers in the same car', range: { at: e.step.pct, lo: e.step.lo, hi: e.step.hi }, foot: `80 % range: ${e.step.lo.toFixed(2)} to ${e.step.hi.toFixed(2)} %`, tone: '#e0a21a' })}/>)}
    </svg>
    <p className="text-muted text-[12.5px]">the usual gap between two drivers in the same car · shaded: its 80 % range</p>
    <Method m={eraStep}/>
  </Card>
}
