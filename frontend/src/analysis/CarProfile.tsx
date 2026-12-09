import { useState, type CSSProperties, type ReactNode } from 'react'
import { Method } from '../ui/Method'
import { api, getJson } from '../api/client'
import type { CircuitMap } from '../api/types/circuit-map'
import { H, W, projector } from '../components/TrackCard'
import { ChampionshipPicker } from '../championship/ChampionshipPicker'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, Loading } from '../ui/States'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { eventKey, shortName } from '../seasons/shared'
import { PickRace } from './RaceStory'
import { count } from './Tyre'
import { LapCompare } from './LapCompare'
import { EnvelopeCard } from './Envelope'
import { CarSummary } from './CarSummary'
import { EnergyCard } from './Energy'
import { QualiRunsCard } from './QualiRuns'
import type { RaceSummary } from '../api/types/season-races'
import type { CornerDriver, CornerSection, EventCorners } from '../api/types/event-corners'
import type { SeasonCornerEntry } from '../api/types/season-corners'

const KINDS = ['straight', 'slow', 'medium', 'fast'] as const
const KIND_NAMES: Record<string, string> = { straight: 'Straights', slow: 'Slow corners', medium: 'Medium corners', fast: 'Fast corners', flat: 'Flat out' }
const KIND_SHORT: Record<string, string> = { straight: 'Straight', slow: 'Slow', medium: 'Medium', fast: 'Fast', flat: 'Flat' }

const gap = (v: number) => v < 0.0005 ? '–' : '+' + v.toFixed(3)

const RULE = "Each driver's fastest clean lap of the session (no other car within 2 s ahead at the line or either sector line, " +
  "green flag, dry tyres), put on distance from the car's telemetry. A straight: at least 200 m at full throttle on the session's " +
  "reference lap (the median of the five quickest drivers); a corner section: everything between two straights, braking, " +
  'turning and the run back to full throttle, by its lowest speed: slow under 120 km/h, medium 120–200, fast 200 and over. ' +
  "A straight's time includes the speed carried in from the corner before it. The sections add up to the lap time. Qualifying " +
  'in the dry only: a session where anyone ran intermediates or wets is left out.'

/** Car profile: straights against corners for a session, every section and every numbered turn; the season by team. */
export function CarProfile({ year, round, races }: { year: number; round?: number; races: RaceSummary[] }) {
  if (round == null) return <><SeasonProfile year={year} races={races}/><EnvelopeCard year={year}/><PickRace year={year} view="car-profile" races={races}/></>
  return <RaceProfile year={year} round={round} race={races.find(r => r.event.round === round)}/>
}

function RaceProfile({ year, round, race }: { year: number; round: number; race?: RaceSummary }) {
  const [chosen, setSession] = useState<'Qualifying' | 'Sprint qualifying'>('Qualifying')
  // a sprint qualifying choice falls back to qualifying on a weekend without a sprint (its switch is hidden there)
  const session = race?.event.has_sprint ? chosen : 'Qualifying'
  const id = session === 'Qualifying' ? 'qualifying' : 'sprint_qualifying'
  const state = useApi(signal => api.corners(eventKey(year, round), id, signal), [year, round, id])
  const switcher = race?.event.has_sprint
    ? <div className="story-bar"><Segments label="Session" options={['Qualifying', 'Sprint qualifying'] as const} value={session} change={setSession}/></div> : null
  if (state.status === 'loading') return <>{switcher}<Loading/></>
  if (state.status === 'error' || !state.data.measured) {
    const why = year < 2018 ? 'Car telemetry starts in 2018.'
      : state.status === 'ok' ? `Not measured: ${state.data.reason}.` : 'Not measured for this session.'
    return <>{switcher}<Card className="champ-full" eyebrow="Car profile" title="Straights and corners"><Empty>{why}</Empty></Card></>
  }
  return <>{switcher}<Measured key={`${state.data.event.event_key}-${id}`} d={state.data} year={year} session={id}/></>
}

function Measured({ d, year, session }: { d: EventCorners; year: number; session: 'qualifying' | 'sprint_qualifying' }) {
  const map = useMap(d)
  return <>
    <CarSummary d={d} year={year} session={session}/>
    <KindsCard d={d} year={year}/>
    <SectionsCard d={d} year={year}/>
    <TurnsCard d={d} year={year} map={map}/>
    <EnvelopeCard year={year} round={d.event.round} session={session}/>
    <LapCompare d={d} year={year} session={session} map={map.status === 'ok' ? map.data : null}/>
    <QualiRunsCard d={d} year={year} session={session} map={map.status === 'ok' ? map.data : null}/>
    <EnergyCard d={d} year={year} session={session}/>
  </>
}

function Driver({ d, year }: { d: CornerDriver; year: number }) {
  return <span className="pace-team tint" style={colour(d.driver.team.name, year)}><i/>{d.driver.code}<small>{teamDisplayName(d.driver.team.name, year)}</small></span>
}

/** Per driver: the gap to the quickest summed time on straights and in each corner type. */
function KindsCard({ d, year }: { d: EventCorners; year: number }) {
  const [by, setBy] = useState<string>('lap')
  const kinds = KINDS.filter(k => d.sections.some(s => s.kind === k))
  const worst = Object.fromEntries(kinds.map(k => [k, Math.max(...d.drivers.map(x => x.by_kind[k] ?? 0), 0.001)]))
  const value = (x: CornerDriver) => by === 'lap' ? x.gap_s : x.by_kind[by] ?? Infinity
  const rows = [...d.drivers].sort((a, b) => value(a) - value(b))
  const [view, setView] = useState<'Chart' | 'Table'>('Chart')
  if (view === 'Chart') return <Card className="champ-full" eyebrow="Car profile" title="Where each lap gained and lost time"
    actions={<Segments label="View" options={['Chart', 'Table'] as const} value={view} change={setView}/>}>
    <KindChart d={d} year={year} kinds={kinds} by={by} setBy={setBy}/>
    {d.left_out.length > 0 && <p className="pit-note cp-left-out">Not measured: {d.left_out.join('; ')}.</p>}
    <Method>Seconds behind the quickest driver over all the session's straights, or over each type of corner. {RULE}</Method>
  </Card>
  return <Card className="champ-full" eyebrow="Car profile" title="Where each lap gained and lost time"
    actions={<Segments label="View" options={['Chart', 'Table'] as const} value={view} change={setView}/>}>
    <p className="pace-legend cp-sign">Every figure is time lost to the quickest driver there: +0.120 means 0.120 s slower. The quickest shows “Quickest”.
      Click a column to rank by it.</p>
    <div className="tg-table-wrap"><table className="tg-table cp-table">
      <thead><tr><th>Driver</th><SortHead id="lap" by={by} set={setBy}>Lap</SortHead>
        {kinds.map(k => <SortHead key={k} id={k} by={by} set={setBy}><i className={'cp-key cp-k-' + k}/>{KIND_NAMES[k]}
          <small className="pit-n"> · {count(d.sections.filter(s => s.kind === k).length, 'section')}</small></SortHead>)}</tr></thead>
      <tbody>{rows.map((x, i) => <tr key={x.driver.number} style={{ '--i': Math.min(i, 24) } as CSSProperties}>
        <td><Driver d={x} year={year}/></td>
        <td className={'fl-num' + (x.gap_s < 0.0005 ? ' fl-best' : '') + (by === 'lap' ? ' cp-sorted' : '')}>{x.gap_s < 0.0005 ? x.lap_time_s.toFixed(3) : gap(x.gap_s)}</td>
        {kinds.map(k => {
          const v = x.by_kind[k] ?? 0
          return <td key={k} className={'fl-num' + (k === by ? ' cp-sorted' : '')}><span className="cp-cell">
            <i className="cp-bar" style={{ width: `${v / worst[k] * 100}%` }}/><span className={v < 0.0005 ? 'fl-best' : ''}>{v < 0.0005 ? 'Quickest' : gap(v)}</span>
          </span></td>
        })}
      </tr>)}</tbody>
    </table></div>
    {d.left_out.length > 0 && <p className="pit-note cp-left-out">Not measured: {d.left_out.join('; ')}.</p>}
    <Method>Seconds behind the quickest driver over all the session's straights, and over each type of corner. {RULE}</Method>
  </Card>
}

/** One part of the lap at a time: every driver's time lost there as a sorted bar, the value at its end. */
function KindChart({ d, year, kinds, by, setBy }: { d: EventCorners; year: number; kinds: readonly string[]; by: string; setBy: (k: string) => void }) {
  const parts = ['lap', ...kinds]
  const label = (k: string) => k === 'lap' ? 'Whole lap' : KIND_NAMES[k]
  const val = (x: CornerDriver) => by === 'lap' ? x.gap_s : x.by_kind[by] ?? null
  const rows = d.drivers.map(x => ({ x, v: val(x) })).filter((r): r is { x: CornerDriver; v: number } => r.v != null).sort((a, b) => a.v - b.v)
  const worst = Math.max(...rows.map(r => r.v), 0.001)
  const metres = by === 'lap' ? d.length_m : d.sections.filter(s => s.kind === by).reduce((a, s) => a + s.end_m - s.start_m, 0)
  const share = by !== 'lap' && d.length_m ? Math.round(metres! / d.length_m * 100) : null
  return <>
    <div className="story-bar"><Segments label="Part of the lap" options={parts.map(label) as readonly string[]} value={label(by)} change={v => setBy(parts.find(k => label(k) === v) ?? 'lap')}/></div>
    <p className="kc-sub">{label(by)}{metres ? ` · ${Math.round(metres).toLocaleString('en-GB')} m` : ''}{share != null ? ` (${share} % of the lap)` : ''}
      {by !== 'lap' && ` · ${count(d.sections.filter(s => s.kind === by).length, 'section')}`}</p>
    <ol className="kc-bars">{rows.map(({ x, v }, i) => <li key={x.driver.number} className="tint" style={{ ...colour(x.driver.team.name, year), '--i': Math.min(i, 24) } as CSSProperties}>
      <span className="kc-code">{x.driver.code}</span>
      <span className="kc-track"><i style={{ width: `${Math.max(v / worst * 80, .5)}%` }}/><b>{v < 0.0005 ? (by === 'lap' ? x.lap_time_s.toFixed(3) + ' · Quickest' : 'Quickest') : '+' + v.toFixed(3) + ' s'}</b></span>
    </li>)}</ol>
  </>
}

/** A column header that ranks the table by its column when clicked; the chosen one in bold. */
export function SortHead({ id, by, set, children, className }: { id: string; by: string; set: (id: string) => void; children: ReactNode; className?: string }) {
  return <th aria-sort={id === by ? 'ascending' : 'none'} className={className}>
    <button type="button" className="cp-sort" aria-pressed={id === by} onClick={() => set(id)}>{children}</button></th>
}

const sectionName = (s: CornerSection) => s.turns.length === 0 ? KIND_SHORT[s.kind]
  : `T${s.turns[0]}${s.turns.length > 1 ? '–' + s.turns[s.turns.length - 1] : ''}`

/** The lap as a strip of sections, then every driver's gap in each. */
function SectionsCard({ d, year }: { d: EventCorners; year: number }) {
  const length = d.length_m ?? d.sections[d.sections.length - 1]?.end_m ?? 1
  const worst = d.sections.map((_, k) => Math.max(...d.drivers.map(x => x.gaps_s[k] ?? 0), 0.001))
  return <Card className="champ-full" eyebrow="Car profile" title="The lap, section by section">
    <p className="pace-legend cp-sign">Time lost to the quickest driver in each section: +0.050 means 0.050 s slower there. The quickest shows “Best”.</p>
    <div className="cp-strip" aria-hidden="true">{d.sections.map(s =>
      <i key={s.index} className={'cp-k-' + s.kind} style={{ flexGrow: s.end_m - s.start_m }} title={`${sectionName(s)}: ${Math.round(s.start_m)}–${Math.round(s.end_m)} m`}/>)}</div>
    <p className="pace-legend">{KINDS.filter(k => d.sections.some(s => s.kind === k)).map(k => <span key={k}><i className={'cp-key cp-k-' + k}/>{KIND_NAMES[k]}</span>)}
      <span className="cp-len">{(length / 1000).toFixed(3)} km</span></p>
    <div className="tg-table-wrap"><table className="tg-table cp-sections">
      <thead><tr><th>Driver</th>{d.sections.map(s => <th key={s.index}><i className={'cp-key cp-k-' + s.kind}/>{sectionName(s)}
        <small>{s.kind === 'straight' ? `${Math.round(s.max_speed)} km/h` : `${Math.round(s.min_speed)} km/h`}</small></th>)}</tr></thead>
      <tbody>{d.drivers.map(x => <tr key={x.driver.number}>
        <td><Driver d={x} year={year}/></td>
        {d.sections.map((_, k) => {
          const v = x.gaps_s[k] ?? 0
          return <td key={k} className={'fl-num cp-heat' + (v < 0.0005 ? ' fl-best' : '')} style={{ '--h': v / worst[k] } as CSSProperties}>{v < 0.0005 ? 'Best' : gap(v)}</td>
        })}
      </tr>)}</tbody>
    </table></div>
    <Method>Seconds behind the quickest driver in each section; the darker, the more time lost there. Under each section:
      the reference lap's top speed on a straight, its lowest speed in a corner section. The turns are F1's numbered turns; a turn on a
      straight is taken flat out.</Method>
  </Card>
}

/** Every numbered turn as a slide: the turn lit on the circuit map, the field ranked by apex speed through it. */
function TurnsCard({ d, year, map }: { d: EventCorners; year: number; map: ReturnType<typeof useMap> }) {
  const turns = d.turns.filter(t => t.speeds.some(v => v != null))
  const [at, setAt] = useState(0)
  const [mark, setMark] = useState('')
  const [measure, setMeasure] = useState<'Apex speed' | 'Braking point'>('Apex speed')
  if (!turns.length) return null
  const i = Math.min(at, turns.length - 1)
  const go = (k: number) => setAt((k + turns.length) % turns.length)
  const options = [{ id: '', label: 'Nobody' }, ...d.drivers.map(o => ({ id: o.driver.number, label: `${o.driver.code} · ${teamDisplayName(o.driver.team.name, year)}` }))]
  const marked = d.drivers.find(o => o.driver.number === mark)
  return <Card className="champ-full" eyebrow="Car profile" title="Every corner">
    <div className="story-bar cp-turn-bar">
      <div className="cp-turn-nav" role="group" aria-label="Turn">
        <button type="button" className="cp-arrow" aria-label="Previous turn" onClick={() => go(i - 1)}><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16"><path d="m10 3.5-4.5 4.5 4.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg></button>
        <span className="cp-turn-name">Turn {turns[i].turn}<small>{i + 1} of {turns.length}</small></span>
        <button type="button" className="cp-arrow" aria-label="Next turn" onClick={() => go(i + 1)}><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16"><path d="m6 3.5 4.5 4.5-4.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg></button>
      </div>
      <Segments label="Measure" options={['Apex speed', 'Braking point'] as const} value={measure} change={setMeasure}/>
      <div className="analysis-pickers cp-mark"><ChampionshipPicker docked={false} label="Highlight a driver"
        caption={marked ? `Highlight: ${marked.driver.code}` : 'Highlight a driver'} value={mark} options={options} onChange={setMark}/></div>
    </div>
    <div className="cp-turns-grid" onKeyDown={e => { if (e.key === 'ArrowLeft') go(i - 1); if (e.key === 'ArrowRight') go(i + 1) }}>
      <div className="cp-map">{map.status === 'ok' && map.data.kind !== 'outline'
        ? <TurnMap map={map.data} current={turns[i].turn} turns={turns.map(t => t.turn)} pick={t => go(turns.findIndex(x => x.turn === t))}/>
        : <Empty>{map.status === 'loading' ? 'Loading the map…' : 'No map of this layout yet.'}</Empty>}</div>
      <div className="cp-slides" aria-live="polite">
        <div className="cp-track" style={{ transform: `translateX(${-i * 100}%)` }}>
          {turns.map((t, k) => measure === 'Apex speed'
            ? <TurnSlide key={t.turn} d={d} t={t} year={year} mark={mark} hidden={k !== i}/>
            : <BrakeSlide key={t.turn} d={d} t={t} year={year} mark={mark} hidden={k !== i}/>)}
        </div>
      </div>
    </div>
    <Method>Apex speed: the lowest speed within 60 m of the turn (at most halfway to the next turn) on each driver's fastest
      clean lap; in a flat-out turn, the speed through it. The figure after each speed: km/h slower than the fastest through the turn.
      Car telemetry comes about four times a second, so a speed can read a few km/h off the true lowest. Click a turn on the map or use
      the arrows to move between turns. Under the ranking: the fastest through the turn on this layout in each season's dry
      qualifying and sprint qualifying from 2018, up to this weekend; car speeds differ across rule eras, so the years compare cars as
      much as drivers. Braking point: how far before their lowest speed in the turn each driver's speed began to fall (the highest speed
      before it, back to the previous turn and at most 600 m), with the speed there; only turns taking 30 km/h or more off. A car
      arriving faster has more speed to lose, so it brakes earlier for the same turn; the figure after each distance: metres earlier
      than the latest braker. Telemetry every 10–20 m at these speeds puts each point within about 15 m.</Method>
  </Card>
}

function TurnSlide({ d, t, year, mark, hidden }: { d: EventCorners; t: EventCorners['turns'][number]; year: number; mark: string; hidden: boolean }) {
  const ranked = d.drivers.map((o, k) => ({ o, v: t.speeds[k] })).filter((r): r is { o: CornerDriver; v: number } => r.v != null)
    .sort((a, b) => b.v - a.v)
  const slowest = ranked[ranked.length - 1]?.v ?? t.best
  return <section className="cp-slide" aria-hidden={hidden} inert={hidden}>
    <p className="cp-slide-head"><i className={'cp-key cp-k-' + (t.kind === 'flat' ? 'straight' : t.kind)}/>{KIND_NAMES[t.kind]}
      <span>Fastest <b className="fl-best">{Math.round(t.best)} km/h</b></span></p>
    <ol className="cp-rank">{ranked.map(({ o, v }, k) => <li key={o.driver.number} className={o.driver.number === mark ? 'cp-marked' : ''}>
      <span className="cp-pos">{k + 1}</span>
      <span className="pace-team tint" style={colour(o.driver.team.name, year)}><i/>{o.driver.code}<small>{teamDisplayName(o.driver.team.name, year)}</small></span>
      <span className="cp-speedbar"><i style={{ width: `${8 + (v - slowest) / Math.max(t.best - slowest, 1) * 92}%` }}/></span>
      <span className={'fl-num' + (k === 0 ? ' fl-best' : '')}>{Math.round(v)} km/h</span>
      <span className="fl-num cp-delta">{k === 0 ? '' : '−' + Math.round(t.best - v)}</span>
    </li>)}</ol>
    {t.record && <div className="cp-history">
      <p className="cp-record">Fastest on this layout up to this weekend: <b className="fl-best">{Math.round(t.record.speed)} km/h</b>
        <span className="pace-team tint" style={colour(t.record.team.name, t.record.season)}><i/>{t.record.code}</span>
        <small>{t.record.season}{t.record.session === 'sprint_qualifying' ? ' sprint qualifying' : ' qualifying'}</small></p>
      {t.seasons.length > 1 && <ol className="cp-seasons" aria-label="Fastest each season">{t.seasons.map(b => {
        const lo = Math.min(...t.seasons.map(x => x.speed)), hi = Math.max(...t.seasons.map(x => x.speed))
        return <li key={b.season} title={`${b.season}: ${Math.round(b.speed)} km/h, ${b.code}`}>
          <span className="cp-season-bar"><i style={{ height: `${25 + (b.speed - lo) / Math.max(hi - lo, 1) * 75}%` }}
            className={b.speed === t.record!.speed ? 'on' : ''}/></span>
          <b className="fl-num">{Math.round(b.speed)}</b><small>{b.code}</small><small>{String(b.season).slice(2)}</small>
        </li>
      })}</ol>}
    </div>}
  </section>
}

/** A turn's braking: each driver's braking point (metres before their apex) and the speed they braked from, latest first. */
function BrakeSlide({ d, t, year, mark, hidden }: { d: EventCorners; t: EventCorners['turns'][number]; year: number; mark: string; hidden: boolean }) {
  const ranked = d.drivers.map((o, k) => ({ o, m: t.brake_m[k], v: t.entry_speed[k], apex: t.speeds[k] }))
    .filter((r): r is { o: CornerDriver; m: number; v: number; apex: number | null } => r.m != null && r.v != null).sort((a, b) => a.m - b.m)
  const latest = ranked[0]?.m ?? 0, earliest = ranked[ranked.length - 1]?.m ?? 0
  return <section className="cp-slide" aria-hidden={hidden} inert={hidden}>
    <p className="cp-slide-head"><i className={'cp-key cp-k-' + (t.kind === 'flat' ? 'straight' : t.kind)}/>{KIND_NAMES[t.kind]}
      {ranked.length > 0 && <span>Latest <b className="fl-best">{Math.round(latest)} m</b></span>}</p>
    {ranked.length === 0 ? <Empty>No braking point: no driver took 30 km/h or more off here (a flat turn or a lift).</Empty>
      : <ol className="cp-rank cp-brake">{ranked.map(({ o, m, v, apex }, k) => <li key={o.driver.number} className={o.driver.number === mark ? 'cp-marked' : ''}>
        <span className="cp-pos">{k + 1}</span>
        <span className="pace-team tint" style={colour(o.driver.team.name, year)}><i/>{o.driver.code}<small>{teamDisplayName(o.driver.team.name, year)}</small></span>
        <span className="cp-speedbar"><i style={{ width: `${8 + (earliest - m) / Math.max(earliest - latest, 1) * 92}%` }}/></span>
        <span className={'fl-num' + (k === 0 ? ' fl-best' : '')}>{Math.round(m)} m</span>
        <span className="fl-num cp-brake-at" title="Speed when braking began, and the lowest speed in the turn">{Math.round(v)}{apex != null ? `→${Math.round(apex)}` : ''} km/h</span>
        <span className="fl-num cp-delta">{k === 0 ? '' : '+' + Math.round(m - latest)}</span>
      </li>)}</ol>}
    {ranked.length > 0 && ranked.length < d.drivers.length && <Method>{d.drivers.length - ranked.length} driver{d.drivers.length - ranked.length === 1 ? '' : 's'} took under 30 km/h off here: no braking point.</Method>}
  </section>
}

function useMap(d: EventCorners) {
  return useApi(signal => getJson<CircuitMap>(`/api/v1/circuits/${d.event.circuit_id}/map?event=${d.event.event_key}`, signal),
    [d.event.circuit_id, d.event.event_key])
}

/** The layout's road with every turn numbered; the current turn's stretch lit. */
function TurnMap({ map, current, turns, pick }: { map: CircuitMap; current: string; turns: string[]; pick: (turn: string) => void }) {
  const project = projector(map.rotation, map.points.map(p => p[0]), map.points.map(p => p[1]))
  const pts = map.points.map(([x, y]) => project(x, y))
  const path = 'M' + pts.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' L') + ' Z'
  const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length, cy = pts.reduce((a, p) => a + p[1], 0) / pts.length
  const corner = map.corners.find(c => c.number + c.letter === current)
  const step = map.length_m / Math.max(pts.length, 1)
  const lit = corner ? pts.filter((_, k) => Math.abs(k * step - corner.distance_m) <= 90) : []
  return <svg className="circuit circuit-static cp-turn-map" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Circuit map, turn ${current}`}>
    <g fill="none" strokeLinejoin="round" strokeLinecap="round">
      <path d={path} className="road-edge" strokeWidth="24"/>
      <path d={path} className="road" strokeWidth="20"/>
      {lit.length > 1 && <path className="cp-lit" strokeWidth="12" d={'M' + lit.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' L')}/>}
    </g>
    {map.corners.filter(c => turns.includes(c.number + c.letter)).map(c => {
      const name = c.number + c.letter
      const [x0, y0] = project(c.x, c.y)
      const a = Math.atan2(y0 - cy, x0 - cx)
      return <g key={name} className={'cp-turn-dot' + (name === current ? ' on' : '')} transform={`translate(${x0 + Math.cos(a) * 29} ${y0 + Math.sin(a) * 29})`}
        onClick={() => pick(name)} role="button" aria-label={`Turn ${name}`}>
        <circle r={name === current ? 14 : 10} className="turn-dot"/><text className="turn-number" y="3.8">{name}</text></g>
    })}
  </svg>
}

/** The season: each team's and driver's typical gap by section type, and each circuit's mix of straights and corners. */
function SeasonProfile({ year, races }: { year: number; races: RaceSummary[] }) {
  const [who, setWho] = useState<'Teams' | 'Drivers'>('Teams')
  const [by, setBy] = useState<(typeof KINDS)[number]>('straight')
  const state = useApi(signal => api.seasonCorners(year, signal), [year])
  if (state.status === 'loading') return <Loading/>
  if (state.status === 'error') return <Card className="champ-full" eyebrow="Car profile" title={`${year} season`}>
    <Empty>{year < 2018 ? 'Car telemetry starts in 2018.' : 'Nothing measured for this season yet.'}</Empty></Card>
  const d = state.data
  // sorted by the chosen column, quickest first; anyone not measured in it last
  const rows = [...(who === 'Teams' ? d.teams : d.drivers)].sort((x, y) => (x.gap_pct[by] ?? Infinity) - (y.gap_pct[by] ?? Infinity))
  const best = Object.fromEntries(KINDS.map(k => [k, Math.min(...rows.map(r => r.gap_pct[k] ?? Infinity))]))
  const name = (key: string) => {
    const r = races.find(x => eventKey(year, x.event.round) === key)
    return r ? shortName(r.event.name) : key
  }
  return <>
    <Card className="champ-full" eyebrow="Car profile" title="Straights and corners over the season">
      <div className="story-bar"><Segments label="Show" options={['Teams', 'Drivers'] as const} value={who} change={setWho}/></div>
      <div className="tg-table-wrap"><table className="tg-table cp-table">
        <thead><tr><th>{who === 'Teams' ? 'Team' : 'Driver'}</th>{KINDS.map(k => <SortHead key={k} id={k} by={by} set={v => setBy(v as (typeof KINDS)[number])}><i className={'cp-key cp-k-' + k}/>{KIND_NAMES[k]}</SortHead>)}<th>Sessions</th></tr></thead>
        <tbody>{rows.map((r, i) => <SeasonRow key={(r.driver?.id ?? r.team.id) + i} r={r} year={year} best={best} by={by}/>)}</tbody>
      </table></div>
      <Method>The typical gap to the quickest {who === 'Teams' ? 'team' : 'driver'} in each session, in % of that
        session's quickest time on its straights or in that type of corner (click a column to rank by it): the median over the season's dry qualifying and sprint
        qualifying sessions, so one bad session does not set the season. {who === 'Teams' ? "A team's lap: its quicker driver's." : ''} {RULE}</Method>
    </Card>
    <Card className="champ-full" eyebrow="Car profile" title="What each circuit asks for">
      <p className="pace-legend cp-key-top">{KINDS.map(k => <span key={k}><i className={'cp-key cp-k-' + k}/>{KIND_NAMES[k]}</span>)}</p>
      <ul className="cp-circuits">{d.circuits.map(c => <li key={c.event_key + c.session}>
        <span><small>R{c.round}</small> {name(c.event_key)}{c.session === 'sprint_qualifying' && <small className="pit-n"> · sprint qualifying</small>}</span>
        {c.measured ? <>
          <span className="cp-strip cp-share">{KINDS.filter(k => c.share[k]).map(k => <i key={k} className={'cp-k-' + k} style={{ flexGrow: c.share[k] }}
            title={`${KIND_NAMES[k]}: ${Math.round(c.share[k] * 100)} % of the lap, ${count(c.sections[k] ?? 0, 'section')}`}>
            {c.share[k] >= 0.07 ? `${KIND_SHORT[k]} ${Math.round(c.share[k] * 100)} %` : ''}</i>)}</span>
          <span className="fl-num">{Math.round((c.share.straight ?? 0) * 100)} % flat out</span>
        </> : <span className="pit-note">Not measured: {c.reason}.</span>}
      </li>)}</ul>
      <Method>Share of the session's quickest lap spent on straights and in each type of corner section (a part under 7 % of the lap is
        left unlabelled: hover it for its share). Slow corners: lowest speed under 120 km/h; medium: 120–200 km/h; fast: 200 km/h and over.</Method>
    </Card>
  </>
}

function SeasonRow({ r, year, best, by }: { r: SeasonCornerEntry; year: number; best: Record<string, number>; by: string }) {
  return <tr>
    <td><span className="pace-team tint" style={colour(r.team.name, year)}><i/>{r.driver ? r.driver.code : teamDisplayName(r.team.name, year)}
      {r.driver && <small>{teamDisplayName(r.team.name, year)}</small>}</span></td>
    {KINDS.map(k => {
      const v = r.gap_pct[k]
      return <td key={k} className={'fl-num' + (v != null && v <= best[k] ? ' fl-best' : '') + (k === by ? ' cp-sorted' : '')}>{v == null ? '–' : '+' + v.toFixed(2) + ' %'}</td>
    })}
    <td className="fl-num">{r.sessions}</td>
  </tr>
}
