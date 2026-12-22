import { useMemo, useState, type CSSProperties } from 'react'
import { Method } from '../ui/Method'
import { fieldBest } from '../methods/drivers'
import { getJson } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, ErrorState, Loading } from '../ui/States'
import { colour, fmt } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { ChampionshipPicker } from '../championship/ChampionshipPicker'
import { HeatLegend } from './HeatLegend'
import { PaceStandings } from './PaceStandings'
import type { EntityStat, SeasonStats } from '../api/types/season-stats'
import type { SeasonTeammates } from '../api/types/season-teammates'
import type { DriverPace, SeasonDriverPace } from '../api/types/season-driver-pace'
import { tip } from '../ui/tip'
import { median, surname } from './picked'

const fieldTableTd = 'last:rounded-l-none last:rounded-r-[11px]'

/** A driver's figures with their season pace (median gap to the quickest driver, %) beside them. */
type Row = EntityStat & { racePace: number | null; qualiPace: number | null; run: number | null }
type Metric = { key: string; label: string; title: string; value: (r: Row) => number | null; show: (v: number) => string; low?: boolean }
const pct = (v: number) => '+' + v.toFixed(2) + ' %'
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
