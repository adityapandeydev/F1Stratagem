import type { CSSProperties } from 'react'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import type { RaceCompound, StintWear } from '../api/types/event-tyre-wear'
import { tip } from '../ui/tip'

const Z = 1.2816
const rate = (v: number) => v.toFixed(3) + ' s'
const signedRate = (v: number) => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(3)
const ORDER = ['SOFT', 'MEDIUM', 'HARD', 'INTERMEDIATE', 'WET']
const cls = (c: string) => 'c-' + (ORDER.includes(c) ? c.toLowerCase() : 'unknown')

/** Every stint as a dot on one scale of time lost per lap: a row per driver, the dot in the tyre's colour and sized by its clean laps,
 *  the whisker its 80 % interval, dashed lines at each compound's race rate. Drivers easiest on the tyres first. */
export function StintDots({ stints, compounds, year }: { stints: StintWear[]; compounds: RaceCompound[]; year: number }) {
  const lo = Math.min(0, ...stints.map(s => s.rate_s - Z * s.se_s)), hi = Math.max(.05, ...stints.map(s => s.rate_s + Z * s.se_s))
  const x = (v: number) => (v - lo) / (hi - lo) * 100
  const drivers = [...new Map(stints.map(s => [s.driver.id, s.driver])).values()].map(d => {
    const own = stints.filter(s => s.driver.id === d.id)
    return { d, own, vs: own.reduce((a, s) => a + s.vs_compound_s * s.laps, 0) / own.reduce((a, s) => a + s.laps, 0) }
  }).sort((a, b) => a.vs - b.vs)
  const maxLaps = Math.max(...stints.map(s => s.laps))
  const step = hi - lo > .4 ? .1 : hi - lo > .15 ? .05 : .02
  const ticks: number[] = []; for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) ticks.push(+v.toFixed(3))
  return <div className="ty-dots">
    <ol>{drivers.map(({ d, own, vs }) => <li key={d.id} data-driver={d.id} className="tint gap-3 border-t border-t-[color-mix(in_srgb,var(--line)_50%,transparent)] grid grid-cols-[minmax(110px,160px)_minmax(0,1fr)_80px] items-center min-h-7.5 [&&]:upto-700:grid-cols-[56px_minmax(0,1fr)_62px]" style={colour(d.team.name, year)}>
      <span className="pace-team"><i className="bg-(color:--series)"/>{d.code}<small className="upto-700:hidden">{teamDisplayName(d.team.name, year)}</small></span>
      <span className="relative h-6.5">
        {ticks.map(t => <i key={t} className={'inset-y-0 absolute w-px bg-line opacity-50 [&.zero]:bg-muted [&.zero]:opacity-80' + (Math.abs(t) < 1e-9 ? ' zero' : '')} style={{ left: `${x(t)}%` }}/>)}
        {/* a rate no single stint comes near (a compound without measured stints) is off this scale; it stands in the key above */}
        {compounds.filter(c => c.rate_s >= lo && c.rate_s <= hi).map(c => <i key={c.compound} className={'inset-y-0 border-l-[1.5px] border-l-(color:--compound) border-dashed absolute w-0 opacity-70 ' + cls(c.compound)} style={{ left: `${x(c.rate_s)}%` }}/>)}
        {own.map(s => <i key={'w' + s.stint} className={'top-[50%] border-t-[1.5px] border-t-(color:--compound) absolute h-0 opacity-45 ' + cls(s.compound)} style={{ left: `${x(s.rate_s - Z * s.se_s)}%`, width: `${x(s.rate_s + Z * s.se_s) - x(s.rate_s - Z * s.se_s)}%` }}/>)}
        {own.map(s => <span key={s.stint} className={'top-[50%] size-(--d) rounded-circle absolute transform-[translate(-50%,-50%)] bg-(color:--compound) [box-shadow:0_0_0_1.5px_var(--canvas)] [&.used]:border-[1.5px] [&.used]:border-(color:--compound) [&.used]:bg-[color-mix(in_srgb,var(--compound)_50%,transparent)] ' + cls(s.compound) + (s.fresh_tyre === false ? ' used' : '')}
          style={{ left: `${x(s.rate_s)}%`, '--d': `${7 + 9 * s.laps / maxLaps}px` } as CSSProperties}
          {...tip({ who: d.code, side: `laps ${s.first_lap}–${s.last_lap}`, big: rate(s.rate_s), say: `a lap, ${signedRate(s.vs_compound_s)} s against the race rate`, tyre: { compound: s.compound, used: s.fresh_tyre === false, text: `${s.age_from} to ${s.age_to} laps old, ${s.laps} clean laps` },
            range: { at: s.rate_s, lo: s.rate_s - Z * s.se_s, hi: s.rate_s + Z * s.se_s }, foot: `80 % range: ${rate(s.rate_s - Z * s.se_s)} to ${rate(s.rate_s + Z * s.se_s)}` })}/>)}
      </span>
      <span className="fl-num pit-n">{signedRate(vs)} s</span>
    </li>)}</ol>
    <div className="gap-3 grid grid-cols-[minmax(110px,160px)_minmax(0,1fr)_80px] items-center [&&]:upto-700:grid-cols-[56px_minmax(0,1fr)_62px]"><span/><span className="relative h-4.5">{ticks.map(t => <small className="absolute transform-[translateX(-50%)] text-muted text-[10.5px] whitespace-nowrap" key={t} style={{ left: `${x(t)}%` }}>{t > 0 ? '+' : ''}{t.toFixed(2)} s</small>)}</span><span/></div>
  </div>
}
