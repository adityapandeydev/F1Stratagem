import { useState, type CSSProperties, type ReactNode } from 'react'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { storyPlans } from '../methods/race'
import type { EventRaceEvents, PlanCar, RacePlan } from '../api/types/event-race-events'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { Empty } from '../ui/States'
import { tip } from '../ui/tip'
import { TONES } from './LapTape'
import { Places } from './Places'
import { count, TYRE_CODES, TYRE_NAMES } from './Tyre'
import { plansTable } from './tables'

const ORDERS = ['Most used', 'Best finish', 'Places gained'] as const
const grid = 'gap-x-4.5 grid grid-cols-[104px_minmax(0,280px)_50px_minmax(0,1fr)_74px] items-center upto-1100:grid-cols-[minmax(0,1fr)_auto_auto] upto-1100:gap-y-2.5 upto-1100:*:nth-2:col-span-full upto-1100:*:nth-2:row-[2] upto-1100:*:nth-4:col-span-full upto-1100:*:nth-4:row-[3]'
const tyre = (c: string | null) => 'c-' + (c && c in TYRE_CODES ? c.toLowerCase() : 'unknown')
const stops = (n: number) => n === 0 ? 'no stop' : n === 1 ? 'one stop' : `${['', '', 'two', 'three', 'four', 'five', 'six', 'seven'][n] ?? n} stops`
const said = (p: RacePlan) => p.stints.map(s => s.compound ? TYRE_NAMES[s.compound] ?? s.compound : 'Unknown').join(', ')
const half = (n: number) => Number.isInteger(n) ? 0 : 1

/** A plan's tyres in order, a ring in each compound's colour with its letter. */
function Discs({ plan, big }: { plan: RacePlan; big?: boolean }) {
  const small = big && plan.stints.length > 3
  return <span className={`flex flex-wrap ${big ? 'gap-1.5 max-w-34' : 'gap-1.25'}`} role="img" aria-label={said(plan)}>{plan.stints.map((s, i) =>
    <i key={i} className={`grid place-items-center rounded-circle not-italic font-extrabold border-(color:--compound) ${big && !small ? 'size-10 border-6 text-[14px]' : 'size-6.75 border-4 text-[11px]'} ${tyre(s.compound)}`}>{s.compound?.charAt(0) ?? '?'}</i>)}</span>
}

function Named({ label, plan, big, say, tone }: { label: string; plan?: RacePlan; big: string; say: string; tone: string }) {
  return <div className={`min-w-0 px-5 py-4 gap-4.5 flex items-center rounded-[18px] border border-line bg-[radial-gradient(ellipse_120%_120%_at_100%_0,color-mix(in_srgb,var(--tone)_20%,transparent),transparent_65%)] bg-surface-2`} style={{ '--tone': tone } as CSSProperties}>
    {plan && <Discs plan={plan} big/>}
    <div className="min-w-0"><small className="block text-[10.5px] font-bold tracking-[.12em] uppercase text-muted">{label}</small>
      <p className="mt-0.5 text-[18px] font-bold leading-tight">{big}</p><p className="text-[12.5px] text-muted">{say}</p></div></div>
}

/** Every order of tyres the cars ran: its usual stints, who finished where on it and the places it was worth. */
export function Plans({ d, year }: { d: EventRaceEvents; year: number }) {
  const [order, setOrder] = useState<typeof ORDERS[number]>('Most used')
  const { plans, cars, winner, gained, enough } = d.plans
  if (!plans.length) return <Card className="champ-full" eyebrow="Strategy families" title="What each plan was worth"><Empty>No tyre data for this session.</Empty></Card>
  const rows = order === 'Most used' ? plans : [...plans].sort((a, b) => order === 'Best finish' ? (a.best ?? 99) - (b.best ?? 99) : (b.gained ?? -99) - (a.gained ?? -99))
  const laps = Math.max(1, d.laps ?? 0), places = Math.max(d.starters, ...plans.flatMap(p => p.cars.map(c => c.place ?? 0)))
  const most = plans[0], won = winner == null ? undefined : plans[winner], up = gained == null ? undefined : plans[gained]
  const cols = { gridTemplateColumns: `repeat(${places}, minmax(0, 1fr))` }
  const slot = (c: PlanCar | undefined, p: RacePlan, i: number): ReactNode => !c ? <i key={i} className="h-6.75 rounded-md border border-line upto-560:h-5 upto-560:rounded-[4px]"/>
    : <i key={i} className={`tint h-6.75 grid place-items-center rounded-md not-italic text-[9.5px] font-[750] upto-560:h-5 upto-560:rounded-[4px] ${c.out ? 'border border-dashed border-(color:--series) text-muted' : 'text-white bg-[linear-gradient(160deg,var(--series),color-mix(in_srgb,var(--series)_72%,#000))]'}`} style={colour(c.driver.team.name, year)}
      {...tip({ who: c.driver.code, side: stops(p.stops), big: c.out ? 'Out' : `P${c.place}`, say: c.out || c.gained == null ? undefined : c.gained ? `${count(Math.abs(c.gained), 'place')} ${c.gained > 0 ? 'gained' : 'lost'}` : 'where it started',
        rows: c.laps.map((n, k) => [p.stints[k].compound ? TYRE_NAMES[p.stints[k].compound!] ?? 'Unknown' : 'Unknown', count(n, 'lap')] as const) })}><span className="upto-700:hidden">{c.driver.code}</span></i>
  return <Card className={`champ-full ${TONES}`} eyebrow="Strategy families" title="What each plan was worth" table={plansTable(d)} actions={<Segments label="Order" options={ORDERS} value={order} change={setOrder}/>}>
    <div className="mb-5.5 gap-3.5 grid grid-cols-3 upto-900:grid-cols-1">
      <Named label="The winning plan" plan={won} big={won?.cars.find(c => c.place === 1)?.driver.code ?? '–'} say={won ? stops(won.stops) : 'no winner yet'} tone="#f2c200"/>
      <Named label="The most used" plan={most} big={`${most.cars.length} of ${cars} cars`} say={stops(most.stops)} tone="var(--blue)"/>
      <Named label="Gained the most" plan={up} big={up ? `${up.gained!.toFixed(half(up.gained!))} ${up.gained === 1 ? 'place' : 'places'} a car` : 'None'} say={up ? 'of the plans with three finishers or more' : plans.some(p => p.finished >= enough) ? 'no plan with three finishers gained places' : 'no plan had three finishers'} tone="var(--better)"/>
    </div>
    <div className={`${grid} pb-1.5 text-[12px] text-muted upto-1100:hidden`} aria-hidden="true"><span>Tyres</span><span className="flex justify-between"><span>a usual race on it</span><span>lap {laps}</span></span><span/>
      <span className="gap-0.75 grid text-center tabular-nums" style={cols}>{Array.from({ length: places }, (_, i) => <span key={i}>{i ? i + 1 : 'P1'}</span>)}</span><span className="text-right whitespace-nowrap">from the grid</span></div>
    <ol>{rows.map(p => { const sum = Math.max(laps, p.stints.reduce((n, s) => n + s.laps, 0))
      return <li key={said(p)} className={`${grid} py-2 min-h-14 border-t border-line text-[13.5px]`}>
        <Discs plan={p}/>
        <span className="flex gap-0.75 text-[11px] text-muted tabular-nums">{p.stints.map((s, i) => <span key={i} className={`min-w-0 ${tyre(s.compound)}`} style={{ width: `${s.laps / sum * 100}%` }}>
          <i className="block h-4 rounded-[4px] bg-[linear-gradient(90deg,color-mix(in_srgb,var(--compound)_32%,transparent),var(--compound))]"/><span className="block mt-1 whitespace-nowrap">{Math.round(s.laps)}{s.laps / laps > .14 && ' laps'}</span></span>)}</span>
        <b className="whitespace-nowrap">{count(p.cars.length, 'car')}</b>
        <span className="gap-0.75 grid upto-560:gap-0.5" style={cols}>{Array.from({ length: places }, (_, i) => slot(p.cars.find(c => c.place === i + 1), p, i))}</span>
        <span className="text-right" {...tip(p.gained == null ? { who: 'From the grid', why: 'No car on this plan reached the flag.' } : undefined)}><Places n={p.gained} digits={p.gained == null ? 0 : half(p.gained)}/></span>
      </li> })}</ol>
    <Method m={storyPlans} c={{ enough }} lead={plans.some(p => p.cars.length === 1) ? 'A plan with one car says little about the plan. A dashed box: the car did not finish.' : 'A dashed box: the car did not finish.'}/>
  </Card>
}
