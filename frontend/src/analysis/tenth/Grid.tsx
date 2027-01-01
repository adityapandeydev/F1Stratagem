import { useId } from 'react'
import type { TenthSeason } from '../../api/types/tenth-season'
import { shortName } from '../../seasons/shared'
import { tip } from '../../ui/tip'
import { useWidth } from '../../ui/width'
import { CarOutline, RaceCar } from '../RaceCar'
import { paint, PART, places } from './figures'

/** The car in the drawing of it: 115 long. */
const LONG = 115

/** One driver's qualifyings side by side: the slot they took, and the one a tenth further up. */
export function Grid({ d, me, codes }: { d: TenthSeason; me: TenthSeason['drivers'][number]; codes: Map<string, string> }) {
  const [el, w] = useWidth<HTMLDivElement>(280, 1400, 4), id = 'tg' + useId().replace(/[^a-zA-Z0-9]/g, ''), phone = w < 640
  const low = Math.max(12, ...me.each.map(q => q.place)), L = phone ? 24 : 34, top = 8, cw = (w - L) / d.rounds.length, rh = phone ? 22 : Math.min(54, 612 / low), H = low * rh
  const k = Math.min(rh * .92, phone ? 20 : 42) / LONG, line = (place: number) => top + (place - 1) * rh, nose = (place: number) => line(place) + (rh - LONG * k) / 2
  // neighbouring rounds with the same parts are one piece of road
  const roads = d.rounds.reduce<{ from: number; to: number; through: [number, number] }[]>((a, r, i) => { const last = a.at(-1), t = r.through as [number, number]; if (last && last.through[0] === t[0] && last.through[1] === t[1]) last.to = i; else a.push({ from: i, to: i, through: t }); return a }, [])
  return <div ref={el}><svg viewBox={`0 0 ${w} ${H + top + 26}`} width={w} className="tint block h-auto max-w-full [--road-a:#171a25] light:[--road-a:#e9ebfb] [--road-b:#1a1628] light:[--road-b:#f3f0ff]" style={paint(me.team.name, d.season)} role="img" aria-label={`${me.driver.name}: every qualifying of ${d.season}, and with a tenth more`}>
    <defs><linearGradient id={id + 'r'} gradientUnits="userSpaceOnUse" x1={L} x2={w}><stop style={{ stopColor: 'var(--road-a)' }}/><stop offset="1" style={{ stopColor: 'var(--road-b)' }}/></linearGradient>
      {(['up', 'pole'] as const).map(x => <linearGradient key={x} id={id + x} x1="0" y1="1" x2="0" y2="0"><stop stopOpacity=".06" style={{ stopColor: x === 'up' ? 'var(--series)' : 'var(--tenth)' }}/><stop offset="1" stopOpacity={x === 'up' ? .75 : .9} style={{ stopColor: x === 'up' ? 'var(--series)' : 'var(--tenth)' }}/></linearGradient>)}
      <filter id={id + 'b'} x="-200%" y="-40%" width="500%" height="180%"><feGaussianBlur stdDeviation="6"/></filter></defs>
    {roads.map(({ from, to, through: [q3, q2] }, i) => { const x0 = L + from * cw, x1 = L + (to + 1) * cw, zones = [[1, q3, 3], [q3 + 1, q2, 2], [Math.max(q3, q2) + 1, low, q2 ? 1 : 0]].filter(([a, b]) => a <= b && a <= low)
      return <g key={i}>{zones.map(([a, b, part], z) => <g key={part}><rect x={x0} y={line(a)} width={x1 - x0} height={(Math.min(b, low) - a + 1) * rh} fill={`url(#${id}r)`} opacity={part === 3 || !part ? 1 : part === 2 ? .62 : .3}/>
        {z > 0 && <path d={`M${x0} ${line(a)}H${x1}`} className="stroke-ink" strokeOpacity=".34" strokeDasharray="3 6"/>}
        {!phone && part > 0 && i === roads.length - 1 && <text x={w - 8} y={line(a) + 17} textAnchor="end" className="fill-quiet text-[12px] font-bold tracking-[.06em]">{PART[part]}</text>}</g>)}</g> })}
    {Array.from({ length: low }, (_, i) => i + 1).filter(n => n === 1 || n % (phone ? 5 : 2) === 0).map(n => <text key={n} x={L - 9} y={line(n) + rh / 2 + 4} textAnchor="end" className="fill-quiet text-[11px]">{n}</text>)}
    {d.rounds.map((r, i) => { const x = L + (i + .5) * cw, q = me.each.find(e => e.round === r.round), code = codes.get(r.event_key)
      const label = <text x={x} y={H + top + 19} textAnchor="middle" className="fill-quiet text-[11px]">{phone ? i % 4 ? '' : r.round : cw < 27 || !code ? r.round : code}</text>
      if (!q) return <g key={r.round} {...tip({ who: shortName(r.name), why: 'No time in the part of qualifying that decided the place, put back afterwards, or not there.' })}>{label}<rect x={x - cw / 2} y={top} width={cw} height={H} fill="transparent"/><text x={x} y={line(1) + rh * .62} textAnchor="middle" className="fill-quiet text-[11px]">–</text></g>
      const b = Math.min(cw * .36, rh * .5), pole = q.to === 1 && q.place > 1, bw = Math.min(cw * .62, 24), at = { x: x - bw / 2, y: nose(q.to), width: bw, rx: 5, fill: `url(#${id}${pole ? 'pole' : 'up'})` }, tall = (q.place - q.to) * rh
      return <g key={r.round} {...tip({ who: shortName(r.name), side: me.driver.name, big: q.to < q.place ? `P${q.place} to P${q.to}` : `P${q.place}`, say: q.to < q.place ? `${places(q.place - q.to)} for a tenth${pole ? ', and pole' : ''}` : q.place === 1 ? 'pole without the tenth' : 'a tenth would not have been enough', text: q.next ? 'Quick enough for the next part of qualifying.' : undefined })}>
        <rect x={x - cw / 2} y={top} width={cw} height={H} fill="transparent"/>{label}
        {q.to < q.place && <><rect {...at} height={tall} filter={`url(#${id}b)`}/><rect {...at} height={tall + 8} opacity=".55"/></>}
        <path d={`M${x - b} ${line(q.place) + rh * .5}V${line(q.place) + 1}H${x + b}V${line(q.place) + rh * .5}`} fill="none" className="stroke-ink" strokeOpacity=".38" strokeWidth="1.4"/>
        {q.to < q.place && <g transform={`translate(${x} ${nose(q.to)}) rotate(-90) scale(${k})`} className={pole ? 'text-(--tenth)' : 'text-ink'}><CarOutline season={d.season}/></g>}
        <g transform={`translate(${x} ${nose(q.place)}) rotate(-90) scale(${k})`}><RaceCar season={d.season}/></g></g> })}
  </svg></div>
}
