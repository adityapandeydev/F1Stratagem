import type { CSSProperties } from 'react'
import { colour } from '../../championship/standings'
import { inkOn } from '../../theme/teamColours'
import { CarPicture } from '../RaceCar'
import { THIN } from '../turning/figures'

/* What the two Held off cards share: how a figure is written, and the cars behind a driver in a row. */

export type Starter = { driver: { id: string; name: string }; code: string; team: { name: string } }
/** Everybody in it, by id: the short name and the car. */
export type People = Map<string, Starter & { short: string }>

/** A driver's car, with the ink that can be read on it. */
export const paint = (w: { team: { name: string } } | undefined, season: number) =>
  ({ ...colour(w?.team.name, season), ...(w && { '--ink-dark': inkOn(w.team.name, season, 'dark'), '--ink-light': inkOn(w.team.name, season, 'light') }) }) as CSSProperties

export const one = (v: number) => Math.abs(v) < .05 ? '0.0' : v.toFixed(1).replace('-', '−')
export const signed = (v: number) => (v >= .05 ? '+' : '') + one(v)
export const below = (v: number) => v <= -.05
export const laps = (n: number) => `${n} ${n === 1 ? 'lap' : 'laps'}`
/** A teammate behind: the stripes of the site's own car colour. */
export const MATE = 'bg-[repeating-linear-gradient(135deg,var(--series)_0_3px,color-mix(in_srgb,var(--series)_62%,#000)_3px_6px)]'
export const KEY = '[--key:#36c9ae] light:[--key:#0a8f78] [--road:#12141b] light:[--road:#eef0fb]'
/** More lost than was likely. */
export const LOST = 'bg-[repeating-linear-gradient(135deg,var(--worse)_0_3px,transparent_3px_5px)]'

/** The three figures of a driver: likely, lost, held off. */
export function Figures({ d, big }: { d: { likely: number; lost: number; held: number }; big?: boolean }) {
  const size = big ? 'text-[38px] upto-700:text-[28px]' : 'text-[30px] upto-700:text-[28px]'
  return <div className="flex gap-8 upto-700:gap-5.5">{([[one(d.likely), 'places likely to go'], [String(d.lost), d.lost === 1 ? 'place lost' : 'places lost'], [one(d.held), 'held off']] as const).map(([v, say], i) =>
    <p key={say} className="grid gap-1 justify-items-end upto-700:justify-items-start"><b className={`${THIN} ${size} ${i === 2 ? below(d.held) ? '[&&]:font-normal text-worse' : '[&&]:font-normal text-(--key)' : ''}`}>{v}</b>
      <span className="text-muted text-[12.5px] whitespace-nowrap">{say}</span></p>)}</div>
}

/** The driver in front, and whoever was close behind, the most laps next to the driver. */
export function Convoy({ id, by, people, season, big }: { id: string; by: { driver: string; laps: number; teammate: boolean }[]; people: People; season: number; big?: boolean }) {
  const me = people.get(id)!, road = big ? 'gap-5 rounded-[20px] px-6.5 pt-5 pb-4 min-h-[138px] bg-[linear-gradient(90deg,transparent,var(--road)_18%)] upto-700:gap-2 upto-700:px-3 upto-700:py-3.5 upto-700:min-h-[108px]'
    : 'gap-2.5 rounded-[14px] px-4.5 py-2 min-h-[58px] bg-[linear-gradient(90deg,transparent,var(--road)_22%)] upto-700:px-3'
  const width = big ? 'w-28 upto-1280:w-24 upto-700:w-16.5' : 'w-13.5 upto-700:w-10'
  return <div className={`flex items-center justify-end ${big ? 'upto-700:items-start' : ''} ${road}`}>
    {!by.length && <span className="mr-auto pl-4 text-muted text-[12.5px]">nobody within a second behind</span>}
    {by.slice(0, 5).map((b, i) => { const x = people.get(b.driver)
      return <div key={b.driver} data-driver={b.driver} style={paint(x, season)} className={`tint grid min-w-0 justify-items-center ${big ? 'upto-700:mt-0.75' : i > 2 ? '@max-[400px]:hidden' : ''} ${i > 2 ? 'upto-700:hidden' : ''}`}>
        <CarPicture season={season} className={`block ${width}`}/>
        {big ? <><b className="mt-1.5 text-[14px] font-[650] whitespace-nowrap upto-700:text-[12.5px]"><span className="upto-700:hidden">{x?.short}</span><span className="hidden upto-700:inline">{x?.code}</span></b>
          <small className="text-center text-muted text-[12.5px] whitespace-nowrap upto-700:text-[11px]">{laps(b.laps)}{b.teammate && <><span className="upto-700:hidden"> · teammate</span><span className="hidden upto-700:block">teammate</span></>}</small></>
        : <span className="flex items-baseline gap-1.25 text-[11.5px] whitespace-nowrap"><b className="font-[650]">{x?.code}</b><small className="text-muted text-[11px]">{b.laps}{b.teammate && ' · teammate'}</small></span>}
      </div> }).reverse()}
    <div data-driver={id} style={paint(me, season)} className={`tint grid min-w-0 justify-items-center ${big ? 'self-start ml-8.5 upto-1280:ml-5 upto-700:ml-2' : 'ml-3.5'}`}>
      <CarPicture season={season} className={`block ${big ? 'w-34 upto-1280:w-29 upto-700:w-20' : 'w-14.5 upto-700:w-11'}`}/>
      {big ? <b className="mt-1.5 text-[16px] font-[720] whitespace-nowrap upto-700:text-[13.5px]"><span className="upto-700:hidden">{me.short}</span><span className="hidden upto-700:inline">{me.code}</span></b>
        : <b className="text-[11.5px] font-[650]">{me.code}</b>}</div>
  </div>
}
