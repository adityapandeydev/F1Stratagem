import { useMemo, useState, type CSSProperties } from 'react'
import { Method } from '../ui/Method'
import { fieldBest, fieldPace } from '../methods/drivers'
import { getJson } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, ErrorState, Loading } from '../ui/States'
import { colour, fmt } from '../championship/standings'
import { Segments } from '../championship/Segments'
import { teamDisplayName } from '../theme/teamColours'
import { ChampionshipPicker } from '../championship/ChampionshipPicker'
import { RankedColumn } from './RankedColumn'
import { HeatLegend } from './HeatLegend'
import { driverPaceTable } from './tables'
import type { EntityStat, SeasonStats } from '../api/types/season-stats'
import type { SeasonTeammates } from '../api/types/season-teammates'
import type { DriverPace, PacePoint, SeasonDriverPace } from '../api/types/season-driver-pace'
import { tip } from '../ui/tip'
import { surname } from './picked'

const fieldTableTd = 'last:rounded-l-none last:rounded-r-[11px]'
const psColheadsSpan = 'upto-900:[&:nth-child(3)]:hidden upto-900:[&:nth-child(6)]:hidden'

/** A driver's figures with their season pace (median gap to the quickest driver, %) beside them. */
type Row = EntityStat & { racePace: number | null; qualiPace: number | null; run: number | null }
type Metric = { key: string; label: string; title: string; value: (r: Row) => number | null; show: (v: number) => string; low?: boolean }
const median = (xs: number[]) => {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b), m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}
const pct = (v: number) => '+' + v.toFixed(2) + ' %'
/** A three-letter code from a name (the API's pace list carries names only). */
const code = (name: string) => surname(name).normalize('NFD').replace(/[\p{M} ]/gu, '').slice(0, 3).toUpperCase()
const avg = (s: number, n: number) => n ? s / n : null
const one = (v: number) => v.toFixed(1)
const metrics: Metric[] = [
  { key: 'points', label: 'Points', title: 'Points so far', value: r => r.counts.points, show: fmt },
  { key: 'finish', label: 'Avg finish', title: 'Average classified finish', value: r => avg(r.counts.finish_sum, r.counts.finish_n), show: one, low: true },
  { key: 'quali', label: 'Avg quali', title: 'Average qualifying position', value: r => avg(r.counts.quali_sum, r.counts.quali_n), show: one, low: true },
  { key: 'form', label: 'Quali form', title: 'Average qualifying position over the last five races', value: r => r.quali_form ?? null, show: one, low: true },
  { key: 'race-pace', label: 'Race pace', title: 'Median gap to the quickest driver in the race, over the races measured (2018 on)', value: r => r.racePace, show: pct, low: true },
  { key: 'quali-pace', label: 'Quali pace', title: 'Median gap to the quickest driver in qualifying, over the dry sessions measured', value: r => r.qualiPace, show: pct, low: true },
  { key: 'gained', label: '+/−', title: 'Total of places gained or lost from grid to finish', value: r => r.counts.gained_n ? r.counts.gained_sum : null, show: v => (v > 0 ? '+' : '') + v },
  { key: 'finished', label: 'Finished', title: 'Share of starts classified', value: r => r.counts.starts ? r.counts.classified / r.counts.starts * 100 : null, show: v => v.toFixed(0) + ' %' },
  { key: 'run', label: 'Run vs teammate', title: 'Current run of races finished ahead of the teammate (both classified)', value: r => r.run, show: v => String(v) },
  { key: 'top10', label: 'Top 10', title: 'Share of starts finished in the top ten', value: r => r.counts.starts ? r.counts.top10s / r.counts.starts * 100 : null, show: v => v.toFixed(0) + ' %' },
]

/** Every driver of a season against the whole field: each figure with its rank among all drivers who started. */
export function FieldView({ year, asOf }: { year: number; asOf?: string }) {
  const pace = useApi(signal => getJson<SeasonDriverPace>(`/api/v1/seasons/${year}/driver-pace${asOf ? '?as_of=' + asOf : ''}`, signal), [year, asOf])
  const drivers = pace.status === 'ok' ? pace.data.drivers : []
  const mates = useApi(signal => getJson<SeasonTeammates>(`/api/v1/seasons/${year}/teammates${asOf ? '?as_of=' + asOf : ''}`, signal), [year, asOf])
  const runs = new Map<string, number>()
  if (mates.status === 'ok') for (const p of mates.data.pairs) {
    for (const id of [p.a.id, p.b.id]) if (!runs.has(id)) runs.set(id, 0)
    if (p.race_streak && p.race_streak.count > (runs.get(p.race_streak.driver) ?? 0)) runs.set(p.race_streak.driver, p.race_streak.count)
  }
  return <>
    <FieldCard year={year} asOf={asOf} pace={drivers} runs={runs}/>
    <PaceStandings year={year} drivers={drivers} loading={pace.status === 'loading'}/>
  </>
}

function FieldCard({ year, asOf, pace, runs }: { year: number; asOf?: string; pace: DriverPace[]; runs: Map<string, number> }) {
  const state = useApi(signal => getJson<SeasonStats>(`/api/v1/seasons/${year}/stats?entity=driver${asOf ? '&as_of=' + asOf : ''}`, signal), [year, asOf])
  const [sort, setSort] = useState('points')
  const data = state.status === 'ok' ? state.data : null
  const { rows, ranks } = useMemo(() => {
    const byId = new Map(pace.map(d => [d.driver.id, d]))
    const rows: Row[] = (data?.rows ?? []).filter(r => r.counts.starts > 0).map(r => ({ ...r,
      racePace: median(byId.get(r.id)?.race.map(p => p.gap_pct) ?? []), qualiPace: median(byId.get(r.id)?.qualifying.map(p => p.gap_pct) ?? []), run: runs.get(r.id) ?? null }))
    // rank: 1 = best; ties share a rank
    const ranks = new Map<string, Map<string, number>>()
    for (const m of metrics) {
      const vals = rows.map(r => m.value(r)).filter((v): v is number => v != null)
      const better = (v: number) => vals.filter(x => m.low ? x < v : x > v).length + 1
      ranks.set(m.key, new Map(rows.map(r => { const v = m.value(r); return [r.id, v == null ? 0 : better(v)] })))
    }
    const order = ranks.get(sort)!
    rows.sort((a, b) => (order.get(a.id) || 999) - (order.get(b.id) || 999) || b.counts.points - a.counts.points)
    return { rows, ranks }
  }, [data, sort, pace, runs])
  const mid = (rows.length + 1) / 2
  return <Card className="champ-full" eyebrow="Against the field" title={`Every driver of ${year}`}>
    {state.status === 'loading' ? <Loading shape="table" rows={20}/>
      : state.status === 'error' ? (state.error.status === 404 ? <Empty>No races of {year} have results yet.</Empty>
        : <ErrorState message="The figures could not be loaded." retry={() => location.reload()}/>)
      : !rows.length ? <Empty>No races of {year} have results yet.</Empty>
      : <><CompareTwo year={year} rows={rows} ranks={ranks} pace={pace}/><HeatLegend worse="worse than the field" none={false}/><div className="overflow-auto [scrollbar-width:thin]"><table className="dir-table field-table border-separate [border-spacing:3px_4px]">
        <thead><tr><th>Driver</th><th {...tip({ who: 'Starts', text: 'Races started.' })}>Starts</th>
          {metrics.map(m => <th key={m.key} aria-sort={sort === m.key ? 'descending' : undefined}>
            <button type="button" className={'sort hover:text-ink [&.on]:text-ink' + (sort === m.key ? ' on' : '')} {...tip({ who: m.label, text: `${m.title}. Click to sort by rank.` })} onClick={() => setSort(m.key)}>{m.label}</button></th>)}
          <th {...tip({ who: 'Best / worst', text: 'The best and the worst classified finish.' })}>Best / worst</th></tr></thead>
        <tbody>{rows.map(r => <tr key={r.id} className="standing-row">
          <th className="px-2 py-0 rounded-l-[11px] rounded-r-none h-12.5 bg-surface-2 last:rounded-l-none last:rounded-r-[11px]" scope="row"><div className="gap-2.25 flex items-center font-[650]">{r.name}</div></th><td className={fieldTableTd}>{r.counts.starts}</td>
          {metrics.map(m => { const v = m.value(r), k = ranks.get(m.key)!.get(r.id)
            // the one colour rule: teal = top half of the field, rose = bottom half, stronger further from the middle; the leader outlined
            const t = v == null || !k ? null : (mid - k) / (mid - 1)
            return <td key={m.key} className={`last:rounded-l-none last:rounded-r-[11px] [&.score]:text-ink [&.score]:font-bold [&.score]:text-[15px] ${(sort === m.key ? 'score ' : '') + (t == null ? '' : 'v-rank' + (t < 0 ? ' worse' : '') + (k === 1 ? ' best' : ''))}`}
              style={t == null ? undefined : { '--h': Math.abs(t) } as CSSProperties}>{v == null ? '–' : m.show(v)}{k ? <small className="block text-muted text-[10px] font-semibold">P{k}</small> : null}</td> })}
          <td className={fieldTableTd}>{r.counts.best_finish ?? '–'} / {r.counts.worst_finish ?? '–'}</td>
        </tr>)}</tbody>
      </table></div></>}
    {data && <Method m={fieldBest} c={{ n: rows.length, year, asOf: data.as_of.name }}/>}
  </Card>
}

/** Two drivers side by side: every figure with its rank among the field, a dot on the field's track (right = better). */
function CompareTwo({ year, rows, ranks, pace }: { year: number; rows: Row[]; ranks: Map<string, Map<string, number>>; pace: DriverPace[] }) {
  const byPoints = [...rows].sort((a, b) => b.counts.points - a.counts.points)
  const [ids, setIds] = useState<[string, string]>([byPoints[0]?.id ?? '', byPoints[1]?.id ?? ''])
  const team = new Map(pace.map(d => [d.driver.id, d.team.name]))
  const steps = new Map<string, number>()
  const seen = new Map<string, number>()
  for (const d of pace) if (!steps.has(d.driver.id)) { const k = seen.get(d.team.id) ?? 0; steps.set(d.driver.id, k); seen.set(d.team.id, k + 1) }
  const pick = ids.map(id => rows.find(r => r.id === id)).filter((r): r is Row => !!r)
  if (pick.length < 2) return null
  const n = rows.length
  const options = byPoints.map(r => ({ id: r.id, label: r.name, detail: team.has(r.id) ? teamDisplayName(team.get(r.id)!, year) : '' }))
  const style = (r: Row, i: number) => team.has(r.id) ? colour(team.get(r.id)!, year, steps.get(r.id) ?? i) : undefined
  const ord = (k: number) => k + (k % 100 >= 11 && k % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][k % 10] ?? 'th')
  return <div className="c2 px-4 py-3.5 mt-1 mb-4.5 rounded-2xl border border-line">
    <div className="mb-2.5 gap-x-4.5 gap-y-2.5 flex flex-wrap items-center">
      {pick.map((r, i) => <div key={i} className={'tint gap-2 inline-flex items-center c2-' + i} style={style(r, i)}>
        <i className="rounded-[2px] w-1 h-4.5 bg-(color:--series)"/><b className="hidden text-[14px] [.sp-slot_&]:inline">{r.name}</b><span className="analysis-pickers"><ChampionshipPicker docked={false} label={i ? 'Second driver' : 'First driver'} caption={r.name} value={r.id} options={options}
          onChange={id => setIds(i ? [ids[0], id] : [id, ids[1]])}/></span>
      </div>)}
      <small className="ml-auto text-muted text-[12px]">Dot: rank among the {n} drivers who started (right = better)</small>
    </div>
    <div className="gap-x-7 gap-y-1.5 grid grid-cols-[repeat(auto-fill,minmax(min(100%,360px),1fr))]">{metrics.map(m => <div key={m.key} className="py-1.5 border-t border-t-[color-mix(in_srgb,var(--line)_60%,transparent)]">
      <p className="mb-1 text-[12.5px] font-semibold" {...tip({ who: m.label, text: m.title })}>{m.title.replace(/ \(.*\)$/, '')}</p>
      {pick.map((r, i) => { const v = m.value(r), k = ranks.get(m.key)!.get(r.id) ?? 0, of = [...ranks.get(m.key)!.values()].filter(Boolean).length
        const other = pick[1 - i], ko = ranks.get(m.key)!.get(other.id) ?? 0
        return <div key={i} className={'c2-row tint gap-2.5 grid grid-cols-[92px_1fr_70px_72px] items-center text-[12.5px] text-muted [&.best]:text-ink' + (k && (!ko || k < ko) ? ' best' : '')} style={style(r, i)}>
          <span className="truncate">{surname(r.name)}</span>
          <span className="rounded-[3px] relative h-1.5 bg-[color-mix(in_srgb,var(--series)_18%,var(--line))]">{k > 0 && <b className="-ml-1.5 -mt-1.5 top-[50%] size-3 rounded-circle absolute bg-(color:--series) [box-shadow:0_0_0_2px_var(--surface)]" style={{ left: `${of > 1 ? (of - k) / (of - 1) * 100 : 100}%` }}/>}</span>
          <span className="text-right tabular-nums">{k ? <>{ord(k)} <small className="text-muted text-[10.5px]">/ {of}</small></> : '–'}</span>
          <span className="text-right tabular-nums [.c2-row.best_&]:font-bold">{v == null ? '–' : m.show(v)}</span>
        </div> })}
    </div>)}</div>
  </div>
}

// ---- pace standings ---------------------------------------------------------------------

/** Form: the last five measured sessions, the latest weighted 5, then 4, 3, 2 and 1. */
const FORM_WEIGHTS = [5, 4, 3, 2, 1]
function form(points: PacePoint[], unit: 'Percent' | 'Seconds') {
  const last = points.slice(-5).reverse().map((p, i) => ({ v: unit === 'Percent' ? p.gap_pct : p.gap_s, w: FORM_WEIGHTS[i] }))
    .filter((x): x is { v: number; w: number } => x.v != null)
  if (last.length < 3) return null
  return last.reduce((a, x) => a + x.v * x.w, 0) / last.reduce((a, x) => a + x.w, 0)
}

/** Every driver's season pace in the race and in qualifying, with the recent form beside it. */
function PaceStandings({ year, drivers, loading }: { year: number; drivers: DriverPace[]; loading: boolean }) {
  const [session, setSession] = useState<'Race' | 'Qualifying'>('Race')
  const [unit, setUnit] = useState<'Percent' | 'Seconds'>('Percent')
  const [how, setHow] = useState<'Median' | 'Mean'>('Median')
  const rows = useMemo(() => {
    const shade = new Map<string, number>()
    return drivers.map(d => {
      const pts = session === 'Race' ? d.race : d.qualifying
      const vals = pts.map(p => unit === 'Percent' ? p.gap_pct : p.gap_s).filter((v): v is number => v != null)
      const avg = how === 'Median' ? median(vals) : vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null
      const step = shade.get(d.team.id) ?? 0
      shade.set(d.team.id, step + 1)
      return { d, pts, avg, n: vals.length, form: form(pts, unit), step }
    }).filter(r => r.avg != null).sort((a, b) => a.avg! - b.avg!)
  }, [drivers, session, unit, how])
  const show = (v: number) => unit === 'Percent' ? '+' + v.toFixed(2) + ' %' : '+' + v.toFixed(3) + ' s'
  const max = Math.max(...rows.map(r => r.avg!), ...rows.map(r => r.form ?? 0), unit === 'Percent' ? .5 : .4)
  const spark = Math.max(...rows.flatMap(r => r.pts.map(p => unit === 'Percent' ? p.gap_pct : p.gap_s ?? 0)), .1)
  return <Card className="champ-full pace-board gap-4.5 grid" eyebrow="Pace standings" title={`${session} pace standings`} table={driverPaceTable(rows.map(r => ({ name: r.d.driver.name, team: teamDisplayName(r.d.team.name, year), average: r.avg!, form: r.form, n: r.n })), how, unit === 'Percent' ? '%' : 's')}>
    <p className="card-sub">Every driver's gap to the quickest driver of each {session === 'Race' ? 'race' : 'qualifying'}, with the recent form beside it</p>
    <div className="pace-controls gap-x-4.5 gap-y-3 flex flex-wrap items-end">
      <label><span>Session</span><Segments label="Session" options={['Race', 'Qualifying'] as const} value={session} change={setSession}/></label>
      <label><span>Average</span><Segments label="Average" options={['Median', 'Mean'] as const} value={how} change={setHow}/></label>
      <label><span>Unit</span><Segments label="Unit" options={['Percent', 'Seconds'] as const} value={unit} change={setUnit}/></label>
    </div>
    {loading ? <Loading shape="ranges" rows={20}/> : !rows.length ? <Empty>{session === 'Race' && year < 2018 ? 'Race pace is measured from 2018, when full lap data starts.'
      : `No ${session.toLowerCase()} sessions of ${year} measured yet.`}</Empty>
      : <div className="gap-4.5 grid grid-cols-[minmax(240px,1fr)_minmax(0,2fr)] items-start [&&]:upto-860:grid-cols-[1fr]"><RankedColumn year={year} list={false} show={show} axis={`${how} gap to the quickest`} height={Math.max(360, rows.length * 22)}
          items={rows.map(r => ({ key: r.d.driver.id, code: code(r.d.driver.name), team: r.d.team.name, step: r.step, value: r.avg!, detail: r.d.driver.name }))}/>
        <div className="min-w-0"><div className="px-1 pb-1.5 gap-3.5 grid grid-cols-[28px_minmax(200px,1.3fr)_minmax(120px,2fr)_110px_110px_120px] text-[10.5px] tracking-[.12em] uppercase text-muted font-bold items-end [&&]:upto-900:grid-cols-[24px_minmax(0,1fr)_90px_90px] [&&]:upto-560:grid-cols-[18px_minmax(0,1fr)_70px_74px] upto-560:gap-2" aria-hidden="true"><span className={psColheadsSpan}/><span className={psColheadsSpan}>Driver</span>
          <span className="gap-1.5 flex items-center whitespace-nowrap tracking-[.06em] normal-case text-[11.5px] font-semibold upto-900:[&:nth-child(3)]:hidden upto-900:[&:nth-child(6)]:hidden"><i className="rounded-sm w-5.5 h-2 bg-muted opacity-70"/>{how.toLowerCase()} gap<i className="ml-2 rounded-[1px] w-0.5 h-3.5 bg-ink"/>form (last 5)</span>
          <span className={psColheadsSpan}>Season {how.toLowerCase()}</span><span className={psColheadsSpan}>Form · last 5</span><span className={psColheadsSpan}>Race by race</span></div>
        <ol className="gap-1 grid">{rows.map((r, i) => {
        const trend = r.form == null ? null : r.form - r.avg!
        return <li key={r.d.driver.id} className="tint px-1 py-1.25 gap-3.5 grid grid-cols-[28px_minmax(200px,1.3fr)_minmax(120px,2fr)_110px_110px_120px] items-center text-[13px] [&&]:upto-900:grid-cols-[24px_minmax(0,1fr)_90px_90px] [&&]:upto-560:grid-cols-[18px_minmax(0,1fr)_70px_74px] upto-560:gap-2" style={{ ...colour(r.d.team.name, year, r.step), '--i': Math.min(i, 24) } as CSSProperties}>
          <span className="text-muted tabular-nums text-right">{i + 1}</span>
          <span className="pace-team min-w-0 upto-560:flex-wrap upto-560:gap-y-0 upto-560:whitespace-normal"><i/>{r.d.driver.name}<small className="[&&]:upto-560:ml-0 upto-560:pl-3 upto-560:basis-full">{teamDisplayName(r.d.team.name, year)}</small></span>
          <span className="rounded-[5px] relative h-2.5 bg-[color-mix(in_srgb,var(--line)_45%,transparent)] upto-900:hidden"><span className="left-0 inset-y-px rounded-sm absolute min-w-0.5 bg-(color:--series)" style={{ width: `${r.avg! / max * 100}%` }}/>{r.form != null && <b className="-ml-px -inset-y-1 rounded-[1px] absolute w-0.5 bg-ink" style={{ left: `${Math.min(100, r.form / max * 100)}%` }} {...tip({ who: r.d.driver.name, big: show(r.form), say: 'their form: the last five sessions' })}/>}</span>
          <span className="grid tabular-nums font-semibold">{show(r.avg!)}<small className="text-muted font-medium text-[11px]">{r.n} {r.n === 1 ? 'session' : 'sessions'}</small></span>
          <span className={'text-muted text-[12px] tabular-nums [&.up]:text-better [&&]:[&.down]:text-worse' + (trend == null ? '' : trend < -0.02 ? ' up' : trend > 0.02 ? ' down' : '')}
            {...tip(r.form == null ? { who: 'No form yet', why: 'Form needs three of the last five sessions measured.' }
              : { who: r.d.driver.name, side: 'form', big: show(r.form), say: `${trend! < 0 ? 'quicker' : 'slower'} than the season ${how.toLowerCase()}, ${show(r.avg!)}` })}>
            {r.form == null ? '–' : <>{trend! < -0.02 ? '▲' : trend! > 0.02 ? '▼' : '•'} {show(r.form)}</>}</span>
          <svg className="w-30 h-6 upto-900:hidden" viewBox={`0 0 120 24`} aria-hidden="true">
            <polyline fill="none" stroke="var(--series)" strokeWidth="1.6" strokeLinejoin="round"
              points={r.pts.map((p, k) => `${(k / Math.max(1, r.pts.length - 1) * 116 + 2).toFixed(1)},${(2 + ((unit === 'Percent' ? p.gap_pct : p.gap_s ?? 0) / spark) * 20).toFixed(1)}`).join(' ')}/>
          </svg>
        </li> })}</ol></div></div>}
    <Method m={fieldPace} c={{ how, race: session === 'Race' }}/>
  </Card>
}
