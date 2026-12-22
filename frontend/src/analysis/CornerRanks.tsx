import { Frames } from '../ui/Frames'
import { useState, type CSSProperties } from 'react'
import { getJson } from '../api/client'
import { useApi } from '../api/useApi'
import type { CornerSpeedEntry, SeasonCornerSpeeds } from '../api/types/season-corner-speeds'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { cornerRanks } from '../methods/car'
import { teamDisplayName } from '../theme/teamColours'
import { Card } from '../ui/Card'
import { Method, type Note } from '../ui/Method'
import { Empty } from '../ui/States'
import { tip } from '../ui/tip'
import { KIND_NAMES } from './CarProfileViews'
import { cornerRankTable } from './tables'

const KINDS = [['slow', 'Slow'], ['medium', 'Medium'], ['fast', 'Fast']] as const
const UNITS = ['km/h', 'Percent'] as const
const TITLE = 'Who is best in each type of corner'
/** Under this many turns a column is called uncertain. */
const FEW = 30
const many = (n: number, one: string) => `${n} ${n === 1 ? one : one + 's'}`

/** Every car or driver ranked in slow, medium and fast corners by the speed at their slowest point over the season's qualifying. */
export function CornerRanks({ year }: { year: number }) {
  const state = useApi(signal => getJson<SeasonCornerSpeeds>(`/api/v1/seasons/${year}/corner-speeds`, signal), [year])
  const [who, setWho] = useState<'Teams' | 'Drivers'>('Teams')
  const [unit, setUnit] = useState<typeof UNITS[number]>('km/h')
  const [kind, setKind] = useState<'Slow' | 'Medium' | 'Fast'>('Slow')  // the column a phone shows
  if (state.status === 'loading') return <Frames of="corner-ranks" year={year}/>
  if (state.status === 'error' || !state.data.teams.length) return <Card className="champ-full" eyebrow={`${year} season · qualifying`} title={TITLE}>
    <Empty>{year < 2018 ? 'Car telemetry starts in 2018.' : 'No dry qualifying session of this season is measured yet.'}</Empty></Card>
  const d = state.data, rows = who === 'Teams' ? d.teams : d.drivers, kmh = unit === 'km/h'
  const columns = KINDS.map(([id, short]) => {
    const { from_kmh: from, to_kmh: to } = d.kinds.find(k => k.kind === id)!
    const ranked = rows.flatMap(r => { const s = r.kinds[id]; return s ? [{ r, s }] : [] }).sort((a, b) => a.s.off_kmh - b.s.off_kmh)
    return { id, short, speed: to == null ? `${from} km/h and over` : from ? `${from} to ${to} km/h` : `under ${to} km/h`, rows: ranked,
      turns: Math.max(0, ...ranked.map(x => x.s.turns)), sessions: Math.max(0, ...ranked.map(x => x.s.sessions)) }
  })
  const name = (r: CornerSpeedEntry) => r.driver ? r.driver.code : teamDisplayName(r.team.name, year)
  const few = columns.filter(c => c.turns > 0 && c.turns < FEW)
  const notes: (Note | false)[] = [
    few.length > 0 && ['Few corners', `${few.map(c => `${KIND_NAMES[c.id]}: ${many(c.turns, 'turn')} in ${many(c.sessions, 'session')}`).join('; ')}. One unusual circuit can move several places.`],
    ...columns.flatMap((c): Note[] => { const out = rows.filter(r => !r.kinds[c.id])
      return c.turns > 0 && out.length ? [[`${KIND_NAMES[c.id]}: not ranked`, `${out.map(name).join(', ')}: fewer than ${d.min_turns} such turns or ${d.min_sessions} sessions measured.`]] : [] })]
  return <Card className="champ-full" eyebrow={`${year} season · qualifying`} title={TITLE} table={cornerRankTable(rows, year)}
    actions={<div className="gap-2.5 flex flex-wrap"><Segments label="Show" options={['Teams', 'Drivers'] as const} value={who} change={setWho}/><Segments label="Unit" options={UNITS} value={unit} change={setUnit}/></div>}>
    <p className="card-sub">How much slower than the best {who === 'Teams' ? 'car' : 'driver'} at the slowest point of such a corner, over the season. The shorter the bar, the better.</p>
    <div className="hidden upto-760:block mb-4"><Segments label="Corners" options={['Slow', 'Medium', 'Fast'] as const} value={kind} change={setKind}/></div>
    <div className="mt-2 gap-11 grid grid-cols-3 upto-1100:gap-6 [&&]:upto-760:grid-cols-1">{columns.map(c => {
      const last = Math.max(c.rows.at(-1)?.s.off_kmh ?? 0, 0.01)
      return <section key={c.id} className={`min-w-0 ${c.short === kind ? '' : 'upto-760:hidden'}`}>
        <h3 className="gap-2 text-[17px] font-bold flex items-center"><i className={'cp-key cp-k-' + c.id}/>{KIND_NAMES[c.id]}</h3>
        <p className="mt-0.5 mb-3.5 text-[12.5px] text-muted">{c.speed} · {many(c.turns, 'turn')} in {many(c.sessions, 'session')}</p>
        {!c.rows.length ? <Empty>No measured circuit has such corners.</Empty> : <ol className="gap-0.75 grid">{c.rows.map(({ r, s }, i) =>
          <li key={r.driver?.id ?? (r.team.id || r.team.name)} style={colour(r.team.name, year)} {...tip({ who: name(r), side: many(s.turns, 'turn'), big: i ? `−${s.off_kmh.toFixed(1)} km/h` : 'Best', say: i ? `${s.off_pct.toFixed(2)} % slower than the best` : 'the quickest at the slowest point', foot: many(s.sessions, 'session') })}
            className={`tint px-3 gap-2.5 rounded-[9px] relative overflow-hidden grid grid-cols-[22px_minmax(0,1fr)_auto] items-center h-9 bg-surface-2 text-[13.5px] ${i ? '' : '[box-shadow:inset_0_0_0_2px_var(--fastest)]'}`}>
            <i aria-hidden="true" className="inset-y-0 left-0 absolute bg-(color:--series) opacity-25" style={{ width: `${s.off_kmh / last * 100}%` } as CSSProperties}/>
            <small className="relative text-muted text-[12px] tabular-nums">{i + 1}</small>
            <span className="relative gap-2.25 flex items-center min-w-0 font-semibold"><i className="rounded-[2px] flex-none w-0.75 h-3.75 bg-(color:--series)"/><span className="truncate">{name(r)}{r.driver && <small className="ml-2 text-muted text-[11.5px] font-medium">{teamDisplayName(r.team.name, year)}</small>}</span></span>
            <b className={`relative text-[13px] font-[650] tabular-nums ${i ? '' : 'text-(color:--fastest)'}`}>{!i ? 'Best' : kmh ? `−${s.off_kmh.toFixed(1)} km/h` : `−${s.off_pct.toFixed(2)} %`}</b></li>)}</ol>}
      </section> })}</div>
    <Method m={cornerRanks} c={{ turns: d.min_turns, sessions: d.min_sessions }} notes={notes}/>
  </Card>
}
