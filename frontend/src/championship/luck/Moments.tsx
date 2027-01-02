import type { LuckMoment, WithoutLuck } from '../../api/types/without-luck'
import { luckMoments } from '../../methods/championship'
import { shorts } from '../../analysis/strike/figures'
import { sheet } from '../../share/sheet'
import { CarTop, INSIDE } from '../../ui/CarTop'
import { Card } from '../../ui/Card'
import { Method } from '../../ui/Method'
import { Empty } from '../../ui/States'
import { colour } from '../standings'
import { CarShape } from './CarShape'
import { BROKE, QUALIFYING, signed, tell, whole, zoneOf } from './figures'

const FIVE = 5, GAVE = 2
const COUNT = ['No moment', 'The moment', 'The two moments', 'The three moments', 'The four moments', 'The five moments']

/** Three that cost most and two that gave most; where luck gave nothing that is known, those that cost most. */
function pick(all: LuckMoment[]): LuckMoment[] {
  const gave = all.filter(m => m.gain <= -.5).slice(0, GAVE), cost = all.filter(m => m.gain >= .5).slice(0, FIVE - gave.length)
  return [...cost, ...gave]
}

export function Moments({ d, undone }: { d: WithoutLuck; undone: number }) {
  const all = d.moments.filter(m => m.kind & undone), five = pick(all), names = shorts(d.drivers.map(x => x.driver)), gave = five.filter(m => m.gain < 0).length
  const table = sheet(all, { Race: m => d.rounds.find(r => r.event_key === m.event_key)?.name, Driver: m => d.drivers.find(x => x.driver.id === m.driver)?.driver.name, What: m => tell(m, d, names.get(m.driver) ?? m.driver).head, Lap: m => m.lap, 'Place before': m => m.before, 'Place after': m => m.after, Points: m => Math.round(m.gain * 10) / 10 })
  return <Card eyebrow="The season’s luck" title={undone ? `${COUNT[five.length]} that counted most` : 'Nothing is taken out'} table={table}>
    {five.length ? <ul className="grid grid-cols-5 gap-7.5 upto-1180:grid-cols-6 upto-700:grid-cols-1">{five.map((m, i) => <Moment key={m.event_key + m.driver + m.kind + m.lap} m={m} d={d} name={names.get(m.driver) ?? m.driver} wide={five.length === FIVE && i > 2}/>)}</ul> : <Empty>{undone ? 'Nothing of this moved anybody’s points.' : 'Pick above what to take out.'}</Empty>}
    <Method m={luckMoments} lead={gave ? 'Those that cost most and those that gave most, in points.' : 'Those that cost most, in points.'}/>
  </Card>
}

function Moment({ m, d, name, wide }: { m: LuckMoment; d: WithoutLuck; name: string; wide: boolean }) {
  const t = tell(m, d, name), who = d.drivers.find(x => x.driver.id === m.driver), zone = zoneOf(m.what), broke = m.kind === BROKE || m.kind === QUALIFYING
  return <li data-driver={m.driver} style={colour(who?.team.name, d.season, who?.step)} className={`tint min-w-0 upto-1180:col-span-2 upto-700:col-auto ${wide ? 'upto-1180:col-span-3' : ''}`}>
    <p className="flex items-baseline justify-between gap-2.5"><span className="text-muted text-[13px] font-[650]">{t.where}</span><span className={`text-[38px] font-[250] leading-none tracking-[-.04em] ${m.gain > 0 ? 'text-better' : 'text-worse'}`}>{signed(whole(m.gain))}</span></p>
    <div className="mt-3 mb-3.5 grid h-32 items-center"><div className="w-full max-w-82.5">{broke
      ? <CarTop zones={INSIDE} bare label={zone ? `The car from above, ${zone.name.toLowerCase()} lit` : 'The car from above'} lit={new Map(zone ? [[zone.id, { colour: 'var(--worse)', strength: 1, value: '' }]] : [])}/>
      : <Road from={m.before ?? 1} to={m.after ?? 1}/>}</div></div>
    <b className="block text-[16px] leading-[1.3] font-bold">{t.head}</b>
    <p className="mt-1.5 text-muted text-[13px] leading-[1.5]">{t.text}</p>
  </li>
}

/** From one place to another: the hollow car before, the full one after. */
function Road({ from, to }: { from: number; to: number }) {
  const first = Math.max(1, Math.min(from, to, Math.max(from, to) - 6)), last = Math.max(first + 9, from, to), x = (p: number) => 306 - (p - first) * (243 / (last - first)), up = to < from
  const a = x(from), b = x(to), bend = up ? `M${a + 4} 38C${a + 18} 12 ${b - 50} 12 ${b - 34} 24` : `M${a - 40} 24C${a - 54} 12 ${b + 22} 12 ${b + 4} 38`
  return <svg viewBox="0 0 330 104" className="block w-full overflow-visible" role="img" aria-label={`Place ${from} before, place ${to} after`}>
    {Array.from({ length: last - first + 1 }, (_, i) => first + i).map(p => <path key={p} d={`M${x(p)} 64v8`} stroke="var(--text)" strokeOpacity=".3"/>)}
    <path d="M40 68H312" stroke="var(--line)"/>
    <text x={a} y="90" textAnchor="middle" fontSize="12.5" className="fill-quiet">P{from}</text><text x={b} y="90" textAnchor="middle" fontSize="12.5" fontWeight="750" className="fill-ink">P{to}</text>
    {Math.abs(a - b) > 50 && <path d={bend} fill="none" stroke="var(--series)" strokeWidth="2" strokeDasharray="3 5"/>}
    <g transform={`translate(${a} 46)`} opacity=".7"><CarShape scale={.5} hollow/></g><g transform={`translate(${b} 46)`}><CarShape scale={.5}/></g>
  </svg>
}
