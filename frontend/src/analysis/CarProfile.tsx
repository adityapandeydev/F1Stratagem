import { Hold } from '../motion/Hold'
import { Frames } from '../ui/Frames'
import { useState, type CSSProperties, type ReactNode } from 'react'
import { Link } from 'react-router'
import { Method } from '../ui/Method'
import { cpApex, cpCorner, cpSections, cpShare } from '../methods/car'
import { api, getJson } from '../api/client'
import type { CircuitMap } from '../api/types/circuit-map'
import { H, W, projector } from '../components/TrackCard'
import { ChampionshipPicker } from '../championship/ChampionshipPicker'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty } from '../ui/States'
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
import { CornerRanks } from './CornerRanks'
import { HeatLegend } from './HeatLegend'
import { CarThroughSeason, WhoGetsWhat } from './EnvelopeSeason'
import type { RaceSummary } from '../api/types/season-races'
import type { CornerDriver, EventCorners } from '../api/types/event-corners'
import { CornerMatrix, KindTable, KINDS, KIND_NAMES, SectionLeadersRow, sectionName } from './CarProfileViews'
import { circuitsAskTable, cornerSpeedTable } from './tables'
import { tip } from '../ui/tip'

const cpSectionsTh = 'text-[9.5px] tracking-[.06em]'
const cpArrow = 'size-8.5 rounded-circle border border-line grid items-center justify-items-center bg-surface text-ink cursor-pointer transition-[background] duration-200 hover:bg-surface-hover enabled:cursor-pointer'
const cpSlideHead = 'mb-2.5 gap-1 flex items-center text-muted'
const cpPos = 'text-muted tabular-nums text-right'
const cpSpeedbarI = 'rounded-[3px] block h-full bg-[color-mix(in_srgb,var(--muted)_55%,transparent)]'

const KIND_SHORT: Record<string, string> = { straight: 'Straight', slow: 'Slow', medium: 'Medium', fast: 'Fast', flat: 'Flat' }

const gap = (v: number) => v < 0.0005 ? '–' : '+' + v.toFixed(3)


/** Car profile: straights against corners for a session, every section and every numbered turn; the season by team. */
export function CarProfile({ year, round, races }: { year: number; round?: number; races: RaceSummary[] }) {
  return <Hold id={round == null ? 'season' : `${year}-${round}`}>{round == null ? <><SeasonProfile year={year} races={races}/><EnvelopeCard year={year}/><CarThroughSeason year={year}/><WhoGetsWhat year={year}/>
    <PickRace year={year} view="car-profile" races={races}/></>
    : <RaceProfile year={year} round={round} race={races.find(r => r.event.round === round)}/>}</Hold>
}

function RaceProfile({ year, round, race }: { year: number; round: number; race?: RaceSummary }) {
  const [chosen, setSession] = useState<'Qualifying' | 'Sprint qualifying'>('Qualifying')
  // a sprint qualifying choice falls back to qualifying on a weekend without a sprint (its switch is hidden there)
  const session = race?.event.has_sprint ? chosen : 'Qualifying'
  const id = session === 'Qualifying' ? 'qualifying' : 'sprint_qualifying'
  const state = useApi(signal => api.corners(eventKey(year, round), id, signal), [year, round, id])
  const switcher = race?.event.has_sprint
    ? <div className="story-bar"><Segments label="Session" options={['Qualifying', 'Sprint qualifying'] as const} value={session} change={setSession}/></div> : null
  if (state.status === 'loading') return <>{switcher}<Frames of="car-profile-race" year={year}/></>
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
    <SectionLeadersRow d={d} year={year} map={map.status === 'ok' ? map.data : null} mapLoading={map.status === 'loading'}/>
    <KindTable d={d} year={year}/>
    <CarSummary d={d} year={year} session={session}/>
    <SectionsCard d={d} year={year} session={session}/>
    <TurnsCard d={d} year={year} map={map}/>
    <EnvelopeCard year={year} round={d.event.round} session={session}/>
    <CarThroughSeason year={year} round={d.event.round}/>
    <WhoGetsWhat year={year} round={d.event.round} session={session}/>
    <LapCompare d={d} year={year} session={session} map={map.status === 'ok' ? map.data : null}/>
    <QualiRunsCard d={d} year={year} session={session} map={map.status === 'ok' ? map.data : null}/>
    <EnergyCard d={d} year={year} session={session}/>
  </>
}

function Driver({ d, year }: { d: CornerDriver; year: number }) {
  return <span className="pace-team tint" style={colour(d.driver.team.name, year)}><i/>{d.driver.code}<small>{teamDisplayName(d.driver.team.name, year)}</small></span>
}

/** A column header that ranks the table by its column when clicked; the chosen one in bold. */
export function SortHead({ id, by, set, children, className, as: Cell = 'th' }: { id: string; by: string; set: (id: string) => void; children: ReactNode; className?: string; as?: 'th' | 'div' }) {
  return <Cell aria-sort={Cell === 'th' ? id === by ? 'ascending' : 'none' : undefined} className={className}>
    <button type="button" className="cp-sort hover:text-ink aria-pressed:text-ink aria-pressed:font-extrabold" aria-pressed={id === by} onClick={() => set(id)}>{children}</button></Cell>
}


/** The lap as a strip of sections, then every driver's gap in each. */
function SectionsCard({ d, year, session }: { d: EventCorners; year: number; session: 'qualifying' | 'sprint_qualifying' }) {
  const length = d.length_m ?? d.sections[d.sections.length - 1]?.end_m ?? 1
  const worst = d.sections.map((_, k) => Math.max(...d.drivers.map(x => x.gaps_s[k] ?? 0), 0.001))
  return <Card className="champ-full" eyebrow={`This race · ${session === 'qualifying' ? 'qualifying' : 'sprint qualifying'} · every driver, every section`} title="The lap, section by section"
    actions={<HeatLegend better={false} none={false} worse="time lost"/>}>
    <p className="card-sub">Time lost to the quickest driver in each section, in seconds. Read across for a driver's lap; read down for who owned a section.</p>
    <div className="mt-1 mb-2.5 gap-0.5 flex h-3.5" aria-hidden="true">{d.sections.map(s =>
      <i key={s.index} className={'rounded-[3px] block min-w-0.5 cp-k-' + s.kind} style={{ flexGrow: s.end_m - s.start_m }} {...tip({ who: sectionName(s), big: `${Math.round(s.end_m - s.start_m)} m`, say: `from ${Math.round(s.start_m)} to ${Math.round(s.end_m)} m of the lap` })}/>)}</div>
    <p className="pace-legend">{KINDS.filter(k => d.sections.some(s => s.kind === k)).map(k => <span key={k}><i className={'cp-key cp-k-' + k}/>{KIND_NAMES[k]}</span>)}
      <span className="ml-auto text-muted">{(length / 1000).toFixed(3)} km</span></p>
    <div className="tg-table-wrap"><table className="tg-table vt cp-sections border-separate w-full [border-spacing:3px]">
      <thead><tr><th className={cpSectionsTh}>Driver</th>{d.sections.map(s => <th className={cpSectionsTh} key={s.index}><i className={'cp-key cp-k-' + s.kind}/>{sectionName(s)}
        <small className="font-medium block text-muted text-[9.5px]">{s.kind === 'straight' ? `${Math.round(s.max_speed)} km/h` : `${Math.round(s.min_speed)} km/h`}</small></th>)}</tr></thead>
      <tbody>{d.drivers.map(x => <tr key={x.driver.number}>
        <td><Driver d={x} year={year}/></td>
        {d.sections.map((_, k) => {
          const v = x.gaps_s[k] ?? 0
          return <td key={k} className={'fl-num v-heat worse' + (v < 0.0005 ? ' fl-best' : '')} style={{ '--h': v < 0.0005 ? 0 : v / worst[k] } as CSSProperties}>{v < 0.0005 ? 'Best' : gap(v)}</td>
        })}
      </tr>)}</tbody>
    </table></div>
    <Method m={cpSections}/>
  </Card>
}

/** Every numbered turn as a slide: the turn lit on the circuit map, the field ranked by apex speed through it. */
function TurnsCard({ d, year, map }: { d: EventCorners; year: number; map: ReturnType<typeof useMap> }) {
  const turns = d.turns.filter(t => t.speeds.some(v => v != null))
  const [at, setAt] = useState(0)
  const [mark, setMark] = useState('')
  const [measure, setMeasure] = useState<'Apex speed' | 'Braking point'>('Apex speed')
  const [show, setShow] = useState<'All corners' | 'One corner'>('All corners')
  if (!turns.length) return null
  const i = Math.min(at, turns.length - 1)
  const go = (k: number) => setAt((k + turns.length) % turns.length)
  const options = [{ id: '', label: 'Nobody' }, ...d.drivers.map(o => ({ id: o.driver.number, label: `${o.driver.code} · ${teamDisplayName(o.driver.team.name, year)}` }))]
  const marked = d.drivers.find(o => o.driver.number === mark)
  const open = (turn: string) => { go(turns.findIndex(t => t.turn === turn)); setShow('One corner') }
  const switcher = <Segments label="Show" options={['All corners', 'One corner'] as const} value={show} change={setShow}/>
  if (show === 'All corners') return <Card className="champ-full" eyebrow="Corners" title="Every corner, apex speed" table={cornerSpeedTable(d, year)} actions={switcher}>
    <p className="pace-legend text-muted"><span className="fl-best">Purple</span>: quickest through the turn, in km/h. Other cells: km/h slower than
      the quickest. Click a turn to open it on the map with braking points and the fastest each season.</p>
    <CornerMatrix d={d} year={year} open={open}/>
    <Method m={cpApex}/>
  </Card>
  return <Card className="champ-full" eyebrow="Corners" title="Every corner" table={cornerSpeedTable(d, year)} actions={switcher}>
    <div className="story-bar gap-3 flex flex-wrap items-center justify-between">
      <div className="gap-2.5 flex items-center" role="group" aria-label="Turn">
        <button type="button" className={cpArrow} aria-label="Previous turn" onClick={() => go(i - 1)}><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16"><path d="m10 3.5-4.5 4.5 4.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg></button>
        <span className="min-w-23 text-center font-[750] text-[17px]">Turn {turns[i].turn}<small className="block text-muted text-[11px] font-medium">{i + 1} of {turns.length}</small></span>
        <button type="button" className={cpArrow} aria-label="Next turn" onClick={() => go(i + 1)}><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16"><path d="m6 3.5 4.5 4.5-4.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg></button>
      </div>
      <Segments label="Measure" options={['Apex speed', 'Braking point'] as const} value={measure} change={setMeasure}/>
      <div className="analysis-pickers cp-mark"><ChampionshipPicker docked={false} label="Highlight a driver"
        caption={marked ? `Highlight: ${marked.driver.code}` : 'Highlight a driver'} value={mark} options={options} onChange={setMark}/></div>
    </div>
    <div className="gap-5 grid grid-cols-[minmax(0,1.25fr)_minmax(300px,1fr)] items-start [&&]:upto-900:grid-cols-[1fr]" onKeyDown={e => { if (e.key === 'ArrowLeft') go(i - 1); if (e.key === 'ArrowRight') go(i + 1) }}>
      <div className="p-2 rounded-[14px] bg-(color:--map-bg)">{map.status === 'ok' && map.data.kind !== 'outline'
        ? <TurnMap map={map.data} current={turns[i].turn} turns={turns.map(t => t.turn)} pick={t => go(turns.findIndex(x => x.turn === t))}/>
        : <Empty>{map.status === 'loading' ? 'Loading the map…' : 'No map of this layout yet.'}</Empty>}</div>
      <div className="overflow-hidden" aria-live="polite">
        <div className="flex transition-[transform] duration-450 ease-[cubic-bezier(.2,.7,.2,1)] [&&]:motion-reduce:transition-none" style={{ transform: `translateX(${-i * 100}%)` }}>
          {turns.map((t, k) => measure === 'Apex speed'
            ? <TurnSlide key={t.turn} d={d} t={t} year={year} mark={mark} hidden={k !== i}/>
            : <BrakeSlide key={t.turn} d={d} t={t} year={year} mark={mark} hidden={k !== i}/>)}
        </div>
      </div>
    </div>
    <Method m={cpCorner}/>
  </Card>
}

function TurnSlide({ d, t, year, mark, hidden }: { d: EventCorners; t: EventCorners['turns'][number]; year: number; mark: string; hidden: boolean }) {
  const ranked = d.drivers.map((o, k) => ({ o, v: t.speeds[k] })).filter((r): r is { o: CornerDriver; v: number } => r.v != null)
    .sort((a, b) => b.v - a.v)
  const slowest = ranked[ranked.length - 1]?.v ?? t.best
  return <section className="flex-[0_0_100%] min-w-0" aria-hidden={hidden} inert={hidden}>
    <p className={cpSlideHead}><i className={'cp-key cp-k-' + (t.kind === 'flat' ? 'straight' : t.kind)}/>{KIND_NAMES[t.kind]}
      <span className="ml-auto">Fastest <b className="fl-best">{Math.round(t.best)} km/h</b></span></p>
    <ol className="cp-rank gap-0.75 grid">{ranked.map(({ o, v }, k) => <li key={o.driver.number} className={`px-1.5 py-0.75 gap-2 rounded-lg grid grid-cols-[22px_minmax(120px,1.3fr)_minmax(50px,1fr)_70px_34px] items-center ${o.driver.number === mark ? 'cp-marked' : ''}`}>
      <span className={cpPos}>{k + 1}</span>
      <span className="pace-team tint" style={colour(o.driver.team.name, year)}><i/>{o.driver.code}<small>{teamDisplayName(o.driver.team.name, year)}</small></span>
      <span className="block h-1.5"><i className={cpSpeedbarI} style={{ width: `${8 + (v - slowest) / Math.max(t.best - slowest, 1) * 92}%` }}/></span>
      <span className={'fl-num' + (k === 0 ? ' fl-best' : '')}>{Math.round(v)} km/h</span>
      <span className="fl-num cp-delta">{k === 0 ? '' : '−' + Math.round(t.best - v)}</span>
    </li>)}</ol>
    {t.record && <div className="pt-3 mt-3.5 border-t border-t-line">
      <p className="mb-2.5 gap-2 flex items-center flex-wrap text-muted">Fastest on this layout up to this weekend: <b className="fl-best">{Math.round(t.record.speed)} km/h</b>
        <span className="pace-team tint" style={colour(t.record.team.name, t.record.season)}><i/>{t.record.code}</span>
        <small>{t.record.season}{t.record.session === 'sprint_qualifying' ? ' sprint qualifying' : ' qualifying'}</small></p>
      {t.seasons.length > 1 && <ol className="gap-1.5 flex" aria-label="Fastest each season">{t.seasons.map(b => {
        const lo = Math.min(...t.seasons.map(x => x.speed)), hi = Math.max(...t.seasons.map(x => x.speed))
        return <li className="gap-0.5 flex-1 grid justify-items-center text-[11px] min-w-0" key={b.season} {...tip({ who: String(b.season), side: b.code, big: `${Math.round(b.speed)} km/h`, say: 'the fastest here that season' })}>
          <span className="cp-season-bar flex items-end h-11 w-full max-w-7.5"><i style={{ height: `${25 + (b.speed - lo) / Math.max(hi - lo, 1) * 75}%` }}
            className={b.speed === t.record!.speed ? 'on' : ''}/></span>
          <b className="fl-num">{Math.round(b.speed)}</b><small className="text-muted text-[10.5px]">{b.code}</small><small className="text-muted text-[10.5px]">{String(b.season).slice(2)}</small>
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
  return <section className="flex-[0_0_100%] min-w-0" aria-hidden={hidden} inert={hidden}>
    <p className={cpSlideHead}><i className={'cp-key cp-k-' + (t.kind === 'flat' ? 'straight' : t.kind)}/>{KIND_NAMES[t.kind]}
      {ranked.length > 0 && <span className="ml-auto">Latest <b className="fl-best">{Math.round(latest)} m</b></span>}</p>
    {ranked.length === 0 ? <Empty>No braking point: no driver took 30 km/h or more off here (a flat turn or a lift).</Empty>
      : <ol className="cp-rank gap-0.75 grid">{ranked.map(({ o, m, v, apex }, k) => <li key={o.driver.number} className={`px-1.5 py-0.75 gap-2 rounded-lg grid grid-cols-[22px_minmax(110px,1.3fr)_minmax(40px,1fr)_54px_92px_34px] items-center ${o.driver.number === mark ? 'cp-marked' : ''}`}>
        <span className={cpPos}>{k + 1}</span>
        <span className="pace-team tint" style={colour(o.driver.team.name, year)}><i/>{o.driver.code}<small>{teamDisplayName(o.driver.team.name, year)}</small></span>
        <span className="block h-1.5"><i className={cpSpeedbarI} style={{ width: `${8 + (earliest - m) / Math.max(earliest - latest, 1) * 92}%` }}/></span>
        <span className={'fl-num' + (k === 0 ? ' fl-best' : '')}>{Math.round(m)} m</span>
        <span className="fl-num text-muted" {...tip({ who: 'Speed in and lowest speed', text: 'The speed when braking began, then the lowest speed in the turn.' })}>{Math.round(v)}{apex != null ? `→${Math.round(apex)}` : ''} km/h</span>
        <span className="fl-num cp-delta">{k === 0 ? '' : '+' + Math.round(m - latest)}</span>
      </li>)}</ol>}
    {ranked.length > 0 && ranked.length < d.drivers.length && <Method notes={[['No braking point', `${count(d.drivers.length - ranked.length, 'driver')} took under 30 km/h off here, so they have none.`]]}/>}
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
  return <svg className="circuit circuit-static h-auto" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Circuit map, turn ${current}`}>
    <g fill="none" strokeLinejoin="round" strokeLinecap="round">
      <path d={path} className="road-edge" strokeWidth="24"/>
      <path d={path} className="road" strokeWidth="20"/>
      {lit.length > 1 && <path className="stroke-ink" strokeWidth="12" d={'M' + lit.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' L')}/>}
    </g>
    {map.corners.filter(c => turns.includes(c.number + c.letter)).map(c => {
      const name = c.number + c.letter
      const [x0, y0] = project(c.x, c.y)
      const a = Math.atan2(y0 - cy, x0 - cx)
      return <g key={name} className={'cp-turn-dot cursor-pointer' + (name === current ? ' on' : '')} transform={`translate(${x0 + Math.cos(a) * 29} ${y0 + Math.sin(a) * 29})`}
        onClick={() => pick(name)} role="button" aria-label={`Turn ${name}`}>
        <circle r={name === current ? 14 : 10} className="turn-dot"/><text className="turn-number" y="3.8">{name}</text></g>
    })}
  </svg>
}

/** The season: who is best in each type of corner, and each circuit's mix of straights and corners (the cars it suits: the Circuit fit view). */
function SeasonProfile({ year, races }: { year: number; races: RaceSummary[] }) {
  const state = useApi(signal => api.seasonCorners(year, signal), [year])
  if (state.status === 'loading') return <Frames of="season-corners" year={year}/>
  if (state.status === 'error') return <Card className="champ-full" eyebrow="Car profile" title={`${year} season`}>
    <Empty>{year < 2018 ? 'Car telemetry starts in 2018.' : 'Nothing measured for this season yet.'}</Empty></Card>
  const d = state.data
  const name = (key: string) => {
    const r = races.find(x => eventKey(year, x.event.round) === key)
    return r ? shortName(r.event.name) : key
  }
  return <><CornerRanks year={year}/><Card className="champ-full" eyebrow="Car profile" title="What each circuit asks for" table={circuitsAskTable(d.circuits, name)}
      actions={<Link className="px-3.5 py-1.5 rounded-[99px] border border-line bg-surface text-ink text-[13px] font-bold transition-[border-color,background] duration-200 hover:border-muted" to={`/analysis/${year}/circuit-fit`}>Which cars it suits →</Link>}>
      <p className="pace-legend mb-3">{KINDS.map(k => <span key={k}><i className={'cp-key cp-k-' + k}/>{KIND_NAMES[k]}</span>)}</p>
      <ul className="gap-1.5 grid">{d.circuits.map(c => <li className="gap-3 grid grid-cols-[minmax(160px,1fr)_minmax(160px,3fr)_90px] items-center" key={c.event_key + c.session}>
        <span><small className="text-muted">R{c.round}</small> {name(c.event_key)}{c.session === 'sprint_qualifying' && <small className="pit-n text-muted"> · sprint qualifying</small>}</span>
        {c.measured ? <>
          <span className="cp-share m-0 gap-0.5 flex h-6">{KINDS.filter(k => c.share[k]).map(k => <i key={k} className={'px-1.75 overflow-hidden rounded-[3px] flex min-w-0.5 items-center not-italic text-[11px] font-[650] whitespace-nowrap text-[#0b0c0f] [&.cp-k-straight]:text-ink cp-k-' + k} style={{ flexGrow: c.share[k] }}
            {...tip({ who: KIND_NAMES[k], big: `${Math.round(c.share[k] * 100)} %`, say: `of the lap, in ${count(c.sections[k] ?? 0, 'section')}` })}>
            {c.share[k] >= 0.07 ? `${KIND_SHORT[k]} ${Math.round(c.share[k] * 100)} %` : ''}</i>)}</span>
          <span className="fl-num">{Math.round((c.share.straight ?? 0) * 100)} % flat out</span>
        </> : <span className="pit-note">Not measured: {c.reason}.</span>}
      </li>)}</ul>
      <Method m={cpShare}/>
    </Card></>
}
