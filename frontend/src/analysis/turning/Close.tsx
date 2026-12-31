import { useId, useState } from 'react'
import { Link } from 'react-router'
import type { RaceChance, TurningPoint } from '../../api/types/turning-point'
import { howClose } from '../../methods/race'
import { sheet } from '../../share/sheet'
import { Card } from '../../ui/Card'
import { Method } from '../../ui/Method'
import { tip } from '../../ui/tip'
import { useWidth } from '../../ui/width'
import { lanes } from '../picked'
import { RaceCar } from '../RaceCar'
import { ordinal } from '../Tyre'
import { Flag, NIGHT, nth, paint, pct, said, THIN, when } from './figures'

/** Room a car's drawing takes, in its own units. */
const CAR = 126
/** Cars on the road: from this chance on, at most so many. */
const SEEN = .02
const MOST = 8
/** From here a driver was likelier to win than all the others together: a win to be lost. Below it, no place among the lost wins is given. */
const HAD = .5

/** One race: how close each driver came to the win at the best moment. */
export function CloseCard({ d, names }: { d: TurningPoint; names: Map<string, string> }) {
  const order = [...d.drivers].sort((a, b) => b.best - a.best), winner = d.drivers.find(x => x.driver.id === d.winner)!, near = order.filter(x => x !== winner)
  const [picked, setPicked] = useState(near[0]?.driver.id ?? d.winner), one = d.drivers.find(x => x.driver.id === picked) ?? winner, top = near[0]
  const title = !top ? 'Nobody else came close' : top.best >= HAD ? `${names.get(top.driver.id)} had it at ${said(top.best)} and ${top.finish ? `finished ${nth(top.finish)}` : 'went out'}` : `Nobody came closer than ${names.get(top.driver.id)}, at ${said(top.best)}`
  const cars = [winner, ...near.filter(x => x.best >= SEEN).slice(0, MOST - 1)]
  return <Card className="champ-full" eyebrow="How close they came" title={title} table={sheet([winner, ...near], { Driver: x => x.driver.name, Team: x => x.team.name, 'Best chance (%)': x => x.best * 100, 'After lap': x => x.best_lap, Started: x => x.grid || null, Finished: x => x.finish })}>
    <div className="grid grid-cols-[minmax(0,1fr)_330px] overflow-hidden rounded-2xl border border-line upto-1100:grid-cols-[minmax(0,1fr)_270px] upto-900:grid-cols-1">
      <Road d={d} cars={cars} names={names} picked={one.driver.id} pick={setPicked}/>
      <Side d={d} x={one}/>
    </div>
    <Method m={howClose} lead={`Each car stands at the best chance its driver had at any moment of the race.${near.length > cars.length - 1 ? ` ${near.length - cars.length + 1} never reached ${near[cars.length - 1].best < SEEN ? `${SEEN * 100} %` : pct(near[cars.length - 1].best + .001)}.` : ''}`}/>
  </Card>
}

function Side({ d, x }: { d: TurningPoint; x: RaceChance }) {
  const won = x.driver.id === d.winner, rows: [string, string][] = won
    ? [['When', when(x.low_lap ?? 0)], ['Started', x.grid ? ordinal(x.grid) : 'from the pits'], [`Comebacks since ${d.from}`, `${ordinal(x.rank)} of ${d.ranked}`]]
    : [['When', when(x.best_lap)], ['Started', x.grid ? ordinal(x.grid) : 'from the pits'], ['Finished', x.finish ? ordinal(x.finish) : 'not classified'], ...(x.best >= HAD ? [[`Lost wins since ${d.from}`, x.rank === 1 ? 'the biggest' : `${ordinal(x.rank)} biggest`] as [string, string]] : [])]
  const list = won || x.best >= HAD
  return <div data-driver={x.driver.id} style={paint(x, d.event.season)} className="tint grid content-center border-l border-line bg-[linear-gradient(115deg,color-mix(in_srgb,var(--series)_26%,transparent),transparent_66%)] px-6.5 py-5 upto-900:border-l-0 upto-900:border-t">
    <p className="eyebrow">{won ? 'The winner · lowest chance' : 'Picked · best chance'}</p>
    <h3 className="mt-1 text-[21px] font-bold tracking-[-.02em]">{x.driver.name}</h3><p className="text-muted text-[13.5px]">{x.team.name}</p>
    <p className={`${THIN} mt-2.5 mb-3 text-[58px]`}>{pct(won ? x.low ?? 0 : x.best)}</p>
    {rows.map(([a, b]) => <p key={a} className="flex justify-between gap-3 border-t border-line py-2 text-[13.5px]"><span className="text-muted">{a}</span><b className="text-right">{b}</b></p>)}
    {list && <Link data-screen="" to={`/history/comebacks?${won ? '' : 'list=lost&'}races=${d.event.event_key}.${x.driver.id}`} className="mt-2 justify-self-start rounded-xl border border-line bg-surface px-3.25 py-2 text-ink text-[13px] font-[650] no-underline hover:bg-surface-hover">{won ? 'Among all comebacks' : 'Among all lost wins'}</Link>}
  </div>
}

function Road({ d, cars, names, picked, pick }: { d: TurningPoint; cars: RaceChance[]; names: Map<string, string>; picked: string; pick: (id: string) => void }) {
  const [el, W] = useWidth<HTMLDivElement>(260, 1300, 2), id = 'close' + useId().replace(/[^a-zA-Z0-9]/g, ''), season = d.event.season
  const small = W < 560, k = small ? .5 : W < 800 ? .72 : .92, long = CAR * k, H = small ? 236 : 372, T = 16, B = H - 28, mid = (T + B) / 2 + 6, L = long * (small ? .92 : 1.08), F = W - (small ? 26 : 60), X = (v: number) => L + v * (F - L)
  const v = (x: RaceChance) => x.driver.id === d.winner ? 1 : x.best, lane = lanes(cars.map(x => X(v(x))), long + (small ? 2 : 10)), side = [0, -(small ? 62 : 106), small ? 62 : 106]
  const hero = cars.find(x => x.driver.id === picked && x.driver.id !== d.winner)
  return <div ref={el} className={`min-w-0 ${NIGHT}`}><svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} data-own-motion="" className="block">
    <defs><linearGradient id={`${id}-r`}><stop stopColor="#090b10"/><stop offset=".2" stopColor="#1b1e25"/><stop offset="1" stopColor="#20232b"/></linearGradient>
      <pattern id={`${id}-k`} width="36" height="7" patternUnits="userSpaceOnUse"><rect width="18" height="7" fill="#c8cbd4"/><rect x="18" width="18" height="7" fill="#b3202f"/></pattern>
      {hero && <linearGradient id={`${id}-g`} className="tint" style={paint(hero, season)}><stop style={{ stopColor: 'var(--series)' }} stopOpacity=".04"/><stop offset=".6" style={{ stopColor: 'var(--series)' }} stopOpacity=".42"/><stop offset="1" style={{ stopColor: 'var(--series)' }} stopOpacity=".1"/></linearGradient>}</defs>
    <rect y={T} width={W} height={B - T} fill={`url(#${id}-r)`}/><rect y={T - 7} width={W} height="7" fill={`url(#${id}-k)`} opacity=".55"/><rect y={B} width={W} height="7" fill={`url(#${id}-k)`} opacity=".55"/>
    {[0, .25, .5, .75].map(p => <g key={p}><path d={`M${X(p)} ${T}V${B}`} stroke="#fff" strokeOpacity=".16" strokeWidth="1.5" strokeDasharray="7 7"/><text x={X(p)} y={H - 6} textAnchor="middle" fontSize="12">{p * 100} %</text></g>)}
    {hero && <rect x={X(hero.best)} y={T} width={X(1) - X(hero.best)} height={B - T} fill={`url(#${id}-g)`} className="transition-[x,width] duration-500 motion-reduce:transition-none"/>}
    <Flag x={X(1)} y={T} h={B - T}/><text x={X(1) + 6} y={H - 6} textAnchor="middle" fontSize="12">won</text>
    {cars.map((x, i) => ({ x, i })).reverse().map(({ x, i }) => { const on = x.driver.id === picked, won = x.driver.id === d.winner, cx = X(v(x)), y = mid + side[lane[i]], name = names.get(x.driver.id)!
      return <g key={x.driver.id} role="button" tabIndex={0} aria-pressed={on} aria-label={`${x.driver.name}, ${won ? 'won' : pct(x.best)}`} data-driver={x.driver.id} onClick={() => pick(x.driver.id)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(x.driver.id) } }} className="tint group cursor-pointer outline-none" style={paint(x, season)}
        {...tip({ who: x.driver.name, side: x.team.name, big: won ? 'Won' : pct(x.best), say: won ? `lowest chance ${pct(x.low ?? 0)}, ${when(x.low_lap ?? 0)}` : when(x.best_lap), rows: [['Started', x.grid ? ordinal(x.grid) : undefined], ['Finished', x.finish ? ordinal(x.finish) : 'not classified']] })}>
        <rect x={cx - long} y={y - 27 * k - 18} width={long} height={54 * k + 36} fill="transparent"/>
        <g transform={`translate(${cx} ${y}) scale(${k})`} className={`transition-[filter] duration-200 ${on || won ? '[filter:drop-shadow(0_0_9px_var(--series))]' : '[filter:drop-shadow(0_5px_7px_#0009)] group-hover:[filter:drop-shadow(0_0_7px_var(--series))]'} group-focus-visible:[filter:drop-shadow(0_0_5px_#fff)]`}><RaceCar season={season}/></g>
        {(!small || i < 5) && <text x={cx - 58 * k} y={y - 31 * k} textAnchor="middle" fontSize={small ? 10.5 : 13.5} className="[&&]:fill-[#f5f6f8] font-[680]">{name}{!won && <tspan className="font-light"> {pct(x.best)}</tspan>}</text>}
        {!small && i > 0 && i < 4 && <text x={cx - 58 * k} y={y + 38 * k} textAnchor="middle" fontSize="11.5">{when(x.best_lap)}</text>}
      </g> })}
  </svg></div>
}
