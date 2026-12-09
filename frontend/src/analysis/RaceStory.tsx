import { useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { Method } from '../ui/Method'
import { RaceSummaryCard, SeasonEventsCards } from './RaceEvents'
import { Link } from 'react-router'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, Loading } from '../ui/States'
import { Segments } from '../championship/Segments'
import { ChampionshipPicker } from '../championship/ChampionshipPicker'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { eventKey, shortName } from '../seasons/shared'
import type { EventLaps } from '../api/types/event-laps'
import type { RaceSummary } from '../api/types/season-races'
import { RacePitStops, SeasonPitStops } from './PitStops'
import { Tyre, count } from './Tyre'
import { RaceUndercuts, SeasonUndercuts } from './Undercuts'
import { RaceTraffic, SeasonTraffic } from './Traffic'
import { RaceConsistency, SeasonConsistency } from './Consistency'

/** One lap of one driver. */
type Lap = { lap: number; time: number | null; end: number | null; position: number | null; stint: number | null; compound: string | null
  age: number | null; pitIn: boolean; pitOut: boolean; clean: boolean; track: string | null; fresh: boolean | null }
/** One driver's race: laps by lap number, final place, team and shade among teammates. */
type Driver = { id: string; code: string; team: string; step: number; laps: Lap[]; byLap: Map<number, Lap>; finish: number }

const COMPOUNDS: Record<string, string> = { SOFT: 'Soft', MEDIUM: 'Medium', HARD: 'Hard', INTERMEDIATE: 'Intermediate', WET: 'Wet' }
const compoundClass = (c: string | null) => 'c-' + (c ?? 'unknown').toLowerCase()
const fmtLap = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(3).padStart(6, '0')}`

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
  return <Card className="champ-full" eyebrow="Pick a race" title={`${year} races`}>
    {!ran.length ? <Empty>Lap data starts in 2018: there are no laps for {year}.</Empty>
      : <div className="race-pick">{ran.map(r => <Link key={r.event.round} to={`/analysis/${year}/${view}?race=${r.event.round}`}>
        <small>R{r.event.round}</small>{shortName(r.event.name)}</Link>)}</div>}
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

function Gate({ state, year, children }: { state: ReturnType<typeof useRaceLaps>['state']; year: number; children: ReactNode }) {
  if (state.status === 'loading') return <Loading label="Loading the laps…"/>
  if (state.status === 'error') return <Card className="champ-full" title="No laps"><Empty>{state.error.status === 404
    ? (year < 2018 ? 'Lap data starts in 2018.' : 'No laps published for this session yet.') : 'The laps could not be loaded.'}</Empty></Card>
  return <>{children}</>
}

/** Race story: positions, the race trace, lap-time spread, smoothed pace and a two-driver stint comparison. */
export function RaceStory({ year, round, races }: { year: number; round?: number; races: RaceSummary[] }) {
  const [session, setSession] = useState<'Race' | 'Sprint'>('Race')
  const race = races.find(r => r.event.round === round)
  if (!round) return <><SeasonTraffic year={year}/><SeasonConsistency year={year}/><SeasonEventsCards year={year} races={races}/><PickRace year={year} view="race-story" races={races}/></>
  const shown = shownSession(race, session)
  return <RaceStoryFor key={`${year}-${round}-${shown}`} year={year} round={round} session={shown} switcher={<SessionSwitch race={race} session={shown} set={setSession}/>}/>
}

function RaceStoryFor({ year, round, session, switcher }: { year: number; round: number; session: 'Race' | 'Sprint'; switcher: ReactNode }) {
  const { state, drivers } = useRaceLaps(year, round, session === 'Race' ? 'race' : 'sprint')
  const [focus, setFocus] = useState<string | null>(null)
  const [scope, setScope] = useState<'Top 10' | 'All'>('Top 10')
  const shown = scope === 'Top 10' ? drivers.slice(0, 10) : drivers
  return <Gate state={state} year={year}>
    <div className="story-bar">{switcher}<Segments label="Drivers" options={['Top 10', 'All'] as const} value={scope} change={setScope}/>
      <p className="story-chips">{drivers.map(d => <button key={d.id} type="button" className={'tint' + (focus === d.id ? ' on' : '')}
        style={colour(d.team, year, d.step)} onClick={() => setFocus(focus === d.id ? null : d.id)} title="Highlight this driver"><i/>{d.code}</button>)}</p>
    </div>
    <div className="pace-pair">
      <Card eyebrow="Positions" title="Lap by lap"><PositionChart drivers={shown} year={year} focus={focus}/></Card>
      <Card eyebrow="Race trace" title="Gap to the leader"><RaceTrace drivers={shown} year={year} focus={focus}/></Card>
    </div>
    <Card className="champ-full" eyebrow="Lap times" title="Every clean lap, driver by driver"><Spread drivers={drivers} year={year} focus={focus}/></Card>
    <Card className="champ-full" eyebrow="Pace" title="Smoothed lap times"><Smoothed drivers={shown.slice(0, 6)} year={year} focus={focus}/></Card>
    <StintCompare drivers={drivers} year={year}/>
    <RaceTraffic year={year} round={round} session={session === 'Race' ? 'race' : 'sprint'}/>
    <RaceConsistency year={year} round={round} session={session === 'Race' ? 'race' : 'sprint'}/>
    <RaceSummaryCard year={year} round={round} session={session === 'Race' ? 'race' : 'sprint'}/>
  </Gate>
}

// ---- charts ---------------------------------------------------------------------------

const Wd = 640, Hd = 320, L = 40, R = 52, T = 14, B = 26

function Axes({ laps, y, ticks, label }: { laps: number; y: (v: number) => number; ticks: number[]; label: (v: number) => string }) {
  const x = (l: number) => L + (l - 1) / Math.max(1, laps - 1) * (Wd - L - R)
  const step = Math.ceil(laps / 10 / 5) * 5 || 5
  return <>
    {ticks.map(t => <g key={t}><line x1={L} x2={Wd - R} y1={y(t)} y2={y(t)} className="grid"/><text x={L - 6} y={y(t) + 3} textAnchor="end" className="axis">{label(t)}</text></g>)}
    {Array.from({ length: Math.floor(laps / step) + 1 }, (_, i) => Math.max(1, i * step)).map(l =>
      <text key={l} x={x(l)} y={Hd - 6} textAnchor="middle" className="axis">{l}</text>)}
  </>
}

function lines(drivers: Driver[], laps: number, y: (l: Lap, d: Driver) => number | null, focus: string | null, year: number, label = true) {
  const x = (l: number) => L + (l - 1) / Math.max(1, laps - 1) * (Wd - L - R)
  return drivers.map(d => {
    let path = '', prev = false
    for (const l of d.laps) {
      const v = y(l, d)
      if (v == null || !Number.isFinite(v)) { prev = false; continue }
      path += (prev ? ' L' : ' M') + x(l.lap).toFixed(1) + ',' + v.toFixed(1)
      prev = true
    }
    const last = [...d.laps].reverse().find(l => y(l, d) != null)
    const dim = focus && focus !== d.id
    return <g key={d.id} className="tint" style={colour(d.team, year, d.step)} opacity={dim ? .15 : 1}>
      <path d={path} fill="none" stroke="var(--series)" strokeWidth={focus === d.id ? 3 : 1.8} strokeLinejoin="round"/>
      {d.laps.filter(l => l.pitIn && y(l, d) != null).map(l => <circle key={l.lap} cx={x(l.lap)} cy={y(l, d)!} r="3" fill="var(--series)"><title>{d.code} pits, lap {l.lap}</title></circle>)}
      {label && last && <text x={x(last.lap) + 6} y={y(last, d)! + 3} className="end-label">{d.code}</text>}
      <title>{d.code}</title>
    </g>
  })
}

function PositionChart({ drivers, year, focus }: { drivers: Driver[]; year: number; focus: string | null }) {
  const laps = Math.max(...drivers.map(d => d.laps.at(-1)?.lap ?? 0), 1)
  const n = Math.max(...drivers.flatMap(d => d.laps.map(l => l.position ?? 0)), 10)
  const y = (p: number) => T + (p - 1) / Math.max(1, n - 1) * (Hd - T - B)
  return <svg viewBox={`0 0 ${Wd} ${Hd}`} className="pace-lines" role="img" aria-label="Positions lap by lap">
    <Axes laps={laps} y={y} ticks={[1, 5, 10, 15, 20].filter(t => t <= n)} label={v => 'P' + v}/>
    {lines(drivers, laps, l => l.position != null ? y(l.position) : null, focus, year)}
  </svg>
}

function RaceTrace({ drivers, year, focus }: { drivers: Driver[]; year: number; focus: string | null }) {
  const laps = Math.max(...drivers.map(d => d.laps.at(-1)?.lap ?? 0), 1)
  // the leader's time at the end of each lap: the first car to complete it
  const lead = new Map<number, number>()
  for (const d of drivers) for (const l of d.laps) if (l.end != null && (lead.get(l.lap) ?? Infinity) > l.end) lead.set(l.lap, l.end)
  const gap = (l: Lap) => l.end != null && lead.has(l.lap) ? l.end - lead.get(l.lap)! : null
  const all = drivers.flatMap(d => d.laps.map(gap)).filter((v): v is number => v != null)
  const max = Math.min(Math.max(...all, 10), 90)
  const y = (v: number) => T + Math.min(v, max) / max * (Hd - T - B)
  const ticks = [0, max / 3, 2 * max / 3, max].map(v => Math.round(v))
  return <><svg viewBox={`0 0 ${Wd} ${Hd}`} className="pace-lines" role="img" aria-label="Gap to the leader lap by lap">
    <Axes laps={laps} y={y} ticks={ticks} label={v => '+' + v + 's'}/>
    {lines(drivers, laps, l => { const g = gap(l); return g == null ? null : y(g) }, focus, year)}
  </svg>{all.some(v => v > max) && <Method>Gaps beyond {max} s are drawn at the bottom edge.</Method>}</>
}

function Smoothed({ drivers, year, focus }: { drivers: Driver[]; year: number; focus: string | null }) {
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
  const lo = Math.min(...vals), hi = Math.max(...vals)
  const y = (v: number) => T + (v - lo) / Math.max(.5, hi - lo) * (Hd - T - B)
  const ticks = [lo, (lo + hi) / 2, hi]
  return <><svg viewBox={`0 0 ${Wd} ${Hd}`} className="pace-lines" role="img" aria-label="Smoothed lap times">
    <Axes laps={laps} y={y} ticks={ticks} label={fmtLap}/>
    {lines(drivers, laps, (l, d) => { const v = smooth.get(d.id)?.get(l.lap); return v == null ? null : y(v) }, focus, year)}
  </svg><Method>The six highest finishers shown (all drivers with All); a rolling median of five clean laps. Higher is quicker.</Method></>
}

/** Every clean lap as a dot coloured by compound, with each driver's median and middle half. */
function Spread({ drivers, year, focus }: { drivers: Driver[]; year: number; focus: string | null }) {
  const rows = drivers.map(d => {
    const t = d.laps.filter(l => l.clean && l.time != null)
    const s = t.map(l => l.time!).sort((a, b) => a - b)
    const q = (p: number) => s[Math.min(s.length - 1, Math.floor(p * (s.length - 1)))]
    return { d, laps: t, median: s.length ? q(.5) : null, q1: s.length ? q(.25) : null, q3: s.length ? q(.75) : null, mean: s.length ? s.reduce((a, b) => a + b, 0) / s.length : null }
  }).filter(r => r.median != null).sort((a, b) => a.median! - b.median!)
  if (!rows.length) return <Empty>No clean laps in this session.</Empty>
  const all = rows.flatMap(r => r.laps.map(l => l.time!)).sort((a, b) => a - b)
  const lo = all[0], hi = all[Math.floor(all.length * .98)]
  const W2 = Math.max(720, rows.length * 46), H2 = 300, top = 12, bottom = 44, left = 56
  const x = (i: number) => left + (i + .5) * (W2 - left - 10) / rows.length
  const y = (v: number) => top + (Math.min(v, hi) - lo) / Math.max(.3, hi - lo) * (H2 - top - bottom)
  const compounds = [...new Set(rows.flatMap(r => r.laps.map(l => l.compound ?? 'UNKNOWN')))]
  return <>
    <div className="matrix-scroll"><svg viewBox={`0 0 ${W2} ${H2}`} className="spread" style={{ minWidth: Math.min(W2, 1400) }} role="img" aria-label="Clean lap times per driver">
      {[lo, (lo + hi) / 2, hi].map(t => <g key={t}><line x1={left} x2={W2 - 10} y1={y(t)} y2={y(t)} className="grid"/><text x={left - 6} y={y(t) + 3} textAnchor="end" className="axis">{fmtLap(t)}</text></g>)}
      {rows.map((r, i) => <g key={r.d.id} className="tint" style={colour(r.d.team, year, r.d.step)} opacity={focus && focus !== r.d.id ? .25 : 1}>
        <rect x={x(i) - 9} y={y(r.q1!)} width="18" height={Math.max(2, y(r.q3!) - y(r.q1!))} rx="4" className="box"/>
        <line x1={x(i) - 12} x2={x(i) + 12} y1={y(r.median!)} y2={y(r.median!)} stroke="var(--series)" strokeWidth="3" strokeLinecap="round"/>
        {r.laps.map((l, j) => <circle key={l.lap} cx={x(i) + ((j * 7) % 15) - 7} cy={y(l.time!)} r="2.6" className={'dot ' + compoundClass(l.compound)}>
          <title>{r.d.code} lap {l.lap}: {fmtLap(l.time!)} · {COMPOUNDS[l.compound ?? ''] ?? l.compound ?? 'tyre unknown'}{l.age != null ? `, ${l.age} laps old` : ''}</title></circle>)}
        <text x={x(i)} y={H2 - 26} textAnchor="middle" className="bump-label">{r.d.code}</text>
        <text x={x(i)} y={H2 - 12} textAnchor="middle" className="axis">{r.median! - rows[0].median! > 0 ? '+' + (r.median! - rows[0].median!).toFixed(2) : fmtLap(r.median!)}</text>
        <title>{r.d.code}: median {fmtLap(r.median!)}, mean {fmtLap(r.mean!)}, {count(r.laps.length, 'clean lap')}</title>
      </g>)}
    </svg></div>
    <p className="pace-legend">{compounds.map(c => <span key={c}><i className={'dot-key ' + compoundClass(c)}/>{COMPOUNDS[c] ?? 'Unknown'}</span>)}
      <span>Bar: median · box: middle half of the clean laps · order: quickest median first · laps slower than the 98th percentile drawn at the edge</span></p>
  </>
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
  const W3 = 640, H3 = 240, mid = H3 / 2, x = (i: number) => 40 + i * (W3 - 50) / Math.max(1, common.length - 1)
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
  const pick = (value: string, set: (v: string) => void, label: string) => <span className="year-range">
    <ChampionshipPicker docked={false} label={label} caption={drivers.find(d => d.id === value)?.code ?? '–'} value={value} options={options} onChange={set}/></span>
  return <Card className="champ-full" eyebrow="Two drivers" title="Stint by stint" actions={<span className="story-pair">{pick(a, setA, 'First driver')}<small>vs</small>{pick(b, setB, 'Second driver')}</span>}>
    {!da || !db || !common.length ? <Empty>Pick two drivers who ran laps together.</Empty> : <>
      <div className="sc-head">{[da, db].map(d => { const c = cleanAvg(d)
        return <p key={d.id} className="tint" style={tint(d)}><span className="pace-team"><i/>{d.code}</span>
          <b className="fl-num">{c ? fmtLap(c.avg) : '–'}</b><small>{c ? `average of ${count(c.n, 'clean lap')}` : 'no clean laps'}</small></p> })}</div>
      {summary.length > 0 && <div className="sc-cards">{summary.map(({ ph, avg, wonA, wonB, ma, mb, ba, bb, n }) => { const q = avg! > 0 ? da : db
        return <div key={ph.from} className="sc-card">
          <p className="sc-when"><Tyre compound={ph.ca} used={ph.fa === false}/>{ph.ca !== ph.cb && <Tyre compound={ph.cb} used={ph.fb === false}/>}<span>laps {ph.from}–{ph.to}</span></p>
          <p className="sc-who tint" style={tint(q)}><i/><b>{q.code}</b> <span className="fl-num">{Math.abs(avg!).toFixed(3)} s</span><small>a lap quicker</small></p>
          <table className="sc-table"><thead><tr><th/><th>Average</th><th>Best</th><th>Laps won</th></tr></thead><tbody>
            <tr><td>{da.code}</td><td className="fl-num">{ma != null ? fmtLap(ma) : '–'}</td><td className="fl-num">{ba != null ? fmtLap(ba) : '–'}</td><td className="fl-num">{wonA}</td></tr>
            <tr><td>{db.code}</td><td className="fl-num">{mb != null ? fmtLap(mb) : '–'}</td><td className="fl-num">{bb != null ? fmtLap(bb) : '–'}</td><td className="fl-num">{wonB}</td></tr>
          </tbody></table>
          <small className="pit-n">{count(n, 'lap')} both clean</small>
        </div> })}</div>}
      <svg viewBox={`0 0 ${W3} ${H3}`} className="pace-lines" role="img" aria-label="Gap between the two drivers">
        <line x1={40} x2={W3 - 10} y1={mid} y2={mid} className="grid"/>
        <g className="tint" style={tint(da)}><rect x={0} y={9} width="3" height="12" rx="1.5" fill="var(--series)"/><text x={8} y={18} className="axis">{da.code} ahead</text></g>
        <g className="tint" style={tint(db)}><rect x={0} y={H3 - 17} width="3" height="12" rx="1.5" fill="var(--series)"/><text x={8} y={H3 - 8} className="axis">{db.code} ahead</text></g>
        {delta.map((v, i) => v == null ? null : <rect key={i} x={x(i) - 2} width="4" y={Math.min(mid, yv(v * 4))} height={Math.abs(yv(v * 4) - mid)} rx="1"
          className="tint delta" style={tint(v > 0 ? da : db)}><title>Lap {common[i]}: {v > 0 ? da.code : db.code} quicker by {Math.abs(v).toFixed(3)} s</title></rect>)}
        {summary.map(({ ph, avg }) => <line key={'avg' + ph.from} x1={x(ph.i0) - 3} x2={x(ph.i1) + 3} y1={yv(avg! * 4)} y2={yv(avg! * 4)} className="sc-avg">
          <title>Laps {ph.from}–{ph.to}: {avg! > 0 ? da.code : db.code} quicker by {Math.abs(avg!).toFixed(3)} s a lap on average</title></line>)}
        <path d={gap.reduce((p, v, i) => v == null ? p : p + (p ? ' L' : 'M') + x(i).toFixed(1) + ',' + yv(v).toFixed(1), '')} fill="none" stroke="var(--text)" strokeWidth="2"/>
      </svg>
      <p className="pace-legend"><span>Line: the gap on the road</span><span>Bars: each lap's difference, in the quicker driver's colour</span><span>Dashes: the stint average</span><span>Above the middle: {da.code} ahead or quicker</span></p>
      <Method>Stints compared: the stretches where each driver stayed on one set of tyres, from the laps both drivers ran clean (the same clean laps as the lap charts);
        stretches with under three such laps are left out. Line: the gap on the road at the end of each lap.
        Bars: each clean lap's difference, drawn four times larger than the gap line's scale.</Method>
      <div className="stint-cards">{[da, db].map(d => <div key={d.id} className="tint" style={tint(d)}>
        <span className="pace-team"><i/>{d.code}</span>
        {[...new Set(d.laps.map(l => l.stint))].filter(s => s != null).map(s => {
          const st = d.laps.filter(l => l.stint === s), clean = st.filter(l => l.clean && l.time != null).map(l => l.time!)
          return <p key={s}><Tyre compound={st[0].compound} used={st[0].fresh === false}/>
            laps {st[0].lap}–{st.at(-1)!.lap} · {clean.length ? `avg ${fmtLap(clean.reduce((x, y) => x + y, 0) / clean.length)} · best ${fmtLap(Math.min(...clean))}` : 'no clean laps'}</p>
        })}
      </div>)}</div>
    </>}
  </Card>
}

/** Strategies: every driver's stints across the race, in finishing order. */
export function Strategies({ year, round, races }: { year: number; round?: number; races: RaceSummary[] }) {
  const [session, setSession] = useState<'Race' | 'Sprint'>('Race')
  if (!round) return <><SeasonPitStops year={year}/><SeasonUndercuts year={year}/><PickRace year={year} view="strategies" races={races}/></>
  const race = races.find(r => r.event.round === round), shown = shownSession(race, session)
  return <StrategiesFor key={`${year}-${round}-${shown}`} year={year} round={round} session={shown} switcher={<SessionSwitch race={race} session={shown} set={setSession}/>}/>
}

function StrategiesFor({ year, round, session, switcher }: { year: number; round: number; session: 'Race' | 'Sprint'; switcher: ReactNode }) {
  const { state, drivers } = useRaceLaps(year, round, session === 'Race' ? 'race' : 'sprint')
  const laps = Math.max(1, ...drivers.map(d => d.laps.at(-1)?.lap ?? 0))
  return <Gate state={state} year={year}>
    <div className="story-bar">{switcher}</div>
    <Card className="champ-full" eyebrow="Strategies" title="Every stint">
      <ol className="stints">{drivers.map((d, i) => {
        const stints = [...new Set(d.laps.map(l => l.stint))].filter((s): s is number => s != null).map(s => d.laps.filter(l => l.stint === s))
        return <li key={d.id} className="tint" style={{ ...colour(d.team, year, d.step), '--i': Math.min(i, 20) } as CSSProperties}>
          <span className="pace-team"><i/>{d.code}<small>{teamDisplayName(d.team, year)}</small></span>
          <span className="stint-row">{stints.map(st => <span key={st[0].lap} className={'stint ' + compoundClass(st[0].compound) + (st[0].fresh === false ? ' used' : '')}
            style={{ left: `${(st[0].lap - 1) / laps * 100}%`, width: `${(st.at(-1)!.lap - st[0].lap + 1) / laps * 100}%` }}
            title={`${d.code}: ${COMPOUNDS[st[0].compound ?? ''] ?? 'unknown tyre'}${st[0].fresh === false ? ' (used set)' : st[0].fresh ? ' (new set)' : ''}, laps ${st[0].lap}–${st.at(-1)!.lap} (${count(st.length, 'lap')})`}>
            {st.length >= 6 ? <em className="stint-n">{st.length}</em> : ''}</span>)}</span>
          <b>{stints.length - 1} {stints.length - 1 === 1 ? 'stop' : 'stops'}</b>
        </li>
      })}</ol>
      <p className="pace-legend">{Object.entries(COMPOUNDS).map(([k, v]) => <span key={k}><i className={'dot-key ' + compoundClass(k)}/>{v}</span>)}
        <span><i className="stint-key used"/>Hatched: a used set</span><span>Bar length: laps on that set · finishing order</span></p>
    </Card>
    <RacePitStops year={year} round={round} session={session === 'Race' ? 'race' : 'sprint'}/>
    <RaceUndercuts year={year} round={round} session={session === 'Race' ? 'race' : 'sprint'}/>
  </Gate>
}
