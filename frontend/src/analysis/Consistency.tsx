import type { CSSProperties } from 'react'
import { Method } from '../ui/Method'
import { steadyRace, steadySeason } from '../methods/race'
import { api } from '../api/client'
import type { SeasonTraffic1 as SeasonRow } from '../api/types/season-traffic'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, Loading } from '../ui/States'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { eventKey } from '../seasons/shared'
import { barLeft, barRight } from './bar'
import { count } from './Tyre'

const csChartLi = 'gap-2.5 grid grid-cols-[22px_minmax(110px,170px)_minmax(60px,1fr)_96px] items-center min-h-8.5'

const s3 = (v: number) => v.toFixed(3) + ' s'

type Row = { key: string; code: string; team: string; sd?: number | null; detail: string; note?: string }

/** Every measured driver as a bar of lap scatter, steadiest first (as the traffic card beside it); unmeasured drivers below with why. */
function Bars({ rows, year }: { rows: Row[]; year: number }) {
  const measured = rows.filter(r => r.sd != null).sort((a, b) => a.sd! - b.sd!)
  const rest = rows.filter(r => r.sd == null)
  const max = Math.max(...measured.map(r => r.sd!), .1) * 1.05
  return <ol className="cs-chart">
    {measured.map((r, i) => <li key={r.key} className={`tint ${csChartLi}`} style={{ ...colour(r.team, year), '--i': Math.min(i, 24) } as CSSProperties}>
      <span className="fl-num pit-n">{i + 1}</span>
      <span className="pace-team"><i className="bg-(color:--series)"/>{r.code}<small>{teamDisplayName(r.team, year)}</small></span>
      <span className="rounded-[5px] relative h-2.5 bg-ink-6"><b className="right-auto left-0 inset-y-0 rounded-[5px] absolute bg-(color:--series)" style={{ width: `${r.sd! / max * 100}%` }}/></span>
      <span className={'fl-num' + (i === 0 ? ' fl-best' : '')}>{s3(r.sd!)}<small className="pit-n text-[10.5px] block">{r.detail}</small></span>
    </li>)}
    {rest.map(r => <li key={r.key} className={`tint ${csChartLi}`} style={colour(r.team, year)}>
      <span className="fl-num pit-n">–</span>
      <span className="pace-team"><i className="bg-(color:--series)"/>{r.code}<small>{teamDisplayName(r.team, year)}</small></span>
      <small className="pit-n col-[3/-1]">{r.note || 'Not measured.'}</small>
    </li>)}
  </ol>
}

/** One race: each driver's spread of racing laps around their own expected pace, most consistent first. */
export function RaceConsistency({ year, round, session }: { year: number; round: number; session: 'race' | 'sprint' }) {
  const state = useApi(signal => api.traffic(eventKey(year, round), session, signal), [year, round, session])
  return <Card className="champ-full" eyebrow="Consistency" title="Who drove the steadiest laps" actions={<span className="chip">lap scatter, seconds · lower is steadier</span>}>
    {state.status === 'loading' ? <Loading/>
      : state.status === 'error' ? <Empty>{year < 2018 ? 'Consistency is measured from 2018, when full lap data starts.' : 'Not measured for this session.'}</Empty>
      : <Bars year={year} rows={state.data.drivers.map(d => ({ key: d.driver.id, code: d.driver.code, team: d.driver.team.name,
        sd: d.consistency_sd_s, detail: count(d.consistency_laps, 'lap'), note: d.consistency_note }))}/>}
    <Method m={steadyRace}/>
  </Card>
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
  const best = placed[0].consistency_sd_s!, top = placed[Math.min(2, placed.length - 1)].consistency_sd_s! * 1.6, max = placed[placed.length - 1].consistency_sd_s! * 1.12
  const mark = (to: number) => [1, .75, .5, .25, .1].find(m => m <= to * .95) ?? .05
  const rest = placed.slice(3), half = Math.ceil(rest.length / 2)
  return <Card className="champ-full mb-(--section-gap)" eyebrow="Consistency" title="Most consistent drivers" actions={<span className="chip">lap scatter in a typical race · narrower is steadier</span>}>
    <ol className="mb-5.5 gap-4 grid grid-cols-3 upto-900:grid-cols-[minmax(0,1fr)]">{placed.slice(0, 3).map((d, i) => <li key={d.driver!.id} style={tint(d)}
      className="tint relative px-5 pt-4.5 pb-4 rounded-[22px] border border-line min-w-0 bg-[radial-gradient(ellipse_80%_130px_at_15%_0,color-mix(in_srgb,var(--series)_20%,transparent),transparent)] bg-surface-2">
      <span className="absolute right-5 top-2.5 text-[54px] font-extralight tracking-[-.05em] leading-[1.1] text-quiet opacity-55">{i + 1}</span>
      <p className="pace-team [&&]:font-bold text-[16px] [&>i]:w-1 [&>i]:h-4.5"><i/>{d.family_name || d.driver!.code}<small className="[&&]:text-[12.5px]">{teamDisplayName(d.team.name, year)}</small></p>
      <b className={'block mt-2 text-[46px] font-light tracking-[-.035em] leading-[1.1] tabular-nums' + (i ? '' : ' text-(color:--fastest)')}>{d.consistency_sd_s!.toFixed(3)}<small className="ml-1.25 text-[15px] tracking-normal text-muted">s</small></b>
      <Band sd={d.consistency_sd_s!} max={top} tall/>
      <Scale max={top} marks={[mark(top) / 2, mark(top)]}/>
      <p className="mt-1.5 text-[12.5px] text-muted">{count(d.consistency_races, 'race')} · {i ? <><b className="font-[650] text-ink">+{(d.consistency_sd_s! - best).toFixed(3)} s</b> to the steadiest</> : <b className="font-[650] text-ink">the steadiest of the season</b>}</p>
    </li>)}</ol>
    {rest.length > 0 && <div className="gap-x-11 gap-y-4 grid grid-cols-2 upto-1100:grid-cols-[minmax(0,1fr)]">{[rest.slice(0, half), rest.slice(half)].filter(l => l.length).map((list, k) => <ol key={k} className={k ? 'upto-1100:-mt-4' : ''}>
      <li className={`${listRow} h-6.5 [&&]:text-[11px] text-quiet ${k ? 'upto-1100:hidden' : ''}`}><span/><span/><Scale max={max} marks={[mark(max)]}/><span className="text-right">Scatter</span><span className="text-right">Races</span></li>
      {list.map(d => <li key={d.driver!.id} className={`tint ${listRow} h-8.25 -mx-2.5 px-2.5 rounded-[10px] transition-colors hover:bg-surface`} style={tint(d)}>
        <small className="text-[11.5px] text-quiet text-right tabular-nums">{d.consistency_place}</small>
        <span className="pace-team [&&]:font-bold"><i/>{d.driver!.code}<small className="upto-560:hidden">{teamDisplayName(d.team.name, year)}</small></span>
        <Band sd={d.consistency_sd_s!} max={max}/>
        <b className="text-right font-[650] tabular-nums">{d.consistency_sd_s!.toFixed(3)} s</b>
        <span className="text-right text-muted tabular-nums">{d.consistency_races}</span>
      </li>)}</ol>)}</div>}
    {few.length > 0 && <p className="mt-3.5 px-4 py-2.75 rounded-[14px] border border-dashed border-line text-[12.5px] leading-normal text-muted"><b className="font-[650] text-ink">Not placed</b>, measured in fewer than half of the season's races ({need} of {races} needed): {few.map((d, i) => <span key={d.driver!.id}>{i > 0 && ', '}<b className="font-[650] text-ink">{d.driver!.code}</b> {d.consistency_sd_s != null ? `${d.consistency_sd_s.toFixed(3)} s in ${count(d.consistency_races, 'race')}` : 'no race with enough laps'}</span>)}.</p>}
    <Method m={steadySeason} c={{ need, races }}/>
  </Card>
}
