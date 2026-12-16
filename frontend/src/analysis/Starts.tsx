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
import { StartGrid } from './StartGrid'

const grid = 'gap-4 grid grid-cols-[24px_170px_minmax(0,1fr)_78px_104px] items-center [&&]:upto-760:grid-cols-[18px_44px_minmax(0,1fr)_58px_74px] upto-760:gap-2 [&&]:data-[tall=true]:upto-760:grid-cols-[18px_44px_minmax(0,1fr)_52px_44px]'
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

function Head({ s, last, tall }: { s: Scale; last: ReactNode; tall?: boolean }) {
  const step = Math.min(...s.ticks.filter(t => t > 0)), crowded = tall && s.ticks.length > 4
  return <div data-tall={tall} className={`${grid} h-6.5 text-muted text-[11px]`} aria-hidden="true"><span/><span/>
    <span className="relative h-4">{s.ticks.map(t => <small key={t} className={`absolute transform-[translateX(-50%)] whitespace-nowrap ${t ? `upto-760:hidden ${crowded && Math.round(t / step) % 2 ? 'upto-1280:hidden' : ''}` : ''}`} style={{ left: `${s.x(t)}%` }}>{t ? `${seconds(t)} s` : <>middle<span className={crowded ? 'upto-1280:hidden' : 'upto-760:hidden'}> of the grid</span></>}</small>)}</span>
    <span className="text-right">Launch</span><span className="text-right">{last}</span></div>
}

function Row({ n, code, team, year, launch, s, last, tall, say, children }: { tall?: boolean; say?: Tip; n: number; code?: string; team: string; year: number; launch: number; s: Scale; last: ReactNode; children: ReactNode }) {
  return <li data-tall={tall} className={`tint ${grid} ${tall ? 'flex-1 min-h-9.5 [&&]:items-stretch *:self-center' : 'min-h-8.25'} text-[13.5px] tabular-nums`} style={colour(team, year)} {...tip(say)}>
    <small className="text-muted text-[12px]">{n}</small>
    <span className="gap-2 flex items-center min-w-0 font-[650] whitespace-nowrap"><i className="rounded-[2px] flex-none w-0.75 h-3.75 bg-(color:--series)"/>{code
      ? <>{code}<small className="truncate text-muted text-[12px] font-medium upto-760:hidden">{teamDisplayName(team, year)}</small></> : <span className="truncate">{teamDisplayName(team, year)}</span>}</span>
    <span className={`relative ${tall ? '[&&]:self-stretch' : 'h-5.5'}`}>{s.ticks.map(t => <i key={t} className={`${tall ? 'inset-y-0' : '-inset-y-1.5'} absolute ${t === 0 ? 'w-0.5 -ml-px bg-muted opacity-70' : 'w-px bg-line'}`} style={{ left: `${s.x(t)}%` }}/>)}{children}</span>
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
    <div className="grid grid-cols-[290px_minmax(0,1fr)] gap-x-8.5 gap-y-6 upto-1000:grid-cols-[minmax(0,1fr)]">
      <StartGrid cars={d.cars} year={year}/>
      <div className="flex flex-col"><Head s={s} tall last={<><span className="upto-760:hidden">Grid → lap</span><span className="hidden upto-760:inline">Lap</span> 1</>}/>
        <ol className="flex flex-1 flex-col">{read.map((c, i) => { const v = c.launch_s!, zero = s.x(0), g = c.grid != null && c.lap1 != null ? c.grid - c.lap1 : null
          return <Row key={c.driver.number} tall n={i + 1} code={c.driver.code} team={c.driver.team.name} year={year} launch={v} s={s}
            say={{ who: c.driver.code, side: teamDisplayName(c.driver.team.name, year), big: `${seconds(v)} s`, say: 'over the first 50 m, against the middle of the grid', steps: [[c.grid == null ? '–' : `P${c.grid}`, 'grid'], [c.lap1 == null ? 'Out' : `P${c.lap1}`, 'after lap 1']] }}
            last={<span className="gap-2.5 flex items-center justify-end"><span className="text-muted upto-760:hidden">{c.grid ?? '–'} → {c.lap1 ?? 'out'}</span><Places n={g} className="min-w-10.5"/></span>}>
            <i className={`${v < 0 ? barLeft : barRight} h-3.25`} style={{ [v < 0 ? 'right' : 'left']: `${v < 0 ? 100 - zero : zero}%`, width: `${Math.abs(s.x(v) - zero)}%` }}/>
          </Row> })}</ol></div>
    </div>
    <Method m={startsRace} notes={notes}/>
  </Card>
}
