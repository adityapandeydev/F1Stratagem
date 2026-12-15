import { useState, type CSSProperties, type ReactNode } from 'react'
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
import { tip } from '../ui/tip'

const grid = 'gap-4 grid grid-cols-[24px_170px_minmax(0,1fr)_78px_104px] items-center [&&]:upto-760:grid-cols-[18px_44px_minmax(0,1fr)_58px_74px] upto-760:gap-2'
const sign = (v: number, text: string) => (Number(text) === 0 ? '' : v > 0 ? '+' : '−') + text
const seconds = (v: number) => sign(v, Math.abs(v).toFixed(2))
const tone = (v: number) => Math.abs(v) < .05 ? '' : v > 0 ? 'text-(color:--better)' : 'text-(color:--worse)'

/** The shared scale of a card's rows: seconds against the middle car, quicker to the left. */
function scale(values: number[], floor: number, ceiling: number) {
  const lo = Math.max(floor, Math.floor(Math.min(-.1, ...values) * 10) / 10), hi = Math.min(ceiling, Math.ceil(Math.max(.1, ...values) * 10) / 10)
  const step = hi - lo > 1.2 ? .5 : hi - lo > .6 ? .2 : .1
  const ticks = Array.from({ length: Math.floor(hi / step + 1e-6) - Math.ceil(lo / step - 1e-6) + 1 }, (_, i) => Math.round((Math.ceil(lo / step - 1e-6) + i) * step * 10) / 10)
  return { x: (v: number) => (Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo) * 100, ticks }
}
type Scale = ReturnType<typeof scale>

function Head({ s, last }: { s: Scale; last: string }) {
  return <div className={`${grid} h-6.5 text-muted text-[11px]`} aria-hidden="true"><span/><span/>
    <span className="relative h-4">{s.ticks.map(t => <small key={t} className={`absolute transform-[translateX(-50%)] whitespace-nowrap ${t ? 'upto-760:hidden' : ''}`} style={{ left: `${s.x(t)}%` }}>{t ? `${seconds(t)} s` : <>middle<span className="upto-760:hidden"> of the grid</span></>}</small>)}</span>
    <span className="text-right">Launch</span><span className="text-right">{last}</span></div>
}

function Row({ n, code, team, year, launch, s, last, children }: { n: number; code?: string; team: string; year: number; launch: number; s: Scale; last: ReactNode; children: ReactNode }) {
  return <li className={`tint ${grid} min-h-8.25 text-[13.5px] tabular-nums`} style={colour(team, year)}>
    <small className="text-muted text-[12px]">{n}</small>
    <span className="gap-2 flex items-center min-w-0 font-[650] whitespace-nowrap"><i className="rounded-[2px] flex-none w-0.75 h-3.75 bg-(color:--series)"/>{code
      ? <>{code}<small className="truncate text-muted text-[12px] font-medium upto-760:hidden">{teamDisplayName(team, year)}</small></> : <span className="truncate">{teamDisplayName(team, year)}</span>}</span>
    <span className="relative h-5.5">{s.ticks.map(t => <i key={t} className={`-inset-y-1.5 absolute ${t === 0 ? 'w-0.5 -ml-px bg-muted opacity-70' : 'w-px bg-line'}`} style={{ left: `${s.x(t)}%` }}/>)}{children}</span>
    <b className={`text-right font-bold whitespace-nowrap ${n === 1 ? 'text-(color:--fastest)' : ''}`}>{seconds(launch)} s</b>
    <span className="text-right whitespace-nowrap">{last}</span>
  </li>
}

const early = (year: number, eyebrow: string, title: string) => <Card className="champ-full mb-(--section-gap)" eyebrow={eyebrow} title={title}>
  <Empty>Starts are measured from 2020. In {year} the cars' positions ran seconds out of step with the timing.</Empty></Card>

/** Over a season: every driver's or team's usual launch, with its range and the places gained on lap 1. */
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
  return <Card className="champ-full mb-(--section-gap)" eyebrow={`${year} season · ${d.races} ${d.races === 1 ? 'race' : 'races'}`} title={title}
    actions={<Segments label="Show" options={['Drivers', 'Teams'] as const} value={who} change={setWho}/>}>
    <p className="card-sub">Time over the first 50 metres against the middle of the grid, in a usual start. Further left is quicker.</p>
    {!rows.length ? <Empty>No start of this season could be measured yet.</Empty> : <>
      <Head s={s} last="Places, lap 1"/>
      <ol>{rows.map((r, i) => <Row key={r.driver?.id ?? r.team.id} n={i + 1} code={r.driver?.code} team={r.team.name} year={year} launch={r.launch_s} s={s}
        last={r.gained == null ? '–' : <span className={tone(r.gained)}>{sign(r.gained, Math.abs(r.gained).toFixed(1))}</span>}>
        {r.lo80_s != null && r.hi80_s != null && <i className="top-[50%] rounded-[2px] absolute h-0.75 -mt-0.5 bg-(color:--series) opacity-45" style={{ left: `${s.x(r.lo80_s)}%`, width: `${s.x(r.hi80_s) - s.x(r.lo80_s)}%` }}/>}
        <i className="top-[50%] size-3.25 -mt-1.75 -ml-1.75 rounded-circle absolute bg-(color:--series) [box-shadow:0_0_0_2px_var(--canvas)]" style={{ left: `${s.x(r.launch_s)}%` }}
          {...tip({ who: r.driver?.code ?? teamDisplayName(r.team.name, year), side: `${r.starts} starts`, big: `${seconds(r.launch_s)} s`, say: 'over the first 50 m, against the middle of the grid', range: r.lo80_s != null && r.hi80_s != null ? { at: r.launch_s, lo: r.lo80_s, hi: r.hi80_s } : undefined,
            foot: r.lo80_s != null && r.hi80_s != null ? `80 % range: ${seconds(r.lo80_s)} to ${seconds(r.hi80_s)} s` : undefined })}/>
      </Row>)}</ol></>}
    <Method lead="Dot: the usual start; line: its 80 % range. Where two lines overlap, the order could be the other way round." m={startsSeason} c={{ needed: d.needed }} notes={notes}/>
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
  return <Card className="champ-full mb-(--section-gap)" eyebrow={eyebrow} title={title}>
    <p className="card-sub">Time over the first 50 metres against the middle of the grid, and the places gained or lost by the end of lap 1.</p>
    <Head s={s} last="Grid → lap 1"/>
    <ol>{read.map((c, i) => { const v = c.launch_s!, a = s.x(Math.min(0, v)), b = s.x(Math.max(0, v)), g = c.grid != null && c.lap1 != null ? c.grid - c.lap1 : null
      return <Row key={c.driver.number} n={i + 1} code={c.driver.code} team={c.driver.team.name} year={year} launch={v} s={s}
        last={<><span className="text-muted upto-760:hidden">{c.grid ?? '–'} → {c.lap1 ?? 'out'}</span> <b className={`inline-block min-w-6.5 font-[650] ${g == null ? '' : tone(g)}`}>{g == null ? '–' : sign(g, String(Math.abs(g)))}</b></>}>
        <i className="top-[50%] h-3 -mt-1.5 rounded-[5px] absolute bg-(color:--series)" style={{ left: `${a}%`, width: `max(3px, ${b - a}%)` } as CSSProperties}/>
      </Row> })}</ol>
    <Method m={startsRace} notes={notes}/>
  </Card>
}
