import { useMemo } from 'react'
import { tip, type Tip } from '../ui/tip'

/* A race drawn once round its own track: the road glows where something was going on. */

/** The colours of the road, light on a light ground and dark on a dark one; on the card, so that a picture of it has them too. */
export const TONES = '[--rw-calm:light-dark(#aab3e2,#2b4a52)] [--rw-mid:light-dark(#0f8f7c,#27a08f)] [--rw-hot:light-dark(#7d2be8,#a55bff)] [--rw-edge:light-dark(#cdd3f6,#2c313e)] [--rw-road:light-dark(#eceefd,#141720)] [--rw-ink:light-dark(#14161c,#f5f6f8)] [--rw-soft:light-dark(#5d6270,#b0b3bf)]'
const mix = (v: number) => v < .45 ? `color-mix(in srgb, var(--rw-mid) ${(v / .45 * 100).toFixed(0)}%, var(--rw-calm))` : `color-mix(in srgb, var(--rw-hot) ${((v - .45) / .55 * 100).toFixed(0)}%, var(--rw-mid))`

/** Fainter where little went on, but never see-through: the ends of the pieces would show as beads. */
const solid = (v: number) => `color-mix(in srgb, ${mix(v)} ${(55 + 45 * v).toFixed(0)}%, var(--rw-road))`

type Point = { x: number; y: number }
/** Points along an outline, and the box around them. */
function trace(d: string, n: number, room: number) {
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  path.setAttribute('d', d)
  const length = path.getTotalLength(), at = (q: number): Point => path.getPointAtLength(length * Math.min(1, q))
  const points = Array.from({ length: n + 1 }, (_, i) => at(i / n)), xs = points.map(p => p.x), ys = points.map(p => p.y), x = Math.min(...xs) - room, y = Math.min(...ys) - room
  return { at, points, box: [x, y, Math.max(...xs) - x + room, Math.max(...ys) - y + room] as const }
}
const line = (a: Point, b: Point) => `M${a.x.toFixed(1)} ${a.y.toFixed(1)}L${b.x.toFixed(1)} ${b.y.toFixed(1)}`

/** `values`: 0 to 1 after every lap. `about`: what a lap says when pointed at (the big drawing only, which also has its laps numbered). */
export function Road({ d, values, laps, about, label, className }: { d: string; values: number[]; laps: number; about?: (lap: number) => Tip; label?: string; className?: string }) {
  const big = !!about
  const drawn = useMemo(() => {
    const n = big ? 260 : 110, { at, points, box } = trace(d, n, big ? 46 : 26), k = big ? 1 : 1.45
    const value = (q: number) => { const l = q * laps, near = [-2, -1, 0, 1, 2].map(j => values[Math.min(values.length - 1, Math.max(0, Math.round(l) + j))] ?? 0); return near.reduce((a, b) => a + b, 0) / near.length }
    const parts = points.slice(1).map((p, i) => [line(points[i], p), value((i + .5) / n)] as const)
    const numbers = !big ? [] : Array.from({ length: Math.floor((laps - 3) / 10) }, (_, i) => (i + 1) * 10).flatMap(lap => {
      const a = at(lap / laps), b = at(lap / laps + .004), turn = Math.atan2(b.y - a.y, b.x - a.x) + Math.PI / 2
      // on the side of the road with more room; left out where neither has any
      const sides = [1, -1].map(s => ({ nx: s * Math.cos(turn), ny: s * Math.sin(turn) })).map(s => ({ ...s, room: Math.min(...points.map(p => Math.hypot(p.x - a.x - s.nx * 32, p.y - a.y - s.ny * 32))) })).sort((x, y) => y.room - x.room)
      return sides[0].room < 24 ? [] : [{ lap, a, ...sides[0] }]
    })
    const start = at(0), next = at(.004)
    return { box, parts, k, numbers, start, turn: Math.atan2(next.y - start.y, next.x - start.x) * 180 / Math.PI, around: big ? Array.from({ length: laps }, (_, l) => [0, 1, 2, 3].map(i => line(at((l + i / 4) / laps), at((l + (i + 1) / 4) / laps))).join('')) : [] }
  }, [d, values, laps, big])
  const strokes = (paint: (v: number) => string, wide: (v: number) => number, clear?: (v: number) => number) => drawn.parts.map(([p, v], i) => <path key={i} d={p} stroke={paint(v)} strokeWidth={(wide(v) * drawn.k).toFixed(1)} opacity={clear?.(v).toFixed(2)}/>)
  return <svg viewBox={drawn.box.join(' ')} data-own-motion="" className={className} fill="none" strokeLinecap="round" strokeLinejoin="round" role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
    <path d={d} className="stroke-(--rw-edge)" strokeWidth={big ? 25 : 20}/><path d={d} className="stroke-(--rw-road)" strokeWidth={big ? 21 : 16}/>
    <g className="light:opacity-50" style={{ filter: `blur(${big ? 11 : 8}px)` }}>{strokes(mix, v => 4 + 22 * v, v => .15 + .75 * v)}</g>
    {strokes(solid, v => 2.5 + 7.5 * v)}
    {drawn.numbers.map(({ lap, a, nx, ny }) => <g key={lap}><path d={`M${a.x + nx * 15} ${a.y + ny * 15}L${a.x + nx * 21} ${a.y + ny * 21}`} className="stroke-(--rw-ink)" strokeOpacity=".45" strokeWidth="1.6"/>
      <text x={a.x + nx * 32} y={a.y + ny * 32 + 4} textAnchor="middle" fontSize="12.5" className="fill-(--rw-soft)">{lap}</text></g>)}
    {big && <g transform={`translate(${drawn.start.x} ${drawn.start.y}) rotate(${drawn.turn})`}>{Array.from({ length: 12 }, (_, i) => <rect key={i} x={i % 2 * 5 - 5} y={Math.floor(i / 2) * 5 - 15} width="5" height="5" fill={(i % 2 + Math.floor(i / 2)) % 2 ? '#fff' : '#0b0d12'}/>)}</g>}
    {about && drawn.around.map((p, l) => <path key={l} d={p} stroke="transparent" strokeWidth="30" strokeLinecap="butt" {...tip(about(l + 1))}/>)}
  </svg>
}
