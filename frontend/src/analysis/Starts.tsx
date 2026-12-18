import { useState, type ReactNode } from 'react'
import { ApiError, getJson } from '../api/client'
import { useApi } from '../api/useApi'
import type { EventStarts } from '../api/types/event-starts'
import type { SeasonStarts, StartEntry } from '../api/types/season-starts'
import type { RaceSummary } from '../api/types/season-races'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { startsRace, startsSeason } from '../methods/race'
import { eventKey, shortName } from '../seasons/shared'
import { teamDisplayName } from '../theme/teamColours'
import { Card } from '../ui/Card'
import { Method, type Note } from '../ui/Method'
import { Empty } from '../ui/States'
import { tip, type Tip } from '../ui/tip'
import { barLeft, barRight } from './bar'
import { Places } from './Places'
import { StartGrid, StartMates } from './StartGrid'
import { raceStartTable, startsTable } from './tables'

const grid = 'gap-4 grid grid-cols-[24px_170px_minmax(0,1fr)_78px_104px] items-center [&&]:upto-760:grid-cols-[18px_44px_minmax(0,1fr)_52px_44px] upto-760:gap-2'
const sides = 'grid grid-cols-[290px_minmax(0,1fr)] gap-x-8.5 gap-y-6 upto-1000:grid-cols-[minmax(0,1fr)]'
const sign = (v: number, text: string) => (Number(text) === 0 ? '' : v > 0 ? '+' : '−') + text
const seconds = (v: number) => sign(v, Math.abs(v).toFixed(2))

/** The shared scale of a card's rows: seconds against the middle car, quicker to the left. */
function scale(values: number[], floor: number, ceiling: number) {
  const lo = Math.max(floor, Math.floor(Math.min(-.1, ...values) * 10) / 10), hi = Math.min(ceiling, Math.ceil(Math.max(.1, ...values) * 10) / 10)
  const step = hi - lo > 1.2 ? .5 : hi - lo > .6 ? .2 : .1
  const ticks = Array.from({ length: Math.floor(hi / step + 1e-6) - Math.ceil(lo / step - 1e-6) + 1 }, (_, i) => Math.round((Math.ceil(lo / step - 1e-6) + i) * step * 10) / 10)
  return { x: (v: number) => (Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo) * 100, ticks }
}
type Scale = ReturnType<typeof scale>

function Head({ s, last }: { s: Scale; last: ReactNode }) {
  const step = Math.min(...s.ticks.filter(t => t > 0)), crowded = s.ticks.length > 4
  return <div className={`${grid} h-6.5 text-muted text-[11px]`} aria-hidden="true"><span/><span/>
    <span className="relative h-4">{s.ticks.map(t => <small key={t} className={`absolute transform-[translateX(-50%)] whitespace-nowrap ${t ? `upto-760:hidden ${crowded && Math.round(t / step) % 2 ? 'upto-1280:hidden' : ''}` : ''}`} style={{ left: `${s.x(t)}%` }}>{t ? `${seconds(t)} s` : <>middle<span className={crowded ? 'upto-1280:hidden' : 'upto-760:hidden'}> of the grid</span></>}</small>)}</span>
    <span className="text-right">Launch</span><span className="text-right">{last}</span></div>
}

function Row({ n, code, team, year, launch, s, last, say, children }: { say?: Tip; n: number; code?: string; team: string; year: number; launch: number; s: Scale; last: ReactNode; children?: ReactNode }) {
  const zero = s.x(0)
  return <li className={`tint ${grid} flex-1 min-h-8.5 [&&]:items-stretch *:self-center text-[13.5px] tabular-nums`} style={colour(team, year)} {...tip(say)}>
    <small className="text-muted text-[12px]">{n}</small>
    <span className="gap-2 flex items-center min-w-0 font-[650] whitespace-nowrap"><i className="rounded-[2px] flex-none w-0.75 h-3.75 bg-(color:--series)"/>{code
      ? <>{code}<small className="truncate text-muted text-[12px] font-medium upto-760:hidden">{teamDisplayName(team, year)}</small></> : <span className="truncate">{teamDisplayName(team, year)}</span>}</span>
    <span className="relative [&&]:self-stretch">{s.ticks.map(t => <i key={t} className={`inset-y-0 absolute ${t === 0 ? 'w-0.5 -ml-px bg-muted opacity-70' : 'w-px bg-line'}`} style={{ left: `${s.x(t)}%` }}/>)}{children}
      <i className={`${launch < 0 ? barLeft : barRight} ${code ? 'h-3.25' : 'h-4.5'}`} style={{ [launch < 0 ? 'right' : 'left']: `${launch < 0 ? 100 - zero : zero}%`, width: `${Math.abs(s.x(launch) - zero)}%` }}/></span>
    <b className={`text-right font-bold whitespace-nowrap ${n === 1 ? 'text-(color:--fastest)' : ''}`}>{seconds(launch)} s</b>
    <span className="text-right whitespace-nowrap">{last}</span>
  </li>
}

const early = (year: number, eyebrow: string, title: string) => <Card className="champ-full mb-(--section-gap)" eyebrow={eyebrow} title={title}>
  <Empty>Starts are measured from 2020. In {year} the cars' positions ran seconds out of step with the timing.</Empty></Card>

/** Over a season: every driver's or team's usual launch as a bar from the middle car over its range, and the places gained on lap 1. */
export function SeasonStartsCard({ year, races }: { year: number; races: RaceSummary[] }) {
  const state = useApi(signal => year < 2020 ? Promise.resolve(null) : getJson<SeasonStarts>(`/api/v1/seasons/${year}/starts`, signal), [year])
  const [who, setWho] = useState<'Drivers' | 'Teams'>('Drivers')
  const title = 'Who gets away best'
  if (year < 2020) return early(year, `${year} season`, title)
  if (state.status === 'loading') return null
  if (state.status === 'error') return state.error instanceof ApiError && state.error.status === 404 ? null
    : <Card className="champ-full mb-(--section-gap)" eyebrow={`${year} season`} title={title}><Empty>The starts could not be loaded.</Empty></Card>
  const d = state.data!, rows: StartEntry[] = who === 'Drivers' ? d.drivers : d.teams
  const name = (round: number) => { const r = races.find(x => x.event.round === round); return r ? shortName(r.event.name) : `Round ${round}` }
  const reasons = [...new Set(d.unmeasured.map(u => u.reason))]
  const notes: (Note | false)[] = [
    d.unmeasured.length > 0 && ['Races not measured', reasons.map(r => `${d.unmeasured.filter(u => u.reason === r).map(u => name(u.round)).join(', ')}: ${r}`).join('. ') + '.'],
    who === 'Drivers' && d.left_out.length > 0 && ['Drivers not ranked', `${d.left_out.map(x => `${x.driver.code} (${x.starts})`).join(', ')}: too few starts read. At this point of the season a driver needs ${d.needed}.`]]
  const s = scale(rows.flatMap(r => [r.launch_s, r.lo80_s ?? r.launch_s, r.hi80_s ?? r.launch_s]), -.6, .8)
  return <Card className="champ-full mb-(--section-gap)" eyebrow={`${year} season · ${d.races} ${d.races === 1 ? 'race' : 'races'}`} title={title} table={startsTable(rows, d)}
    actions={<Segments label="Show" options={['Drivers', 'Teams'] as const} value={who} change={setWho}/>}>
    {!rows.length ? <Empty>No start of this season could be measured yet.</Empty> : <div className={sides}>
      <StartMates drivers={d.drivers} best={rows[0]} year={year}/>
      <div className="flex flex-col"><Head s={s} last={<><span className="upto-760:hidden">Places, lap</span><span className="hidden upto-760:inline">Lap</span> 1</>}/>
        <ol className="flex flex-1 flex-col">{rows.map((r, i) => { const { launch_s: v, lo80_s: lo, hi80_s: hi } = r, known = lo != null && hi != null
          return <Row key={r.driver?.id ?? r.team.id} n={i + 1} code={r.driver?.code} team={r.team.name} year={year} launch={v} s={s}
            say={{ who: r.driver?.code ?? teamDisplayName(r.team.name, year), side: `${r.starts} starts`, big: `${seconds(v)} s`, say: 'over the first 50 m, against the middle of the grid', range: known ? { at: v, lo, hi } : undefined,
              foot: known ? `80 % range: ${seconds(lo)} to ${seconds(hi)} s` : undefined }}
            last={<Places n={r.gained} digits={1} className="min-w-12.5 upto-760:min-w-11"/>}>
            {known && <i className={`absolute top-1/2 -translate-y-1/2 rounded-[7px] bg-[color-mix(in_srgb,var(--series)_17%,transparent)] ${r.driver ? 'h-5.75' : 'h-7.5'}`} style={{ left: `${s.x(lo)}%`, width: `${s.x(hi) - s.x(lo)}%` }}/>}
          </Row> })}</ol>
        <p className="mt-3 gap-x-5 gap-y-1.5 flex flex-wrap items-center justify-end text-[12.5px] text-muted *:inline-flex *:items-center *:gap-2">
          <span><i className="w-6.5 h-2.75 rounded-[3px] bg-[linear-gradient(90deg,color-mix(in_srgb,var(--quiet)_25%,transparent),var(--quiet))]"/>usual start</span>
          <span><i className="w-6.5 h-4.25 rounded-md bg-ink-20"/>80 % range</span></p></div>
    </div>}
    <Method lead="Further left is quicker away. Where two pale bands overlap, the order could be the other way round." m={startsSeason} c={{ needed: d.needed }} notes={notes}/>
  </Card>
}

/** One start: every car's launch as a bar from the middle car, its grid slot and its place after lap 1. */
export function RaceStartCard({ year, round, session }: { year: number; round: number; session: 'race' | 'sprint' }) {
  const state = useApi(signal => year < 2020 ? Promise.resolve(null) : getJson<EventStarts>(`/api/v1/events/${eventKey(year, round)}/starts?session=${session}`, signal), [year, round, session])
  const eyebrow = session === 'sprint' ? 'The sprint start' : 'The start', title = 'Who got away best'
  if (year < 2020) return early(year, eyebrow, title)
  if (state.status === 'loading') return null
  if (state.status === 'error') return state.error instanceof ApiError && state.error.status === 404 ? null
    : <Card className="champ-full mb-(--section-gap)" eyebrow={eyebrow} title={title}><Empty>The start could not be loaded.</Empty></Card>
  const d = state.data!
  if (!d.measured) return <Card className="champ-full mb-(--section-gap)" eyebrow={eyebrow} title={title}><Empty>Not measured: {d.reason}.</Empty></Card>
  const read = d.cars.filter(c => c.launch_s != null), out = d.cars.filter(c => c.launch_s == null)
  const s = scale(read.map(c => c.launch_s!), -.6, 1)
  const notes = [...new Set(out.map(c => c.reason))].map((r): Note => [r.charAt(0).toUpperCase() + r.slice(1), `${out.filter(c => c.reason === r).map(c => c.driver.code).join(', ')}.`])
  return <Card className="champ-full mb-(--section-gap)" eyebrow={eyebrow} title={title} table={raceStartTable(d)}>
    <div className={sides}>
      <StartGrid cars={d.cars} year={year}/>
      <div className="flex flex-col"><Head s={s} last={<><span className="upto-760:hidden">Grid → lap</span><span className="hidden upto-760:inline">Lap</span> 1</>}/>
        <ol className="flex flex-1 flex-col">{read.map((c, i) => { const v = c.launch_s!, g = c.grid != null && c.lap1 != null ? c.grid - c.lap1 : null
          return <Row key={c.driver.number} n={i + 1} code={c.driver.code} team={c.driver.team.name} year={year} launch={v} s={s}
            say={{ who: c.driver.code, side: teamDisplayName(c.driver.team.name, year), big: `${seconds(v)} s`, say: 'over the first 50 m, against the middle of the grid', steps: [[c.grid == null ? '–' : `P${c.grid}`, 'grid'], [c.lap1 == null ? 'Out' : `P${c.lap1}`, 'after lap 1']] }}
            last={<span className="gap-2.5 flex items-center justify-end"><span className="text-muted upto-760:hidden">{c.grid ?? '–'} → {c.lap1 ?? 'out'}</span><Places n={g} className="min-w-10.5"/></span>}/> })}</ol></div>
    </div>
    <Method m={startsRace} notes={notes}/>
  </Card>
}
