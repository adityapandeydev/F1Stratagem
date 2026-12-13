import { useMemo, useState, type CSSProperties } from 'react'
import { Method } from '../ui/Method'
import { api, type LapSession } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, Loading } from '../ui/States'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { eventKey } from '../seasons/shared'
import { PickRace } from './RaceStory'
import type { EventFastestLaps } from '../api/types/event-fastest-laps'
import type { RaceSummary } from '../api/types/season-races'
import { Tyre } from './Tyre'
import { PartColumns, PoleCard, SectorOwners, TrapDots, type Row } from './FastestViews'

const flTrack = 'rounded-sm relative block h-2.25 bg-[color-mix(in_srgb,var(--line)_40%,transparent)]'
const flTrackSpan = 'left-0 inset-y-0 rounded-sm absolute bg-(color:--series)'

const SESSIONS: { id: LapSession; label: string }[] = [
  { id: 'qualifying', label: 'Qualifying' },
  { id: 'sprint_qualifying', label: 'Sprint qualifying' },
  { id: 'sprint', label: 'Sprint' },
  { id: 'race', label: 'Race' },
]
const lapTime = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(3).padStart(6, '0')}`
const sec = (s: number) => s.toFixed(3)
const plus = (v: number) => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(3)

/** Fastest laps of one session: the leaderboard, best sectors, the parts of qualifying and the speed traps. */
export function FastestLaps({ year, round, races }: { year: number; round?: number; races: RaceSummary[] }) {
  const race = races.find(r => r.event.round === round)
  const offered = SESSIONS.filter(s => race?.event.has_sprint || (s.id !== 'sprint' && s.id !== 'sprint_qualifying'))
  const [session, setSession] = useState<LapSession>('qualifying')
  if (!round) return <PickRace year={year} view="fastest-laps" races={races}/>
  const current = offered.some(s => s.id === session) ? session : 'qualifying'
  return <>
    <div className="story-bar"><Segments label="Session" options={offered.map(s => s.label)} value={SESSIONS.find(s => s.id === current)!.label}
      change={l => setSession(SESSIONS.find(s => s.label === l)!.id)}/></div>
    <FastestFor key={round + current} year={year} round={round} session={current}/>
  </>
}


function FastestFor({ year, round, session }: { year: number; round: number; session: LapSession }) {
  const state = useApi(signal => api.fastestLaps(eventKey(year, round), session, signal), [year, round, session])
  const rows = useMemo<Row[]>(() => {
    if (state.status !== 'ok') return []
    const seen = new Map<string, number>()
    // teammates told apart by shade, the lower car number first
    const steps = new Map([...state.data.drivers].sort((a, b) => Number(a.driver.number) - Number(b.driver.number)).map(d => {
      const k = seen.get(d.driver.team.id) ?? 0
      seen.set(d.driver.team.id, k + 1)
      return [d.driver.id, k]
    }))
    return state.data.drivers.map(d => ({ ...d, step: steps.get(d.driver.id) ?? 0 }))
  }, [state])
  if (state.status === 'loading') return <Loading label="Loading the laps…"/>
  if (state.status === 'error') return <Card className="champ-full" title="No laps"><Empty>{year < 2018 ? 'Lap data starts in 2018.'
    : state.error.status === 404 ? 'No laps published for this session.' : 'The laps could not be loaded.'}</Empty></Card>
  const d = state.data
  const qualifying = session === 'qualifying' || session === 'sprint_qualifying'
  return <>
    <div className="mb-(--section-gap) gap-(--section-gap) grid grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] [&&]:upto-1100:grid-cols-[1fr]">
      <SectorOwners data={d} rows={rows} year={year}/>
      <PoleCard data={d} rows={rows} year={year} qualifying={qualifying}/>
    </div>
    <Leaderboard data={d} rows={rows} year={year} qualifying={qualifying}/>
    <SectorGaps data={d} rows={rows} year={year}/>
    <div className="pace-pair">
      {qualifying && d.parts.length > 1 && <Parts data={d} rows={rows} year={year}/>}
      <SpeedTraps data={d} rows={rows} year={year}/>
    </div>
  </>
}

function Name({ r, year }: { r: Row; year: number }) {
  return <span className="pace-team tint" style={colour(r.driver.team.name, year, r.step)}><i/>{r.driver.code}
    <small>{teamDisplayName(r.driver.team.name, year)}</small></span>
}

function Leaderboard({ data, rows, year, qualifying }: { data: EventFastestLaps; rows: Row[]; year: number; qualifying: boolean }) {
  const b = data.best, w = data.weather
  const range = (lo: number | null, hi: number | null) => lo == null || hi == null ? '–'
    : Math.abs(hi - lo) < 0.05 ? `${lo.toFixed(1)} °C` : `${lo.toFixed(1)}–${hi.toFixed(1)} °C`
  const best = (v: number | null | undefined, top: number | null | undefined) => v != null && top != null && Math.abs(v - top) < 1e-6
  const leftMax = Math.max(.1, ...rows.map(r => r.best && r.ideal != null ? r.best.time_s - r.ideal : 0))
  return <Card className="champ-full" eyebrow="Fastest laps" title="Each driver's quickest lap">
    <div className="tg-table-wrap"><table className="tg-table fl-table">
      <thead><tr><th>#</th><th>Driver</th><th>Lap</th><th>Gap</th><th>{qualifying ? 'Part · lap' : 'Lap no.'}</th><th>Tyre</th>
        <th title="Track temperature at the middle of the lap">Track</th><th>S1</th><th>S2</th><th>S3</th><th title="The driver's best three sectors added up, from any of their laps">Best sectors</th>
        <th title="Best sectors minus the quickest lap: time left on the table">Left out</th><th title="Highest speed at the speed trap, any lap">Top speed</th></tr></thead>
      <tbody>{rows.map((r, i) => { const l = r.best
        return <tr key={r.driver.id} style={{ '--i': Math.min(i, 24) } as CSSProperties}>
          <td className="tabular-nums">{l ? i + 1 : '–'}</td>
          <td><Name r={r} year={year}/></td>
          {l ? <>
            <td className={'tabular-nums font-semibold [&.fl-best]:font-extrabold' + (best(l.time_s, b.lap) ? ' fl-best' : '')}>{lapTime(l.time_s)}</td>
            <td className="fl-num">{b.lap != null && !best(l.time_s, b.lap) ? plus(l.time_s - b.lap) : ''}</td>
            <td className="fl-num">{qualifying ? `${l.part ?? '–'} · ${l.lap}` : l.lap}</td>
            <td>{l.compound ? <><Tyre compound={l.compound} used={l.fresh_tyre === false}/>
              {l.tyre_age != null && <small className="ml-1.5 text-muted text-[11.5px]">{l.tyre_age} {l.tyre_age === 1 ? 'lap' : 'laps'}</small>}</> : '–'}</td>
            <td className="fl-num">{l.track_c != null ? `${l.track_c.toFixed(1)} °C` : '–'}</td>
            {([['s1', b.s1], ['s2', b.s2], ['s3', b.s3]] as const).map(([k, top]) => { const v = l[k]
              return <td key={k} className={'fl-num' + (best(r[k], top) ? ' fl-best' : '')} title={r[k] != null ? `Best ${k.toUpperCase()}: ${sec(r[k]!)}` : undefined}>
                {v != null ? sec(v) : '–'}</td> })}
            <td className={'fl-num' + (best(r.ideal, b.ideal) ? ' fl-best' : '')}>{r.ideal != null ? lapTime(r.ideal) : '–'}</td>
            <td className="fl-num">{r.ideal != null ? <span className="gap-2 inline-flex items-center justify-end"><span className="inline-block w-15 h-1.5"><i className="rounded-[3px] block h-full min-w-0.5 bg-[#e8892b]" style={{ width: `${Math.min(100, Math.max(0, l.time_s - r.ideal) / leftMax * 100)}%` }}/></span>{Math.max(0, l.time_s - r.ideal).toFixed(3)}</span> : '–'}</td>
          </> : <td colSpan={10} className="tg-none">{r.note}</td>}
          <td className={'fl-num' + (best(r.st, b.st) ? ' fl-best' : '')}>{r.st != null ? `${r.st} km/h` : '–'}</td>
        </tr> })}</tbody>
    </table></div>
    <Method>Each driver's quickest lap of the session{qualifying ? ', from any part of qualifying (not the qualifying order)' : ''}; deleted laps
      never count, nor do out-laps and in-laps{qualifying ? ', nor laps more than 10 s off the session’s best (a crash, a flag, a cool-down)' : ''}. Sectors are those of that lap; purple marks the session's best. Best sectors: the driver's three quickest sectors from any of their laps
      added up (session best {b.ideal != null ? lapTime(b.ideal) : '–'}). Track: the track temperature the timing feed reported
      nearest the middle of the lap (readings about once a minute){w ? <>; through the session the track was {range(w.track_min, w.track_max)} and
      the air {range(w.air_min, w.air_max)}{w.rain ? ', with rain reported' : ''}</> : '; no readings for this session'}.</Method>
  </Card>
}

/** Gap to the session's best time in each sector, driver by driver. */
function SectorGaps({ data, rows, year }: { data: EventFastestLaps; rows: Row[]; year: number }) {
  const sectors = (['s1', 's2', 's3'] as const).map((k, n) => {
    const top = data.best[k]
    const list = rows.filter(r => r[k] != null && top != null).map(r => ({ r, gap: r[k]! - top! })).sort((a, b) => a.gap - b.gap)
    return { k, n: n + 1, top, list, max: Math.max(...list.map(x => x.gap), .05) }
  })
  return <Card className="champ-full" eyebrow="Sectors" title="Best sector gaps">
    <div className="gap-5.5 grid grid-cols-3 [&&]:upto-1000:grid-cols-[1fr]">{sectors.map(s => <div key={s.k}>
      <h3 className="mb-2 text-[14px]">Sector {s.n} <small className="ml-1.5 text-muted font-medium text-[12px]">{s.top != null ? `best ${sec(s.top)} s` : ''}</small></h3>
      <ol className="gap-0.75 grid">{s.list.map(({ r, gap }) => <li key={r.driver.id} className="tint gap-2 grid grid-cols-[38px_minmax(0,1fr)_64px] items-center text-[12px]" style={colour(r.driver.team.name, year, r.step)}
        title={`${r.driver.code}: ${sec(r[s.k]!)} s`}>
        <span className="font-semibold">{r.driver.code}</span>
        <span className={flTrack}><span className={flTrackSpan} style={{ width: `${Math.max(1.5, gap / s.max * 100)}%` }}/></span>
        <span className={'text-muted text-right tabular-nums [&.fl-best]:text-(color:--fastest)' + (gap < 1e-6 ? ' fl-best' : '')}>{gap < 1e-6 ? sec(r[s.k]!) : '+' + sec(gap)}</span>
      </li>)}</ol>
    </div>)}</div>
    <Method>Each driver's best time in the sector from any flying lap, against the session's best (purple).</Method>
  </Card>
}

/** Qualifying: the best lap in each part, and what each driver found from one part to the next. */
function Parts({ data, rows, year }: { data: EventFastestLaps; rows: Row[]; year: number }) {
  const parts = data.parts
  const time = (r: Row, p: string) => r.parts.find(x => x.part === p)?.time_s
  const partBest = new Map(parts.map(p => [p, Math.min(...rows.map(r => time(r, p) ?? Infinity))]))
  // furthest part reached first, then the time in it
  const order = [...rows].sort((a, b) => {
    const fa = parts.findLastIndex(p => time(a, p) != null), fb = parts.findLastIndex(p => time(b, p) != null)
    return fb - fa || (time(a, parts[fa]) ?? 1e9) - (time(b, parts[fb]) ?? 1e9)
  })
  const [view, setView] = useState<'Columns' | 'Table'>('Columns')
  return <Card eyebrow="Qualifying" title="Part by part" actions={<Segments label="View" options={['Columns', 'Table'] as const} value={view} change={setView}/>}>
    {view === 'Columns' ? <PartColumns data={data} rows={rows} year={year}/> : <div className="tg-table-wrap"><table className="tg-table">
      <thead><tr><th>Driver</th>{parts.map((p, i) => <th key={p}>{p}{i > 0 && <small> change</small>}</th>)}</tr></thead>
      <tbody>{order.map(r => <tr key={r.driver.id}>
        <td><Name r={r} year={year}/></td>
        {parts.map((p, i) => { const t = time(r, p), prev = i > 0 ? time(r, parts[i - 1]) : undefined
          return <td key={p} className="fl-num"><span className={t != null && t === partBest.get(p) ? 'fl-best' : undefined}>{t != null ? lapTime(t) : '–'}</span>
            {t != null && prev != null && <small className={'block text-[11px] text-muted [&.gain]:text-ink' + (t < prev ? ' gain' : ' loss')}>{plus(t - prev)}</small>}</td> })}
      </tr>)}</tbody>
    </table></div>}
    <Method>Each driver's quickest lap in each part{view === 'Table' ? ', and the change from the part before (− quicker)' : ', as the gap to the quickest in that part; below the line: the drivers with no time in the next part (knocked out, or through without a lap that stood)'}. Ordered by the furthest part
      reached, then the time in it. Purple: the quickest in that part.</Method>
  </Card>
}

/** Highest speed at each timing point, any lap that stood. */
function SpeedTraps({ data, rows, year }: { data: EventFastestLaps; rows: Row[]; year: number }) {
  const traps = [['st', 'Speed trap'], ['fl', 'Finish line'], ['i1', 'Intermediate 1'], ['i2', 'Intermediate 2']] as const
  const sorted = [...rows].filter(r => r.st != null).sort((a, b) => b.st! - a.st!)
  const lo = Math.min(...sorted.map(r => r.st!)) - 4, hi = data.best.st ?? 1
  const [view, setView] = useState<'Chart' | 'Table'>('Chart')
  return <Card eyebrow="Top speed" title="Speed traps" actions={sorted.length > 0 && <Segments label="View" options={['Chart', 'Table'] as const} value={view} change={setView}/>}>
    {view === 'Chart' ? <TrapDots data={data} rows={rows} year={year}/> : !sorted.length ? <Empty>No speed trap readings for this session.</Empty> : <div className="tg-table-wrap"><table className="tg-table">
      <thead><tr><th>Driver</th>{traps.map(([k, l]) => <th key={k}>{l}</th>)}</tr></thead>
      <tbody>{sorted.map(r => <tr key={r.driver.id}>
        <td><Name r={r} year={year}/></td>
        {traps.map(([k]) => <td key={k} className={'fl-num' + (r[k] != null && r[k] === data.best[k] ? ' fl-top' : '')}>
          {k === 'st' ? <span className="fl-st tint" style={colour(r.driver.team.name, year, r.step)}>
            <span className={flTrack}><span className={flTrackSpan} style={{ width: `${Math.max(2, (r.st! - lo) / (hi - lo) * 100)}%` }}/></span>{r.st}</span>
            : r[k] ?? '–'}</td>)}
      </tr>)}</tbody>
    </table></div>}
    <Method>{view === 'Chart' ? 'The speed trap only; the finish line and both intermediates are in the table. ' : ''}km/h, the highest reading of the session at each point, from any lap that stood (a slipstream counts). Purple: the session's highest.</Method>
  </Card>
}
