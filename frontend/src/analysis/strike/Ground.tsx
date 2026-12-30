import { useId, type ReactNode } from 'react'
import { useWidth } from '../../ui/width'
import type { Count, Pick } from './figures'

/* What the columns of "Three ways to count" stand on tells the stats apart, without a box around any of them: wins on the finish line,
   podiums on the podium, poles in the boxes of the starting grid, points on the points painted on the road. The ground comes
   towards the reader and fades out on every side; the columns are mirrored in it. */

const H = 54
/** Where a column stands: as the columns are laid out above (at most 96 wide, 7 apart, in the middle). */
const place = (W: number, n: number) => { const w = Math.min(96, (W - 18 - (n - 1) * 7) / n), x0 = (W - n * w - (n - 1) * 7) / 2; return Array.from({ length: n }, (_, i) => [x0 + i * (w + 7), w] as const) }

/** A point of the ground: x at its far edge, and how near (0 to 1). */
const lie = (W: number) => (x: number, near: number) => `${(W / 2 + (x - W / 2) * (1 + near * .34)).toFixed(1)} ${(near * H).toFixed(1)}`

function Finish({ W }: { W: number }) {
  const p = lie(W), rows = [0, .2, .46, .8], n = Math.max(8, Math.round(W / 22)), w = W / n
  return <g fillOpacity=".62">{rows.slice(1).flatMap((to, r) => Array.from({ length: n }, (_, c) => (c + r) % 2 ? null
    : <path key={`${r} ${c}`} d={`M${p(c * w, rows[r])}L${p((c + 1) * w, rows[r])}L${p((c + 1) * w, to)}L${p(c * w, to)}Z`}/>))}</g>
}

/** A cup, 20 by 24, its foot at 0 0. */
const Cup = ({ x, y, k }: { x: number; y: number; k: number }) => <g transform={`translate(${x} ${y}) scale(${k})`} fillOpacity=".85">
  <path d="M-6.500-24H6.500C6.500-15 5-10.500 1.300-9V-4H4.500V0H-4.500V-4H-1.300V-9C-5-10.500-6.500-15-6.500-24Z"/><path d="M-6.500-21.500H-10C-10-15.500-8-13-5-12.500M6.500-21.500H10C10-15.500 8-13 5-12.500" fill="none" className="stroke-ink" strokeOpacity=".85" strokeWidth="1.7"/></g>

/** The podium from the front, a cup on each block: the winner's in the middle. No numbers, which could be taken for the places of the drivers above. */
function Steps({ W }: { W: number }) {
  const w = Math.min(W / 3, 150), x0 = W / 2 - 1.5 * w
  return <g><path d={`M0 0H${W}V3H0Z`} fillOpacity=".85"/>
    {([[36, .95, .2], [52, 1.45, .32], [30, .75, .13]] as const).map(([h, k, o], i) => <g key={i}>
      <path d={`M${x0 + i * w + 2} 3H${x0 + (i + 1) * w - 2}V${h - 5}q0 5-5 5H${x0 + i * w + 7}q-5 0-5-5Z`} fillOpacity={o}/><Cup x={x0 + (i + .5) * w} y={3 + (h - 3) / 2 + 12 * k} k={k}/></g>)}</g>
}

function Slots({ W, at }: { W: number; at: (readonly [number, number])[] }) {
  const p = lie(W)
  // left and right of the grid stand one behind the other
  return <g fill="none" className="stroke-ink" strokeOpacity=".85" strokeWidth="3.4" strokeLinejoin="round" strokeLinecap="round">
    {at.map(([x, w], i) => { const near = i % 2 ? .36 : .1; return <path key={i} d={`M${p(x + 3, near + .44)}L${p(x + 3, near)}L${p(x + w - 3, near)}L${p(x + w - 3, near + .44)}`}/> })}</g>
}

const POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1]
function Points({ W }: { W: number }) {
  const sizes = POINTS.map((_, i) => 40 - i * 1.7), wide = POINTS.map((v, i) => String(v).length * sizes[i] * .6 + 12), k = Math.min(1.3, (W - 8) / wide.reduce((a, b) => a + b, 0))
  let x = (W - k * wide.reduce((a, b) => a + b, 0)) / 2
  // flattened, as numbers painted on a road look from the car
  return <g className="font-extrabold tabular-nums" fillOpacity=".72">{POINTS.map((v, i) => { const at = x; x += wide[i] * k; return <text key={v} transform={`translate(${at + wide[i] * k / 2} ${11 + sizes[i] * k * .56}) scale(1 .78)`} textAnchor="middle" fontSize={sizes[i] * k}>{v}</text> })}</g>
}

export function Ground({ of, all }: { of: Count; all: Pick[] }) {
  const [el, W] = useWidth<HTMLDivElement>(180, 900, 2), id = 'ground' + useId().replace(/[^a-zA-Z0-9]/g, ''), at = place(W, all.length)
  const drawn: Record<Count, ReactNode> = { wins: <Finish W={W}/>, podiums: <Steps W={W}/>, poles: <Slots W={W} at={at}/>, points: <Points W={W}/> }
  return <div ref={el} aria-hidden="true">
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" className="block fill-ink">
      <defs>
        <linearGradient id={`${id}-x`}><stop stopColor="#fff" stopOpacity="0"/><stop offset=".13" stopColor="#fff"/><stop offset=".87" stopColor="#fff"/><stop offset="1" stopColor="#fff" stopOpacity="0"/></linearGradient>
        <linearGradient id={`${id}-y`} x1="0" y1="0" x2="0" y2="1"><stop stopColor="#fff"/><stop offset=".55" stopColor="#fff" stopOpacity=".72"/><stop offset="1" stopColor="#fff" stopOpacity="0"/></linearGradient>
        {all.map((p, i) => <linearGradient key={p.d.person.id} id={`${id}-${i}`} x1="0" y1="0" x2="0" y2="1" className="tint" style={p.style}><stop style={{ stopColor: 'var(--series)' }} stopOpacity=".3"/><stop offset="1" style={{ stopColor: 'var(--series)' }} stopOpacity="0"/></linearGradient>)}
        <mask id={`${id}-a`}><rect width={W} height={H} fill={`url(#${id}-x)`}/></mask><mask id={`${id}-b`}><rect width={W} height={H} fill={`url(#${id}-y)`}/></mask>
      </defs>
      {all.map((p, i) => <rect key={p.d.person.id} x={at[i][0]} width={at[i][1]} height={H * .6} className="tint" fill={`url(#${id}-${i})`}/>)}
      <g mask={`url(#${id}-b)`}><g mask={`url(#${id}-a)`}>{drawn[of]}</g></g>
    </svg>
  </div>
}
