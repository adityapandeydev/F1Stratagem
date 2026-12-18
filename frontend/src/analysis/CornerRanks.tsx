import { Frames } from '../ui/Frames'
import { useState, type CSSProperties } from 'react'
import { getJson } from '../api/client'
import { useApi } from '../api/useApi'
import type { FitEntry, SeasonCircuitFit } from '../api/types/season-circuit-fit'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { cornerRanks } from '../methods/car'
import { teamDisplayName } from '../theme/teamColours'
import { Card } from '../ui/Card'
import { Method, type Note } from '../ui/Method'
import { Empty } from '../ui/States'
import { KIND_NAMES } from './CarProfileViews'
import { cornerRankTable } from './tables'

const KINDS = [['slow', 'Slow', 'under 120 km/h'], ['medium', 'Medium', '120 to 200 km/h'], ['fast', 'Fast', '200 km/h and over']] as const
const TITLE = 'Who is best in each type of corner'
/** Under this many sessions a column is called uncertain. */
const FEW = 10

/** Every car or driver ranked in slow, medium and fast corners by the season's time lost to the best there. The figures are
 *  Circuit fit's (the same sessions, the same ranks). */
export function CornerRanks({ year }: { year: number }) {
  const state = useApi(signal => getJson<SeasonCircuitFit>(`/api/v1/seasons/${year}/circuit-fit`, signal), [year])
  const [who, setWho] = useState<'Teams' | 'Drivers'>('Teams')
  const [kind, setKind] = useState<'Slow' | 'Medium' | 'Fast'>('Slow')  // the column a phone shows
  if (state.status === 'loading') return <Frames of="corner-ranks" year={year}/>
  if (state.status === 'error' || !state.data.cars.length) return <Card className="champ-full" eyebrow={`${year} season · qualifying`} title={TITLE}>
    <Empty>{year < 2018 ? 'Car telemetry starts in 2018.' : 'No dry qualifying session of this season is measured yet.'}</Empty></Card>
  const d = state.data, rows = who === 'Teams' ? d.cars : d.drivers
  const columns = KINDS.map(([id, short, speed]) => {
    const ranked = rows.flatMap(r => { const s = r.strengths[id]; return s ? [{ r, v: s.vs_field_pct }] : [] }).sort((a, b) => a.v - b.v)
    const best = ranked[0]?.v ?? 0
    return { id, short, speed, rows: ranked.map(x => ({ r: x.r, lost: x.v - best })), sessions: Math.max(0, ...rows.map(r => r.strengths[id]?.sessions ?? 0)) }
  })
  const name = (r: FitEntry) => r.driver ? r.driver.code : teamDisplayName(r.team.name, year)
  const few = columns.filter(c => c.sessions > 0 && c.sessions < FEW)
  const notes: (Note | false)[] = [
    few.length > 0 && ['Few sessions', `${few.map(c => `${KIND_NAMES[c.id]}: ${c.sessions} ${c.sessions === 1 ? 'session' : 'sessions'}`).join('; ')}. Not every circuit has such corners, so one unusual session can move several places.`],
    ...columns.flatMap((c): Note[] => { const out = rows.filter(r => !r.strengths[c.id])
      return c.sessions > 0 && out.length ? [[`${KIND_NAMES[c.id]}: not ranked`, `${out.map(name).join(', ')}: no measured session with such corners.`]] : [] })]
  return <Card className="champ-full" eyebrow={`${year} season · qualifying`} title={TITLE} table={cornerRankTable(rows, year)}
    actions={<Segments label="Show" options={['Teams', 'Drivers'] as const} value={who} change={setWho}/>}>
    <p className="card-sub">Time lost to the best {who === 'Teams' ? 'car' : 'driver'} in that type of corner over the season. The shorter the bar, the better.</p>
    <div className="hidden upto-760:block mb-4"><Segments label="Corners" options={['Slow', 'Medium', 'Fast'] as const} value={kind} change={setKind}/></div>
    <div className="mt-2 gap-11 grid grid-cols-3 upto-1100:gap-6 [&&]:upto-760:grid-cols-1">{columns.map(c => {
      const last = Math.max(c.rows.at(-1)?.lost ?? 0, 0.01)
      return <section key={c.id} className={`min-w-0 ${c.short === kind ? '' : 'upto-760:hidden'}`}>
        <h3 className="gap-2 text-[17px] font-bold flex items-center"><i className={'cp-key cp-k-' + c.id}/>{KIND_NAMES[c.id]}</h3>
        <p className="mt-0.5 mb-3.5 text-[12.5px] text-muted">{c.speed} · {c.sessions} {c.sessions === 1 ? 'session' : 'sessions'}</p>
        {!c.rows.length ? <Empty>No measured circuit has such corners.</Empty> : <ol className="gap-0.75 grid">{c.rows.map(({ r, lost }, i) =>
          <li key={r.driver?.id ?? r.team.id} style={colour(r.team.name, year)}
            className={`tint px-3 gap-2.5 rounded-[9px] relative overflow-hidden grid grid-cols-[22px_minmax(0,1fr)_auto] items-center h-9 bg-surface-2 text-[13.5px] ${i ? '' : '[box-shadow:inset_0_0_0_2px_var(--fastest)]'}`}>
            <i aria-hidden="true" className="inset-y-0 left-0 absolute bg-(color:--series) opacity-25" style={{ width: `${lost / last * 100}%` } as CSSProperties}/>
            <small className="relative text-muted text-[12px] tabular-nums">{i + 1}</small>
            <span className="relative gap-2.25 flex items-center min-w-0 font-semibold"><i className="rounded-[2px] flex-none w-0.75 h-3.75 bg-(color:--series)"/><span className="truncate">{name(r)}{r.driver && <small className="ml-2 text-muted text-[11.5px] font-medium">{teamDisplayName(r.team.name, year)}</small>}</span></span>
            <b className={`relative text-[13px] font-[650] tabular-nums ${i ? '' : 'text-(color:--fastest)'}`}>{i ? `+${lost.toFixed(2)} %` : 'Best'}</b></li>)}</ol>}
      </section> })}</div>
    <Method m={cornerRanks} c={{ min: d.min_sessions }} notes={notes}/>
  </Card>
}
