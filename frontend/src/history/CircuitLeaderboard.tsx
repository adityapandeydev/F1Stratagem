import { useMemo, useState, type CSSProperties } from 'react'
import { getJson } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { ErrorState, Loading } from '../ui/States'
import { Segments } from '../championship/Segments'
import { ChampionshipPicker } from '../championship/ChampionshipPicker'
import { colour, fmt } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import type { CircuitLeaderboard as Board, CircuitRecord } from '../api/types/circuit-leaderboard'
import { tip } from '../ui/tip'
import { sheet } from '../share/sheet'

const yearRange = 'gap-2 inline-flex items-center text-muted text-[12.5px] font-semibold'

type Col = { key: string; label: string; title: string; value: (c: CircuitRecord['counts']) => number | null; show: (v: number) => string }
const avg = (sum: number, n: number) => n ? sum / n : null
const pct = (a: number, b: number) => b ? a / b * 100 : null
const one = (v: number) => v.toFixed(1)
const cols: Col[] = [
  { key: 'starts', label: 'Races', title: 'Races started here', value: c => c.starts, show: String },
  { key: 'wins', label: 'Wins', title: 'Wins', value: c => c.wins, show: String },
  { key: 'podiums', label: 'Podiums', title: 'Top-three finishes (a constructor counts every car)', value: c => c.podiums, show: String },
  { key: 'top10', label: 'Top 10', title: 'Share of cars started that finished in the top ten', value: c => pct(c.top10s, c.car_starts), show: v => v.toFixed(0) + ' %' },
  { key: 'points', label: 'Points', title: "Points as scored under each season's rules", value: c => c.points, show: v => fmt(v) },
  { key: 'ppr', label: 'Pts / race', title: 'Points per race started', value: c => avg(c.points, c.starts), show: one },
  { key: 'grid', label: 'Avg grid', title: 'Average grid slot (pit-lane starts out)', value: c => avg(c.grid_sum, c.grid_n), show: one },
  { key: 'quali', label: 'Avg quali', title: 'Average qualifying position (races with a qualifying classification)', value: c => avg(c.quali_sum, c.quali_n), show: one },
  { key: 'finish', label: 'Avg finish', title: 'Average classified finish', value: c => avg(c.finish_sum, c.finish_n), show: one },
  { key: 'gained', label: '+/−', title: 'Total of places gained or lost from grid to finish', value: c => c.gained_n ? c.gained_sum : null, show: v => (v > 0 ? '+' : '') + v },
]
const lowerIsBetter = new Set(['grid', 'quali', 'finish'])
const PAGE = 30

/** Everyone's record at a circuit over a chosen range of the seasons it held a race; current entrants stand out, past ones are greyed. */
export function CircuitLeaderboard({ circuit, seasons }: { circuit: string; seasons: number[] }) {
  const first = seasons[0], last = seasons[seasons.length - 1]
  const [entity, setEntity] = useState<'Drivers' | 'Constructors'>('Drivers')
  const [from, setFrom] = useState(first)
  const [to, setTo] = useState(last)
  const [sort, setSort] = useState({ key: 'wins', desc: true })
  const [currentOnly, setCurrentOnly] = useState(false)
  const [all, setAll] = useState(false)
  const kind = entity === 'Drivers' ? 'driver' : 'constructor'
  const state = useApi(signal => getJson<Board>(`/api/v1/history/circuits/${circuit}/leaderboard?entity=${kind}&from=${from}&to=${to}`, signal),
    [circuit, kind, from, to])
  // only the seasons the circuit held a race
  const yearOptions = seasons.map(y => ({ id: String(y), label: String(y) }))
  const rows = useMemo(() => {
    if (state.status !== 'ok') return []
    const col = cols.find(c => c.key === sort.key)!
    const dir = sort.desc ? -1 : 1
    return state.data.rows.filter(r => !currentOnly || r.current).sort((a, b) => {
      const x = col.value(a.counts), y = col.value(b.counts)
      if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1
      return (x - y) * dir || b.counts.wins - a.counts.wins
    })
  }, [state, sort, currentOnly])
  const by = (key: string) => setSort(s => ({ key, desc: s.key === key ? !s.desc : !lowerIsBetter.has(key) }))
  return <Card className="champ-full" eyebrow="Leaderboard" title={`Records here · ${from === to ? from : `${from}–${to}`}`} table={sheet(rows, { [entity === 'Drivers' ? 'Driver' : 'Constructor']: r => r.name, ...Object.fromEntries(cols.map(c => [c.label, (r: typeof rows[number]) => c.value(r.counts)])) })} actions={<>
    <span data-screen="" className={`year-range ${yearRange}`}>From
      <ChampionshipPicker docked={false} label="First season" caption={String(from)} value={String(from)} options={yearOptions}
        onChange={k => { const v = +k; setFrom(v); if (v > to) setTo(v) }}/></span>
    <span data-screen="" className={`year-range ${yearRange}`}>to
      <ChampionshipPicker docked={false} label="Last season" caption={String(to)} value={String(to)} options={yearOptions}
        onChange={k => { const v = +k; setTo(v); if (v < from) setFrom(v) }}/></span>
    <Segments label="Who" options={['Drivers', 'Constructors'] as const} value={entity} change={setEntity}/>
    <Segments label="Show" options={['All', 'Current'] as const} value={currentOnly ? 'Current' : 'All'} change={v => setCurrentOnly(v === 'Current')}/>
  </>}>
    {state.status === 'loading' ? <Loading shape="table" rows={20}/> : state.status === 'error' ? <ErrorState message="The leaderboard could not be loaded." retry={() => location.reload()}/>
      : <div className="overflow-auto [scrollbar-width:thin]"><table className="dir-table">
        <thead><tr><th>#</th><th>{entity === 'Drivers' ? 'Driver' : 'Constructor'}</th>
          {cols.map(c => <th key={c.key} aria-sort={sort.key === c.key ? (sort.desc ? 'descending' : 'ascending') : undefined}>
            <button type="button" className={'sort hover:text-ink [&.on]:text-ink' + (sort.key === c.key ? ' on' : '')} {...tip(c.title && { who: c.label, text: c.title })} onClick={() => by(c.key)}>
              {c.label}{sort.key === c.key && <i className="not-italic" aria-hidden="true">{sort.desc ? '↓' : '↑'}</i>}</button></th>)}</tr></thead>
        <tbody>{(all ? rows : rows.slice(0, PAGE)).map((r, i) => <tr key={r.id} {...{ [kind === 'driver' ? 'data-driver' : 'data-team']: r.id }} className={'standing-row' + (r.current ? '' : ' past') + (kind === 'constructor' ? ' tint' : '')}
          style={{ ...(kind === 'constructor' ? colour(r.name, r.last_season) : {}), '--row-delay': Math.min(i, 16) * 18 + 'ms' } as CSSProperties}>
          <td className="[.past>&]:text-ink-45 [.past:hover>&]:text-ink">{i + 1}</td>
          <th className="px-2 py-0 h-12.5 [.past>&]:text-ink-45 [.past:hover>&]:text-ink" scope="row"><div className="gap-2 flex items-center font-[650]">{kind === 'constructor' && <i className="rounded-[3px] w-1 h-6.5 bg-(color:--series)"/>}{kind === 'constructor' ? teamDisplayName(r.name, r.last_season) : r.name}
            {!r.current && <span className="nationality px-1.5 py-0.75 rounded-md text-[10px] bg-surface text-muted">last {r.last_season}</span>}</div></th>
          {cols.map(c => { const v = c.value(r.counts); return <td key={c.key} className={`[&.score]:text-ink [&.score]:font-bold [&.score]:text-[15px] [&&]:[.past>&]:text-ink-45 [&&]:[.past:hover>&]:text-ink ${c.key === sort.key ? 'score' : undefined}`}>{v == null ? '–' : c.show(v)}</td> })}
        </tr>)}</tbody>
      </table></div>}
    {rows.length > PAGE && <button type="button" className="px-4 py-2 mx-auto mt-3 rounded-[99px] border border-line block bg-surface text-ink text-[13px] font-[650] hover:border-muted" onClick={() => setAll(!all)}>
      {all ? `Show the first ${PAGE}` : `Show all ${rows.length} ${entity.toLowerCase()}`}</button>}
    {state.status === 'ok' && !rows.length && <p className="state empty">No {entity.toLowerCase()} raced here in these seasons.</p>}
    <p className="dir-foot">Greyed: not racing in {state.status === 'ok' ? state.data.current_season : 'the current season'}. Averages count only races with that figure; places gained count classified finishers with a grid slot. Drivers carry no team colour: they may have raced here for several teams.</p>
  </Card>
}
