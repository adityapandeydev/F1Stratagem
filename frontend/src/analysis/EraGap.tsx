import { useState } from 'react'
import type { FastestDrivers } from '../api/types/fastest-drivers'
import { eraStep } from '../methods/drivers'
import { sheet } from '../share/sheet'
import { Card } from '../ui/Card'
import { CarMark } from '../ui/CarMark'
import { Method } from '../ui/Method'
import { usePhone } from '../ui/phone'
import { tip } from '../ui/tip'
import { useWidth } from '../ui/width'
import { KindSwitch } from './KindSwitch'
import type { Kind } from './TeammateGraph'

type Step = FastestDrivers['spread'][number]
const ROADS = 5, GOLD = '#f0b429', WINGS = 1968
const metres = (v: number) => `${v < 20 ? v.toFixed(1) : Math.round(v)} m`
const range = (e: Step) => `80 % range: ${e.step.lo.toFixed(2)} to ${e.step.hi.toFixed(2)} %`

/** How far apart two drivers in the same car usually were: five seasons as cars on a road, every season as a bar. */
export function EraGap({ steps, kind, setKind }: { steps: Step[]; kind: Kind; setKind: (k: Kind) => void }) {
  const phone = usePhone(), [el, W] = useWidth<HTMLDivElement>(260, 1700), first = steps[0].season, last = steps[steps.length - 1].season
  // five seasons spread evenly over the years, the first and the latest among them; a click puts another in the place of the nearest
  const start = Array.from({ length: ROADS }, (_, i) => steps[Math.round(i * (steps.length - 1) / (ROADS - 1))].season)
  const [own, setOwn] = useState<{ kind: Kind; list: number[]; on: number } | null>(null), list = own?.kind === kind ? own.list : start, on = own?.kind === kind ? own.on : last
  const put = (season: number) => { if (list.includes(season)) return setOwn({ kind, list, on: season })
    const near = list.reduce((a, b) => Math.abs(b - season) < Math.abs(a - season) ? b : a); setOwn({ kind, list: [...list.filter(s => s !== near), season].sort((a, b) => a - b), on: season }) }
  const high = Math.max(...steps.map(e => e.metres)), car = phone ? .5 : 1, long = 91 * car, H = phone ? 44 : 60, x1 = W - long - 14, per = (x1 - long - 26) / high, tall = Math.max(...steps.map(e => e.step.pct))
  return <Card className="champ-full" eyebrow={`One step in each era · ${kind === 'race' ? 'race pace' : 'qualifying'}`} title="How far apart the drivers were" actions={<KindSwitch kind={kind} set={setKind}/>}
    table={sheet(steps, { Season: e => e.season, 'One step (%)': e => e.step.pct, '80 % range from (%)': e => e.step.lo, 'to (%)': e => e.step.hi, 'On a lap of 5 km (m)': e => e.metres })}>
    <p className="mt-0.5 mb-4 text-muted text-[14px]">Two teammates, one lap of a 5 km circuit: the usual distance between them at the line.</p>
    <div className="gap-2.5 grid upto-700:gap-3">{list.map(season => { const e = steps.find(s => s.season === season)!, here = season === on, gap = e.metres * per, x0 = x1 - gap, label = !phone && gap > 200, mid = (x0 + x1) / 2, away = x0 - long - 90, old = season < WINGS
      return <div key={season} className="gap-x-5 grid grid-cols-[72px_minmax(0,1fr)] items-center [&&]:upto-700:grid-cols-[minmax(0,1fr)]" {...tip({ who: String(season), big: metres(e.metres), say: 'between two teammates after a lap of 5 km', foot: range(e) })}>
        <span className={`tabular-nums tracking-[-.02em] ${here ? 'text-[25px] font-bold' : 'text-[24px] font-[250]'} upto-700:text-[17px] upto-700:mb-1`}>{season}{phone && <small className="ml-2 font-medium text-[13px]"><b>{metres(e.metres)}</b> <span className="text-muted">{e.step.pct.toFixed(2)} %</span></small>}</span>
        <div className="min-w-0"><svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="block max-w-full" aria-label={`${season}: ${metres(e.metres)}`} role="img">
          <rect width={W} height={H} rx="14" className={here ? 'fill-[color-mix(in_srgb,#5c74e8_17%,var(--surface-2))]' : 'fill-surface-2'}/>
          <path d={`M14 ${H / 2}H${Math.max(14, (label || phone ? x0 - long : away - 72) - 10)}`} stroke="var(--text)" strokeOpacity=".14" strokeWidth="2" strokeDasharray="26 22"/>
          <g className="transition-transform duration-500 ease-out motion-reduce:transition-none" style={{ transform: `translate(${x0 - long}px,0)`, color: '#8b93a8' }}><CarMark y={H / 2} scale={car} old={old}/></g>
          <g style={{ color: GOLD }}><CarMark x={x1} y={H / 2} scale={car} old={old}/><path d={`M${x0 + 7} ${H / 2}${label ? `H${mid - 72}M${mid + 72} ${H / 2}` : ''}H${x1 - 7}M${x0 + 7} ${H / 2 - 6}v12M${x1 - 7} ${H / 2 - 6}v12`} stroke="currentColor" strokeWidth="2"/></g>
          {!phone && <text x={label ? mid : away} y={H / 2 + 6} textAnchor="middle" fontSize="16" className="fill-ink font-bold">{metres(e.metres)} <tspan fontSize="12.5" className="fill-muted font-normal">{e.step.pct.toFixed(2)} %</tspan></text>}
        </svg></div></div> })}</div>
    <div className="mt-6 gap-x-5 grid grid-cols-[72px_minmax(0,1fr)] [&&]:upto-700:grid-cols-[minmax(0,1fr)]"><span className="upto-700:hidden"/><div className="min-w-0">
      <p className="mb-3 text-[14px] font-[650]">Every season <span className="text-muted font-normal">click one to put it on the road</span></p>
      <div ref={el} className="h-22 flex items-end">{steps.map(e => <button key={e.season} type="button" aria-label={`${e.season}: ${metres(e.metres)}`} aria-pressed={list.includes(e.season)} onClick={() => put(e.season)} {...tip({ who: String(e.season), big: metres(e.metres), say: `${e.step.pct.toFixed(2)} % of a lap`, foot: range(e), go: list.includes(e.season) ? undefined : 'put it on the road' })}
        className="group h-full flex-1 min-w-0 px-px flex items-end cursor-pointer"><i className="block w-full rounded-[3px] bg-ink-20 transition-colors group-hover:bg-muted group-aria-pressed:bg-[#f0b429]" style={{ height: `${e.step.pct / tall * 100}%` }}/></button>)}</div>
      <div className="mt-1.5 h-4 relative text-muted text-[11.5px]">{steps.filter(e => e.season % (phone && last - first > 40 ? 20 : 10) === (phone && last - first > 40 ? 10 : 0) || e.season === first).filter((e, i, l) => i !== 1 || e.season - l[0].season > 3).map(e => <span key={e.season} className="absolute" style={{ left: `${(e.season - first) / steps.length * 100}%` }}>{e.season}</span>)}</div>
    </div></div>
    <Method m={eraStep} lead="The usual gap between two drivers in the same car. Hover a season for its range."/>
  </Card>
}
