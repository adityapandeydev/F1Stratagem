import { useId } from 'react'
import type { TenthRace } from '../../api/types/tenth-race'
import { tip } from '../../ui/tip'
import { useWidth } from '../../ui/width'
import { CarOutline, RaceCar } from '../RaceCar'
import { and } from '../strike/figures'
import { paint, PART } from './figures'

type Car = TenthRace['drivers'][number]
const TENTH = 100 // ms
/** Cars further back than this (ms) are named, not drawn, so that a tenth stays wide enough to see. */
const FAR = 1450
const clock = (ms: number) => `${Math.floor(ms / 60000) ? `${Math.floor(ms / 60000)}:` : ''}${(ms % 60000 / 1000).toFixed(3).padStart(ms >= 60000 ? 6 : 1, '0')}`

/** One qualifying, each of its parts as a road: the quicker, the further right; the tenth of the driver picked in purple. */
export function Roads({ d, me, names }: { d: TenthRace; me: Car; names: Map<string, string> }) {
  const [el, w] = useWidth<HTMLDivElement>(280, 1400, 4), id = 'tr' + useId().replace(/[^a-zA-Z0-9]/g, ''), phone = w < 640, season = d.event.season
  const person = (x: string) => d.drivers.find(c => c.driver.id === x)!
  const parts = d.parts.map(p => { const cars = d.drivers.filter(x => x.part === p.part && x.time_ms != null).sort((a, b) => a.time_ms! - b.time_ms!)
    return { ...p, cars, zero: Math.min(cars[0]?.time_ms ?? Infinity, p.through?.time_ms ?? Infinity) } }).filter(p => p.cars.length)
  const own = parts.find(p => p.part === me.part), mineAt = own && me.time_ms != null ? me.time_ms - own.zero + 150 : 0
  const span = Math.max(300, Math.min(Math.max(FAR, mineAt), Math.max(...parts.map(p => p.cars.at(-1)!.time_ms! - p.zero))))
  const scale = phone ? .24 : .43, long = 115 * scale, right = phone ? 34 : 70, k = (w - long - right - (phone ? 14 : 40)) / span, high = phone ? 25 : 44, gap = phone ? 5 : 9
  return <div ref={el}>{parts.map(p => {
    const on = p.part === me.part && me.time_ms != null, X = (t: number) => w - right - (t - p.zero) * k, t0 = me.time_ms ?? 0
    const shown = p.cars.filter(x => x.time_ms! - p.zero <= span), far = p.cars.filter(x => !shown.includes(x))
    const all = [...(p.through ? [{ x: person(p.through.driver), t: p.through.time_ms, ghost: true }] : []), ...shown.map(x => ({ x, t: x.time_ms!, ghost: false }))].sort((a, b) => a.t - b.t)
    const one = d.parts.length === 1, n = one ? 7 : (on ? 4 : 3) + (shown.length > 12 ? 2 : 0), H = n * high + 14, ends = Array<number>(n).fill(1e9), mine = 2
    // the driver picked has a lane of their own around the tenth; everybody else the first lane with room
    const from = on ? X(t0 - TENTH) : 0, back = on ? X(t0) - long - 60 : 0
    const placed = all.map(c => { const self = on && !c.ghost && c.x === me, px = X(c.t), wide = Math.max(long, phone ? 24 : names.get(c.x.driver.id)!.length * 6.6) + 8, free = (i: number) => !(on && i === mine && !self && px > back && px - wide < from)
      // one road for everybody has lanes to spare: each car takes the emptiest; otherwise the first with room
      const room = ends.map((e, i) => free(i) ? e : -1e9), widest = room.indexOf(Math.max(...room))
      let lane = self ? mine : one ? widest : ends.findIndex((e, i) => free(i) && px < e)
      if (lane < 0) lane = widest
      ends[lane] = px - wide
      return { ...c, px, lane, self } })
    const y = (lane: number) => 7 + lane * high + (phone ? 9 : 12), line = X(p.zero) + gap, end = X(Math.max(t0 - TENTH, p.zero - 40))
    return <div key={p.part} className="mt-3.5 first:mt-0"><p className="mb-1.75 flex flex-wrap items-baseline gap-2.5"><b className="text-[14px]">{PART[p.part]}</b>
      <span className="text-muted text-[12.5px]">{d.parts.length === 1 ? 'the quickest, then pole' : p.part === 3 ? 'for the first ten places' : `places ${p.first} to ${p.last}${p.through ? `, the ${p.first - 1} quickest go on` : ''}`}{far.length > 0 && `; ${far.length > 3 ? `${far.length} more` : and(far.map(x => names.get(x.driver.id)!))} further back`}</span>
      {on && <b className="ml-auto text-[13px] text-(--tenth)">0.1 s</b>}</p>
      <svg viewBox={`0 0 ${w} ${H}`} width={w} className="block h-auto max-w-full" role="img" aria-label={`${PART[p.part]}: ${p.cars.map(x => names.get(x.driver.id)).join(', ')}`}>
        <defs><linearGradient id={id + p.part} x1="0" x2="1"><stop stopOpacity=".08" style={{ stopColor: 'var(--tenth)' }}/><stop offset="1" stopOpacity=".62" style={{ stopColor: 'var(--tenth)' }}/></linearGradient><clipPath id={`${id}c${p.part}`}><rect x="1" y="1" width={w - 2} height={H - 2} rx="13"/></clipPath></defs>
        <rect x=".5" y=".5" width={w - 1} height={H - 1} rx="14" className="fill-[#12141b] light:fill-[#f1f2fc] stroke-line"/>
        {Array.from({ length: n - 1 }, (_, i) => <path key={i} d={`M12 ${7 + (i + 1) * high}H${w - 12}`} className="stroke-ink" strokeOpacity=".1" strokeDasharray="14 12"/>)}
        {p.through ? <path d={`M${X(p.through.time_ms) + gap} 1V${H - 1}`} stroke="var(--better)" strokeWidth="2" strokeDasharray="4 4"/>
          : <g clipPath={`url(#${id}c${p.part})`}>{Array.from({ length: Math.ceil(H / 6) * 2 }, (_, i) => <rect key={i} x={line + i % 2 * 6} y={Math.floor(i / 2) * 6} width="6" height="6" fill={(i % 2 + Math.floor(i / 2)) % 2 ? '#fff' : '#0b0d12'}/>)}</g>}
        {on && <><rect x={X(t0)} y="1" width={end - X(t0)} height={H - 2} fill="var(--tenth)" opacity=".4" style={{ filter: 'blur(14px)' }}/><rect x={X(t0)} y="1" width={end - X(t0)} height={H - 2} fill={`url(#${id}${p.part})`}/><path d={`M${end} 1V${H - 1}`} stroke="var(--tenth)" strokeWidth="2"/></>}
        {placed.map(c => { const won = on && !c.ghost && me.past.includes(c.x.driver.id), lit = won || c.self, short = names.get(c.x.driver.id)!
          return <g key={c.x.driver.id + c.ghost} className="tint" style={paint(c.x.team.name, season)} opacity={c.ghost ? .45 : on && !lit ? .62 : 1} {...tip({ who: c.x.driver.name, side: c.ghost ? 'went through' : `P${c.x.place}`, big: clock(c.t), say: c.t === p.zero ? 'the quickest here' : `${((c.t - p.zero) / 1000).toFixed(3)} s back`, text: c.ghost ? `The last place in ${PART[p.part + 1]}.` : undefined })}>
            <rect x={c.px - long} y={y(c.lane) - 11} width={long} height={phone ? 22 : 36} fill="transparent"/><g transform={`translate(${c.px} ${y(c.lane)}) scale(${scale})`}><RaceCar season={season}/></g>
            {(!phone || lit) && <text x={c.px - long / 2} y={y(c.lane) + (phone ? 13 : 22)} textAnchor="middle" className={`text-[10.5px] ${lit ? 'fill-ink font-bold' : 'fill-muted'}`}>{phone ? c.x.code || short.slice(0, 3).toUpperCase() : short}</text>}</g> })}
        {on && <g transform={`translate(${end} ${y(mine)}) scale(${scale})`} className="text-ink"><CarOutline season={season}/></g>}
      </svg></div> })}</div>
}
