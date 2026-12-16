import type { CSSProperties, ReactNode } from 'react'
import { colour } from '../championship/standings'
import type { StartCar } from '../api/types/event-starts'
import type { StartEntry } from '../api/types/season-starts'
import { teamDisplayName } from '../theme/teamColours'
import { tip } from '../ui/tip'
import { count } from './Tyre'

const seconds = (v: number) => { const s = Math.abs(v).toFixed(2); return (Number(s) === 0 ? '' : v > 0 ? '+' : '−') + s }
const slot = 'h-9 mb-1.75 px-2.5 flex items-center justify-between rounded-t-md border-2 border-b-0 border-line text-[12.5px] font-bold even:translate-y-[19px]'
const AGAINST = 'over the first 50 m, against the middle of the grid'

/** The colour of a launch: teal quicker, rose slower, the stronger the further from the middle. A spread-out field (a wet start) takes a wider scale. */
function shade(launches: number[], least: number) {
  const size = launches.map(Math.abs).filter(v => v > 0).sort((a, b) => a - b), full = Math.max(least, 2.5 * (size[Math.floor(size.length / 2)] ?? 0))
  return (v: number) => ({ background: `color-mix(in srgb, var(${v < 0 ? '--better' : '--worse'}) ${Math.round(8 + Math.min(1, Math.abs(v) / full) * 44)}%, transparent)` }) as CSSProperties
}

/** The start in one look: the lights, the best launch, and below it the cars in their boxes. */
function Panel({ label, best, heading, children }: { label: string; best?: { launch: number; team: string; name: string; year: number }; heading: string; children: ReactNode }) {
  return <section className="p-4.5 rounded-[22px] border border-line bg-surface-2 self-start upto-1000:w-full upto-1000:max-w-105 upto-1000:mx-auto">
    <div className="mb-3.5 p-2.75 gap-2.25 flex justify-center rounded-[14px] bg-[#0b0c10]" aria-hidden="true">{Array.from({ length: 5 }, (_, i) => <i key={i} className="size-6.25 rounded-circle bg-[radial-gradient(circle_at_38%_32%,#ff8d7d,#e3142b_55%,#8c0716)] shadow-[0_0_14px_#e3142b88]"/>)}</div>
    {best && <><p className="eyebrow">{label}</p>
      <p className="tint mt-0.5 mb-3 flex items-baseline justify-between" style={colour(best.team, best.year)}>
        <span className="text-[46px] font-extralight tracking-[-.045em] leading-[1.15] tabular-nums">{seconds(best.launch)}<small className="ml-1.5 text-[16px] font-normal tracking-normal text-muted">s</small></span>
        <span className="pace-team [&&]:text-[16px] [&&]:font-bold"><i/>{best.name}</span></p></>}
    <div className="pt-3 border-t border-line"><p className="eyebrow">{heading}</p>
      <ol className="mt-3.5 pb-4.75 grid grid-cols-2 gap-x-6.5">{children}</ol>
      <div className="mt-3 h-2.25 rounded-[5px] opacity-70 bg-[linear-gradient(90deg,var(--better),color-mix(in_srgb,var(--better)_10%,transparent)_50%,color-mix(in_srgb,var(--worse)_10%,transparent)_50%,var(--worse))]"/>
      <p className="mt-1.5 flex justify-between text-[12px] text-muted font-medium"><span>quicker away</span><span>slower</span></p>
    </div>
  </section>
}

/** One start: the grid as the cars stood on it, each slot coloured by how its car got away. Cars that started from the pit lane stand behind the
 *  grid in a dashed box. */
export function StartGrid({ cars, year }: { cars: StartCar[]; year: number }) {
  const best = cars.find(c => c.launch_s != null), fill = shade(cars.map(c => c.launch_s ?? 0), .1)
  const slots = Array.from({ length: Math.max(0, ...cars.map(c => c.grid ?? 0)) }, (_, i) => cars.find(c => c.grid === i + 1))
  const behind = cars.filter(c => c.grid == null)
  return <Panel label="Best launch" best={best && { launch: best.launch_s!, team: best.driver.team.name, name: best.driver.code, year }} heading="On the grid">
    {slots.map((c, i) => !c ? <li key={i} className={`${slot} border-dashed text-quiet font-medium`}>empty<small className="text-[11px]">{i + 1}</small></li>
      : <li key={i} className={slot} style={c.launch_s == null ? undefined : fill(c.launch_s)}
        {...tip(c.launch_s == null ? { who: c.driver.code, why: `Not measured: ${c.reason}.` } : { who: c.driver.code, side: `started ${i + 1}`, big: `${seconds(c.launch_s)} s`, say: AGAINST })}>
        <span className={c.launch_s == null ? 'text-muted font-medium' : ''}>{c.driver.code}</span><small className="text-[11px] text-muted font-medium tabular-nums">{i + 1}</small></li>)}
    {behind.map(c => <li key={c.driver.number} className={`${slot} border-dashed font-medium text-muted`}{...tip({ who: c.driver.code, why: `Not measured: ${c.reason}.` })}>{c.driver.code}<small className="text-[11px]">{c.pit_lane ? 'pit lane' : 'no slot'}</small></li>)}
  </Panel>
}

/** A season: the best usual launch, and every team's drivers side by side, the quicker one at the left and the team with the quickest first. */
export function StartMates({ drivers, best, year }: { drivers: StartEntry[]; best: StartEntry; year: number }) {
  const fill = shade(drivers.map(d => d.launch_s), .045), teams = [...new Set(drivers.map(d => d.team.name))]
  return <Panel label="Best launch, a usual start" best={{ launch: best.launch_s, team: best.team.name, name: best.driver?.code ?? teamDisplayName(best.team.name, year), year }} heading="Teammates side by side">
    {teams.flatMap(t => { const own = drivers.filter(d => d.team.name === t)
      return [...own.map(d => <li key={d.driver!.id} className={`tint ${slot}`} style={{ ...colour(t, year), ...fill(d.launch_s) }}
        {...tip({ who: d.driver!.code, side: teamDisplayName(t, year), big: `${seconds(d.launch_s)} s`, say: AGAINST, foot: `the usual one of ${count(d.starts, 'start')}` })}>
        <span className="gap-1.75 flex items-center"><i className="w-0.75 h-3.5 rounded-[2px] bg-(color:--series)"/>{d.driver!.code}</span><small className="text-[11px] text-muted font-medium tabular-nums">{seconds(d.launch_s)}</small></li>),
      ...own.length % 2 ? [<li key={t} className={`${slot} invisible`} aria-hidden="true"/>] : []] })}
  </Panel>
}
