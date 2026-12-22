import { Hold } from '../motion/Hold'
import { Frames } from '../ui/Frames'
import { useMemo, useState, type CSSProperties } from 'react'
import { Method } from '../ui/Method'
import { fastestLaps, fastestParts, fastestSectors, fastestTraps } from '../methods/race'
import { api, type LapSession } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty } from '../ui/States'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { eventKey } from '../seasons/shared'
import { SeasonFastest, type By } from './SeasonFastest'
import type { EventFastestLaps } from '../api/types/event-fastest-laps'
import type { RaceSummary } from '../api/types/season-races'
import { Tyre } from './Tyre'
import { barRight } from './bar'
import { useFamilyNames } from './names'
import { PartColumns, PoleCard, SectorOwners, SectorPlace, useSectorMap, type Row, type SectorMap } from './FastestViews'
import { tip } from '../ui/tip'
import { sheet } from '../share/sheet'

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

/** Fastest laps: a season race by race, or one session: the leaderboard, best sectors, the parts of qualifying and the speed traps. */
export function FastestLaps({ year, round, races }: { year: number; round?: number; races: RaceSummary[] }) {
  const race = races.find(r => r.event.round === round)
  const offered = SESSIONS.filter(s => race?.event.has_sprint || (s.id !== 'sprint' && s.id !== 'sprint_qualifying'))
  const [session, setSession] = useState<LapSession>('qualifying')
  const [by, setBy] = useState<By>('Drivers'), whole = session === 'race' || session === 'sprint' ? 'race' : 'qualifying'
  if (!round) return <Hold id={`${year}-season-${whole}`}><SeasonFastest year={year} races={races} session={whole} setSession={setSession} by={by} setBy={setBy}/></Hold>
  const current = offered.some(s => s.id === session) ? session : 'qualifying'
  return <>
    <div className="story-bar"><Segments label="Session" options={offered.map(s => s.label)} value={SESSIONS.find(s => s.id === current)!.label}
      change={l => setSession(SESSIONS.find(s => s.label === l)!.id)}/></div>
    <Hold id={`${year}-${round}-${current}`}><FastestFor year={year} round={round} session={current}/></Hold>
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
  const map = useSectorMap(state.status === 'ok' ? state.data.event : undefined, state.status === 'ok' ? state.data.best : undefined)
  if (state.status === 'loading') return <Frames of="fastest-laps" year={year}/>
  if (state.status === 'error') return <Card className="champ-full" title="No laps"><Empty>{year < 2018 ? 'Lap data starts in 2018.'
    : state.error.status === 404 ? 'No laps published for this session.' : 'The laps could not be loaded.'}</Empty></Card>
  const d = state.data
  const qualifying = session === 'qualifying' || session === 'sprint_qualifying'
  return <>
    <div className="mb-(--section-gap) gap-(--section-gap) grid grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] [&&]:upto-1100:grid-cols-[1fr]">
      <SectorOwners data={d} rows={rows} year={year} map={map}/>
      <PoleCard data={d} rows={rows} year={year} qualifying={qualifying}/>
    </div>
    <Leaderboard data={d} rows={rows} year={year} qualifying={qualifying}/>
    <SectorGaps data={d} rows={rows} year={year} map={map}/>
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
        <th {...tip({ who: 'Track', text: 'Track temperature at the middle of the lap.' })}>Track</th><th>S1</th><th>S2</th><th>S3</th><th {...tip({ who: 'Best sectors', text: "The driver's best three sectors added up, from any of their laps." })}>Best sectors</th>
        <th {...tip({ who: 'Left out', text: 'Best sectors minus the quickest lap: time left on the table.' })}>Left out</th><th {...tip({ who: 'Top speed', text: 'Highest speed at the speed trap, on any lap.' })}>Top speed</th></tr></thead>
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
              return <td key={k} className={'fl-num' + (best(r[k], top) ? ' fl-best' : '')} {...tip(r[k] != null && { who: r.driver.code, side: `Sector ${k[1]}`, big: `${sec(r[k]!)} s`, say: 'their best, from any lap' })}>
                {v != null ? sec(v) : '–'}</td> })}
            <td className={'fl-num' + (best(r.ideal, b.ideal) ? ' fl-best' : '')}>{r.ideal != null ? lapTime(r.ideal) : '–'}</td>
            <td className="fl-num">{r.ideal != null ? <span className="gap-2 inline-flex items-center justify-end"><span className="inline-block w-15 h-1.5"><i className="rounded-[3px] block h-full min-w-0.5 bg-[#e8892b]" style={{ width: `${Math.min(100, Math.max(0, l.time_s - r.ideal) / leftMax * 100)}%` }}/></span>{Math.max(0, l.time_s - r.ideal).toFixed(3)}</span> : '–'}</td>
          </> : <td colSpan={10} className="tg-none">{r.note}</td>}
          <td className={'fl-num' + (best(r.st, b.st) ? ' fl-best' : '')}>{r.st != null ? `${r.st} km/h` : '–'}</td>
        </tr> })}</tbody>
    </table></div>
    <Method m={fastestLaps} c={{ quali: qualifying, weather: w ? <>The track was {range(w.track_min, w.track_max)} and the air {range(w.air_min, w.air_max)}{w.rain ? ', with rain reported' : ''}. Best sectors, session best: {b.ideal != null ? lapTime(b.ideal) : '–'}.</> : 'No temperature readings for this session.' }}
      notes={[data.disqualified && [`${data.disqualified.driver.code} was disqualified`, `The official fastest lap is ${data.disqualified.official.code}'s ${lapTime(data.disqualified.official_s)}: the result leaves out ${data.disqualified.driver.code}'s ${lapTime(data.disqualified.time_s)}.`]]}/>
  </Card>
}

/** Each sector in its own panel: its best time, whose it is and where on the circuit, then every driver's gap to it. */
function SectorGaps({ data, rows, year, map }: { data: EventFastestLaps; rows: Row[]; year: number; map: SectorMap }) {
  const names = useFamilyNames(data.event.event_key)
  const sectors = (['s1', 's2', 's3'] as const).map((k, n) => {
    const top = data.best[k]
    const list = rows.filter(r => r[k] != null && top != null).map(r => ({ r, gap: r[k]! - top! })).sort((a, b) => a.gap - b.gap)
    return { k, n: n + 1, top, list, max: Math.max(...list.map(x => x.gap), .05), best: list.filter(x => x.gap < 1e-6).map(x => names.get(x.r.driver.id) ?? x.r.driver.code) }
  })
  return <Card className="champ-full" eyebrow="Sectors" title="Best sector gaps" table={sheet(sectors.flatMap(s => s.list.map(x => ({ s, x }))), { Sector: r => r.s.n, Driver: r => r.x.r.driver.code, Team: r => teamDisplayName(r.x.r.driver.team.name, year), 'Best time (s)': r => r.x.r[r.s.k], 'Gap to the best (s)': r => r.x.gap })}>
    <div data-least="980" className="gap-4 grid grid-cols-3 [&&]:upto-1000:grid-cols-[1fr]">{sectors.map(s => <section key={s.k} className="px-5 pt-4.5 pb-4 rounded-[22px] border border-line min-w-0 bg-[radial-gradient(ellipse_80%_130px_at_20%_0,color-mix(in_srgb,var(--fastest)_13%,transparent),transparent)] bg-surface-2">
      <header className="mb-2.5 gap-3 grid grid-cols-[minmax(0,1fr)_122px] items-center min-h-23">
        <div><h3 className="eyebrow">Sector {s.n}</h3>
          <b className="block text-[37px] font-light tracking-[-.035em] leading-[1.15] text-(color:--fastest) tabular-nums">{s.top != null ? <>{sec(s.top)}<small className="ml-1 text-[15px] tracking-normal">s</small></> : '–'}</b>
          <p className="text-[12.5px] text-muted">{s.best.length ? <>best: <b className="font-[650] text-ink">{s.best.join(' and ')}</b></> : 'no time in this session'}</p></div>
        <SectorPlace map={map} n={s.n - 1}/>
      </header>
      <ol>{s.list.map(({ r, gap }, i) => { const best = gap < 1e-6
        return <li key={r.driver.id} className={'tint gap-2 grid grid-cols-[20px_48px_minmax(0,1fr)_56px] items-center text-[12.5px] ' + (best ? 'h-7.5 -mx-2 px-2 mb-0.75 rounded-[9px] bg-[color-mix(in_srgb,var(--fastest)_13%,transparent)]' : 'h-6.5')} style={colour(r.driver.team.name, year, r.step)}
          {...tip({ who: r.driver.code, side: `Sector ${s.n}`, big: `${sec(r[s.k]!)} s`, say: best ? 'the best of all' : `${sec(gap)} s off the best` })}>
          <small className="text-quiet text-[11.5px] text-right tabular-nums">{i + 1}</small>
          <b className="gap-1.75 flex items-center font-bold"><i className="w-0.75 h-3 rounded-xs bg-(color:--series)"/>{r.driver.code}</b>
          <span className="relative h-full">{!best && <><span className="absolute inset-x-0 top-1/2 border-t border-dotted border-line"/><span className={`${barRight} left-0 h-2.25`} style={{ width: `${gap / s.max * 100}%` }}/></>}</span>
          <span className={'text-right tabular-nums ' + (best ? 'font-[750] text-(color:--fastest)' : 'text-muted')}>{best ? 'Best' : '+' + sec(gap)}</span>
        </li> })}</ol>
    </section>)}</div>
    <Method m={fastestSectors}/>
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
  return <Card eyebrow="Qualifying" title="Part by part" table={view === 'Columns' ? sheet(order, { Driver: r => r.driver.code, Team: r => teamDisplayName(r.driver.team.name, year), ...Object.fromEntries(parts.map(p => [`${p} (s)`, (r: Row) => time(r, p)])) }) : undefined} actions={<Segments label="View" options={['Columns', 'Table'] as const} value={view} change={setView}/>}>
    {view === 'Columns' ? <PartColumns data={data} rows={rows} year={year}/> : <div className="tg-table-wrap"><table className="tg-table">
      <thead><tr><th>Driver</th>{parts.map((p, i) => <th key={p}>{p}{i > 0 && <small> change</small>}</th>)}</tr></thead>
      <tbody>{order.map(r => <tr key={r.driver.id}>
        <td><Name r={r} year={year}/></td>
        {parts.map((p, i) => { const t = time(r, p), prev = i > 0 ? time(r, parts[i - 1]) : undefined
          return <td key={p} className="fl-num"><span className={t != null && t === partBest.get(p) ? 'fl-best' : undefined}>{t != null ? lapTime(t) : '–'}</span>
            {t != null && prev != null && <small className={'block text-[11px] text-muted [&.gain]:text-ink' + (t < prev ? ' gain' : ' loss')}>{plus(t - prev)}</small>}</td> })}
      </tr>)}</tbody>
    </table></div>}
    <Method m={fastestParts} c={{ table: view === 'Table' }}/>
  </Card>
}

const TRAPS = [['st', 'Speed trap'], ['fl', 'Finish line'], ['i1', 'Intermediate 1'], ['i2', 'Intermediate 2']] as const
type Trap = typeof TRAPS[number][0]

/** The four timing points with their highest reading, one of them pressed; under them every driver's highest there, quickest first. */
function TrapBars({ data, rows, year }: { data: EventFastestLaps; rows: Row[]; year: number }) {
  const names = useFamilyNames(data.event.event_key)
  const [picked, setPicked] = useState<Trap>()
  const at = picked ?? TRAPS.find(([k]) => data.best[k] != null)?.[0] ?? 'st'
  const read = rows.filter(r => r[at] != null).sort((a, b) => b[at]! - a[at]!), none = rows.filter(r => r[at] == null)
  const hi = read[0]?.[at] ?? 1, low = read.at(-1)?.[at] ?? 0, lo = low - Math.max(3, (hi - low) * .2)
  return <>
    <div className="mb-4 gap-2.5 grid grid-cols-4 upto-560:grid-cols-2" role="group" aria-label="Timing point">{TRAPS.map(([k, label]) => { const top = data.best[k], on = k === at
      const who = rows.filter(r => top != null && r[k] === top).map(r => names.get(r.driver.id) ?? r.driver.code).join(', ')
      return <button key={k} type="button" aria-pressed={on} disabled={top == null} onClick={() => setPicked(k)} {...tip(top == null && { who: label, why: 'No readings at this point in this session.' })}
        className={'px-3.75 pt-3.25 pb-3 rounded-[18px] border text-left min-w-0 transition-[border-color,background-color] duration-200 disabled:opacity-55 ' + (on
          ? 'border-[color-mix(in_srgb,var(--fastest)_55%,transparent)] bg-[radial-gradient(ellipse_90%_100px_at_20%_0,color-mix(in_srgb,var(--fastest)_18%,transparent),transparent)] bg-surface-2' : 'border-line bg-surface-2 enabled:cursor-pointer enabled:hover:bg-surface-hover')}>
        <small className="block text-[11.5px] text-muted whitespace-nowrap">{label}</small>
        <b className={'block text-[30px] font-light tracking-[-.035em] leading-[1.2] tabular-nums whitespace-nowrap ' + (on ? 'text-(color:--fastest)' : 'text-ink')}>{top ?? '–'}{top != null && <small className="ml-1 text-[12px] tracking-normal text-muted">km/h</small>}</b>
        <span className="block text-[12px] font-[650] text-ink truncate">{who || 'no readings'}</span>
      </button> })}</div>
    <ol>{read.map(r => { const v = r[at]!, best = v === data.best[at]
      return <li key={r.driver.id} className={'tint grid grid-cols-[18px_138px_minmax(0,1fr)_34px] gap-x-2.5 items-center h-7 text-[13px] upto-560:grid-cols-[18px_52px_minmax(0,1fr)_34px] ' + (best ? '-mx-2.5 px-2.5 rounded-[10px] bg-[color-mix(in_srgb,var(--fastest)_13%,transparent)]' : '')} style={colour(r.driver.team.name, year, r.step)}>
        <small className="text-[11.5px] text-quiet text-right tabular-nums">{read.findIndex(x => x[at] === v) + 1}</small>
        <span className="pace-team [&&]:font-bold"><i/>{r.driver.code}<small className="upto-560:hidden">{teamDisplayName(r.driver.team.name, year)}</small></span>
        <span className="relative h-full"><span className="absolute inset-x-0 top-1/2 border-t border-dotted border-line"/><span className={`${barRight} left-0 h-2.5`} style={{ width: `${(v - lo) / (hi - lo) * 100}%` }}/></span>
        <b className={'text-right tabular-nums ' + (best ? 'font-[750] text-(color:--fastest)' : 'font-[650]')}>{v}</b>
      </li> })}</ol>
    {none.length > 0 && <p className="mt-2.5 text-[12.5px] text-muted"><b className="font-[650] text-ink">No reading here:</b> {none.map(r => r.driver.code).join(', ')}.</p>}
  </>
}

/** Highest speed at each timing point, any lap that stood. */
function SpeedTraps({ data, rows, year }: { data: EventFastestLaps; rows: Row[]; year: number }) {
  const sorted = [...rows].filter(r => r.st != null).sort((a, b) => b.st! - a.st!)
  const lo = Math.min(...sorted.map(r => r.st!)) - 4, hi = data.best.st ?? 1
  const [view, setView] = useState<'Chart' | 'Table'>('Chart')
  return <Card eyebrow="Top speed" title="Speed traps" table={view === 'Chart' ? sheet(rows, { Driver: r => r.driver.code, Team: r => teamDisplayName(r.driver.team.name, year), ...Object.fromEntries(TRAPS.map(([k, l]) => [`${l} (km/h)`, (r: Row) => r[k]])) }) : undefined} actions={TRAPS.some(([k]) => data.best[k] != null) && <Segments label="View" options={['Chart', 'Table'] as const} value={view} change={setView}/>}>
    {TRAPS.every(([k]) => data.best[k] == null) ? <Empty>No speed trap readings for this session.</Empty> : view === 'Chart' ? <TrapBars data={data} rows={rows} year={year}/> : <div className="tg-table-wrap"><table className="tg-table">
      <thead><tr><th>Driver</th>{TRAPS.map(([k, l]) => <th key={k}>{l}</th>)}</tr></thead>
      <tbody>{sorted.map(r => <tr key={r.driver.id}>
        <td><Name r={r} year={year}/></td>
        {TRAPS.map(([k]) => <td key={k} className={'fl-num' + (r[k] != null && r[k] === data.best[k] ? ' fl-top' : '')}>
          {k === 'st' ? <span className="fl-st tint" style={colour(r.driver.team.name, year, r.step)}>
            <span className={flTrack}><span className={flTrackSpan} style={{ width: `${Math.max(2, (r.st! - lo) / (hi - lo) * 100)}%` }}/></span>{r.st}</span>
            : r[k] ?? '–'}</td>)}
      </tr>)}</tbody>
    </table></div>}
    <Method m={fastestTraps} c={{ chart: view === 'Chart' }}/>
  </Card>
}
