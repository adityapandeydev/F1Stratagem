import { Hold } from '../motion/Hold'
import { Frames } from '../ui/Frames'
import { useState, type CSSProperties, type ReactNode } from 'react'
import { Link } from 'react-router'
import { api, getJson } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Drawing } from '../ui/Drawing'
import { KIND_SPEEDS } from './cornerKinds'
import { Method } from '../ui/Method'
import { fitCar, fitKinds, fitMatrix, fitRound } from '../methods/car'
import { Empty, Loading } from '../ui/States'
import { Track } from '../components/Track'
import { ChampionshipPicker } from '../championship/ChampionshipPicker'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { eventKey, shortName } from '../seasons/shared'
import { KIND_NAMES, KIND_TONES } from './CarProfileViews'
import { lapSaid, signOf, UNITS, type Unit } from './unit'
import { asksTable, oneCarTable } from './tables'
import type { CircuitMap } from '../api/types/circuit-map'
import type { EventCorners } from '../api/types/event-corners'
import type { FitCircuit, FitEntry, FitRound, SeasonCircuitFit } from '../api/types/season-circuit-fit'
import { tip } from '../ui/tip'

const cfStrengthsTh = '[&:not(:first-child)]:text-center'
const cfLeft = 'upto-1280:pl-3 upto-1280:whitespace-normal'
const cfMatrixTh = 'first:w-33 [&&]:upto-1280:first:w-30.5'
const cfGap = 'p-0 w-3 bg-transparent first:w-33 [&&]:upto-1280:first:w-30.5'
const smallStyle = 'block text-muted text-[12px] leading-[1.4]'
const cfTileDiv = 'gap-2 flex justify-between'
const cfTileDd = 'font-[650] tabular-nums whitespace-nowrap'
const h3Style = 'mb-3 text-[16px] font-bold'
const cfOneH3 = 'mt-6 mb-3 text-[16px] font-bold'
const cfTiles = 'gap-3 grid grid-cols-3 [&&]:upto-600:grid-cols-2'

const KINDS = ['straight', 'slow', 'medium', 'fast'] as const
const TYPES: Record<string, [name: string, what: string]> = {
  slow: ['Slow and twisty', `mostly corners ${KIND_SPEEDS.slow}`],
  stop: ['Stop and go', 'slow corners, long straights'],
  flow: ['Flowing', 'medium and fast corners'],
  flat: ['Flat out', 'mostly full throttle'],
}
const TYPE_ORDER = ['slow', 'stop', 'flow', 'flat']

/** A time against a reference, written as lap times are: minus is quicker. */
const signed = (v: number | null | undefined, digits = 2) => {
  if (v == null) return '–'
  const n = Math.abs(v).toFixed(digits)
  return Number(n) === 0 ? n : (v < 0 ? '−' : '+') + n
}
const heat = (v: number, full: number) => ({ className: 'fl-num v-heat' + (v > 0 ? ' worse' : ''), style: { '--h': Math.min(1, Math.abs(v) / full) } as CSSProperties })

function Name({ e, year }: { e: FitEntry; year: number }) {
  return <span className="pace-team tint" style={colour(e.team.name, year)}><i/>{e.driver ? e.driver.code : teamDisplayName(e.team.name, year)}
    {e.driver && <small>{teamDisplayName(e.team.name, year)}</small>}</span>
}
const KindKey = ({ children }: { children?: ReactNode }) => <p className="pace-legend mt-4">
  {KINDS.map(k => <span key={k}><i className={'cp-key cp-k-' + k}/>{KIND_NAMES[k]}</span>)}{children}</p>

const load = (year: number, asOf: string | undefined, signal: AbortSignal) =>
  getJson<SeasonCircuitFit>(`/api/v1/seasons/${year}/circuit-fit${asOf ? '?as_of=' + asOf : ''}`, signal)

/** Circuit fit: what each car is good at, which circuits that suits on paper, and what happened there. */
export function CircuitFit({ year, round }: { year: number; round?: number }) {
  return <Hold id={round == null ? 'season' : `${year}-${round}`}>{round == null ? <SeasonFit year={year}/> : <RaceFit year={year} round={round}/>}</Hold>
}

const NotMeasured = ({ year }: { year: number }) => <Card className="champ-full" eyebrow="Circuit fit" title={`${year} season`}>
  <Empty>{year < 2018 ? 'Car telemetry starts in 2018.' : 'No dry qualifying session measured yet.'}</Empty></Card>

// ---- the season

function SeasonFit({ year }: { year: number }) {
  const state = useApi(signal => load(year, undefined, signal), [year])
  if (state.status === 'loading') return <Frames of="circuit-fit" year={year}/>
  if (state.status === 'error' || !state.data.cars.length) return <NotMeasured year={year}/>
  return <><Strengths d={state.data}/><Suits d={state.data}/><OneCar key={year} d={state.data}/></>
}

/** Every car or driver in the four kinds of section, in a word, and how much the circuit matters to it. */
function Strengths({ d }: { d: SeasonCircuitFit }) {
  const [who, setWho] = useState<'Cars' | 'Drivers'>('Cars')
  const [view, setView] = useState<'Table' | 'Chart'>('Table')
  const [unit, setUnit] = useState<Unit>('Percent'), sign = signOf(unit), digits = unit === 'Percent' ? 1 : 2
  // in seconds: what each kind of section costs over the season's average lap
  const rows = (who === 'Cars' ? d.cars : d.drivers).map(r => unit === 'Percent' ? r : { ...r, strengths: Object.fromEntries(Object.entries(r.strengths).map(([k, s]) => [k, s && { ...s, vs_field_pct: s.vs_field_pct * d.kind_s[k] / 100 }])) })
  const full = unit === 'Percent' ? 4 : Math.max(.1, ...rows.flatMap(r => KINDS.map(k => Math.abs(r.strengths[k]?.vs_field_pct ?? 0)))) * .7
  const top = Math.max(...rows.map(r => r.spread_s ?? 0), 0.01)
  return <Card className="champ-full" eyebrow={`${d.season} season · qualifying · ${d.sessions} dry session${d.sessions === 1 ? '' : 's'}`} title="Good everywhere, or only in places?"
    actions={<><Segments label="Unit" options={UNITS} value={unit} change={setUnit}/><Segments label="View" options={['Table', 'Chart'] as const} value={view} change={setView}/>
      <Segments label="Show" options={['Cars', 'Drivers'] as const} value={who} change={setWho}/></>}>
    <p className="card-sub">Time spent in each part of the lap against the {who === 'Cars' ? 'median car' : 'median driver, car included'}. Minus is quicker.{unit === 'Seconds' && ` In seconds a lap, on the season's average lap of ${lapSaid(Object.values(d.kind_s).reduce((a, b) => a + b, 0))}.`}</p>
    {view === 'Chart' ? <StrengthDots unit={unit} rows={rows} year={d.season} who={who}/> : <div className="tg-table-wrap"><table className="tg-table vt cf-strengths border-separate w-full [border-spacing:4px]">
      <thead><tr><th className={cfStrengthsTh}>{who === 'Cars' ? 'Car' : 'Driver'}</th>{KINDS.map(k => <th className={cfStrengthsTh} key={k}><i className={'cp-key cp-k-' + k}/>{KIND_NAMES[k]}</th>)}
        <th className={`cf-left ${cfLeft}`}>What it is</th><th className={`cf-left ${cfLeft}`}>How much the circuit matters</th></tr></thead>
      <tbody>{rows.map(r => <tr key={r.driver?.id ?? r.team.id} data-driver={r.driver?.id} data-team={r.driver ? undefined : r.team.id}>
        <td className="border-y-0"><Name e={r} year={d.season}/></td>
        {KINDS.map(k => { const s = r.strengths[k]
          return s ? <td key={k} {...heat(s.vs_field_pct, full)} {...tip({ who: KIND_NAMES[k], big: `${signed(s.vs_field_pct, digits)} ${sign}`, say: `against the field, P${s.rank}`, foot: `${s.sessions} sessions` })}>{signed(s.vs_field_pct, digits)} {sign}<small className="ml-2 text-muted text-[11.5px] font-medium">P{s.rank}</small></td>
            : <td key={k} className="v-none">not measured</td> })}
        <td className="cf-left border-y-0 first:pl-1 upto-1280:pl-3 upto-1280:whitespace-normal upto-1280:min-w-37.5">{r.verdict}</td>
        <td className="cf-left border-y-0 first:pl-1 upto-1280:pl-3 upto-1280:whitespace-normal">{r.spread_s == null ? <small>needs {d.min_sessions + 1} sessions</small>
          : <span className="gap-2 inline-flex items-center tabular-nums whitespace-nowrap"><i className="overflow-hidden rounded-lg w-32.5 h-2 bg-surface-hover [&&]:upto-1280:w-16"><b className="tint rounded-lg block h-full bg-(color:--series)" style={{ ...colour(r.team.name, d.season), width: `${r.spread_s / top * 100}%` }}/></i>{r.spread_s.toFixed(2)} s</span>}</td>
      </tr>)}</tbody>
    </table></div>}
    <Method lead={(view === 'Table' ? 'How much the circuit matters: the circuit that suits it least minus the one that suits it best, in seconds a lap. ' : '') + `Fast corners are few and change most from race to race, so ${view === 'Table' ? 'that column is' : 'those dots are'} the least certain.`} m={fitKinds} c={{ who, min: d.min_sessions }}/>
  </Card>
}

/** The table's figures as a chart: a row per car or driver, the four kinds of section as dots on one scale, the median at 0. */
function StrengthDots({ rows, year, who, unit }: { rows: FitEntry[]; year: number; who: 'Cars' | 'Drivers'; unit: Unit }) {
  const all = rows.flatMap(r => KINDS.flatMap(k => r.strengths[k]?.vs_field_pct ?? []))
  // the marks: whole % or tenths of a second
  const sign = signOf(unit), digits = unit === 'Percent' ? 1 : 2, grain = unit === 'Percent' ? 1 : .1
  const lo = Math.floor(Math.min(0, ...all) / grain), hi = Math.max(Math.ceil(Math.max(0, ...all) / grain), lo + 1)
  const x = (v: number) => (v / grain - lo) / (hi - lo) * 100, step = hi - lo > 24 ? 5 : hi - lo > 10 ? 2 : 1
  const ticks = Array.from({ length: Math.floor(hi / step) - Math.ceil(lo / step) + 1 }, (_, i) => (Math.ceil(lo / step) + i) * step)
  const row = 'gap-4 grid grid-cols-[150px_minmax(0,1fr)_200px] items-center [&&]:upto-960:grid-cols-[104px_minmax(0,1fr)] upto-960:gap-3'
  const tick = 'absolute transform-[translateX(-50%)] text-muted text-[11px] whitespace-nowrap'
  return <div>
    <KindKey/>
    <div className={`${row} mt-3 h-6`} aria-hidden="true"><span/><p className="flex justify-between text-muted text-[11px]"><span>← quicker</span><span>slower →</span></p><span className="upto-960:hidden"/></div>
    <ol>{rows.map(r => {
      const dots = KINDS.flatMap(k => { const v = r.strengths[k]?.vs_field_pct; return v == null ? [] : [{ k, v }] })
      const from = Math.min(...dots.map(d => d.v)), to = Math.max(...dots.map(d => d.v))
      return <li key={r.driver?.id ?? r.team.id} data-driver={r.driver?.id} data-team={r.driver ? undefined : r.team.id} className={`tint ${row} min-h-9.5`} style={colour(r.team.name, year)}>
        <Name e={r} year={year}/>
        <span className="relative h-5.5">
          {ticks.map(t => <i key={t} className={`-inset-y-2 absolute ${t === 0 ? 'w-0.5 -ml-px bg-muted opacity-70' : 'w-px bg-line'}`} style={{ left: `${x(t * grain)}%` }}/>)}
          {dots.length > 1 && <i className="top-[50%] rounded-[2px] absolute h-0.75 -mt-0.5 bg-(color:--series) opacity-55" style={{ left: `${x(from)}%`, width: `${x(to) - x(from)}%` }}/>}
          {dots.map(({ k, v }) => <i key={k} className={`cp-k-${k} top-[50%] size-3.25 -mt-1.75 -ml-1.75 rounded-circle absolute [box-shadow:0_0_0_2px_var(--canvas)]`} style={{ left: `${x(v)}%` }}
            {...tip({ who: KIND_NAMES[k], big: `${signed(v, digits)} ${sign}`, say: `against the field, P${r.strengths[k]!.rank}` })}/>)}
        </span>
        <small className="text-muted text-[12.5px] leading-[1.35] upto-960:hidden">{r.verdict}</small>
      </li> })}</ol>
    <div className={`${row} h-7`} aria-hidden="true"><span/><span className="relative h-4">{ticks.map(t => <small key={t} className={tick + (hi - lo > 6 && t % (2 * step) ? ' upto-600:hidden' : '')} style={{ left: `${x(t * grain)}%` }}>{t === 0 ? `median${who === 'Cars' ? ' car' : ''}` : signed(t * grain, unit === 'Percent' ? 0 : 1) + ' ' + sign}</small>)}</span><span className="upto-960:hidden"/></div>
  </div>
}

/** A fit big enough, as it is shown (to 0.01 s), to say a circuit suits a car or does not. */
const isCall = (d: SeasonCircuitFit, v: number | null | undefined): v is number => v != null && Math.round(Math.abs(v) * 100) >= Math.round(d.clear_s * 100)
/** How often a season's calls pointed the way the results went. */
function held(d: SeasonCircuitFit, rounds: FitRound[], key: 'qualifying_s' | 'race_s'): [right: number, of: number] {
  const calls = rounds.filter(r => isCall(d, r.fit_s) && r[key] != null)
  return [calls.filter(r => r.fit_s! * r[key]! > 0).length, calls.length]
}

const Mix = ({ share }: { share: FitCircuit['share'] }) => <span className="gap-px overflow-hidden rounded-sm flex h-1.25" aria-hidden="true">
  {KINDS.filter(k => share[k]).map(k => <i key={k} className={'cp-k-' + k} style={{ flexGrow: share[k] }}/>)}</span>

/** Every car at every circuit: the fit on paper, the circuits drawn and grouped by type or in round order. */
function Suits({ d }: { d: SeasonCircuitFit }) {
  const [order, setOrder] = useState<'By circuit type' | 'By round'>('By circuit type')
  const measured = d.circuits.filter(c => c.measured), out = d.circuits.filter(c => !c.measured)
  const twice = (c: FitCircuit) => measured.filter(x => x.code === c.code).length > 1
  const share = (c: FitCircuit, k: string) => c.share[k] ?? 0
  const groups: { type: string; circuits: FitCircuit[] }[] = order === 'By round' ? [{ type: '', circuits: measured }]
    : TYPE_ORDER.map(type => { const k = type === 'slow' || type === 'stop' ? 'slow' : 'straight'
      return { type, circuits: measured.filter(c => c.type === type).sort((a, b) => share(b, k) - share(a, k)) } }).filter(g => g.circuits.length)
  const at = new Map(d.cars.map(c => [c.team.id, new Map(c.rounds.map(r => [r.event_key, r.fit_s]))]))
  const all = d.cars.flatMap(c => c.rounds), [qr, q] = held(d, all, 'qualifying_s'), [rr, r] = held(d, all, 'race_s')
  return <Card className="champ-full" eyebrow={`${d.season} season · every car, every circuit`} title="Which circuits suit which car, on paper"
    actions={<Segments label="Order" options={['By circuit type', 'By round'] as const} value={order} change={setOrder}/>}>
    <p className="card-sub">Each car's strengths applied to each circuit's mix of straights and corners: seconds a lap against the same car's own average.
      Teal suits it, rose does not, grey is too small to say. It does not rank the cars: a quick car can be quickest at a circuit that does not suit it.</p>
    <div className="tg-table-wrap"><table className="tg-table vt cf-matrix border-separate w-full [border-spacing:4px] min-w-[1080px] table-fixed [&&]:upto-1280:min-w-[930px]">
      <thead>
        {order === 'By circuit type' && <tr className="cf-groups"><th className={cfMatrixTh}/>{groups.map((g, i) => [i > 0 && <th key={g.type + 'gap'} className={cfGap}/>,
          <th className={cfMatrixTh} key={g.type} colSpan={g.circuits.length}><b className="block text-ink text-[13.5px]">{TYPES[g.type][0]}</b>{g.circuits.length > 2 && <small className="mt-0.75 block text-quiet text-[11px] whitespace-nowrap [.sp-slot_&]:whitespace-normal">{TYPES[g.type][1]}</small>}</th>])}</tr>}
        <tr><th className={cfMatrixTh}/>{groups.map((g, i) => [i > 0 && <th key={g.type + 'gap'} className={cfGap}/>, ...g.circuits.map(c => <th key={c.event.event_key} className={`cf-circuit ${cfMatrixTh}`}>
          <Link className="p-0.5 rounded-lg block hover:bg-surface-hover" to={`/analysis/${d.season}/circuit-fit?race=${c.event.round}`} {...tip(`${c.event.name} · round ${c.event.round} · ${c.place}`)}>
            <Drawing id={c.drawing}/><b className="mb-2 block text-ink text-[11.5px] tracking-[.03em]">{c.code}{twice(c) && <small className="text-[9.5px]"> R{c.event.round}</small>}</b><Mix share={c.share}/></Link></th>)])}</tr>
      </thead>
      <tbody>{d.cars.map(car => <tr key={car.team.id} data-team={car.team.id}><td><Name e={car} year={d.season}/></td>
        {groups.map((g, i) => [i > 0 && <td key={g.type + 'gap'} className="p-0 w-3 bg-transparent first:pl-1 first:w-33 [&&]:upto-1280:first:w-30.5"/>, ...g.circuits.map(c => { const v = at.get(car.team.id)!.get(c.event.event_key)
          return v == null ? <td key={c.event.event_key} className="v-none" {...tip({ why: `Needs ${d.min_sessions} other dry qualifying sessions.` })}/>
            : <td key={c.event.event_key} {...isCall(d, v) ? heat(v, .35) : { className: 'fl-num text-quiet' }} {...tip({ who: teamDisplayName(car.team.name, d.season), side: c.place, big: `${signed(v)} s`, say: isCall(d, v) ? 'a lap, on paper' : 'a lap, on paper: too small to say' })}>{signed(v).replace('0.', '.')}</td> })])}
      </tr>)}</tbody>
    </table></div>
    <KindKey><span>The bar under a circuit: each kind's share of the lap time</span></KindKey>
    <Method m={fitMatrix} c={{ clear: d.clear_s }} lead={q > 0 && r > 0 ? <>On paper is not a forecast. This season {qr} of {q} calls were right in qualifying and {rr} of {r} in the races; half would be chance.</>
      : 'On paper is not a forecast, and no car stands out enough at any circuit this season to make a call.'} notes={out.map(c => [`${c.place} has no column`, c.reason.charAt(0).toUpperCase() + c.reason.slice(1).replace(/\.?$/, '.')] as const)}/>
  </Card>
}

/** One car: where it gains against its own lap, the circuits that suit it most and least, and whether that held up. */
function OneCar({ d }: { d: SeasonCircuitFit }) {
  const [team, setTeam] = useState<string | null>(null)
  // the car the circuit matters to most, until the reader picks one
  const car = d.cars.find(c => c.team.id === team) ?? d.cars.reduce((a, b) => (b.spread_s ?? 0) > (a.spread_s ?? 0) ? b : a)
  const name = teamDisplayName(car.team.name, d.season)
  const fits = car.rounds.filter(r => r.fit_s != null).sort((a, b) => a.fit_s! - b.fit_s!)
  const circuit = new Map(d.circuits.map(c => [c.event.event_key, c]))
  const n = Math.min(3, Math.floor(fits.length / 2)), calls = fits.filter(r => isCall(d, r.fit_s)), suits = calls.filter(r => r.fit_s! < 0).slice(0, 3), not = calls.filter(r => r.fit_s! > 0).slice(-3).reverse()
  const none = <p className={smallStyle}>None by {d.clear_s.toFixed(2)} s a lap or more; anything smaller is too small to say.</p>
  const [unit, setUnit] = useState<Unit>('Percent'), f = (k: string) => unit === 'Percent' ? 1 : d.kind_s[k] / 100
  const own = (k: string) => { const s = car.strengths[k]; return s && { own: s.own_pct * f(k), lo: s.lo80_pct == null ? null : s.lo80_pct * f(k), hi: s.hi80_pct == null ? null : s.hi80_pct * f(k) } }
  const max = Math.max(unit === 'Percent' ? 1 : .05, ...KINDS.map(k => { const s = own(k); return s ? Math.max(Math.abs(s.own), Math.abs(s.lo ?? 0), Math.abs(s.hi ?? 0)) : 0 }))
  const x = (v: number) => 50 + v / max * 50
  const tile = (r: FitRound) => { const c = circuit.get(r.event_key)!
    return <Link key={r.event_key} className="cf-tile px-4 py-3 gap-x-3 gap-y-1 rounded-2xl border border-line bg-surface-2 grid grid-cols-[74px_minmax(0,1fr)] items-center transition-[border-color] duration-200 hover:border-muted [&&]:upto-1280:p-3 [&&]:upto-1280:grid-cols-[52px_minmax(0,1fr)]" to={`/analysis/${d.season}/circuit-fit?race=${c.event.round}`}>
      <Drawing id={c.drawing}/><div><b className="block text-[15px] [&&]:upto-1280:text-[14px]">{c.place}</b><small className={smallStyle}>{TYPES[c.type]?.[0]}</small></div>
      <dl className="mt-2 gap-1 col-span-full grid text-[13px]"><div className={cfTileDiv}><dt className="text-muted">On paper</dt><dd className={`${cfTileDd} ${r.fit_s! < 0 ? 'v-better' : 'v-worse'}`}>{signed(r.fit_s)} s</dd></div>
        <div className={cfTileDiv}><dt className="text-muted">Qualifying was</dt><dd className={cfTileDd}>{signed(r.qualifying_s)}{r.qualifying_s != null && ' s'}</dd></div>
        <div className={cfTileDiv}><dt className="text-muted">Race pace was</dt><dd className={cfTileDd}>{signed(r.race_s)}{r.race_s != null && ' s'}</dd></div></dl></Link> }
  return <Card className="champ-full" eyebrow={`${d.season} season · one car`} title={`${name}: ${car.verdict.charAt(0).toLowerCase() + car.verdict.slice(1)}`} table={oneCarTable(car, d)}
    actions={<div className="analysis-pickers gap-2 flex flex-wrap items-center"><Segments label="Unit" options={UNITS} value={unit} change={setUnit}/><ChampionshipPicker docked={false} label="Car" caption={name} value={car.team.id}
      options={d.cars.map(c => ({ id: c.team.id, label: teamDisplayName(c.team.name, d.season) })).sort((a, b) => a.label.localeCompare(b.label))} onChange={setTeam}/></div>}>
    {!n ? <Empty>The circuits that suit it need {d.min_sessions + 1} dry qualifying sessions.</Empty> : <div className="gap-12 grid grid-cols-[minmax(0,.8fr)_minmax(0,1.2fr)] [&&]:upto-1080:gap-6 [&&]:upto-1080:grid-cols-[minmax(0,1fr)]">
      <div>
        <h3 className={h3Style}>Where it gains, against its own lap</h3>
        <p className="card-sub mt-0">Time gained or lost in each part of the lap once the car's overall speed is taken out. The line is the 80 % range.{unit === 'Seconds' && ' In seconds a lap, on the season\'s average lap.'}</p>
        <ul className="gap-4 grid text-[14px]">{KINDS.map(k => { const s = own(k)
          return <li className="gap-3 grid grid-cols-[118px_minmax(0,1fr)_64px] items-center [&&]:upto-600:gap-2 [&&]:upto-600:grid-cols-[96px_minmax(0,1fr)_56px]" key={k}><span>{KIND_NAMES[k]}</span>{s ? <><div className="rounded-lg relative h-6.5 bg-surface-2"><i className="left-[50%] -inset-y-1 absolute w-px bg-muted"/><b className={'inset-y-1.25 rounded-[5px] absolute transition-[left,width] duration-450 cp-k-' + k} style={{ left: `${Math.min(50, x(s.own))}%`, width: `${Math.abs(s.own) / max * 50}%` }}/>
            {s.lo != null && s.hi != null && <em className="top-3 rounded-[2px] absolute h-0.5 bg-ink transition-[left,width] duration-450" style={{ left: `${x(s.lo)}%`, width: `${x(s.hi) - x(s.lo)}%` }}/>}</div>
            <strong className="text-right tabular-nums">{signed(s.own, unit === 'Percent' ? 1 : 2)} {signOf(unit)}</strong></> : <small>not measured</small>}</li> })}</ul>
        <p className="mr-19.5 ml-33 mt-2 mb-0 flex justify-between text-quiet text-[12px] upto-600:mt-2 upto-600:mb-0 [&&]:upto-600:mr-16.5 [&&]:upto-600:ml-26.5"><span>← quicker</span><span>slower →</span></p>
        <h3 className={cfOneH3}>Did it hold up?</h3>
        <div className="gap-3 grid grid-cols-2">{([['Qualifying', 'qualifying_s'], ['Race', 'race_s']] as const).map(([label, key]) => { const [a, b] = held(d, car.rounds, key)
          return <div className="px-4 py-3 rounded-2xl border border-line bg-surface-2" key={key}><small className={smallStyle}>{label}</small><p className="my-0.5 text-[30px] font-light tabular-nums">{a}<em className="text-[16px] not-italic text-muted"> of {b}</em></p><span className={smallStyle}>circuits went the way its strengths said</span></div> })}</div>
      </div>
      <div>
        <h3 className={h3Style}>Circuits that suit it most</h3>{suits.length ? <div className={cfTiles}>{suits.map(tile)}</div> : none}
        <h3 className={cfOneH3}>and least</h3>{not.length ? <div className={cfTiles}>{not.map(tile)}</div> : none}
      </div>
    </div>}
    <Method lead="On paper comes from the car's strengths alone. The other two are what happened there, against the car's own season average: set-up, weather, upgrades and the driver's lap all add to it, so one weekend can go the other way." m={fitCar} c={{ clear: d.clear_s }}/>
  </Card>
}

// ---- one race

function RaceFit({ year, round }: { year: number; round: number }) {
  const key = eventKey(year, round)
  const state = useApi(signal => load(year, key, signal), [year, key])
  if (state.status === 'loading') return <Frames of="circuit-fit-race" year={year}/>
  const c = state.status === 'ok' ? state.data.circuits.find(x => x.event.event_key === key) : undefined
  if (state.status === 'error' || !c) return <Card className="champ-full" eyebrow="Circuit fit" title="This race">
    <Empty>{year < 2018 ? 'Car telemetry starts in 2018.' : 'Not measured for this race.'}</Empty></Card>
  return <><Asks d={state.data} c={c}/><Outcome d={state.data} c={c}/></>
}

/** What the circuit asks of a car: its lap coloured by kind of section, the mix against the average circuit, the most similar ones. */
function Asks({ d, c }: { d: SeasonCircuitFit; c: FitCircuit }) {
  const key = c.event.event_key
  const lap = useApi(signal => c.measured ? api.corners(key, 'qualifying', signal) : Promise.resolve(null), [key, c.measured])
  const map = useApi(signal => getJson<CircuitMap>(`/api/v1/circuits/${c.event.circuit_id}/map?event=${key}`, signal), [c.event.circuit_id, key])
  const distance = (x: FitCircuit) => Math.hypot(...KINDS.map(k => (x.share[k] ?? 0) - (c.share[k] ?? 0)))
  const like = d.circuits.filter(x => x.measured && x.event.circuit_id !== c.event.circuit_id).sort((a, b) => distance(a) - distance(b)).slice(0, 4)
  return <Card className="champ-full" eyebrow={`Round ${c.event.round} · ${shortName(c.event.name)}`} title={`What ${c.place} asks of a car`} table={asksTable(c.share, d.mean_share)}>
    {!c.measured ? <Empty>Not measured: {c.reason}.</Empty> : <div className="cf-asks gap-12 grid grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] items-center [&&]:upto-1080:gap-6 [&&]:upto-1080:grid-cols-[minmax(0,1fr)]">
      <div>{map.status === 'loading' || lap.status === 'loading' ? <Loading shape="map"/>
        : map.status === 'ok' && lap.status === 'ok' && lap.data ? <KindMap map={map.data} lap={lap.data}/> : <Drawing id={c.drawing} className="large"/>}</div>
      <div>
        <h3 className={h3Style}>{TYPES[c.type][0]}: {TYPES[c.type][1]}</h3>
        <ul className="gap-4 grid text-[14px]">{KINDS.map(k => <li className="gap-3 grid grid-cols-[140px_minmax(0,1fr)_46px] items-center" key={k}><span><i className={'cp-key cp-k-' + k}/>{KIND_NAMES[k]}</span>
          <div className="rounded-lg relative h-2.5 bg-surface-2"><b className={'right-auto left-0 inset-y-0 rounded-lg absolute cp-k-' + k} style={{ width: `${(c.share[k] ?? 0) * 100}%` }}/>{d.sessions > 1 && <em className="-inset-y-1 absolute w-0.5 bg-ink" style={{ left: `${(d.mean_share[k] ?? 0) * 100}%` }}/>}</div>
          <strong className="text-right tabular-nums">{Math.round((c.share[k] ?? 0) * 100)} %</strong></li>)}</ul>
        <p className="dir-foot">Share of the quickest lap's time.{d.sessions > 1 && ' The tick is the average circuit of the season so far.'}</p>
        {like.length > 0 && <><h3 className={h3Style}>Most like it so far this season</h3>
          <div className="cf-like gap-2 grid grid-cols-4 [&&]:upto-600:grid-cols-2">{like.map(x => <Link className="p-2 rounded-xl border border-line text-center text-[12px] transition-[border-color] duration-200 hover:border-muted" key={x.event.event_key} to={`/analysis/${d.season}/circuit-fit?race=${x.event.round}`}><Drawing id={x.drawing}/><b>{x.place}</b></Link>)}</div></>}
      </div>
    </div>}
  </Card>
}

/** The layout's road coloured by kind of section, every turn numbered. */
function KindMap({ map, lap }: { map: CircuitMap; lap: EventCorners }) {
  const length = lap.length_m ?? map.length_m
  return <Track map={map} label="Circuit map: straights, slow, medium and fast corners" stretches={lap.sections.map(s => ({ id: s.index, from: s.start_m / length, to: Math.min(1, s.end_m / length), tone: KIND_TONES[s.kind],
    tip: s.kind === 'straight' ? 'Straight' : `${s.kind[0].toUpperCase()}${s.kind.slice(1)} corner${s.turns.length > 1 ? 's' : ''}` }))}/>
}

const FULL = 0.5
function Bar({ v, team, year, soft }: { v: number | null; team: string; year: number; soft?: boolean }) {
  const w = v == null ? 0 : Math.min(50, Math.abs(v) / FULL * 50)
  return <div className={'cf-bar overflow-hidden rounded-md relative h-4 bg-surface-2' + (soft ? ' soft' : '')}><i className="left-[50%] inset-y-0 absolute w-px bg-muted"/>{v != null && <b className="tint inset-y-0.75 rounded-sm absolute bg-(color:--series) [.cf-bar.soft_&]:opacity-55" style={{ ...colour(team, year), left: `${v < 0 ? 50 - w : 50}%`, width: `${w}%` }}/>}</div>
}

/** Every car at this circuit: on paper from its earlier races, then qualifying and race pace as they were. */
function Outcome({ d, c }: { d: SeasonCircuitFit; c: FitCircuit }) {
  const rows = d.cars.flatMap(car => { const r = car.rounds.find(r => r.event_key === c.event.event_key); return r ? [{ car, r }] : [] })
  const paper = rows.some(x => x.r.fit_s != null)
  if (paper) rows.sort((a, b) => (a.r.fit_s ?? 99) - (b.r.fit_s ?? 99))
  const eyebrow = `Round ${c.event.round} · ${c.place}`, title = 'Who it suits, and what happened'
  if (!rows.some(x => x.r.fit_s != null || x.r.qualifying_s != null || x.r.race_s != null)) return <Card className="champ-full" eyebrow={eyebrow} title={title}>
    <Empty>Too early in the season: a car's own average needs {d.min_sessions} races, and its strengths {d.min_sessions} dry qualifying sessions before this one.</Empty></Card>
  return <Card className="champ-full" eyebrow={eyebrow} title={title}>
    <p className="card-sub">Seconds a lap against each car's own average up to this race. Left of the line is quicker than usual.</p>
    <div className="tg-table-wrap"><table className="tg-table cf-outcome w-full min-w-[760px]">
      <thead><tr><th>Car</th><th colSpan={2} {...tip({ who: 'On paper', text: 'From the car\'s strengths at the races before this one and this circuit\'s mix of straights and corners. Not a forecast.' })}>On paper</th><th colSpan={2}>Qualifying was</th><th colSpan={2}>Race pace was</th></tr></thead>
      <tbody>{rows.map(({ car, r }) => <tr key={car.team.id} data-team={car.team.id}><td><Name e={car} year={d.season}/></td>
        {[r.fit_s, r.qualifying_s, r.race_s].flatMap((v, i) => [<td key={i + 'b'} className="pr-2.5 w-[20%]"><Bar v={v} team={car.team.name} year={d.season} soft={i > 0}/></td>,
          <td key={i + 'n'} className={'fl-num' + (i ? ' cf-soft' : v != null && !isCall(d, v) ? ' text-quiet' : '')} {...tip(!i && v != null && !isCall(d, v) && 'Too small to say')}>{signed(v)}</td>])}</tr>)}</tbody>
    </table></div>
    <Method m={fitRound} c={{ full: FULL, clear: d.clear_s }} lead={paper && "On paper uses only the car's strengths at the races before this one, with this circuit's mix of straights and corners. It is not a forecast: set-up, weather, upgrades and the driver's lap all add to what happened."}
      notes={[!paper && ['No figure on paper', c.measured ? `A car's strengths need ${d.min_sessions} dry qualifying sessions before this race.` : c.reason.charAt(0).toUpperCase() + c.reason.slice(1).replace(/\.?$/, '.')]]}/>
  </Card>
}
