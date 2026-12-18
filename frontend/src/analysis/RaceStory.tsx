import { Hold } from '../motion/Hold'
import { Frames, type FrameSet } from '../ui/Frames'
import { Fragment, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { Method } from '../ui/Method'
import { storyGaps, storyPace, storyStints } from '../methods/race'
import { SeasonEventsCards } from './RaceEvents'
import { RaceSummaryCard } from './RaceSummary'
import { Link } from 'react-router'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, Loading } from '../ui/States'
import { Segments } from '../championship/Segments'
import { ChampionshipPicker } from '../championship/ChampionshipPicker'
import { colour } from '../championship/standings'
import { eventKey, shortName } from '../seasons/shared'
import type { EventLaps } from '../api/types/event-laps'
import type { RaceSummary } from '../api/types/season-races'
import { RacePitStops } from './PitStops'
import { Tyre, count } from './Tyre'
import { SafetyCarLuck } from './SafetyCarLuck'
import { SeasonStrategies } from './SeasonStrategies'
import { RaceUndercuts } from './Undercuts'
import { RaceTraffic, SeasonTraffic } from './Traffic'
import { RaceConsistency, SeasonConsistency } from './Consistency'
import { Bands, LapRows, WhatHappened, fmtLap, type Driver, type Lap } from './RaceStoryViews'
import { CrewLoss } from './CrewLoss'
import { StintChart, StintLegend } from './StrategyViews'
import { Plans } from './Plans'
import { StopLanes } from './StopLanes'
import { useFamilyNames } from './names'
import { storyPicture } from './StoryPicture'
import type { Neutralisation } from '../api/types/event-race-events'
import { tip } from '../ui/tip'
import { stintsTable } from './tables'

const paceLines = 'overflow-visible w-full h-auto upto-760:min-w-[760px]'



function build(data: EventLaps): Driver[] {
  const c = data.columns
  const by = new Map<string, Lap[]>()
  for (let i = 0; i < c.lap.length; i++) {
    const list = by.get(c.driver[i]) ?? []
    list.push({ lap: c.lap[i], time: c.lap_time_s[i], end: c.lap_end_s[i], position: c.position[i], stint: c.stint[i], compound: c.compound[i],
      age: c.tyre_age[i], pitIn: c.pit_in[i], pitOut: c.pit_out[i], clean: c.clean[i], track: c.track_status[i], fresh: c.fresh_tyre[i] })
    by.set(c.driver[i], list)
  }
  const seen = new Map<string, number>()
  const drivers = [...data.drivers].sort((a, b) => Number(a.number) - Number(b.number)).map(d => {
    const laps = (by.get(d.id) ?? []).sort((a, b) => a.lap - b.lap)
    const step = seen.get(d.team.id) ?? 0
    seen.set(d.team.id, step + 1)
    const last = laps.at(-1)
    // classified order: laps completed first, then the place on the last lap
    return { id: d.id, code: d.code || d.id.slice(0, 3).toUpperCase(), team: d.team.name, step, laps, byLap: new Map(laps.map(l => [l.lap, l])),
      finish: (1000 - laps.length) * 100 + (last?.position ?? 99) }
  })
  return drivers.sort((a, b) => a.finish - b.finish)
}

/** Pick a race first: the laps views are per race. */
export function PickRace({ year, view, races }: { year: number; view: string; races: RaceSummary[] }) {
  const ran = races.filter(r => r.event.season >= 2018)
  return <Card share={false} className="champ-full" eyebrow="Pick a race" title={`${year} races`}>
    {!ran.length ? <Empty>Lap data starts in 2018: there are no laps for {year}.</Empty>
      : <div className="gap-2 grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))]">{ran.map(r => <Link className="px-3 py-2.5 gap-2.5 rounded-xl border border-line flex items-center text-ink no-underline font-semibold text-[13px] hover:border-muted" key={r.event.round} to={`/analysis/${year}/${view}?race=${r.event.round}`}>
        <small className="text-muted min-w-[3.4ch]">R{r.event.round}</small>{shortName(r.event.name)}</Link>)}</div>}
  </Card>
}

function useRaceLaps(year: number, round: number, session: 'race' | 'sprint') {
  const state = useApi(signal => api.laps(eventKey(year, round), session, [], signal), [year, round, session])
  const drivers = useMemo(() => state.status === 'ok' ? build(state.data) : [], [state])
  return { state, drivers }
}

/** The session shown: a sprint choice falls back to the race on a weekend without a sprint (the switch is hidden there, so
 *  the choice could not be undone). */
export const shownSession = (race: RaceSummary | undefined, session: 'Race' | 'Sprint') => race?.event.has_sprint ? session : 'Race'

export function SessionSwitch({ race, session, set }: { race?: RaceSummary; session: 'Race' | 'Sprint'; set: (s: 'Race' | 'Sprint') => void }) {
  return race?.event.has_sprint ? <Segments label="Session" options={['Race', 'Sprint'] as const} value={session} change={set}/> : null
}

function Gate({ state, year, of, children }: { state: ReturnType<typeof useRaceLaps>['state']; year: number; of: FrameSet; children: ReactNode }) {
  if (state.status === 'loading') return <Frames of={of} label="Loading the laps…"/>
  if (state.status === 'error') return <Card className="champ-full" title="No laps"><Empty>{state.error.status === 404
    ? (year < 2018 ? 'Lap data starts in 2018.' : 'No laps published for this session yet.') : 'The laps could not be loaded.'}</Empty></Card>
  return <>{children}</>
}

/** Race story: positions, the race trace, lap-time spread, smoothed pace and a two-driver stint comparison. */
export function RaceStory({ year, round, races }: { year: number; round?: number; races: RaceSummary[] }) {
  const [session, setSession] = useState<'Race' | 'Sprint'>('Race')
  const race = races.find(r => r.event.round === round)
  const shown = shownSession(race, session)
  return <Hold id={!round ? 'season' : `${year}-${round}-${shown}`}>{!round
    ? <><SeasonTraffic year={year}/><SeasonConsistency year={year}/><SeasonEventsCards year={year} races={races}/><PickRace year={year} view="race-story" races={races}/></>
    : <RaceStoryFor year={year} round={round} session={shown} race={race} switcher={<SessionSwitch race={race} session={shown} set={setSession}/>}/>}</Hold>
}

function RaceStoryFor({ year, round, session, race, switcher }: { year: number; round: number; race?: RaceSummary; session: 'Race' | 'Sprint'; switcher: ReactNode }) {
  const { state, drivers } = useRaceLaps(year, round, session === 'Race' ? 'race' : 'sprint')
  const [focus, setFocus] = useState<string | null>(null)
  const [scope, setScope] = useState<'Top 10' | 'All'>('Top 10')
  const [traffic, setTraffic] = useState<'Chart' | 'Table'>('Chart')
  const id = session === 'Race' ? 'race' : 'sprint'
  const ev = useApi(signal => api.raceEvents(eventKey(year, round), id, signal), [year, round, id])
  const neutral = ev.status === 'ok' ? ev.data.neutral : []
  const summary = useApi(signal => api.raceSummary(eventKey(year, round), id, signal), [year, round, id]), names = useFamilyNames(eventKey(year, round), true)
  // Top 10: the first ten finishers in colour, the rest of the field in grey behind them
  const hi = new Set((scope === 'Top 10' ? drivers.slice(0, 10) : drivers).map(d => d.id))
  return <Gate state={state} year={year} of="race-story">
    <div className="story-bar">{switcher}<Segments label="Drivers" options={['Top 10', 'All'] as const} value={scope} change={setScope}/>
      <p className="story-chips gap-1.5 flex flex-wrap">{drivers.map(d => <button key={d.id} type="button" className={'tint px-2.25 py-1 gap-1.5 rounded-pill border border-line inline-flex items-center bg-transparent text-ink text-[12px] font-semibold cursor-pointer [&.on]:border-(color:--series) [&.on]:bg-[color-mix(in_srgb,var(--series)_18%,transparent)] enabled:cursor-pointer' + (focus === d.id ? ' on' : '')}
        style={colour(d.team, year, d.step)} onClick={() => setFocus(focus === d.id ? null : d.id)} {...tip(focus === d.id ? 'Show everyone again' : 'Highlight this driver')}><i className="rounded-[2px] w-0.75 h-3 bg-(color:--series)"/>{d.code}</button>)}</p>
    </div>
    <WhatHappened drivers={drivers} ev={ev.status === 'ok' ? ev.data : null} year={year}/>
    <Card className="champ-full" eyebrow="Positions" title="Lap by lap" table={false}
      share={storyPicture({ drivers, names, summary: summary.status === 'ok' ? summary.data : null, when: [`${year} · Round ${round}`, race?.event.name ?? ''], year, session: id })}><PositionChart drivers={drivers} hi={hi} year={year} focus={focus} neutral={neutral}/></Card>
    <Card className="champ-full" eyebrow="Race trace" title="Gap to the leader" table={false}><RaceTrace drivers={drivers} hi={hi} year={year} focus={focus} neutral={neutral}/></Card>
    <Card className="champ-full" eyebrow="Lap times" title="Every clean lap, driver by driver" table={false}><LapRows drivers={drivers} year={year} focus={focus}/></Card>
    <Card className="champ-full" eyebrow="Pace" title="Smoothed lap times" table={false}><Smoothed drivers={drivers} hi={new Set([...hi].slice(0, scope === 'Top 10' ? 6 : hi.size))} year={year} focus={focus} neutral={neutral}/></Card>
    <StintCompare drivers={drivers} year={year}/>
    <div className={`[&.rs-stack]:gap-(--section-gap) [&.rs-stack]:grid ${traffic === 'Chart' ? 'pace-pair' : 'rs-stack'}`}>
      <RaceConsistency year={year} round={round} session={id} laps={ev.status === 'ok' ? ev.data.laps : null} steps={new Map(drivers.map(d => [d.code, d.step]))}/>
      <RaceTraffic year={year} round={round} session={id} view={traffic} setView={setTraffic}/>
    </div>
    <RaceSummaryCard year={year} round={round} session={id}/>
  </Gate>
}

// ---- charts ---------------------------------------------------------------------------

const Wd = 1200, Hd = 420, L = 58, R = 56, T = 14, B = 26

function Axes({ laps, y, ticks, label }: { laps: number; y: (v: number) => number; ticks: number[]; label: (v: number) => string }) {
  const x = (l: number) => L + (l - 1) / Math.max(1, laps - 1) * (Wd - L - R)
  const step = Math.ceil(laps / 10 / 5) * 5 || 5
  return <>
    {ticks.map(t => <g key={t}><line x1={L} x2={Wd - R} y1={y(t)} y2={y(t)} className="grid"/><text x={L - 6} y={y(t) + 3} textAnchor="end" className="axis">{label(t)}</text></g>)}
    {Array.from({ length: Math.floor(laps / step) + 1 }, (_, i) => Math.max(1, i * step)).map(l =>
      <text key={l} x={x(l)} y={Hd - 6} textAnchor="middle" className="axis">{l}</text>)}
  </>
}

const xLap = (laps: number) => (l: number) => L + (l - 1) / Math.max(1, laps - 1) * (Wd - L - R)

/** One line per driver; drivers outside the highlighted set drawn thin and grey behind the rest, without a label. */
function lines(drivers: Driver[], laps: number, y: (l: Lap, d: Driver) => number | null, focus: string | null, year: number, label = true, hi?: Set<string>) {
  const x = xLap(laps)
  const order = hi ? [...drivers].sort((a, b) => Number(hi.has(a.id)) - Number(hi.has(b.id))) : drivers
  // end labels: pushed apart so close finishers do not print on top of each other
  const ends = new Map<string, number>()
  if (label) {
    const ls = order.filter(d => !(hi && !hi.has(d.id) && focus !== d.id)).flatMap(d => {
      const last = [...d.laps].reverse().find(l => y(l, d) != null)
      return last ? [{ id: d.id, x: x(last.lap), y: y(last, d)! }] : []
    }).sort((a, b) => a.y - b.y)
    ls.forEach((l, i) => { const p = ls.slice(0, i).reverse().find(q => Math.abs(q.x - l.x) < 30); if (p && l.y < p.y + 11) l.y = p.y + 11; ends.set(l.id, l.y) })
  }
  return order.map(d => {
    const grey = hi && !hi.has(d.id) && focus !== d.id
    let path = '', prev = false
    for (const l of d.laps) {
      const v = y(l, d)
      if (v == null || !Number.isFinite(v)) { prev = false; continue }
      path += (prev ? ' L' : ' M') + x(l.lap).toFixed(1) + ',' + v.toFixed(1)
      prev = true
    }
    const last = [...d.laps].reverse().find(l => y(l, d) != null)
    const dim = focus && focus !== d.id
    return <g key={d.id} className={'tint' + (grey ? ' rs-grey' : '')} style={colour(d.team, year, d.step)} opacity={dim ? .15 : 1} {...tip(d.code)}>
      <path d={path} fill="none" stroke={grey ? 'var(--muted)' : 'var(--series)'} strokeOpacity={grey ? .35 : 1} strokeWidth={focus === d.id ? 3.2 : grey ? 1 : 2.2} strokeLinejoin="round"/>
      {!grey && d.laps.filter(l => l.pitIn && y(l, d) != null).map(l => <circle key={l.lap} cx={x(l.lap)} cy={y(l, d)!} r="3" fill="var(--series)" {...tip({ who: d.code, side: 'pit stop', big: `Lap ${l.lap}`, tyre: { compound: l.compound, text: l.age != null ? `${l.age} laps old, coming off` : 'coming off' } })}/>)}
      {label && !grey && last && ends.has(d.id) && <text x={x(last.lap) + 6} y={ends.get(d.id)! + 3} className="fill-ink text-[11px] font-semibold [.rs-grey_&]:hidden">{d.code}</text>}
    </g>
  })
}

type ChartProps = { drivers: Driver[]; hi: Set<string>; year: number; focus: string | null; neutral: Neutralisation[] }

function PositionChart({ drivers, hi, year, focus, neutral }: ChartProps) {
  const laps = Math.max(...drivers.map(d => d.laps.at(-1)?.lap ?? 0), 1)
  const n = Math.max(...drivers.flatMap(d => d.laps.map(l => l.position ?? 0)), 10)
  const y = (p: number) => T + (p - 1) / Math.max(1, n - 1) * (Hd - T - B)
  return <div className="overflow-x-auto"><svg viewBox={`0 0 ${Wd} ${Hd}`} className={`pace-lines ${paceLines}`} role="img" aria-label="Positions lap by lap">
    <Bands neutral={neutral} x={xLap(laps)} top={T} bottom={Hd - B}/>
    <Axes laps={laps} y={y} ticks={[1, 5, 10, 15, 20].filter(t => t <= n)} label={v => 'P' + v}/>
    {lines(drivers, laps, l => l.position != null ? y(l.position) : null, focus, year, true, hi)}
  </svg></div>
}

function RaceTrace({ drivers, hi, year, focus, neutral }: ChartProps) {
  const laps = Math.max(...drivers.map(d => d.laps.at(-1)?.lap ?? 0), 1)
  // the leader's time at the end of each lap: the first car to complete it
  const lead = new Map<number, number>()
  for (const d of drivers) for (const l of d.laps) if (l.end != null && (lead.get(l.lap) ?? Infinity) > l.end) lead.set(l.lap, l.end)
  const gap = (l: Lap) => l.end != null && lead.has(l.lap) ? l.end - lead.get(l.lap)! : null
  const all = drivers.flatMap(d => d.laps.map(gap)).filter((v): v is number => v != null)
  const max = Math.min(Math.max(...all, 10), 90)
  const y = (v: number) => T + Math.min(v, max) / max * (Hd - T - B)
  const ticks = [0, max / 3, 2 * max / 3, max].map(v => Math.round(v))
  return <><div className="overflow-x-auto"><svg viewBox={`0 0 ${Wd} ${Hd}`} className={`pace-lines ${paceLines}`} role="img" aria-label="Gap to the leader lap by lap">
    <Bands neutral={neutral} x={xLap(laps)} top={T} bottom={Hd - B}/>
    <Axes laps={laps} y={y} ticks={ticks} label={v => '+' + v + 's'}/>
    {lines(drivers, laps, l => { const g = gap(l); return g == null ? null : y(g) }, focus, year, true, hi)}
  </svg></div>{all.some(v => v > max) && <Method m={storyGaps} c={{ max }}/>}</>
}

function Smoothed({ drivers, hi, year, focus, neutral }: ChartProps) {
  const laps = Math.max(...drivers.map(d => d.laps.at(-1)?.lap ?? 0), 1)
  // a rolling median of five clean laps, so pit laps and traffic do not jump the line
  const smooth = new Map(drivers.map(d => {
    const clean = d.laps.filter(l => l.clean && l.time != null)
    return [d.id, new Map(clean.map((l, i) => {
      const w = clean.slice(Math.max(0, i - 2), i + 3).map(x => x.time!).sort((a, b) => a - b)
      return [l.lap, w[Math.floor(w.length / 2)]]
    }))]
  }))
  const vals = [...smooth.values()].flatMap(m => [...m.values()])
  if (!vals.length) return <Empty>No clean laps to smooth.</Empty>
  const sv = [...vals].sort((p, q) => p - q), vlo = sv[0], vhi = sv[Math.floor((sv.length - 1) * .95)]
  // the slowest 5 % (wet laps, a slow first stint) drawn at the bottom edge so the race's dry pace keeps the height
  const y = (v: number) => T + (Math.min(v, vhi) - vlo) / Math.max(.5, vhi - vlo) * (Hd - T - B)
  const ticks = [vlo, (vlo + vhi) / 2, vhi]
  return <><div className="overflow-x-auto"><svg viewBox={`0 0 ${Wd} ${Hd}`} className={`pace-lines ${paceLines}`} role="img" aria-label="Smoothed lap times">
    <Bands neutral={neutral} x={xLap(laps)} top={T} bottom={Hd - B}/>
    <Axes laps={laps} y={y} ticks={ticks} label={fmtLap}/>
    {lines(drivers, laps, (l, d) => { const v = smooth.get(d.id)?.get(l.lap); return v == null ? null : y(v) }, focus, year, true, hi)}
  </svg></div><Method m={storyPace}/></>
}

/** The two drivers' clean lap times as lines on one scale, and a strip per driver with the tyre on every lap. */
function PairLaps({ da, db, common, tint }: { da: Driver; db: Driver; common: number[]; tint: (d: Driver) => CSSProperties }) {
  const n = common.length
  if (!n) return null
  const W4 = 1200, H4 = 230, l0 = 58, r0 = 10, t0 = 10, b0 = 22
  const x = (i: number) => l0 + i * (W4 - l0 - r0) / Math.max(1, n - 1)
  const t = [da, db].flatMap(d => common.map(c => d.byLap.get(c)!).filter(l => l.clean && l.time != null).map(l => l.time!)).sort((p, q) => p - q)
  if (!t.length) return null
  const lo = t[0], hi = t[Math.floor((t.length - 1) * .97)]
  const y = (v: number) => t0 + (Math.min(v, hi) - lo) / Math.max(.3, hi - lo) * (H4 - t0 - b0)
  const path = (d: Driver) => common.reduce((p, c, i) => { const l = d.byLap.get(c)!; const ok = l.clean && l.time != null
    const prevOk = i > 0 && (() => { const q = d.byLap.get(common[i - 1])!; return q.clean && q.time != null })()
    return ok ? p + (prevOk ? ' L' : ' M') + x(i).toFixed(1) + ',' + y(l.time!).toFixed(1) : p }, '')
  const step = Math.ceil(n / 10 / 5) * 5 || 5
  return <div className="mt-1.5 mb-3.5">
    <div className="overflow-x-auto"><svg viewBox={`0 0 ${W4} ${H4}`} className={`pace-lines ${paceLines}`} role="img" aria-label="Both drivers' clean lap times">
      {[lo, (lo + hi) / 2, hi].map(v => <g key={v}><line x1={l0} x2={W4 - r0} y1={y(v)} y2={y(v)} className="grid"/><text x={l0 - 6} y={y(v) + 3} textAnchor="end" className="axis">{fmtLap(v)}</text></g>)}
      {common.map((c, i) => (c === 1 || c % step === 0) && <text key={c} x={x(i)} y={H4 - 6} textAnchor="middle" className="axis">{c}</text>)}
      {[da, db].map(d => <path key={d.id} d={path(d)} className="tint" style={tint(d)} fill="none" stroke="var(--series)" strokeWidth="2.2" strokeLinejoin="round" {...tip(d.code)}/>)}
    </svg></div>
    <div className="mt-1 mb-1.5 gap-x-2.5 gap-y-1 grid grid-cols-[54px_minmax(0,1fr)] items-center" style={{ '--n': n } as CSSProperties}>{[da, db].map(d => <Fragment key={d.id}>
      <span className="pace-team tint" style={tint(d)}><i className="bg-(color:--series)"/>{d.code}</span>
      <span className="gap-[1.5px] grid grid-cols-[repeat(var(--n),minmax(0,1fr))] h-3.5">{common.map(c => { const l = d.byLap.get(c)!
        return <i key={c} className={'rounded-[2px] block bg-(color:--compound) [&.pit]:[box-shadow:inset_0_-3px_0_var(--canvas)] [&.used]:opacity-55 c-' + (l.compound ?? 'unknown').toLowerCase() + (l.fresh === false ? ' used' : '') + (l.pitIn ? ' pit' : '')}
          {...tip({ who: `Lap ${c}`, side: d.code, tyre: { compound: l.compound, text: l.age != null ? `${l.age} laps old` : undefined }, flag: l.pitIn ? 'Pits at the end of this lap' : undefined })}/> })}</span>
    </Fragment>)}</div>
    <p className="pace-legend"><span>Lines: clean laps only (gaps where a lap was not clean) · laps slower than the 97th percentile at the bottom edge</span><span>Strips: the tyre on every lap, a used set paler, a pit lap marked</span></p>
  </div>
}

/** Two drivers lap by lap: the gap between them on the road, each lap's difference and each stint. */
function StintCompare({ drivers, year }: { drivers: Driver[]; year: number }) {
  const [a, setA] = useState(drivers[0]?.id ?? '')
  const [b, setB] = useState(drivers[1]?.id ?? '')
  const da = drivers.find(d => d.id === a), db = drivers.find(d => d.id === b)
  const common = da && db ? da.laps.filter(l => db.byLap.has(l.lap)).map(l => l.lap) : []
  const gap = common.map(n => { const x = da!.byLap.get(n)!, y = db!.byLap.get(n)!; return x.end != null && y.end != null ? y.end - x.end : null })
  const delta = common.map(n => { const x = da!.byLap.get(n)!, y = db!.byLap.get(n)!; return x.time != null && y.time != null && x.clean && y.clean ? y.time - x.time : null })
  const span = Math.max(1, ...gap.filter((v): v is number => v != null).map(Math.abs), ...delta.filter((v): v is number => v != null).map(v => Math.abs(v) * 4))
  const W3 = 1200, H3 = 200, mid = H3 / 2, x = (i: number) => 40 + i * (W3 - 50) / Math.max(1, common.length - 1)
  const yv = (v: number) => mid - v / span * (mid - 16)
  // teammates are told apart by shade; drivers of different teams each wear their team's main colour
  const sameTeam = da && db && da.team === db.team
  const tint = (d: Driver) => colour(d.team, year, sameTeam ? d.step : 0)
  // phases: stretches where each driver stayed on one stint; each phase summarised from the laps both ran clean
  const phases: { from: number; to: number; i0: number; i1: number; ca: string | null; cb: string | null; fa: boolean | null; fb: boolean | null }[] = []
  common.forEach((n, i) => {
    const xa = da!.byLap.get(n)!, xb = db!.byLap.get(n)!, last = phases.at(-1)
    const k = xa.stint + '|' + xb.stint
    if (last && (da!.byLap.get(last.to)!.stint + '|' + db!.byLap.get(last.to)!.stint) === k && last.to === common[i - 1]) { last.to = n; last.i1 = i }
    else phases.push({ from: n, to: n, i0: i, i1: i, ca: xa.compound, cb: xb.compound, fa: xa.fresh, fb: xb.fresh })
  })
  const summary = phases.map(ph => {
    const ds = delta.slice(ph.i0, ph.i1 + 1).filter((v): v is number => v != null)
    const ta = common.slice(ph.i0, ph.i1 + 1).map(n => da!.byLap.get(n)!).filter(l => l.clean && l.time != null).map(l => l.time!)
    const tb = common.slice(ph.i0, ph.i1 + 1).map(n => db!.byLap.get(n)!).filter(l => l.clean && l.time != null).map(l => l.time!)
    const mean = (xs: number[]) => xs.reduce((p, q) => p + q, 0) / xs.length
    return { ph, n: ds.length, avg: ds.length ? mean(ds) : null, wonA: ds.filter(v => v > 0).length, wonB: ds.filter(v => v < 0).length,
      ma: ta.length ? mean(ta) : null, mb: tb.length ? mean(tb) : null, ba: ta.length ? Math.min(...ta) : null, bb: tb.length ? Math.min(...tb) : null }
  }).filter(x => x.n >= 3)
  const cleanAvg = (d: Driver) => { const t = d.laps.filter(l => l.clean && l.time != null).map(l => l.time!); return t.length ? { avg: t.reduce((p, q) => p + q, 0) / t.length, n: t.length } : null }
  const options = drivers.map(d => ({ id: d.id, label: d.code }))
  const pick = (value: string, set: (v: string) => void, label: string) => <span className="year-range gap-1.5 inline-flex items-center text-muted text-[12.5px] font-semibold">
    <ChampionshipPicker docked={false} label={label} caption={drivers.find(d => d.id === value)?.code ?? '–'} value={value} options={options} onChange={set}/></span>
  return <Card className="champ-full" eyebrow="Two drivers" title="Stint by stint" actions={<span className="gap-2 inline-flex items-center">{pick(a, setA, 'First driver')}<small data-screen="" className="text-muted">vs</small>{pick(b, setB, 'Second driver')}</span>}>
    {!da || !db || !common.length ? <Empty>Pick two drivers who ran laps together.</Empty> : <>
      <div className="sc-head mb-2.5 gap-7 flex flex-wrap">{[da, db].map(d => { const c = cleanAvg(d)
        return <p key={d.id} className="tint gap-2 flex items-baseline" style={tint(d)}><span className="pace-team"><i/>{d.code}</span>
          <b className="fl-num">{c ? fmtLap(c.avg) : '–'}</b><small className="text-muted text-[12px]">{c ? `average of ${count(c.n, 'clean lap')}` : 'no clean laps'}</small></p> })}</div>
      {summary.length > 0 && <div className="mb-3 gap-2.5 grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))]">{summary.map(({ ph, avg, wonA, wonB, ma, mb, ba, bb, n }) => { const q = avg! > 0 ? da : db
        return <div key={ph.from} className="px-3 py-2.5 gap-1.5 rounded-xl border border-line grid">
          <p className="gap-1.5 flex items-center text-[12px] text-muted"><Tyre compound={ph.ca} used={ph.fa === false}/>{ph.ca !== ph.cb && <Tyre compound={ph.cb} used={ph.fb === false}/>}<span>laps {ph.from}–{ph.to}</span></p>
          <p className="sc-who tint gap-1.5 flex items-baseline" style={tint(q)}><i className="rounded-[2px] self-center w-1 h-4 bg-(color:--series)"/><b className="text-[18px]">{q.code}</b> <span className="fl-num">{Math.abs(avg!).toFixed(3)} s</span><small className="text-muted">a lap quicker</small></p>
          <table className="sc-table w-full"><thead><tr><th/><th>Average</th><th>Best</th><th {...tip({ who: 'Laps won', text: 'Laps both drove clean on which this driver was the quicker.' })}>Laps won</th></tr></thead><tbody>
            <tr><td>{da.code}</td><td className="fl-num">{ma != null ? fmtLap(ma) : '–'}</td><td className="fl-num">{ba != null ? fmtLap(ba) : '–'}</td><td className="fl-num">{wonA}</td></tr>
            <tr><td>{db.code}</td><td className="fl-num">{mb != null ? fmtLap(mb) : '–'}</td><td className="fl-num">{bb != null ? fmtLap(bb) : '–'}</td><td className="fl-num">{wonB}</td></tr>
          </tbody></table>
          <small className="pit-n">{count(n, 'lap')} both clean</small>
        </div> })}</div>}
      <PairLaps da={da} db={db} common={common} tint={tint}/>
      <div className="overflow-x-auto"><svg viewBox={`0 0 ${W3} ${H3}`} className={`pace-lines ${paceLines}`} role="img" aria-label="Gap between the two drivers">
        <line x1={40} x2={W3 - 10} y1={mid} y2={mid} className="grid"/>
        <g className="tint" style={tint(da)}><rect x={0} y={9} width="3" height="12" rx="1.5" fill="var(--series)"/><text x={8} y={18} className="axis">{da.code} ahead</text></g>
        <g className="tint" style={tint(db)}><rect x={0} y={H3 - 17} width="3" height="12" rx="1.5" fill="var(--series)"/><text x={8} y={H3 - 8} className="axis">{db.code} ahead</text></g>
        {delta.map((v, i) => v == null ? null : <rect key={i} x={x(i) - 2} width="4" y={Math.min(mid, yv(v * 4))} height={Math.abs(yv(v * 4) - mid)} rx="1"
          className="tint fill-(color:--series)" style={tint(v > 0 ? da : db)} {...tip({ who: `Lap ${common[i]}`, duel: { a: da.code, b: db.code, to: v, tones: [tint(da), tint(db)] }, say: `${v > 0 ? da.code : db.code} quicker by ${Math.abs(v).toFixed(3)} s` })}/>)}
        {summary.map(({ ph, avg }) => <line key={'avg' + ph.from} x1={x(ph.i0) - 3} x2={x(ph.i1) + 3} y1={yv(avg! * 4)} y2={yv(avg! * 4)} className="stroke-ink stroke-[number:1.6] [stroke-dasharray:4_3]" {...tip({ who: `Laps ${ph.from} to ${ph.to}`, duel: { a: da.code, b: db.code, to: avg!, tones: [tint(da), tint(db)] }, say: `${avg! > 0 ? da.code : db.code} quicker by ${Math.abs(avg!).toFixed(3)} s a lap on average` })}/>)}
        <path d={gap.reduce((p, v, i) => v == null ? p : p + (p ? ' L' : 'M') + x(i).toFixed(1) + ',' + yv(v).toFixed(1), '')} fill="none" stroke="var(--text)" strokeWidth="2"/>
      </svg></div>
      <p className="pace-legend"><span>Line: the gap on the road</span><span>Bars: each lap's difference, in the quicker driver's colour</span><span>Dashes: the stint average</span><span>Above the middle: {da.code} ahead or quicker</span></p>
      <Method m={storyStints}/>
      <div className="mt-3.5 gap-3.5 grid grid-cols-[1fr_1fr] [&&]:upto-760:grid-cols-[1fr]">{[da, db].map(d => <div key={d.id} className="tint" style={tint(d)}>
        <span className="pace-team"><i/>{d.code}</span>
        {[...new Set(d.laps.map(l => l.stint))].filter(s => s != null).map(s => {
          const st = d.laps.filter(l => l.stint === s), clean = st.filter(l => l.clean && l.time != null).map(l => l.time!)
          return <p className="mt-2 gap-2 text-[12.5px] text-muted flex items-center" key={s}><Tyre compound={st[0].compound} used={st[0].fresh === false}/>
            laps {st[0].lap}–{st.at(-1)!.lap} · {clean.length ? `avg ${fmtLap(clean.reduce((x, y) => x + y, 0) / clean.length)} · best ${fmtLap(Math.min(...clean))}` : 'no clean laps'}</p>
        })}
      </div>)}</div>
    </>}
  </Card>
}

/** Strategies: every driver's stints across the race, in finishing order. */
export function Strategies({ year, round, races }: { year: number; round?: number; races: RaceSummary[] }) {
  const [session, setSession] = useState<'Race' | 'Sprint'>('Race')
  const race = races.find(r => r.event.round === round), shown = shownSession(race, session)
  return <Hold id={!round ? 'season' : `${year}-${round}-${shown}`}>{!round
    ? <><SeasonStrategies year={year} races={races}/><PickRace year={year} view="strategies" races={races}/></>
    : <StrategiesFor year={year} round={round} session={shown} switcher={<SessionSwitch race={race} session={shown} set={setSession}/>}/>}</Hold>
}

function StrategiesFor({ year, round, session, switcher }: { year: number; round: number; session: 'Race' | 'Sprint'; switcher: ReactNode }) {
  const id = session === 'Race' ? 'race' : 'sprint'
  const { state, drivers } = useRaceLaps(year, round, id)
  const ev = useApi(signal => api.raceEvents(eventKey(year, round), id, signal), [year, round, id])
  const pits = useApi(signal => api.pitStops(eventKey(year, round), id, signal), [year, round, id])
  const events = ev.status === 'ok' ? ev.data : null
  const laps = Math.max(1, events?.laps ?? 0, ...drivers.map(d => d.laps.at(-1)?.lap ?? 0))
  return <Gate state={state} year={year} of="strategies-race">
    <div className="story-bar">{switcher}</div>
    <Card className="champ-full" eyebrow="Strategies" title="Every stint" table={events ? stintsTable(events) : undefined} actions={<StintLegend ev={events}/>}>
      <StintChart drivers={drivers} ev={events} year={year}/>
    </Card>
    {pits.status === 'ok' ? <StopLanes d={pits.data} neutral={events?.neutral ?? []} laps={laps} year={year}/>
      : <Card className="champ-full" eyebrow="Pit stops" title="When they stopped">{pits.status === 'loading' ? <Loading shape="lanes" rows={8}/> : <Empty>No pit stops in this session.</Empty>}</Card>}
    {id === 'race' && <SafetyCarLuck year={year} round={round}/>}
    {events && <Plans d={events} year={year}/>}
    <RacePitStops year={year} round={round} session={id}/>
    <div className="my-(--section-gap) gap-(--section-gap) grid items-start grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] [&&]:upto-1100:grid-cols-[1fr]">
      {pits.status === 'ok' ? <CrewLoss crews={pits.data.crews} year={year}/> : <span/>}
      <RaceUndercuts year={year} round={round} session={id}/>
    </div>
  </Gate>
}
