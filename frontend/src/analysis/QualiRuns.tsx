import { useState } from 'react'
import { Method } from '../ui/Method'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, Loading } from '../ui/States'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { ChampionshipPicker } from '../championship/ChampionshipPicker'
import { Compare } from './LapCompare'
import type { CircuitMap } from '../api/types/circuit-map'
import type { EventCorners } from '../api/types/event-corners'
import type { LapTrace } from '../api/types/event-lap-traces'
import type { QualiRun, QualiRunDriver } from '../api/types/event-quali-runs'

const qrLeft = 'mt-2 text-muted text-[13px]'
const qrTableTd = 'first:rounded-l-[10px] first:rounded-r-none [&&]:last:rounded-l-none [&&]:last:rounded-r-[10px] [&:nth-child(7)]:capitalize'

const runKey = (r: { segment: string | null; run: number }) => `${r.segment ?? '–'}-${r.run}`
const runName = (r: { segment: string | null; run: number }) => `${r.segment ? r.segment + ' ' : ''}run ${r.run}`
const best = (d: QualiRunDriver) => Math.min(...d.runs.map(r => r.lap_time_s))

/** The two runs compared first: the driver's quickest run against the run before it. */
function defaults(runs: QualiRun[]): [string, string] {
  if (runs.length < 2) return [runs[0] ? runKey(runs[0]) : '', '']
  const k = runs.reduce((b, r, i) => r.lap_time_s < runs[b].lap_time_s ? i : b, 0)
  const prev = k > 0 ? k - 1 : 1
  return [runKey(runs[prev]), runKey(runs[k])]
}

/** One driver's qualifying runs: every run's quickest lap, and two runs laid over each other. */
export function QualiRunsCard({ d, year, session, map }: { d: EventCorners; year: number; session: 'qualifying' | 'sprint_qualifying'; map: CircuitMap | null }) {
  const [driver, setDriver] = useState(d.drivers[0]?.driver.code ?? '')
  const [pick, setPick] = useState<[string, string] | null>(null)
  // every driver's runs first; then the traces of the driver shown (the one picked, or the quickest with runs)
  const state = useApi(signal => api.qualiRuns(d.event.event_key, session, '', signal), [d.event.event_key, session])
  const listed = state.status === 'ok' ? [...state.data.drivers].sort((a, b) => best(a) - best(b)) : []
  const shownCode = (listed.find(x => x.driver.code === driver) ?? listed[0])?.driver.code ?? ''
  const runsOf = useApi(signal => shownCode ? api.qualiRuns(d.event.event_key, session, shownCode.toLowerCase(), signal) : Promise.resolve(null),
    [d.event.event_key, session, shownCode])
  const title = 'Run to run'
  if (state.status === 'loading') return <Card className="champ-full" eyebrow={`This race · ${session === 'qualifying' ? 'qualifying' : 'sprint qualifying'} · one driver, every run`} title={title}><Loading/></Card>
  if (state.status === 'error') return null
  const drivers = listed
  const traces = runsOf.status === 'ok' && runsOf.data ? runsOf.data.traces : []
  const leftOut = state.data.left_out
  const shown = new Set(drivers.map(x => x.driver.code))
  const none = [...new Set(leftOut.map(l => l.split(' ')[0]))].filter(c => !shown.has(c))
  const why = new Map<string, string[]>()
  for (const c of none) { const r = leftOut.find(l => l.startsWith(c + ' '))!.split(': ').slice(1).join(': ').replace(/ on its lap$/, '')
    why.set(r, [...(why.get(r) ?? []), c]) }
  const noneLine = why.size > 0 && <p className={qrLeft}>No run shown for {[...why].map(([r, cs]) => `${cs.join(', ')} (${r})`).join('; ')}.</p>
  if (!drivers.length) return <Card className="champ-full" eyebrow={`This race · ${session === 'qualifying' ? 'qualifying' : 'sprint qualifying'} · one driver, every run`} title={title}><Empty>No run can be shown for this session.</Empty>{noneLine}</Card>
  const me = drivers.find(x => x.driver.code === driver) ?? drivers[0]
  const mineLeft = leftOut.filter(l => l.startsWith(me.driver.code + ' ')).map(l => l.slice(me.driver.code.length + 1))
  const runs = me.runs
  const [ka, kb] = pick ?? defaults(runs)
  const options = drivers.map(x => ({ id: x.driver.code, label: `${x.driver.code} · ${teamDisplayName(x.driver.team.name, year)}`, detail: `${x.runs.length}` }))
  const runOptions = runs.map(r => ({ id: runKey(r), label: `${runName(r)} · ${r.lap_time_s.toFixed(3)}` }))
  const asLap = (key: string): LapTrace | null => {
    const t = traces.find(x => runKey(x) === key), r = runs.find(x => runKey(x) === key)
    if (!t || !r) return null
    return { driver: { ...me.driver, code: runName(r) }, lap_time_s: r.lap_time_s, speed: t.speed, throttle: t.throttle, time_s: t.time_s, step_m: t.step_m,
      top_speed: Math.max(...t.speed), top_gear: null, top_rpm: null }
  }
  const a = asLap(ka), b = asLap(kb)
  const mine = Math.min(...runs.map(r => r.lap_time_s))
  const set = (k: 0 | 1) => (key: string) => setPick(k === 0 ? [key, kb] : [ka, key])
  return <Card className="champ-full" eyebrow={`This race · ${session === 'qualifying' ? 'qualifying' : 'sprint qualifying'} · one driver, every run`} title={title}>
    <p className="card-sub">A driver's quickest lap of every run (pits to pits), and two runs laid over each other: where the time came from</p>
    <div className="story-bar gap-2.5 flex flex-wrap">
      <div className="analysis-pickers cp-compare-pick"><ChampionshipPicker docked={false} label="Driver" caption={me.driver.code} value={me.driver.code}
        options={options} onChange={c => { setDriver(c); setPick(null) }}/></div>
      {runs.length > 1 && ([0, 1] as const).map(k => <div key={k} className="analysis-pickers cp-compare-pick"><ChampionshipPicker docked={false}
        label={k === 0 ? 'First run' : 'Second run'} caption={runs.find(r => runKey(r) === (k ? kb : ka)) ? runName(runs.find(r => runKey(r) === (k ? kb : ka))!) : 'Pick a run'}
        value={k ? kb : ka} options={runOptions.filter(o => o.id !== (k ? ka : kb))} onChange={set(k)}/></div>)}
    </div>
    <div className="tg-table-wrap"><table className="tg-table qr-table border-separate [border-spacing:0_6px]">
      <thead><tr><th className="border-b-0">Run</th><th className="border-b-0">Lap</th><th className="border-b-0">To their best</th><th className="border-b-0">Sector 1</th><th className="border-b-0">Sector 2</th><th className="border-b-0">Sector 3</th><th className="border-b-0">Tyre</th><th className="border-b-0"/></tr></thead>
      <tbody>{runs.map(r => { const key = runKey(r), on = key === ka || key === kb
        const bestS = (f: 's1_s' | 's2_s' | 's3_s') => Math.min(...runs.map(x => x[f] ?? Infinity))
        return <tr key={key} className={on ? 'qr-on' : undefined}>
          <td className={qrTableTd}><span className="pace-team tint" style={colour(me.driver.team.name, year)}><i/>{runName(r)}</span></td>
          <td className={`${qrTableTd} fl-num` + (r.lap_time_s === mine ? ' fl-best' : '')}>{r.lap_time_s.toFixed(3)}</td>
          <td className={`fl-num ${qrTableTd}`}>{r.lap_time_s === mine ? 'Best' : '+' + (r.lap_time_s - mine).toFixed(3)}</td>
          {(['s1_s', 's2_s', 's3_s'] as const).map(f => <td key={f} className={`${qrTableTd} fl-num` + (r[f] != null && r[f] === bestS(f) ? ' fl-best' : '')}>{r[f] != null ? r[f]!.toFixed(3) : '–'}</td>)}
          <td className={qrTableTd}>{r.compound.toLowerCase()}</td>
          <td className="text-muted text-[12px] first:rounded-l-[10px] first:rounded-r-none [&&]:last:rounded-l-none [&&]:last:rounded-r-[10px] [&:nth-child(7)]:capitalize">{r.free ? '' : 'traffic'}</td>
        </tr> })}</tbody>
    </table></div>
    {mineLeft.length > 0 && <p className={qrLeft}>Not shown: {mineLeft.join('; ')}.</p>}
    {noneLine}
    {runs.length < 2 ? <Empty>{me.driver.code} set one timed run in this session: nothing to compare.</Empty>
      : runsOf.status === 'loading' ? <Loading/>
      : !a || !b ? <Empty>Pick two runs.</Empty>
      : <Compare a={a} b={b} d={d} year={year} map={map}/>}
    <Method lead="A run is the laps from leaving the pits to coming back in; its lap is the quickest of them.">Each run's lap is the
      quickest timed, accurate, undeleted lap of the run under green flags, within 107 % of the driver's best in the session (so an
      aborted run's cooling lap is left out). Q1, Q2 and Q3 come from the session's own start and finish signals. “traffic”: another
      car was within 2 s ahead at a timing line on that lap. The two laps are put on the same reference lap as every measured lap, so
      the speed trace, the gap building up and the map line up turn by turn. Sector times in the table are the official ones; in the
      chart they come from the telemetry and can differ by a few hundredths. A lap whose speed feed froze is left out.</Method>
  </Card>
}
