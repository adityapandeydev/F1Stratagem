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
import { usePhone } from '../ui/phone'
import { Segments } from '../championship/Segments'
import { sheet } from '../share/sheet'
import { code, median } from './picked'

const fieldTableTd = 'last:rounded-l-none last:rounded-r-xl'

/** A driver's figures with their season pace (median gap to the quickest driver, %) beside them. */
type Row = EntityStat & { racePace: number | null; qualiPace: number | null; run: number | null }
type Metric = { key: string; name: string; label: string; title: string; value: (r: Row) => number | null; show: (v: number) => string; low?: boolean }
const pct = (v: number) => '+' + v.toFixed(2) + ' %'
const avg = (s: number, n: number) => n ? s / n : null
const one = (v: number) => v.toFixed(1)
const metrics: Metric[] = [
  { key: 'points', name: 'Points', label: 'Points', title: 'Points so far', value: r => r.counts.points, show: fmt },
  { key: 'finish', name: 'Average finish', label: 'Avg finish', title: 'Average classified finish', value: r => avg(r.counts.finish_sum, r.counts.finish_n), show: one, low: true },
  { key: 'quali', name: 'Average qualifying', label: 'Avg quali', title: 'Average qualifying position', value: r => avg(r.counts.quali_sum, r.counts.quali_n), show: one, low: true },
  { key: 'form', name: 'Qualifying, last five', label: 'Quali form', title: 'Average qualifying position over the last five races', value: r => r.quali_form ?? null, show: one, low: true },
  { key: 'race-pace', name: 'Race pace', label: 'Race pace', title: 'Median gap to the quickest driver in the race, over the races measured (2018 on)', value: r => r.racePace, show: pct, low: true },
  { key: 'quali-pace', name: 'Qualifying pace', label: 'Quali pace', title: 'Median gap to the quickest driver in qualifying, over the dry sessions measured', value: r => r.qualiPace, show: pct, low: true },
  { key: 'gained', name: 'Places from grid to flag', label: '+/−', title: 'Total of places gained or lost from grid to finish', value: r => r.counts.gained_n ? r.counts.gained_sum : null, show: v => (v > 0 ? '+' : '') + v },
  { key: 'finished', name: 'Races finished', label: 'Finished', title: 'Share of starts classified', value: r => r.counts.starts ? r.counts.classified / r.counts.starts * 100 : null, show: v => v.toFixed(0) + ' %' },
  { key: 'run', name: 'Run ahead of the teammate', label: 'Run vs teammate', title: 'Current run of races finished ahead of the teammate (both classified)', value: r => r.run, show: v => String(v) },
  { key: 'top10', name: 'Finishes in the top ten', label: 'Top 10', title: 'Share of starts finished in the top ten', value: r => r.counts.starts ? r.counts.top10s / r.counts.starts * 100 : null, show: v => v.toFixed(0) + ' %' },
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
    <FieldCard year={year} asOf={asOf} pace={drivers} runs={runs} mates={mates.status === 'ok' ? mates.data.pairs : []}/>
    <PaceStandings year={year} drivers={drivers} loading={pace.status === 'loading'}/>
  </>
}

function FieldCard({ year, asOf, pace, runs, mates }: { year: number; asOf?: string; pace: DriverPace[]; runs: Map<string, number>; mates: SeasonTeammates['pairs'] }) {
  const state = useApi(signal => getJson<SeasonStats>(`/api/v1/seasons/${year}/stats?entity=driver${asOf ? '&as_of=' + asOf : ''}`, signal), [year, asOf])
  const [sort, setSort] = useState('points'), [view, setView] = useState<'Chart' | 'Table'>('Chart'), [picked, setPicked] = useState<(string | undefined)[]>([])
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
  const byPoints = [...rows].sort((a, b) => b.counts.points - a.counts.points), has = (id?: string) => rows.some(r => r.id === id)
  const first = has(picked[0]) ? picked[0]! : byPoints[0]?.id ?? '', ids = [first, has(picked[1]) && picked[1] !== first ? picked[1]! : byPoints.find(r => r.id !== first)?.id ?? '']
  // the team's colour, a teammate's a shade lighter; before 1996 there is no pace to name the team, then its pair does
  const team = new Map([...mates.flatMap(p => [[p.a.id, p.constructor.name], [p.b.id, p.constructor.name]] as const), ...pace.map(d => [d.driver.id, d.team.name] as const)]), steps = new Map<string, number>(), seen = new Map<string, number>()
  for (const [id, name] of [...team].sort((a, b) => (byPoints.findIndex(r => r.id === a[0]) - byPoints.findIndex(r => r.id === b[0])))) { steps.set(id, seen.get(name) ?? 0); seen.set(name, (seen.get(name) ?? 0) + 1) }
  const look = (id: string) => colour(team.get(id), year, steps.get(id))
  const options = byPoints.map(r => ({ id: r.id, label: r.name, detail: team.has(r.id) ? teamDisplayName(team.get(r.id)!, year) : '' }))
  const chart = view === 'Chart' && ids[1] !== ''
  return <Card className="champ-full" eyebrow={`Against the field · ${year}`} title="Every driver, measure by measure" actions={rows.length > 1 && <>{chart && <div className="analysis-pickers gap-2 flex flex-wrap">{ids.map((id, i) => <ChampionshipPicker key={i} docked={false} label={i ? 'Second driver' : 'First driver'} caption={rows.find(r => r.id === id)!.name} value={id} options={options} onChange={v => setPicked(i ? [ids[0], v] : [v, v === ids[1] ? ids[0] : ids[1]])}/>)}</div>}
    <Segments label="View" options={['Chart', 'Table'] as const} value={view} change={setView}/></>}
    table={chart ? sheet(byPoints, { Driver: r => r.name, Starts: r => r.counts.starts, ...Object.fromEntries(metrics.map(m => [m.name, (r: Row) => m.value(r)])) }) : undefined}>
    {state.status === 'loading' ? <Loading shape="table" rows={20}/>
      : state.status === 'error' ? (state.error.status === 404 ? <Empty>No races of {year} have results yet.</Empty>
        : <ErrorState message="The figures could not be loaded." retry={() => location.reload()}/>)
      : !rows.length ? <Empty>No races of {year} have results yet.</Empty>
      : view === 'Chart' ? <Lanes year={year} rows={rows} ranks={ranks} look={look} ids={ids} pick={id => setPicked([ids[0], id])}/>
      : <><HeatLegend worse="worse than the field" none={false}/><div className="overflow-auto [scrollbar-width:thin]"><table className="dir-table field-table border-separate [border-spacing:3px_4px]">
        <thead><tr><th>Driver</th><th {...tip({ who: 'Starts', text: 'Races started.' })}>Starts</th>
          {metrics.map(m => <th key={m.key} aria-sort={sort === m.key ? 'descending' : undefined}>
            <button type="button" className={'sort hover:text-ink [&.on]:text-ink' + (sort === m.key ? ' on' : '')} {...tip({ who: m.label, text: `${m.title}. Click to sort by rank.` })} onClick={() => setSort(m.key)}>{m.label}</button></th>)}
          <th {...tip({ who: 'Best / worst', text: 'The best and the worst classified finish.' })}>Best / worst</th></tr></thead>
        <tbody>{rows.map(r => <tr key={r.id} data-driver={r.id} className="standing-row">
          <th className="px-2 py-0 rounded-l-[11px] rounded-r-none h-12.5 bg-surface-2 last:rounded-l-none last:rounded-r-[11px]" scope="row"><div className="gap-2 flex items-center font-[650]">{r.name}</div></th><td className={fieldTableTd}>{r.counts.starts}</td>
          {metrics.map(m => { const v = m.value(r), k = ranks.get(m.key)!.get(r.id)
            // the one colour rule: teal = top half of the field, rose = bottom half, stronger further from the middle; the leader outlined
            const t = v == null || !k ? null : (mid - k) / (mid - 1)
            return <td key={m.key} className={`last:rounded-l-none last:rounded-r-[11px] [&.score]:text-ink [&.score]:font-bold [&.score]:text-[15px] ${(sort === m.key ? 'score ' : '') + (t == null ? '' : 'v-rank' + (t < 0 ? ' worse' : '') + (k === 1 ? ' best' : ''))}`}
              style={t == null ? undefined : { '--h': Math.abs(t) } as CSSProperties}>{v == null ? '–' : m.show(v)}{k ? <small className="block text-muted text-[10px] font-semibold">P{k}</small> : null}</td> })}
          <td className={fieldTableTd}>{r.counts.best_finish ?? '–'} / {r.counts.worst_finish ?? '–'}</td>
        </tr>)}</tbody>
      </table></div></>}
    {data && <Method m={fieldBest} c={{ n: rows.length, year, asOf: data.as_of.name }} lead={chart ? 'One dot for each driver; the short line is the middle of the field. Hover a dot for its driver, click it to compare.' : undefined}/>}
  </Card>
}

/** Every driver on a line for each measure, worst to best by the figure itself; two of them picked, with their figures and places. */
function Lanes({ year, rows, ranks, look, ids, pick }: { year: number; rows: Row[]; ranks: Map<string, Map<string, number>>; look: (id: string) => CSSProperties; ids: string[]; pick: (id: string) => void }) {
  const phone = usePhone(), two = ids.map(id => rows.find(r => r.id === id)!), cols = 'gap-x-6 grid grid-cols-[210px_minmax(0,1fr)_92px_92px] items-center upto-1000:grid-cols-[170px_minmax(0,1fr)_66px_66px] [&&]:upto-700:grid-cols-[minmax(0,1fr)_34px_34px] upto-700:gap-x-2'
  return <div className="mt-2">
    <div className={`${cols} text-muted text-[12px]`}><span className="upto-700:hidden"/><span className="flex justify-between"><span>← further back</span><span>better →</span></span>{two.map(r => <span key={r.id} className="text-center whitespace-nowrap">{code(r.name)}{phone ? '' : ', place'}</span>)}</div>
    {metrics.map(m => { const all = rows.flatMap(r => { const v = m.value(r); return v == null ? [] : [{ r, v }] }), rank = ranks.get(m.key)!
      if (!all.length) return <div key={m.key} className={`${cols} h-13 text-[14px]`}><b className="font-[650] upto-700:col-span-3">{m.name}</b><span className="text-quiet text-[12.5px]">no figures for {year}</span></div>
      const best = m.low ? Math.min(...all.map(x => x.v)) : Math.max(...all.map(x => x.v)), off = (v: number) => Math.abs(v - best), mid = off(median(all.map(x => x.v))!)
      // somebody with one bad weekend does not press the field together: from three times the middle's distance on, a dot stands at the left end
      const far = Math.min(Math.max(...all.map(x => off(x.v))), mid ? mid * 3 : Infinity) || 1, X = (v: number) => 98 - Math.min(1, off(v) / far) * 96
      const spot = two.map(r => { const v = m.value(r); return v == null ? null : { r, v, x: X(v), k: rank.get(r.id)! } })
      return <div key={m.key} className={`${cols} py-0.5`}>
        <b className="text-[14.5px] font-[650] upto-700:col-span-3 upto-700:mt-3 upto-700:mb-1 upto-700:text-[13px]" {...tip({ who: m.name, text: m.title })}>{m.name}</b>
        <div className="h-16 relative"><i className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-ink-6"/><i className="absolute top-1/2 h-6 w-px -translate-y-1/2 bg-ink-45" style={{ left: `${X(median(all.map(x => x.v))!)}%` }}/>
          {all.filter(x => !ids.includes(x.r.id)).map(({ r, v }) => <button key={r.id} type="button" aria-label={`Compare ${r.name}`} onClick={() => pick(r.id)} className="tint group absolute top-1/2 size-5 -translate-1/2 grid place-items-center cursor-pointer" style={{ ...look(r.id), left: `${X(v)}%` }}
            {...tip({ who: r.name, side: m.name, big: m.show(v), say: `place ${rank.get(r.id)} of ${all.length}`, go: 'compare' })}><i className="size-2.75 rounded-full bg-(--series) opacity-60 transition-[opacity,scale] group-hover:opacity-100 group-hover:scale-130"/></button>)}
          {spot.map((x, i) => x && <div key={x.r.id} className="tint absolute inset-y-0 w-0 transition-[left] duration-500 ease-out motion-reduce:transition-none" style={{ ...look(x.r.id), left: `${x.x}%` }}>
            <i className={`absolute left-0 w-0.5 h-2.5 -translate-x-1/2 bg-(--series) ${i ? 'top-[calc(50%+8px)]' : 'bottom-[calc(50%+8px)]'}`}/>
            <i className={`absolute left-0 top-1/2 size-4.5 -translate-1/2 rounded-full border-2 border-ink bg-(--series) ${i ? '' : 'z-1'}`} {...tip({ who: x.r.name, side: m.name, big: m.show(x.v), say: `place ${x.k} of ${all.length}` })}/>
            <b className={`absolute whitespace-nowrap text-[12px] leading-none tabular-nums ${i ? 'bottom-0.5' : 'top-0.5'} ${x.x > 90 ? 'right-0 translate-x-3' : x.x < 8 ? '-left-3' : '-translate-x-1/2'}`}>{code(x.r.name)} {m.show(x.v)}</b></div>)}</div>
        {spot.map((x, i) => { const o = spot[1 - i], won = x && (!o || x.k < o.k); return <span key={i} className={`text-center tabular-nums tracking-[-.02em] text-[21px] upto-700:text-[15px] ${won ? 'font-bold' : 'font-[250] text-muted'}`}>{x ? x.k : '–'}</span> })}
      </div> })}
  </div>
}
