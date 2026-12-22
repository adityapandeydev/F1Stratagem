import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { Share, UndercutBand, UndercutOdds } from '../api/types/season-undercuts'
import { Drawing } from '../ui/Drawing'
import { usePhone } from '../ui/phone'
import { tip } from '../ui/tip'

// Stopping first or staying out, drawn the same for a season and for one race: the road behind a car, a bar with its half marked, a dot per try.

export const rate = (s: { k: number; n: number }) => s.n ? s.k / s.n * 100 : 0
/** Teal when it works at least half the time, rose below; stronger the further from half. */
const chance = (p: number) => `color-mix(in srgb, var(${p >= 50 ? '--better' : '--worse'}) ${Math.round(16 + Math.abs(p - 50) * 1.7)}%, var(--canvas))`

/** The two headline figures at the top right of the card. */
export function Works({ first, stay }: { first: ReactNode; stay: ReactNode }) {
  return <p className="flex flex-wrap gap-x-6 gap-y-1 items-baseline text-[13.5px] text-muted *:inline-flex *:items-baseline *:gap-2.5 [&_b]:text-[34px] [&_b]:font-extralight [&_b]:tracking-[-.045em] [&_b]:leading-none [&_b]:tabular-nums">
    <span><b className="text-better">{first}</b>stopping first</span><span><b className="text-worse">{stay}</b>staying out</span></p>
}

/** A car from the side, 140 wide around its middle. */
function Car({ x, y, scale = 1, className, style }: { x: number; y: number; scale?: number; className: string; style?: CSSProperties }) {
  return <g transform={`translate(${x} ${y}) scale(${scale})`} className={className} style={style}>
    <path d="M-64 6C-62 -3 -48 -6 -36 -7L-20 -8C-14 -17 -2 -19 8 -17L20 -9L52 -3C60 -1 66 3 66 8L62 11H-62ZM-66 -17h15l3 11h-14ZM54 5h20l-2 6H56Z"/>
    {[-41, 40].map(w => <circle key={w} cx={w} cy={6} r={12.5} className="fill-[#08090c] stroke-[#6b6f7c] stroke-[2.5px]"/>)}<path d="M-8 -17q10 -9 20 1" className="fill-none stroke-[#0a0b0e] stroke-[3px]"/></g>
}

/** A car from above, driving to the right, 54 wide around its middle: filled, only its outline, or pale. In a `tint`. */
export function CarAbove({ x, y, scale = 1, look = 'full' }: { x: number; y: number; scale?: number; look?: 'full' | 'outline' | 'pale' }) {
  return <g transform={`translate(${x} ${y}) scale(${scale}) translate(-27 -11)`} className={`stroke-(color:--series) stroke-[1.6px] ${look === 'outline' ? 'fill-canvas' : 'fill-(color:--series)'} ${look === 'pale' ? 'opacity-45' : ''}`}>
    {[[2, 1], [2, 16.5], [36, 1], [36, 16.5]].map(([a, b]) => <rect key={a + '-' + b} x={a} y={b} width="9" height="4.5" rx="1.5"/>)}<path d="M1 7h6l5-2h14l8 4h12l4-3h3v10h-3l-4-3H34l-8 4H12l-5-2H1Z"/></g>
}

/** One try on the road of a race: the car behind, its gap, and whether it came out ahead. */
export type Try = { key: string | number; code: string; ahead: string; gap: number; worked: boolean; style: CSSProperties; about: Parameters<typeof tip>[0] }

const WIDE = { W: 1284, zone: 160, front: 240, top: 66, tall: 150, big: 38, small: 12, car: 1 }
const NARROW: typeof WIDE = { W: 380, zone: 61, front: 0, top: 88, tall: 92, big: 21, small: 10, car: .62 }

/** The road behind the car that is chased, in half seconds. With `bands`: how often stopping first worked from there; with `tries`: this
 *  race's cars where they were. */
export function Road({ bands, tries }: { bands?: UndercutBand[]; tries?: Try[] }) {
  const phone = usePhone(), base = phone ? NARROW : WIDE, g = tries && !phone ? { ...base, top: 6 } : base, n = bands?.length ?? 6, end = phone ? g.W - 4 : g.W - g.front, x = (gap: number) => end - gap * 2 * g.zone
  // tries stand in lanes, so no car covers another
  const size = phone ? .42 : .62, wide = 150 * size, lanes: number[] = []
  const placed = [...tries ?? []].sort((a, b) => a.gap - b.gap).map(t => { const at = Math.max(wide / 2, Math.min(x(t.gap), end - wide / 2 - 4)); let l = 0
    while (lanes[l] != null && lanes[l] - at < wide + (phone ? 4 : 14)) l++
    lanes[l] = at
    return { ...t, at, lane: l } })
  const step = phone ? 46 : 58, tall = tries ? Math.max(1, lanes.length) * step + 26 : g.tall, H = g.top + tall + 34, chaser = phone ? 62 : end - g.zone * 1.5, front = phone ? g.W - 62 : g.W - g.front / 2, road = phone ? 62 : g.top + tall - 40
  return <svg viewBox={`0 0 ${g.W} ${H}`} className="mt-3 w-full h-auto block" role="img" aria-label={bands ? 'How often stopping first worked, by the gap to the car ahead' : 'Every car that was close behind another when the first of the two stopped'}>
    {!phone && <rect y={g.top} width={g.W} height={tall} rx={22} className="fill-surface"/>}
    {Array.from({ length: n }, (_, i) => { const b = bands?.[i], p = b && b.worked.n ? rate(b.worked) : null, left = end - g.zone * (i + 1), mid = left + g.zone / 2, from = i / 2, to = (i + 1) / 2
      return <g key={i} {...tip(b && { who: `${from} to ${to} s behind`, big: p == null ? undefined : `${Math.round(p)} %`, say: `of stops first worked: ${b.worked.k} of ${b.worked.n}`, foot: b.worked.n ? `could really be ${Math.round(b.worked.low * 100)} to ${Math.round(b.worked.high * 100)} %` : undefined })}>
        <rect x={left + (phone ? 1 : 2)} y={g.top} width={g.zone - (phone ? 2 : 4)} height={tall} rx={phone ? 9 : 14} style={{ fill: p == null ? 'color-mix(in srgb, var(--text) 5%, var(--canvas))' : chance(p) }}/>
        {b && <><text x={mid} y={g.top + (phone ? 40 : 50)} textAnchor="middle" className="fill-ink font-light tracking-[-.04em]" fontSize={g.big}>{p == null ? '–' : Math.round(p)}{p != null && <tspan fontSize={g.big * .45}> %</tspan>}</text>
          <text x={mid} y={g.top + (phone ? 62 : 72)} textAnchor="middle" className="fill-ink opacity-75" fontSize={g.small}>{b.worked.k} of {b.worked.n}</text></>}
        <text x={mid} y={H - 12} textAnchor="middle" className="fill-muted" fontSize={phone ? 9.5 : 12.5}>{phone ? `${from}–${to} s` : `${from} to ${to} s behind`}</text></g> })}
    {!phone && <path d={`M14 ${g.top + tall - 24}H${g.W - 14}`} className="stroke-ink stroke-2 opacity-20 [stroke-dasharray:22_18]"/>}
    <Car x={front} y={road} scale={g.car} className="fill-muted"/><text x={front} y={road - 32 * g.car} textAnchor="middle" className="fill-ink font-bold" fontSize={phone ? 10.5 : 12.5}>the car ahead</text>
    {!tries && <><Car x={chaser} y={road} scale={g.car} className="fill-ink"/>
      <path d={phone ? `M${chaser + 24} 34C150 4 230 4 ${front - 34} 24` : `M${chaser} 60C${chaser + 60} 6 ${front - 110} 6 ${front - 18} ${road - 60}`} className="fill-none stroke-better stroke-[2.5px] [stroke-dasharray:6_6]"/>
      <path d={phone ? `M${front - 44} 17l11 7l-12 5` : `M${front - 29} ${road - 68}l11 10l2 -15`} className="fill-none stroke-better stroke-[2.5px]"/>
      <text x={phone ? g.W / 2 : (chaser + front) / 2 - 20} y={phone ? 54 : 14} textAnchor="middle" className="fill-better font-[650]" fontSize={phone ? 10.5 : 13}>stops first, comes out ahead</text></>}
    {placed.map(t => { const y = g.top + tall - 34 - t.lane * step
      return <g key={t.key} className="tint" style={t.style} {...tip(t.about)}><Car x={t.at} y={y} scale={size} className={t.worked ? 'fill-(color:--series)' : 'fill-(color:--series) opacity-40'}/>
        <text x={t.at} y={y - 20 * size - 8} textAnchor="middle" className="fill-ink" fontSize={phone ? 9 : 12}><tspan className="font-bold">{t.code}</tspan>{!phone && ` ${t.worked ? 'ahead of' : 'behind'} ${t.ahead}`}</text></g> })}
  </svg>
}

/** A share as a bar in the colour of the chance, half marked. */
export function ShareBar({ label, s, wide }: { label: string; s: Pick<Share, 'k' | 'n'> & Partial<Share>; wide?: boolean }) {
  const p = rate(s)
  return <li className={`grid gap-3 items-center text-[13px] ${wide ? 'grid-cols-[104px_minmax(0,1fr)_64px]' : 'grid-cols-[52px_minmax(0,1fr)_72px]'}`} {...tip({ who: label, big: s.n ? `${Math.round(p)} %` : undefined, say: `worked: ${s.k} of ${s.n}`, foot: s.n && s.low != null ? `could really be ${Math.round(s.low * 100)} to ${Math.round(s.high! * 100)} %` : undefined })}>
    <span className="text-muted">{label}</span>
    <span className="relative h-11 rounded-xl bg-surface"><i className="absolute inset-y-0 left-0 rounded-xl origin-left animate-[bar-grow_.6s_ease-out_both] [&&]:motion-reduce:animate-none" style={{ width: `${p}%`, background: chance(p) }}/><i className="absolute -inset-y-1 left-1/2 w-px bg-ink opacity-40"/><b className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[15px] tabular-nums">{s.n ? `${Math.round(p)} %` : '–'}</b></span>
    <span className="text-right text-muted tabular-nums">{s.k} of {s.n}</span></li>
}

/** One dot a try, filled when it worked. Lay it in a `tint`. */
export const Dots = ({ k, n }: { k: number; n: number }) => <span className="flex flex-wrap gap-1 py-1">{n === 0 ? <span className="text-quiet text-[13px]">–</span> : Array.from({ length: n }, (_, i) => <i key={i} className={`size-2.75 rounded-circle ${i < k ? 'bg-(--series)' : 'border-[1.5px] border-quiet'}`}/>)}</span>

/** Every circuit on one line, from where stopping first never works to where it always does. */
export function CircuitLine({ circuits }: { circuits: UndercutOdds['circuits'] }) {
  const box = useRef<HTMLDivElement>(null), [W, setW] = useState(0)
  useLayoutEffect(() => {
    const read = () => setW(box.current?.clientWidth ?? 0), watch = new ResizeObserver(read)
    read(); watch.observe(box.current!)
    return () => watch.disconnect()
  }, [])
  const pad = 36, x = (p: number) => pad + p / 100 * (W - 2 * pad), lanes: number[] = [], step = 72
  const placed = [...circuits].sort((a, b) => rate(a.worked) - rate(b.worked)).map(c => { const at = x(rate(c.worked)); let l = 0
    while (lanes[l] != null && at - lanes[l] < 78) l++
    lanes[l] = at
    return { c, at, lane: l } })
  const tall = Math.max(1, lanes.length) * step + 8
  return <div ref={box} className="mt-3">
    {W > 0 && <div className="relative" style={{ height: tall }}>
      <i className="absolute inset-y-0 border-l border-dashed border-quiet opacity-60" style={{ left: x(50) }}/>
      {placed.map(({ c, at, lane }) => <i key={c.code} className="absolute bottom-0 w-px bg-ink opacity-10" style={{ left: at, height: lane * step }}/>)}
      {placed.map(({ c, at, lane }) => { const p = Math.round(rate(c.worked))
        return <div key={c.code} className="absolute w-19 -translate-x-1/2 grid justify-items-center gap-1" style={{ left: at, bottom: lane * step + 6 }}
          {...tip({ who: c.place || c.code, big: `${p} %`, say: `of stops first worked: ${c.worked.k} of ${c.worked.n}`, foot: `could really be ${Math.round(c.worked.low * 100)} to ${Math.round(c.worked.high * 100)} %` })}>
          <Drawing id={c.drawing} className={`[&&]:w-10 [&&]:aspect-square [&&]:m-0 ${p >= 50 ? '[&&]:bg-better' : '[&&]:bg-worse'}`}/>
          <span className="px-1 rounded bg-[color-mix(in_srgb,var(--canvas)_70%,transparent)] text-[11.5px] font-[650] whitespace-nowrap tabular-nums">{c.code} {p} %</span></div> })}
    </div>}
    <div className="h-1.5 mx-9 rounded-full bg-[linear-gradient(90deg,var(--worse),color-mix(in_srgb,var(--text)_22%,var(--canvas)),var(--better))]"/>
    <p className="mt-2 mx-9 flex justify-between text-[12px] text-muted"><span>never works</span><span>half the time</span><span>always works</span></p>
  </div>
}
