import type { CSSProperties } from 'react'
import { colour } from '../championship/standings'
import type { StartCar } from '../api/types/event-starts'
import { tip } from '../ui/tip'

const seconds = (v: number) => { const s = Math.abs(v).toFixed(2); return (Number(s) === 0 ? '' : v > 0 ? '+' : '−') + s }
const slot = 'h-9 mb-1.75 px-2.5 flex items-center justify-between rounded-t-md border-2 border-b-0 border-line text-[12.5px] font-bold even:translate-y-[19px]'

/** The start in one look: the lights, the best launch, and the grid as the cars stood on it, each slot coloured by how its car got away.
 *  Cars that started from the pit lane stand behind the grid in a dashed box. */
export function StartGrid({ cars, year }: { cars: StartCar[]; year: number }) {
  const best = cars.find(c => c.launch_s != null)
  const size = [...cars].map(c => Math.abs(c.launch_s ?? 0)).filter(v => v > 0).sort((a, b) => a - b)
  const full = Math.max(.1, 2.5 * (size[Math.floor(size.length / 2)] ?? 0)) // a wet start spreads the cars more
  const fill = (v: number) => `color-mix(in srgb, var(${v < 0 ? '--better' : '--worse'}) ${Math.round(8 + Math.min(1, Math.abs(v) / full) * 44)}%, transparent)`
  const slots = Array.from({ length: Math.max(0, ...cars.map(c => c.grid ?? 0)) }, (_, i) => cars.find(c => c.grid === i + 1))
  const behind = cars.filter(c => c.grid == null)
  return <section className="p-4.5 rounded-[22px] border border-line bg-surface-2 self-start upto-1000:w-full upto-1000:max-w-105 upto-1000:mx-auto">
    <div className="mb-3.5 p-2.75 gap-2.25 flex justify-center rounded-[14px] bg-[#0b0c10]" aria-hidden="true">{Array.from({ length: 5 }, (_, i) => <i key={i} className="size-6.25 rounded-circle bg-[radial-gradient(circle_at_38%_32%,#ff8d7d,#e3142b_55%,#8c0716)] shadow-[0_0_14px_#e3142b88]"/>)}</div>
    {best && <><p className="eyebrow">Best launch</p>
      <p className="tint mt-0.5 mb-3 flex items-baseline justify-between" style={colour(best.driver.team.name, year)}>
        <span className="text-[46px] font-extralight tracking-[-.045em] leading-[1.15] tabular-nums">{seconds(best.launch_s!)}<small className="ml-1.5 text-[16px] font-normal tracking-normal text-muted">s</small></span>
        <span className="pace-team [&&]:text-[16px] [&&]:font-bold"><i/>{best.driver.code}</span></p></>}
    <div className="pt-3 border-t border-line"><p className="eyebrow">On the grid</p>
      <ol className="mt-3.5 pb-4.75 grid grid-cols-2 gap-x-6.5">
        {slots.map((c, i) => !c ? <li key={i} className={`${slot} border-dashed text-quiet font-medium`}>empty<small className="text-[11px]">{i + 1}</small></li>
          : <li key={i} className={slot} style={c.launch_s == null ? undefined : { background: fill(c.launch_s) } as CSSProperties}
            {...tip(c.launch_s == null ? { who: c.driver.code, why: `Not measured: ${c.reason}.` } : { who: c.driver.code, side: `started ${i + 1}`, big: `${seconds(c.launch_s)} s`, say: 'over the first 50 m, against the middle of the grid' })}>
            <span className={c.launch_s == null ? 'text-muted font-medium' : ''}>{c.driver.code}</span><small className="text-[11px] text-muted font-medium tabular-nums">{i + 1}</small></li>)}
        {behind.map(c => <li key={c.driver.number} className={`${slot} border-dashed font-medium text-muted`}{...tip({ who: c.driver.code, why: `Not measured: ${c.reason}.` })}>{c.driver.code}<small className="text-[11px]">{c.pit_lane ? 'pit lane' : 'no slot'}</small></li>)}
      </ol>
      <div className="mt-3 h-2.25 rounded-[5px] opacity-70 bg-[linear-gradient(90deg,var(--better),color-mix(in_srgb,var(--better)_10%,transparent)_50%,color-mix(in_srgb,var(--worse)_10%,transparent)_50%,var(--worse))]"/>
      <p className="mt-1.5 flex justify-between text-[12px] text-muted font-medium"><span>quicker away</span><span>slower</span></p>
    </div>
  </section>
}
