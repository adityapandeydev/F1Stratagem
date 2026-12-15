import type { CSSProperties } from 'react'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import type { CompoundWear, StintWear } from '../api/types/event-tyre-wear'
import type { SeasonWearRace } from '../api/types/season-tyre-wear'
import { Tyre, TYRE_NAMES, count } from './Tyre'
import { tip } from '../ui/tip'

const Z = 1.2816
const rate = (v: number) => v.toFixed(3) + ' s'
const signedRate = (v: number) => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(3)
const ORDER = ['SOFT', 'MEDIUM', 'HARD', 'INTERMEDIATE', 'WET']
const cls = (c: string) => 'c-' + (ORDER.includes(c) ? c.toLowerCase() : 'unknown')

/** One card per compound: the race's rate, and every stint measured on its own drawn as its own line from its first lap of tyre age. */
export function CompoundCards({ compounds, stints, year }: { compounds: CompoundWear[]; stints: StintWear[]; year: number }) {
  const sorted = [...compounds].sort((a, b) => ORDER.indexOf(a.compound) - ORDER.indexOf(b.compound))
  const maxAge = Math.max(10, ...stints.map(s => s.age_to)) + 1
  const W = 300, H = 150, l = 30, r = 6, t = 8, b = 18
  const x = (a: number) => l + a / maxAge * (W - l - r)
  const xTicks = [1, Math.round(maxAge / 3), Math.round(2 * maxAge / 3), maxAge - 1]
  return <div className="mb-1 gap-3 grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] [&&]:upto-600:gap-2 [&&]:upto-600:grid-cols-2">{sorted.map(c => {
    const own = stints.filter(s => s.compound === c.compound)
    // each card fits its own lines (a wet race can lose or gain tens of seconds on one compound and a fraction on another)
    const ends = [0, c.rate_s * maxAge, ...own.map(s => s.rate_s * (s.age_to - s.age_from))]
    const hiE = Math.max(0, ...ends), loE = Math.min(0, ...ends), pad = Math.max(.5, (hiE - loE) * .04)
    const top = hiE + pad, bottom = loE - (loE < 0 ? pad : 0)
    const y = (v: number) => t + (top - v) / (top - bottom) * (H - t - b)
    // ticks rounded toward zero so they stay inside the box; one closer than 15 % of the height to zero is dropped so labels never collide
    const nice = (v: number) => Math.abs(v) >= 10 ? Math.trunc(v / 5) * 5 : Math.abs(v) >= 2 ? Math.trunc(v) : Math.trunc(v * 10) / 10
    const yTicks = [0, nice(hiE), nice(loE)].filter((v, i, a) => a.indexOf(v) === i && (v === 0 || Math.abs(v) >= (top - bottom) * .15))
    const clip = 'ty-clip-' + c.compound
    return <div key={c.compound} className={'px-4 pt-3.5 pb-2.5 rounded-[18px] border border-[color-mix(in_srgb,var(--compound)_40%,var(--line))] bg-transparent bg-[linear-gradient(160deg,color-mix(in_srgb,var(--compound)_16%,transparent),color-mix(in_srgb,var(--compound)_3%,transparent)_70%)] [&&]:upto-600:px-2.5 [&&]:upto-600:pt-2.5 [&&]:upto-600:pb-1.5 ' + cls(c.compound)}>
      <p className="flex justify-between items-center"><Tyre compound={c.compound}/><small className="text-muted text-[11.5px] upto-600:hidden">{count(c.stints, 'stint')} measured on their own</small></p>
      <p className="mt-2 mb-1 gap-1.5 flex items-baseline"><b className="text-[clamp(30px,3vw,42px)] font-light tracking-[-.03em] tabular-nums">{signedRate(c.rate_s)}</b><small className="text-muted text-[12px]">s a lap of tyre age</small></p>
      <svg viewBox={`0 0 ${W} ${H}`} className="pace-lines overflow-visible w-full h-auto" role="img" aria-label={`${TYRE_NAMES[c.compound] ?? c.compound}: each stint's time lost against tyre age`}>
        <defs><clipPath id={clip}><rect x={l} y={t} width={W - l - r} height={H - t - b}/></clipPath></defs>
        {yTicks.map(v => <g key={v}><line x1={l} x2={W - r} y1={y(v)} y2={y(v)} className="grid"/><text x={l - 4} y={y(v) + 3} textAnchor="end" className="axis">{v > 0 ? `+${v}s` : v < 0 ? `−${-v}s` : '0'}</text></g>)}
        {xTicks.map(a => <text key={a} x={x(a)} y={H - 4} textAnchor="middle" className="axis">{a === 1 ? 'lap 1' : a}</text>)}
        <g clipPath={`url(#${clip})`}>
        {own.map(s => <line key={s.driver.id + s.stint} x1={x(s.age_from)} x2={x(s.age_to)} y1={y(0)} y2={y(s.rate_s * (s.age_to - s.age_from))}
          className="tint stroke-(color:--series) stroke-[number:1.6] [stroke-linecap:round] opacity-75" style={colour(s.driver.team.name, year)} {...tip({ who: s.driver.code, side: `laps ${s.first_lap}–${s.last_lap}`, big: rate(s.rate_s), say: 'a lap', tyre: { compound: s.compound, used: s.fresh_tyre === false, text: `${s.age_from} to ${s.age_to} laps old` } })}>
          </line>)}
        <line x1={x(0)} x2={x(maxAge)} y1={y(0)} y2={y(c.rate_s * maxAge)} className="stroke-ink stroke-[number:2.6] [stroke-linecap:round]" {...tip({ who: 'Race rate', big: rate(c.rate_s), say: 'a lap', tyre: { compound: c.compound, text: TYRE_NAMES[c.compound] } })}/>
        </g>
      </svg>
    </div>
  })}</div>
}

/** Every stint as a dot on one scale of time lost per lap: a row per driver, the dot in the tyre's colour and sized by its clean laps,
 *  the whisker its 80 % interval, dashed lines at each compound's race rate. Drivers easiest on the tyres first. */
export function StintDots({ stints, compounds, year }: { stints: StintWear[]; compounds: CompoundWear[]; year: number }) {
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
    <ol>{drivers.map(({ d, own, vs }) => <li key={d.id} className="tint gap-3 border-t border-t-[color-mix(in_srgb,var(--line)_50%,transparent)] grid grid-cols-[minmax(110px,160px)_minmax(0,1fr)_80px] items-center min-h-7.5 [&&]:upto-700:grid-cols-[56px_minmax(0,1fr)_62px]" style={colour(d.team.name, year)}>
      <span className="pace-team"><i className="bg-(color:--series)"/>{d.code}<small className="upto-700:hidden">{teamDisplayName(d.team.name, year)}</small></span>
      <span className="relative h-6.5">
        {ticks.map(t => <i key={t} className={'inset-y-0 absolute w-px bg-line opacity-50 [&.zero]:bg-muted [&.zero]:opacity-80' + (Math.abs(t) < 1e-9 ? ' zero' : '')} style={{ left: `${x(t)}%` }}/>)}
        {compounds.map(c => <i key={c.compound} className={'inset-y-0 border-l-[1.5px] border-l-(color:--compound) border-dashed absolute w-0 opacity-70 ' + cls(c.compound)} style={{ left: `${x(c.rate_s)}%` }}/>)}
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

/** Every race's rate per compound as a grid, shaded by how much was lost per lap; the races not measured listed with their reason. */
export function RaceGrid({ races }: { races: SeasonWearRace[] }) {
  const comps = ORDER.filter(c => races.some(r => r.compounds.some(x => x.compound === c)))
  // shaded on the dry compounds' range: a wet race's far larger figure gets the darkest shade without washing out the rest
  const dry = races.flatMap(r => r.compounds.filter(c => !['INTERMEDIATE', 'WET'].includes(c.compound)).map(c => c.rate_s))
  const max = Math.max(.05, ...(dry.length ? dry : races.flatMap(r => r.compounds.map(c => c.rate_s))))
  const missing = races.filter(r => r.reason)
  return <>
    <div className="tg-table-wrap"><table className="ty-grid-table [border-spacing:3px] w-full table-fixed upto-900:min-w-[calc(46px_+_var(--n)_*_44px)]" style={{ '--n': races.length } as CSSProperties}>
      <thead><tr><th className="text-muted font-bold whitespace-nowrap w-12.5"/>{races.map(r => <th className="text-muted font-bold whitespace-nowrap" key={r.event_key} {...tip(r.reason && { who: `Round ${r.round}: not measured`, why: r.reason })}>R{r.round}</th>)}</tr></thead>
      <tbody>{comps.map(c => <tr key={c}><th className="h-12.5 text-muted text-[10.5px] font-bold tracking-[.04em] whitespace-nowrap"><Tyre compound={c}/></th>{races.map(r => {
        const v = r.compounds.find(x => x.compound === c)
        return <td key={r.event_key}>{v ? <span className="ty-cell" style={{ '--a': `${Math.min(1, Math.max(0, v.rate_s) / max) * 85}%` } as CSSProperties}
          {...tip({ who: `Round ${r.round}`, side: TYRE_NAMES[c], big: rate(v.rate_s), say: 'a lap of tyre age' })}>{v.rate_s.toFixed(3)}</span>
          : <span className="ty-cell none" {...tip({ who: `Round ${r.round}: not measured`, why: r.reason ?? 'Not raced, or too few stints to measure.' })}>–</span>}</td>
      })}</tr>)}</tbody>
    </table></div>
    <p className="pace-legend"><span><i className="rounded-sm w-10 h-2.25 bg-transparent bg-[linear-gradient(90deg,color-mix(in_srgb,var(--line)_40%,transparent),#e8892b)]"/>darker: more lost per lap (darkest at {rate(max)} and above)</span><span>Dash: the compound was not raced, or too few stints to measure</span></p>
    {missing.length > 0 && <ul className="mt-2 gap-0.75 grid text-[12px] text-muted">{missing.map(r => <li key={r.event_key}><b className="text-ink">R{r.round}</b> not measured: {r.reason}.</li>)}</ul>}
  </>
}
