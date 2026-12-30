import { useState } from 'react'
import { api } from '../api/client'
import type { CarAndDrivers as Data } from '../api/types/car-and-drivers'
import { useApi } from '../api/useApi'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { paceSplit } from '../methods/car'
import { shortName } from '../seasons/shared'
import { sheet } from '../share/sheet'
import { teamDisplayName } from '../theme/teamColours'
import { Card } from '../ui/Card'
import { CarMark } from '../ui/CarMark'
import { Method, type Note } from '../ui/Method'
import { usePhone } from '../ui/phone'
import { Empty, ErrorState, Loading } from '../ui/States'
import { tip } from '../ui/tip'
import { useWidth } from '../ui/width'
import type { Unit } from './PaceBoard'
import { code as driverCode, surname } from './picked'
import { count } from './Tyre'

type Team = Data['teams'][number]
const signed = (v: number, unit: Unit) => `${v < 0 ? '−' : v > 0 ? '+' : ''}${Math.abs(v).toFixed(2)} ${unit === 'Percent' ? '%' : 's'}`
const side = (v: number) => v < 0 ? 'text-better' : v > 0 ? 'text-worse' : ''
const LONG = 91

/** What each car could do with an average driver (outline) and what its own drivers made of it (filled), a season or one weekend in one design. */
export function CarAndDrivers({ session, year, event }: { session: 'race' | 'qualifying'; year: number; event?: string }) {
  const state = useApi(signal => api.carAndDrivers(year, session, event, signal), [year, session, event])
  const [unit, setUnit] = useState<Unit>('Percent')
  const d = state.status === 'ok' ? state.data : null, title = 'What the car could do, and what the drivers made of it'
  const eyebrow = `${d?.event ? shortName(d.event.name) : event ? 'This race' : `${year} season`} · ${session === 'race' ? 'race pace' : 'qualifying'}`
  if (state.status === 'error' && state.error.status !== 404) return <Card eyebrow={eyebrow} title={title}><ErrorState message="The cars and drivers could not be loaded." retry={() => location.reload()}/></Card>
  if (state.status !== 'error' && !d) return <Card eyebrow={eyebrow} title={title}><Loading shape="lanes"/></Card>
  const none = !d?.teams.some(t => t.car_pct != null)
  if (!d || none) return <Card eyebrow={eyebrow} title={title}><Empty>{event ? 'The cars were not measured without their drivers at this race.' : `In ${year} no car could be judged without its drivers at half of the races.`}</Empty></Card>

  return <Drawn d={d} year={year} event={event} eyebrow={eyebrow} title={title} unit={unit} setUnit={setUnit}/>
}

function Drawn({ d, year, event, eyebrow, title, unit, setUnit }: { d: Data; year: number; event?: string; eyebrow: string; title: string; unit: Unit; setUnit: (u: Unit) => void }) {
  const phone = usePhone(), [el, W] = useWidth<HTMLDivElement>(240, 1100)
  const pct = unit === 'Percent', team = (t: Team) => (pct ? t.team_pct : t.team_s) ?? null, car = (t: Team) => pct ? t.car_pct : t.car_s
  // a team's two of the most races; anybody else who drove for it is named in the note
  const own = (t: Team) => t.drivers.slice(0, 2), skill = (x: Team['drivers'][number]) => pct ? x.skill_pct : x.skill_s
  const most = Math.max(...d.teams.flatMap(t => [team(t) ?? 0, car(t) ?? 0]), .5), step = most > 4 ? 2 : most > 1.4 ? 1 : .5
  const reach = Math.max(...d.teams.flatMap(own).map(x => Math.abs(skill(x) ?? 0)), .1)
  const scale = phone ? .55 : 1, long = LONG * scale, X = (v: number) => W - 8 - v / most * (W - long - 16), marks = Array.from({ length: Math.floor(most / step) + 1 }, (_, i) => i * step)
  const H = phone ? 50 : 62, y1 = phone ? 13 : 17, y2 = phone ? 38 : 46, u = pct ? '%' : 's'
  const cols = 'gap-x-4 grid items-center grid-cols-[22px_132px_minmax(0,1fr)_36px_minmax(270px,.42fr)] upto-1000:grid-cols-[22px_104px_minmax(0,1fr)_32px_210px] upto-1000:gap-x-2 [&&]:upto-700:grid-cols-[18px_minmax(0,1fr)_auto]'
  const part = d.teams.filter(t => t.shared < t.races), others = d.teams.flatMap(t => t.drivers.slice(2).map(x => `${x.driver.name} (${teamDisplayName(t.team.name, year)}, ${count(x.races, 'race')})`))
  const notes: Note[] = [...(part.length && !event ? [['Fewer races', part.map(t => `${teamDisplayName(t.team.name, year)}: the car alone was measured at ${t.shared} of ${t.races} races${t.car_pct == null ? ', too few to show' : ', and the two are compared at those'}`).join(' · ') + '.'] as const] : []),
    ...(event && part.length ? [['Not measured', `${part.map(t => teamDisplayName(t.team.name, year)).join(', ')}: no figure for the car alone at this race.`] as const] : []),
    ...(others.length ? [['Also drove', others.join(' · ') + '.'] as const] : [])]
  return <Card eyebrow={eyebrow} title={title} actions={<Segments label="Unit" options={['Percent', 'Seconds'] as const} value={unit} change={setUnit}/>}
    table={sheet(d.teams, { Team: t => teamDisplayName(t.team.name, year), 'With its own drivers (%)': t => t.team_pct, 'With an average driver (%)': t => t.car_pct, 'With its own drivers (s)': t => t.team_s, 'With an average driver (s)': t => t.car_s, 'Places gained': t => t.gained,
      'First driver': t => t.drivers[0]?.driver.name, 'Against an average driver (%)': t => t.drivers[0]?.skill_pct, 'Second driver': t => t.drivers[1]?.driver.name, 'Second, against an average driver (%)': t => t.drivers[1]?.skill_pct })}>
    <div className="mt-1 mb-4 gap-x-6 gap-y-2 flex flex-wrap items-center text-muted text-[13px]">
      <span className="gap-2 flex items-center"><svg width="62" height="22" viewBox="-1 -16 93 32" className="text-ink" aria-hidden><CarMark hollow/></svg>the car with an average driver</span>
      <span className="gap-2 flex items-center"><svg width="62" height="22" viewBox="-1 -16 93 32" className="text-ink" aria-hidden><CarMark/></svg>the car with its own drivers</span>
      <b className="ml-auto text-ink upto-700:hidden">Each driver against an average one</b></div>
    <div className={`${cols} text-muted text-[11.5px] upto-700:hidden`}><span/><span/><div ref={phone ? undefined : el} className="h-5 relative">{marks.map(v => <span key={v} className="absolute whitespace-nowrap -translate-x-1/2 last:first:translate-x-0" style={{ left: `${Math.min(X(v) / W * 100, 97)}%` }}>{v ? `+${v} ${u}` : 'quickest'}</span>)}</div><span/>
      <div className="relative h-5"><span className="absolute left-[calc(50%+11px)] -translate-x-1/2 whitespace-nowrap">an average driver</span></div></div>
    {phone && <div ref={el}/>}
    <ol>{d.teams.map((t, i) => { const a = car(t), b = team(t), name = teamDisplayName(t.team.name, year), gap = a != null && b != null ? b - a : null, arrow = gap != null && Math.abs(X(a!) - X(b!)) > 9
      const say = { who: name, side: eyebrow, steps: [[a == null ? 'none' : signed(a, unit), 'with an average driver'], [b == null ? 'none' : signed(b, unit), 'with its own']] as [string, string][], foot: gap == null ? 'No figure for the car alone.' : `Its drivers ${gap < 0 ? 'made it quicker' : 'left it slower'} by ${Math.abs(gap).toFixed(2)} ${u}${t.gained ? ` and ${t.gained > 0 ? 'gained' : 'lost'} ${count(Math.abs(t.gained), 'place')}` : ''}.${!event && t.shared < t.races ? ` Compared at ${t.shared} of ${t.races} races.` : ''}` }
      return <li key={t.team.id} data-team={t.team.id} className={`tint ${cols} border-t border-line upto-700:py-2`} style={colour(t.team.name, year)}>
        <span className="text-muted tabular-nums text-[13.5px]">{i + 1}</span>
        <b className="gap-2 min-w-0 flex items-center text-[14.5px] font-[650]"><i className="w-0.75 h-5.5 rounded-full flex-none bg-(--series)"/><span className="truncate">{name}</span></b>
        <div className="min-w-0 upto-700:order-last upto-700:col-span-3" {...tip(say)}><svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="block max-w-full text-(--series)" role="img" aria-label={`${name}: ${say.foot}`}>
          {marks.map(v => <line key={v} x1={X(v)} x2={X(v)} y1="0" y2={H} className="stroke-line"/>)}
          {a != null && <g className="transition-transform duration-500 ease-out motion-reduce:transition-none" style={{ transform: `translateX(${X(a) - long}px)` }}><CarMark y={y1} scale={scale} hollow/></g>}
          {b != null && <g className="transition-transform duration-500 ease-out motion-reduce:transition-none" style={{ transform: `translateX(${X(b) - long}px)` }}><CarMark y={y2} scale={scale}/></g>}
          {arrow && <path d={`M${X(a!)} ${(y1 + y2) / 2}H${X(b!)}m${gap! < 0 ? -6 : 6} -4.5l${gap! < 0 ? 6 : -6} 4.5l${gap! < 0 ? -6 : 6} 4.5`} fill="none" stroke={gap! < 0 ? 'var(--better)' : 'var(--worse)'} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"/>}</svg></div>
        <span className={`text-[12.5px] font-bold whitespace-nowrap ${side(-(t.gained ?? 0))}`}>{t.gained ? `${t.gained > 0 ? '▲' : '▼'} ${Math.abs(t.gained)}` : ''}</span>
        <div className="py-1.5 gap-y-0.5 grid upto-700:order-last upto-700:col-span-3 upto-700:gap-x-4 upto-700:grid-cols-2">{own(t).map((x, k) => { const v = skill(x), code = phone ? driverCode(x.driver.name) : surname(x.driver.name)
          return <div key={x.driver.id} data-driver={x.driver.id} className="tint gap-2 h-6 grid grid-cols-[86px_minmax(0,1fr)_64px] upto-1000:grid-cols-[72px_minmax(0,1fr)_58px] [&&]:upto-700:grid-cols-[32px_minmax(0,1fr)_52px] items-center text-[12.5px]" style={colour(t.team.name, year, k)} {...tip({ who: x.driver.name, side: name, big: v == null ? undefined : `${Math.abs(v).toFixed(2)} ${u}`, say: v == null ? 'No estimate yet: never compared with a teammate before.' : `${v < 0 ? 'quicker' : 'slower'} than the average driver`, foot: x.skill_sd_pct != null ? `give or take ${x.skill_sd_pct.toFixed(2)} % · before ${d.skills_before ? shortName(d.skills_before.name) : year}` : undefined })}>
            <b className="truncate">{code}</b>
            <span className="h-3.5 relative before:absolute before:-inset-y-1.25 before:left-1/2 before:w-px before:bg-ink-34 before:content-['']">{v != null && <i className="absolute inset-y-0 rounded-[4px] bg-(--series) transition-[width] duration-500" style={{ width: `${Math.max(Math.abs(v) / reach * 50, 1)}%`, [v < 0 ? 'left' : 'right']: '50%' }}/>}</span>
            <b className={`text-right tabular-nums ${v == null ? 'text-quiet font-normal' : side(v)}`}>{v == null ? 'none yet' : signed(v, unit)}</b></div> })}</div>
      </li> })}</ol>
    <Method m={paceSplit} lead="To the right is quicker. A triangle: places the team gains or loses through its drivers." notes={notes}/>
  </Card>
}
