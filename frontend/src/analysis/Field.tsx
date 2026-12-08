import { useMemo, useState } from 'react'
import { getJson } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, ErrorState, Loading } from '../ui/States'
import { fmt } from '../championship/standings'
import type { EntityStat, SeasonStats } from '../api/types/season-stats'

type Metric = { key: string; label: string; title: string; value: (r: EntityStat) => number | null; show: (v: number) => string; low?: boolean }
const avg = (s: number, n: number) => n ? s / n : null
const one = (v: number) => v.toFixed(1)
const metrics: Metric[] = [
  { key: 'points', label: 'Points', title: 'Points so far', value: r => r.counts.points, show: fmt },
  { key: 'finish', label: 'Avg finish', title: 'Average classified finish', value: r => avg(r.counts.finish_sum, r.counts.finish_n), show: one, low: true },
  { key: 'quali', label: 'Avg quali', title: 'Average qualifying position', value: r => avg(r.counts.quali_sum, r.counts.quali_n), show: one, low: true },
  { key: 'form', label: 'Quali form', title: 'Average qualifying position over the last five races', value: r => r.quali_form ?? null, show: one, low: true },
  { key: 'gained', label: '+/−', title: 'Total of places gained or lost from grid to finish', value: r => r.counts.gained_n ? r.counts.gained_sum : null, show: v => (v > 0 ? '+' : '') + v },
  { key: 'finished', label: 'Finished', title: 'Share of starts classified', value: r => r.counts.starts ? r.counts.classified / r.counts.starts * 100 : null, show: v => v.toFixed(0) + ' %' },
  { key: 'top10', label: 'Top 10', title: 'Share of starts finished in the top ten', value: r => r.counts.starts ? r.counts.top10s / r.counts.starts * 100 : null, show: v => v.toFixed(0) + ' %' },
]

/** Every driver of a season against the whole field: each figure with its rank among all drivers who started. */
export function FieldCard({ year, asOf }: { year: number; asOf?: string }) {
  const state = useApi(signal => getJson<SeasonStats>(`/api/v1/seasons/${year}/stats?entity=driver${asOf ? '&as_of=' + asOf : ''}`, signal), [year, asOf])
  const [sort, setSort] = useState('points')
  const data = state.status === 'ok' ? state.data : null
  const { rows, ranks } = useMemo(() => {
    const rows = (data?.rows ?? []).filter(r => r.counts.starts > 0)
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
  }, [data, sort])
  return <Card className="champ-full" eyebrow="Against the field" title={`Every driver of ${year}`}>
    {state.status === 'loading' ? <Loading/>
      : state.status === 'error' ? (state.error.status === 404 ? <Empty>No races of {year} have results yet.</Empty>
        : <ErrorState message="The figures could not be loaded." retry={() => location.reload()}/>)
      : !rows.length ? <Empty>No races of {year} have results yet.</Empty>
      : <div className="standings-scroll"><table className="dir-table field-table">
        <thead><tr><th>Driver</th><th title="Races started">Starts</th>
          {metrics.map(m => <th key={m.key} aria-sort={sort === m.key ? 'descending' : undefined}>
            <button type="button" className={'sort' + (sort === m.key ? ' on' : '')} title={m.title + ' · sort by rank'} onClick={() => setSort(m.key)}>{m.label}</button></th>)}
          <th title="Best and worst classified finish">Best / worst</th></tr></thead>
        <tbody>{rows.map(r => <tr key={r.id} className="standing-row">
          <th scope="row"><div className="entry-name">{r.name}</div></th><td>{r.counts.starts}</td>
          {metrics.map(m => { const v = m.value(r), k = ranks.get(m.key)!.get(r.id)
            return <td key={m.key} className={sort === m.key ? 'score' : undefined}>{v == null ? '–' : m.show(v)}{k ? <small className="rank">P{k}</small> : null}</td> })}
          <td>{r.counts.best_finish ?? '–'} / {r.counts.worst_finish ?? '–'}</td>
        </tr>)}</tbody>
      </table></div>}
    {data && <p className="dir-foot">Ranks among the {rows.length} drivers who started in {year}; ties share a rank. As of {data.as_of.name}.</p>}
  </Card>
}
