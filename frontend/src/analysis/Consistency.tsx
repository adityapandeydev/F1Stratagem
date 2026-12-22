import type { CSSProperties } from 'react'
import { Method } from '../ui/Method'
import { steadyRace, steadySeason } from '../methods/race'
import { api } from '../api/client'
import type { TrafficDriver } from '../api/types/event-traffic'
import type { SeasonTraffic1 as SeasonRow } from '../api/types/season-traffic'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, Loading } from '../ui/States'
import { tip } from '../ui/tip'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { eventKey } from '../seasons/shared'
import { barLeft, barRight } from './bar'
import { count } from './Tyre'
import { consistencyTable, raceConsistencyTable } from './tables'

const s3 = (v: number) => v.toFixed(3) + ' s'

const steadyRow = 'grid grid-cols-[18px_96px_minmax(0,1fr)_66px] gap-x-3 items-center px-2.5 -mx-2.5 rounded-[12px] upto-560:grid-cols-[16px_78px_minmax(0,1fr)_56px] upto-560:gap-x-2'

/** A driver's counted laps as a line around their own pace (slower above, quicker below) over the band of their lap scatter. A lap that
 *  did not count breaks the line. `pxS` is the height of one second, the same for every driver of the race. */
function LapLine({ d, laps, height, pxS }: { d: TrafficDriver; laps: number; height: number; pxS: number }) {
  const mid = height / 2, sd = d.consistency_sd_s!, band = Math.min(sd * pxS, mid), fade = `steady-${d.driver.number}`, first = d.steady_laps[0].lap
  const path = d.steady_laps.map((l, i) => `${i && d.steady_laps[i - 1].lap === l.lap - 1 ? 'L' : 'M'}${l.lap},${(mid - l.off_s * pxS).toFixed(1)}`).join('')
  return <svg viewBox={`1 0 ${Math.max(1, laps - 1)} ${height}`} preserveAspectRatio="none" className="block w-full" style={{ height }} aria-hidden="true">
    <defs><linearGradient id={fade}><stop stopColor="var(--series)" stopOpacity=".12"/><stop offset="1" stopColor="var(--series)" stopOpacity=".5"/></linearGradient></defs>
    <rect x={first} width={Math.max(.5, d.steady_laps.at(-1)!.lap - first)} y={mid - band} height={band * 2} fill={`url(#${fade})`}/>
    <path d={path} fill="none" className="stroke-[color-mix(in_srgb,var(--series)_82%,var(--text))]" strokeWidth={height > 40 ? 1.9 : 1.5} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke"/>
  </svg>
}

/** One race: every driver's laps around their own pace, the steadiest first. */
export function RaceConsistency({ year, round, session, laps, steps }: { year: number; round: number; session: 'race' | 'sprint'; laps: number | null; steps: Map<string, number> }) {
  const state = useApi(signal => api.traffic(eventKey(year, round), session, signal), [year, round, session])
  return <Card className="champ-full" eyebrow="Consistency" title="Who drove the steadiest laps" table={state.status === 'ok' ? raceConsistencyTable(state.data) : undefined}>
    {state.status === 'loading' ? <Loading shape="ranges" rows={20}/>
      : state.status === 'error' ? <Empty>{year < 2018 ? 'Consistency is measured from 2018, when full lap data starts.' : 'Not measured for this session.'}</Empty>
      : <LapLines drivers={state.data.drivers} year={year} laps={laps} steps={steps}/>}
    <Method m={steadyRace}/>
  </Card>
}

/** `steps`: which shade of the team's colour each driver has on this page, by code. */
function LapLines({ drivers, year, laps: distance, steps }: { drivers: TrafficDriver[]; year: number; laps: number | null; steps: Map<string, number> }) {
  const placed = drivers.filter(d => d.consistency_allowed_s != null).sort((a, b) => a.consistency_allowed_s! - b.consistency_allowed_s!)
  const none = drivers.filter(d => d.consistency_sd_s == null), noCar = drivers.filter(d => d.consistency_sd_s != null && d.consistency_allowed_s == null)
  if (!placed.length) return <Empty>No driver has enough laps at racing speed in this session.</Empty>
  const laps = Math.max(distance ?? 0, ...placed.map(d => d.steady_laps.at(-1)?.lap ?? 0), 2)
  // one scale for the race, set by the wildest driver but by no more than twice the middle one, so one wild race does not flatten the rest
  const sds = placed.map(d => d.consistency_sd_s!).sort((a, b) => a - b), pxS = 19 / (1.9 * Math.min(sds.at(-1)!, 2 * sds[Math.floor(sds.length / 2)]))
  const step = laps > 40 ? 10 : 5, marks = [1, ...Array.from({ length: Math.floor(laps / step) }, (_, i) => (i + 1) * step)].filter(l => l === 1 || l > 2)
  return <>
    <ol>
      <li className={`${steadyRow} h-6 text-[11.5px] text-quiet`} aria-hidden="true"><span/><span/><span className="relative h-4 tabular-nums">{marks.map(l => <span key={l} className={`absolute whitespace-nowrap ${l === 1 ? '' : '-translate-x-1/2'} ${l % (step * 2) ? 'upto-560:hidden' : ''}`} style={{ left: `${(l - 1) / (laps - 1) * 100}%` }}>{l === 1 ? 'Lap 1' : l}</span>)}</span><span className="text-right">Scatter</span></li>
      {placed.map((d, i) => { const top = i < 3, slow = d.steady_laps.reduce((a, b) => b.off_s > a.off_s ? b : a), quick = d.steady_laps.reduce((a, b) => b.off_s < a.off_s ? b : a)
        return <li key={d.driver.id} className={`tint ${steadyRow} transition-colors hover:bg-surface ${i === 3 ? 'mt-4 relative before:absolute before:inset-x-2.5 before:-top-2 before:border-t before:border-line' : ''}`} style={{ ...colour(d.driver.team.name, year, steps.get(d.driver.code)), '--i': Math.min(i, 24) } as CSSProperties}>
          <small className="text-[12px] text-quiet text-right tabular-nums">{i + 1}</small>
          <span className="grid grid-cols-[3px_minmax(0,1fr)] gap-x-2.25 leading-[1.2]"><i className={`row-span-2 self-center w-0.75 rounded-[2px] bg-(color:--series) ${top ? 'h-8' : 'h-6.5'}`}/><b className={top ? 'text-[16px]' : 'text-[14px]'}>{d.driver.code}</b><small className="truncate text-[11px] text-muted">{teamDisplayName(d.driver.team.name, year)}</small></span>
          <span className="min-w-0" {...tip({ who: d.driver.code, side: count(d.consistency_laps, 'lap'), big: s3(d.consistency_allowed_s!), say: 'lap scatter, the car allowed for', rows: [['As measured', s3(d.consistency_sd_s!)], [`Slowest, lap ${slow.lap}`, `+${slow.off_s.toFixed(2)} s`], [`Quickest, lap ${quick.lap}`, `−${Math.abs(quick.off_s).toFixed(2)} s`]], foot: 'against their own pace' })}><LapLine d={d} laps={laps} height={top ? 50 : 38} pxS={pxS}/></span>
          <b className={`text-right tabular-nums whitespace-nowrap ${top ? 'text-[18px] font-medium tracking-[-.02em] upto-560:text-[14px]' : 'text-[13.5px]'} ${i ? '' : 'text-(color:--fastest)'}`}>{s3(d.consistency_allowed_s!)}</b>
        </li> })}
    </ol>
    {noCar.length > 0 && <p className="mt-3.5 px-4 py-2.75 rounded-[14px] border border-dashed border-line text-[12.5px] leading-normal text-muted"><b className="font-[650] text-ink">{noCar.map(d => d.driver.code).join(', ')}</b> Not placed: how quick the car was is not measured for this weekend, so it cannot be allowed for. As measured: {noCar.map(d => `${d.driver.code} ${s3(d.consistency_sd_s!)}`).join(', ')}.</p>}
    {none.length > 0 && <p className="mt-3.5 px-4 py-2.75 rounded-[14px] border border-dashed border-line text-[12.5px] leading-normal text-muted"><b className="font-[650] text-ink">{none.map(d => d.driver.code).join(', ')}</b> {none[0].consistency_note}</p>}
    <p className="mt-3.5 flex flex-wrap items-center gap-x-5.5 gap-y-1.5 text-[12.5px] text-muted [&>span]:inline-flex [&>span]:items-center [&>span]:gap-2"><span><i className="w-6.5 h-2.5 rounded-[3px] bg-[linear-gradient(90deg,var(--color-ink-12),var(--color-ink-45))]"/>the scatter as measured</span><span><i className="w-6.5 border-t-2 border-muted"/>each lap</span><span>gap: a lap that does not count</span></p>
  </>
}

/** A driver's lap scatter drawn to scale on both sides of their own pace. */
function Band({ sd, max, tall }: { sd: number; max: number; tall?: boolean }) {
  const bar = { width: `${sd / max * 50}%` }, high = tall ? 'h-4' : 'h-2.75'
  return <span className={`relative block ${tall ? 'h-10 mt-2 mb-1' : 'h-full'}`}>
    <span className="absolute inset-x-0 top-1/2 border-t border-dotted border-line"/>
    <span className={`${barLeft} right-1/2 ${high}`} style={bar}/><span className={`${barRight} left-1/2 ${high}`} style={bar}/>
    <span className="absolute inset-y-0 left-1/2 w-0.5 -ml-px bg-quiet opacity-60"/>
  </span>
}

/** The band's scale: the driver's own pace in the middle. */
function Scale({ max, marks }: { max: number; marks: number[] }) {
  return <span className="relative block h-4 text-[11px] text-quiet">{[...marks.map(m => -m), 0, ...marks].map(v =>
    <span key={v} className={'absolute -translate-x-1/2 whitespace-nowrap tabular-nums' + (v || marks.length > 1 ? '' : ' upto-560:hidden')} style={{ left: `${50 + v / max * 50}%` }}>{v ? `${v < 0 ? '−' : '+'}${Math.abs(v)}${Math.abs(v) === Math.max(...marks) ? ' s' : ''}` : 'own pace'}</span>)}</span>
}

const listRow = 'grid grid-cols-[18px_150px_minmax(0,1fr)_58px_44px] gap-x-2.5 items-center text-[13px] upto-560:grid-cols-[18px_52px_minmax(0,1fr)_54px_36px] upto-560:gap-x-2'

/** A season: the drivers by the lap scatter of their typical race, the three steadiest on top. */
/** Both figures of a driver, for the box on hover: with the car allowed for, and as measured. */
const both = (d: SeasonRow) => ({ who: d.family_name || d.driver!.code, side: count(d.consistency_races, 'race'), big: s3(d.consistency_allowed_s!), say: 'lap scatter, the car allowed for', rows: [['As measured', s3(d.consistency_sd_s!)] as [string, string]] })

export function SeasonConsistency({ year }: { year: number }) {
  const state = useApi(signal => api.seasonTraffic(year, signal), [year])
  if (state.status !== 'ok') return null
  const { drivers, season_races: races, consistency_min_races: need } = state.data
  const placed = drivers.filter(d => d.consistency_place != null).sort((a, b) => a.consistency_place! - b.consistency_place!)
  if (!placed.length) return null
  const few = drivers.filter(d => d.consistency_place == null)
  const seen = new Map<string, number>(), steps = new Map<string, number>()
  for (const d of placed) { const n = seen.get(d.team.id) ?? 0; steps.set(d.driver!.id, n); seen.set(d.team.id, n + 1) }
  const tint = (d: SeasonRow) => colour(d.team.name, year, steps.get(d.driver!.id))
  // the podium and the list each on their own scale, so that a wide spread further down does not squeeze the first three
  const best = placed[0].consistency_allowed_s!, top = placed[Math.min(2, placed.length - 1)].consistency_allowed_s! * 1.6, max = placed[placed.length - 1].consistency_allowed_s! * 1.12
  const mark = (to: number) => [1, .75, .5, .25, .1].find(m => m <= to * .95) ?? .05
  const rest = placed.slice(3), half = Math.ceil(rest.length / 2)
  return <Card className="champ-full mb-(--section-gap)" eyebrow="Consistency" title="Most consistent drivers" table={consistencyTable(placed, year)} actions={<span className="chip">lap scatter in a typical race, the car allowed for</span>}>
    <ol className="mb-5.5 gap-4 grid grid-cols-3 upto-900:grid-cols-[minmax(0,1fr)]">{placed.slice(0, 3).map((d, i) => <li key={d.driver!.id} style={tint(d)} {...tip(both(d))}
      className="tint relative px-5 pt-4.5 pb-4 rounded-[22px] border border-line min-w-0 bg-[radial-gradient(ellipse_80%_130px_at_15%_0,color-mix(in_srgb,var(--series)_20%,transparent),transparent)] bg-surface-2">
      <span className="absolute right-5 top-2.5 text-[54px] font-extralight tracking-[-.05em] leading-[1.1] text-quiet opacity-55">{i + 1}</span>
      <p className="pace-team [&&]:font-bold text-[16px] [&>i]:w-1 [&>i]:h-4.5"><i/>{d.family_name || d.driver!.code}<small className="[&&]:text-[12.5px]">{teamDisplayName(d.team.name, year)}</small></p>
      <b className={'block mt-2 text-[46px] font-light tracking-[-.035em] leading-[1.1] tabular-nums' + (i ? '' : ' text-(color:--fastest)')}>{d.consistency_allowed_s!.toFixed(3)}<small className="ml-1.25 text-[15px] tracking-normal text-muted">s</small></b>
      <Band sd={d.consistency_allowed_s!} max={top} tall/>
      <Scale max={top} marks={[mark(top) / 2, mark(top)]}/>
      <p className="mt-1.5 text-[12.5px] text-muted">{count(d.consistency_races, 'race')} · {i ? <><b className="font-[650] text-ink">+{(d.consistency_allowed_s! - best).toFixed(3)} s</b> to the steadiest</> : <b className="font-[650] text-ink">the steadiest of the season</b>}</p>
    </li>)}</ol>
    {rest.length > 0 && <div className="gap-x-11 gap-y-4 grid grid-cols-2 upto-1100:grid-cols-[minmax(0,1fr)]">{[rest.slice(0, half), rest.slice(half)].filter(l => l.length).map((list, k) => <ol key={k} className={k ? 'upto-1100:-mt-4' : ''}>
      <li className={`${listRow} h-6.5 [&&]:text-[11px] text-quiet ${k ? 'upto-1100:hidden' : ''}`}><span/><span/><Scale max={max} marks={[mark(max)]}/><span className="text-right">Scatter</span><span className="text-right">Races</span></li>
      {list.map(d => <li key={d.driver!.id} className={`tint ${listRow} h-8.25 -mx-2.5 px-2.5 rounded-[10px] transition-colors hover:bg-surface`} style={tint(d)} {...tip(both(d))}>
        <small className="text-[11.5px] text-quiet text-right tabular-nums">{d.consistency_place}</small>
        <span className="pace-team [&&]:font-bold"><i/>{d.driver!.code}<small className="upto-560:hidden">{teamDisplayName(d.team.name, year)}</small></span>
        <Band sd={d.consistency_allowed_s!} max={max}/>
        <b className="text-right font-[650] tabular-nums">{d.consistency_allowed_s!.toFixed(3)} s</b>
        <span className="text-right text-muted tabular-nums">{d.consistency_races}</span>
      </li>)}</ol>)}</div>}
    {few.length > 0 && <p className="mt-3.5 px-4 py-2.75 rounded-[14px] border border-dashed border-line text-[12.5px] leading-normal text-muted"><b className="font-[650] text-ink">Not placed</b>, measured in fewer than half of the season's races ({need} of {races} needed): {few.map((d, i) => <span key={d.driver!.id}>{i > 0 && ', '}<b className="font-[650] text-ink">{d.driver!.code}</b> {d.consistency_allowed_s != null ? `${d.consistency_allowed_s.toFixed(3)} s in ${count(d.consistency_races, 'race')}` : 'no race with enough laps'}</span>)}.</p>}
    <Method m={steadySeason} c={{ need, races }}/>
  </Card>
}
