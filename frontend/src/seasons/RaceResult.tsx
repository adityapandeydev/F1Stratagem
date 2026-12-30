import { useState, type CSSProperties, type ReactNode } from 'react'
import { Link } from 'react-router'
import { ordinal } from '../analysis/Tyre'
import type { EventQualifying } from '../api/types/event-qualifying'
import type { EventResults, ResultRow } from '../api/types/event-results'
import { colour, fmt } from '../championship/standings'
import { raceResult } from '../methods/history'
import { sheet } from '../share/sheet'
import { teamDisplayName } from '../theme/teamColours'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { Empty, ErrorState, Loading } from '../ui/States'
import { tip } from '../ui/tip'
import { fullName, qualifyingPath, resultsPath, useCachedJson } from './shared'

/** One car's race. Until 1957 drivers could share a car: they stand on one row. */
type Car = { rows: ResultRow[]; team: string; name: string; short: string; place: number | null; mark: string; grid: number | null; start: number | null
  /** behind the winner, in ms, on the same lap */ behind: number | null; down: number; says: string; points: string }

const RAN = /^(Finished|Lapped|\+\d+ Laps?)$/
const laps = (n: number) => `${n} lap${n === 1 ? '' : 's'}`

/** "1:21:08.429"; the oldest races are timed to the second or the tenth. */
function clock(ms: number) {
  const s = Math.floor(ms / 1000), two = (n: number) => String(n).padStart(2, '0'), part = ms % 1000
  return `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}${part ? '.' + String(part).padStart(3, '0') : ''}`
}

function carsOf(rows: ResultRow[], season: number): Car[] {
  const cars: ResultRow[][] = []
  for (const r of rows) { const last = cars.at(-1); if (last && r.position != null && last[0].position === r.position) last.push(r); else cars.push([r]) }
  const win = rows[0]
  return cars.map(rows => {
    const r = rows[0], runs = /^\d+$/.test(r.position_text), down = runs && win.laps && r.laps ? win.laps - r.laps : 0
    const behind = runs && !down && r.time_ms != null && win.time_ms != null ? r.time_ms - win.time_ms : null
    const status = r.status ?? '', stopped = status === 'Retired' || !status ? 'Retired' : status
    return { rows, team: teamDisplayName(r.constructor.name, season), name: rows.map(x => rows.length > 1 ? x.driver.family_name : fullName(x.driver)).join(' / '),
      short: rows.map(x => x.driver.family_name).join(' / '), place: runs ? Number(r.position_text) : null,
      mark: runs ? r.position_text : r.position_text === 'D' ? 'DSQ' : r.position_text === 'W' ? 'DNS' : status === 'Not classified' ? 'NC' : 'DNF',
      grid: r.grid, start: r.grid === 0 ? cars.length : r.grid, behind, down,
      says: r === win ? (r.time_ms != null ? clock(r.time_ms) : r.time ?? laps(r.laps ?? 0))
        : runs ? [down ? `${laps(down)} down` : r.time ?? '', RAN.test(status) ? '' : status.toLowerCase()].filter(Boolean).join(' · ') || 'no time published'
        : r.laps == null || r.position_text === 'D' || r.position_text === 'W' ? stopped : r.laps ? `${stopped}${stopped === 'Retired' ? '' : ','} after ${laps(r.laps)}` : `${stopped}${stopped === 'Retired' ? '' : ','} on lap 1`,
      points: rows.some(x => x.points) ? rows.map(x => fmt(x.points ?? 0)).join(' / ') : '–' }
  })
}

type Best = { mark: string; name: string; sub: string; big: string; side?: string; team: string }

/** The three best of a session as cards in their team's colour, the first one larger. */
function Podium({ best, season }: { best: Best[]; season: number }) {
  return <div className="gap-4 grid grid-cols-[1.55fr_1fr_1fr] upto-900:grid-cols-2 upto-560:gap-2">
    {best.map((b, i) => <section key={i} style={colour(b.team, season)} className="tint px-6 py-6 rounded-3xl border border-line flex flex-col relative overflow-hidden min-h-47.5 [background:linear-gradient(150deg,color-mix(in_srgb,var(--series)_48%,transparent),color-mix(in_srgb,var(--series)_7%,transparent)_62%),var(--glass)] light:[background:linear-gradient(150deg,color-mix(in_srgb,var(--series)_34%,transparent),color-mix(in_srgb,var(--series)_5%,transparent)_62%),var(--glass)] shadow-(--card-shadow) first:upto-900:col-span-2 upto-560:px-4 upto-560:py-4 upto-560:min-h-37">
      <p className="eyebrow [&&]:text-ink opacity-75">{b.mark}</p>
      <h2 className={`mt-2 font-[720] leading-[1.05] tracking-[-.035em] ${i ? 'text-[clamp(19px,1.75vw,25px)]' : 'text-[clamp(28px,2.9vw,42px)]'}`}>{b.name}</h2>
      <p className="mt-1 text-muted text-[14px] upto-560:text-[12.5px]">{b.sub}</p>
      <p className={`mt-auto pt-3 font-light tracking-[-.03em] tabular-nums ${i ? 'text-[clamp(20px,1.95vw,28px)]' : 'text-[clamp(28px,2.65vw,38px)]'}`}>{b.big}{b.side && <span className="ml-2.5 text-muted text-[14px] font-normal tracking-normal">{b.side}</span>}</p>
      <i aria-hidden="true" className="not-italic absolute right-5 -bottom-8.5 text-[180px] font-extralight tracking-[-.06em] leading-none opacity-15 pointer-events-none upto-560:text-[120px] upto-560:-bottom-5 upto-560:right-3">{i + 1}</i>
    </section>)}
  </div>
}

const MARKS = ['Winner', 'Second', 'Third']
const from = (c: Car) => c.grid === 0 ? 'started from the pit lane' : c.grid ? `started ${ordinal(c.grid)}` : ''
const ended = (c: Car) => c.place === 1 ? 'won the race' : c.place ? `finished ${ordinal(c.place)}` : c.mark === 'DSQ' ? 'disqualified' : c.mark === 'DNS' ? 'did not start' : c.mark === 'NC' ? 'not classified' : 'did not finish'
const names = (all: Car[]) => all.length > 3 ? `${all.length} drivers` : all.map(c => c.short).join(', ')

function Fact({ label, children, sub }: { label: string; children: ReactNode; sub: ReactNode }) {
  return <div className="px-6 py-4 min-w-0 border-line [&+&]:border-l upto-900:odd:border-l-0 upto-900:nth-[n+3]:border-t upto-560:px-4"><p className="eyebrow [&&]:text-[10.5px]">{label}</p>
    <b className="mt-0.75 block text-[17px] font-[650] upto-560:text-[15px]">{children}</b><small className="text-muted text-[12.5px]">{sub}</small></div>
}

/** What else the race is remembered by: pole, the fastest lap, the drive through the field, the cars that did not make it. */
function Facts({ cars, pole, sprint }: { cars: Car[]; pole?: { id: string; name: string }; sprint: boolean }) {
  const first = pole && cars.find(c => c.rows.some(r => r.driver.id === pole.id)), front = cars.find(c => c.grid === 1)
  const quick = cars.flatMap(c => c.rows).find(r => r.fastest_lap?.rank === 1)
  const made = (c: Car) => c.place && c.start ? c.start - c.place : 0, most = Math.max(0, ...cars.map(made)), movers = most ? cars.filter(c => made(c) === most) : []
  const out = cars.filter(c => c.mark === 'DNF' || c.mark === 'NC'), dsq = cars.filter(c => c.mark === 'DSQ').length, dns = cars.filter(c => c.mark === 'DNS').length
  const also = [dsq && `${dsq} disqualified`, dns && `${dns} did not start`].filter(Boolean).join(', ')
  return <section className="rounded-3xl border border-line grid grid-cols-4 bg-surface-2 upto-900:grid-cols-2" aria-label="The race in four facts">
    {pole ? <Fact label="Pole position" sub={first ? ended(first) : 'did not start the race'}>{pole.name}</Fact>
      : <Fact label={sprint ? 'First on the grid' : 'Pole position'} sub={front ? ended(front) : 'no grid published'}>{front?.name ?? '–'}</Fact>}
    <Fact label="Fastest lap" sub={quick ? <span className="text-(color:--fastest) font-bold">{quick.fastest_lap!.time}</span> : 'not published for this race'}>{quick ? fullName(quick.driver) : '–'}</Fact>
    <Fact label="Most places made" sub={movers.length === 1 ? movers[0].grid ? `${ordinal(movers[0].grid)} to ${ordinal(movers[0].place!)}` : `pit lane to ${ordinal(movers[0].place!)}` : movers.length ? `${most} places each` : 'nobody finished ahead of their grid place'}>
      {movers.length === 1 ? movers[0].name : movers.length ? names(movers) : '–'}</Fact>
    <Fact label="Did not finish" sub={also ? `${out.length ? 'and ' : ''}${also}` : out.length ? names(out) : 'every car made it to the flag'}>{out.length ? `${out.length} car${out.length === 1 ? '' : 's'}` : 'None'}</Fact>
  </section>
}

const HEAD = 'text-quiet text-[11px] font-bold tracking-[.1em] uppercase'

/** Every car from its place on the grid to its row in the classification. */
function GridToFlag({ cars, season }: { cars: Car[]; season: number }) {
  const [on, setOn] = useState<number | null>(null)
  const last = Math.max(0, ...cars.map(c => c.grid ?? 0)), pits = cars.filter(c => c.grid === 0)
  const slot = (c: Car) => c.grid ? c.grid - 1 : c.grid === 0 ? last + pits.indexOf(c) : null
  const slots = [...new Set(cars.map(slot))].filter(s => s != null).sort((a, b) => a - b), n = Math.max(cars.length, last + pits.length)
  const far = Math.max(1, ...cars.map(c => c.behind ?? 0)), lapped = cars.some(c => c.down > 0), lap = cars.some(c => c.rows.some(r => r.fastest_lap?.time))
  const cols = { '--cols': `44px minmax(150px,1fr) minmax(0,2.1fr) 58px${lap ? ' 88px' : ''} 60px` } as CSSProperties
  const row = 'px-4 gap-x-2 grid items-center grid-cols-(--cols) upto-700:px-2 upto-700:gap-x-2 upto-700:grid-cols-[23px_minmax(0,1fr)_32px_28px]'
  return <div data-least="980" className="[--row:35px] [--lines:236px] upto-1080:[--lines:150px] upto-700:[--row:46px] upto-700:[--lines:72px]" style={cols}>
    <div className={`${row} ml-(--lines) mb-2 relative`}>
      <span className={`${HEAD} absolute -left-(--lines)`}>Grid</span><span className={HEAD}>Finish</span><span/>
      <span className={`${HEAD} upto-700:hidden`}>Behind the winner</span><span className={`${HEAD} text-right upto-700:[font-size:0]`}>Places</span>
      {lap && <span className={`${HEAD} text-right upto-700:hidden`}>Best lap</span>}<span className={`${HEAD} text-right upto-700:tracking-normal`}>Points</span>
    </div>
    <div className="relative" style={{ height: `calc(var(--row) * ${n})` }} onPointerLeave={() => setOn(null)}>
      <svg className="absolute top-0 left-9.5 w-[calc(var(--lines)-46px)] h-full upto-700:left-6.5 upto-700:w-[calc(var(--lines)-32px)]" viewBox={`0 0 100 ${n}`} preserveAspectRatio="none" aria-hidden="true">
        {cars.map((c, i) => { const s = slot(c); return s != null && <path key={i} className="tint transition-opacity duration-200" style={colour(c.rows[0].constructor.name, season)} d={`M0 ${s + .5}C45 ${s + .5} 55 ${i + .5} 100 ${i + .5}`} fill="none" stroke="var(--series)" vectorEffect="non-scaling-stroke"
          strokeWidth={on === i || i < 3 ? 4 : 2.4} strokeDasharray={c.place ? undefined : '3 5'} opacity={on != null ? on === i ? 1 : .12 : !c.place ? .32 : i < 3 ? 1 : .75}/> })}
      </svg>
      {slots.map(s => { const c = cars.find(c => slot(c) === s)!; return <span key={s} style={{ ...colour(c.rows[0].constructor.name, season), top: `calc(var(--row) * ${s + .5})` }} className="tint absolute left-0 w-10.5 -translate-y-1/2 gap-2 flex items-center justify-end text-muted text-[12.5px] tabular-nums upto-700:w-7.5 upto-700:gap-1 upto-700:text-[11px]">
        {c.grid || 'Pit'}<i className="size-2.25 flex-none rounded-circle bg-(--series) upto-700:size-1.75" style={{ opacity: c.place ? 1 : .45 }}/></span> })}
      <ol className="ml-(--lines)">{cars.map((c, i) => {
        const r = c.rows[0], best = c.rows.map(x => x.fastest_lap).find(l => l?.time), change = c.place && c.start ? c.start - c.place : null, out = !c.place
        const p = i === 0 ? 0 : c.down ? 1 : c.behind != null ? c.behind / far * (lapped ? .94 : 1) : null
        return <li key={i} data-driver={c.rows.length === 1 ? r.driver.id : undefined} style={colour(r.constructor.name, season)} onPointerEnter={() => setOn(i)} className="tint h-(--row) py-0.5">
          <div className={`${row} h-full rounded-lg transition-colors duration-150 ${on === i ? 'bg-surface-hover' : i < 3 ? 'bg-surface' : 'bg-surface-2'}`}
            {...tip({ who: c.name, side: c.team, rows: [['Started', c.grid === 0 ? 'Pit lane' : c.grid ? ordinal(c.grid) : 'not published'], ['Laps', r.laps ?? '–'], ...(best ? [['Best lap', best.time!] as const] : []), ['Result', c.says]] })}>
            <b className={`text-[14px] tabular-nums ${i < 3 ? 'font-[750]' : 'font-semibold'} ${out ? 'text-muted upto-700:text-[10.5px]' : ''}`}>{c.mark}</b>
            <span className={`gap-2 flex items-center min-w-0 upto-700:gap-2 ${out ? 'opacity-65 upto-700:col-span-2' : ''}`}><i className="flex-none w-1 h-4 rounded-[2px] bg-(--series) upto-700:h-7"/>
              <span className="min-w-0 grid"><span className={`truncate text-[14px] ${i < 3 ? 'font-bold' : 'font-semibold'}`}>{c.rows.map((x, k) => <span key={k}>{k > 0 && ' / '}<Link className="hover:underline underline-offset-3" to={`/history/drivers/${x.driver.id}`}>{c.rows.length > 1 ? x.driver.family_name : <><span className="upto-700:hidden">{x.driver.given_name} </span>{x.driver.family_name}</>}</Link></span>)}</span>
                <small className="hidden truncate text-muted text-[11.5px] tabular-nums upto-700:block">{c.says}</small></span></span>
            {p != null ? <span className="gap-2 flex items-center upto-700:hidden"><i className="flex-none h-1.5 min-w-0.75 rounded-[3px] bg-(--series) opacity-85" style={{ width: `calc((100% - 150px) * ${p.toFixed(4)})` }}/>
              <span className={`truncate text-[13px] tabular-nums ${i ? 'font-[550]' : 'font-bold'}`}>{c.says}</span></span>
              : <span className="truncate text-muted text-[13px] upto-700:hidden">{c.says}</span>}
            <b className={`text-right text-[13px] tabular-nums ${change ? change > 0 ? 'text-better' : 'text-worse' : 'text-quiet'} ${out ? 'upto-700:hidden' : ''}`}>{change == null ? '' : change ? <>{change > 0 ? '▲' : '▼'} {Math.abs(change)}</> : 'same'}</b>
            {lap && <span className={`text-right text-[13px] tabular-nums upto-700:hidden ${best?.rank === 1 ? 'text-(color:--fastest) font-bold' : 'text-muted'}`}>{best?.time ?? '–'}</span>}
            <b className="text-right text-[14px] tabular-nums whitespace-nowrap">{c.points}</b>
          </div></li> })}</ol>
    </div>
  </div>
}

type At = { season: number; keyed: string; link: ReactNode }

/** A race or a sprint: who stood on the podium, four facts, and every car from the grid to the flag. */
export function RaceResult({ season, keyed, session, link }: At & { session: 'race' | 'sprint' }) {
  const state = useCachedJson<EventResults>(resultsPath(keyed, session)), quali = useCachedJson<EventQualifying>(qualifyingPath(keyed))
  if (state.status === 'loading') return <Card><Loading shape="table" rows={20}/></Card>
  if (state.status === 'error' || !state.data.results.length) return <Card eyebrow="Classification" title="From the grid to the flag">{state.status === 'ok' || state.error.status === 404 ? <Empty>No {session} classification published.</Empty>
    : <ErrorState message="The classification could not be loaded." retry={() => location.reload()}/>}</Card>
  const cars = carsOf(state.data.results, season), first = quali.status === 'ok' && session === 'race' ? quali.data.results.find(r => r.position === 1) : undefined
  const best = cars.filter(c => c.place).slice(0, 3)
  return <>
    <Podium season={season} best={best.map((c, i) => ({ mark: MARKS[i], name: c.name, team: c.rows[0].constructor.name, sub: [c.team, from(c)].filter(Boolean).join(' · '), big: c.says, side: i ? undefined : laps(c.rows[0].laps ?? 0) }))}/>
    <Facts cars={cars} pole={first && { id: first.driver.id, name: fullName(first.driver) }} sprint={session === 'sprint'}/>
    <Card eyebrow="Classification" title="From the grid to the flag" actions={link} table={sheet(cars, { Finish: c => c.mark, Driver: c => c.name, Team: c => c.team, Grid: c => c.grid === 0 ? 'pit lane' : c.grid, Laps: c => c.rows[0].laps,
      'Time, gap or reason': c => c.says, 'Places made': c => c.place && c.start ? c.start - c.place : null, 'Best lap': c => c.rows.map(r => r.fastest_lap?.time).find(Boolean), Points: c => c.points === '–' ? 0 : c.rows.length > 1 ? c.points : Number(c.rows[0].points) })}>
      <GridToFlag cars={cars} season={season}/>
      <Method m={raceResult}/>
    </Card>
  </>
}

/** Qualifying: the three quickest and every driver's times. */
export function QualifyingResult({ season, keyed, link }: At) {
  const state = useCachedJson<EventQualifying>(qualifyingPath(keyed)), race = useCachedJson<EventResults>(resultsPath(keyed, 'race'))
  if (state.status === 'loading') return <Card><Loading shape="table" rows={20}/></Card>
  if (state.status === 'error') return <Card eyebrow="Qualifying" title="Every driver's times">{state.error.status === 404 ? <Empty>No qualifying classification published for this race.</Empty>
    : <ErrorState message="Qualifying could not be loaded." retry={() => location.reload()}/>}</Card>
  const rows = state.data.results, parts = (['q1', 'q2', 'q3'] as const).filter(q => rows.some(r => r[q])), cars = race.status === 'ok' ? carsOf(race.data.results, season) : []
  return <>
    <Podium season={season} best={rows.filter(r => r.position != null).slice(0, 3).map((r, i) => { const c = cars.find(c => c.rows.some(x => x.driver.id === r.driver.id))
      return { mark: i ? MARKS[i] : 'Pole position', name: fullName(r.driver), team: r.constructor.name, sub: [teamDisplayName(r.constructor.name, season), c && ended(c)].filter(Boolean).join(' · '), big: r.q3 ?? r.q2 ?? r.q1 ?? 'No time' } })}/>
    <Card eyebrow="Qualifying" title="Every driver's times" actions={link}>
      <div className="overflow-auto [scrollbar-width:thin]"><table className="standings-table race-table rows-pill">
        <thead><tr><th>Pos</th><th>Driver</th><th>Team</th>{parts.map(q => <th key={q}>{parts.length === 1 ? 'Time' : q.toUpperCase()}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={r.driver.id + i} data-driver={r.driver.id} className="standing-row tint" style={colour(r.constructor.name, season)}>
          <td>{r.position ?? '–'}</td>
          <td><div className="gap-2 flex items-center font-[650]"><i className="rounded-[3px] w-1 h-6.5 bg-(color:--series)"/>{fullName(r.driver)}</div></td>
          <td>{teamDisplayName(r.constructor.name, season)}</td>
          {parts.map(q => <td key={q}>{r[q] ?? '–'}</td>)}
        </tr>)}</tbody>
      </table></div>
    </Card>
  </>
}
