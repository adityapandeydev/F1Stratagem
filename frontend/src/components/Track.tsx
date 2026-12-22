import { useMemo, type CSSProperties, type ReactNode } from 'react'
import type { CircuitMap } from '../api/types/circuit-map'
import { useWidth } from '../ui/width'
import { tip, type Tip } from '../ui/tip'
import { speedColor, tilt, zoneIndices, type Tilt } from './circuit'

/** A stretch of the lap in one colour: `from` and `to` in parts of the lap (`to` below `from` runs across the line).
 *  Without a `tone` it takes the team colour of its `style`. */
export type Stretch = { id: string | number; from: number; to: number; tone?: string; style?: CSSProperties; tip?: Tip; dim?: boolean }
/** A label on a pole beside the road. */
export type Flag = { at: number; label: string; tone?: string; style?: CSSProperties; dim?: boolean; tip?: Tip }
/** A column on the road, as high as its value. */
export type Pin = { at: number; value: number; tip?: Tip }
type Turn = { label: string; x: number; y: number }
type XY = [number, number]

const path = (p: readonly (readonly number[])[]) => 'M' + p.map(q => `${q[0].toFixed(1)} ${q[1].toFixed(1)}`).join('L')
const FLAG = { h: 21, char: 7.1, pad: 18 }

type RoadProps = {
  points: readonly (readonly [number, number, ...number[]])[]
  view: Tilt
  /** the size of the picture, so labels stay inside */
  width: number
  /** the road's height at each point in parts of the wall (1 everywhere unless given) */
  rise?: number[]
  /** what is coloured: stretches of the lap, or the speed at every point; the rest is grey */
  stretches?: Stretch[]
  speed?: boolean
  turns?: Turn[]
  /** the chosen turn, and what a click on a turn does */
  turn?: string
  pick?: (turn: string) => void
  pit?: readonly (readonly [number, number])[] | null
  zones?: CircuitMap['zones']
  flags?: Flag[]
  pins?: Pin[]
  /** short strokes across the road */
  cuts?: number[]
  /** a ring on the road */
  spot?: number | null
  /** 1 for a card's drawing, smaller for a small one */
  scale?: number
}

/** The road of every track drawing: seen from the stand, dark casing, a wall under it, colour only for what the card is about. */
export function Road({ points, view, width, rise, stretches = [], speed, turns = [], turn, pick, pit, zones = [], flags = [], pins = [], cuts = [], spot, scale = 1 }: RoadProps) {
  const base = useMemo(() => {
    const n = points.length, at = points.map(p => view.at(p[0], p[1]))
    // the foot of the wall, and the road on top of it
    const foot = at.map((q): XY => [q[0], q[1] + view.lift * q[2]])
    const road = at.map((q, i): XY => [q[0], q[1] + view.lift * q[2] * (1 - (rise?.[i] ?? 1))])
    const side = (i: number, by: number): XY => {
      const a = road[(i + n - 2) % n], b = road[(i + 2) % n], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
      return [road[i][0] - (b[1] - a[1]) / l * by, road[i][1] + (b[0] - a[0]) / l * by]
    }
    // which side of the road is outside: away from the middle
    const mid = [road.reduce((a, p) => a + p[0], 0) / n, road.reduce((a, p) => a + p[1], 0) / n]
    const beside = (i: number, by: number): XY => { const a = side(i, by), b = side(i, -by); return Math.hypot(a[0] - mid[0], a[1] - mid[1]) >= Math.hypot(b[0] - mid[0], b[1] - mid[1]) ? a : b }
    // a line along a stretch stays on one side: the one that is outside for most of it
    const along = (idx: number[], by: number) => { const out = idx.filter(i => { const a = side(i, by), b = beside(i, by); return a[0] === b[0] && a[1] === b[1] }).length; return idx.map(i => side(i, out * 2 >= idx.length ? by : -by)) }
    const nearest = (x: number, y: number) => { let k = 0, best = Infinity; points.forEach((p, i) => { const d = (p[0] - x) ** 2 + (p[1] - y) ** 2; if (d < best) { best = d; k = i } }); return k }
    return { n, foot, road, side, beside, along, nearest }
  }, [points, view, rise])
  const { n, foot, road } = base
  const index = (t: number) => ((Math.round(t * n) % n) + n) % n
  const at = (t: number) => road[index(t)]

  const labels = useMemo(() => {
    // each number beside its turn, on the side and at the distance where neither road nor another number is in its way
    const placed: XY[] = []
    return turns.map(t => {
      const i = base.nearest(t.x, t.y)
      let best: XY = base.beside(i, 20 * scale), most = -Infinity
      for (const by of [20, -20, 27, -27, 35, -35]) {
        const q = base.side(i, by * scale)
        const clear = Math.min(17, ...base.road.map(p => Math.hypot(p[0] - q[0], p[1] - q[1]))) / 17
        const free = Math.min(19, ...placed.map(p => Math.hypot(p[0] - q[0], p[1] - q[1]))) / 19
        const outer = base.beside(i, Math.abs(by) * scale), away = outer[0] === q[0] && outer[1] === q[1] ? .06 : 0
        const behind = pins.some(p => { const c = base.road[Math.round(p.at * base.n) % base.n]; return Math.abs(c[0] - q[0]) < 18 && q[1] < c[1] + 8 && q[1] > c[1] - 110 }) ? .7 : 0
        const score = clear + free + away - behind - Math.abs(by) / 400 - (q[0] < 8 || q[0] > width - 8 ? 1 : 0)
        if (score > most) { most = score; best = q }
      }
      placed.push(best)
      return { label: t.label, i, x: best[0], y: best[1] }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, turns, width, scale, pins.length])

  const pieces = useMemo(() => {
    type Piece = { key: string; a: number; b: number; tone: string; s?: Stretch }
    const out: Piece[] = [], step = 12
    if (speed) for (let i = 0; i < n; i += 2) out.push({ key: 'v' + i, a: i, b: i + 2, tone: speedColor(points[i][2] ?? 0) })
    else {
      const owner: (Stretch | undefined)[] = new Array(n)
      for (const s of stretches) for (let i = Math.round(s.from * n), end = Math.round((s.to < s.from ? s.to + 1 : s.to) * n); i < end; i++) owner[((i % n) + n) % n] = s
      for (let i = 0; i < n;) {
        let j = i + 1
        while (j < n && j - i < step && owner[j] === owner[i]) j++
        out.push({ key: 's' + i, a: i, b: j, tone: owner[i] ? owner[i]!.tone ?? 'var(--series)' : 'var(--track-road)', s: owner[i] })
        i = j
      }
    }
    const low = (p: Piece) => foot[Math.floor((p.a + p.b) / 2) % n][1]
    return out.sort((p, q) => low(p) - low(q))
  }, [points, stretches, speed, n, foot])

  const run = (p: XY[], a: number, b: number) => Array.from({ length: b - a + 1 }, (_, k) => p[(a + k) % n])
  const poles = useMemo(() => {
    const used: number[][] = []
    return flags.map(f => ({ f, q: at(f.at) })).sort((a, b) => a.q[1] - b.q[1]).map(({ f, q: [x, y] }) => {
      const w = f.label.length * FLAG.char + FLAG.pad, inside = (c: number) => Math.min(width - w / 2 - 3, Math.max(w / 2 + 3, c))
      const box = (c: number, h: number) => [c - w / 2 - 3, y - h - FLAG.h - 2, c + w / 2 + 3, y - h + 2]
      // straight above its place at the first free height; with none free, beside it, the pole leaning
      const spots = [0, -.4, .4, -.8, .8, -1.2, 1.2, -1.6, 1.6, -2, 2].flatMap(s => [34, 48, 62, 24, 76, 90].map(h => [inside(x + s * w), h])).filter(([c, h]) => box(c, h)[1] > 0)
      const hidden = ([c, h]: number[]) => { const b = box(c, h); return used.reduce((a, u) => a + Math.max(0, Math.min(b[2], u[2]) - Math.max(b[0], u[0])) * Math.max(0, Math.min(b[3], u[3]) - Math.max(b[1], u[1])), 0) }
      const [cx, tall] = spots.reduce<{ at: number[]; over: number }>((a, at) => { const over = a.over && hidden(at); return over < a.over ? { at, over } : a }, { at: [inside(x), 34], over: Infinity }).at
      used.push(box(cx, tall))
      return { f, x, y, cx, w, tall, top: Math.min(cx + w / 2 - 8, Math.max(cx - w / 2 + 8, x)) }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, flags, width])
  const most = Math.max(1, ...pins.map(p => p.value))
  const wide = 6 * scale, soft = 'transition-opacity duration-250'
  return <g strokeLinejoin="round">
    <path className="blur-[14px]" d={path(foot) + 'Z'} transform={`translate(0 ${18 * scale})`} fill="none" stroke="var(--track-glow)" strokeWidth={19 * scale} opacity=".45"/>
    <g opacity=".25">{pieces.map(p => { const d = path([...run(road, p.a, p.b), ...run(foot, p.a, p.b).reverse()]) + 'Z'
      return <path key={p.key} d={d} style={p.s?.style} className={p.s?.style ? 'tint' : undefined} fill={p.s?.dim ? 'var(--track-road)' : p.tone} stroke={p.s?.dim ? 'var(--track-road)' : p.tone} strokeWidth=".7"/> })}</g>
    <path d={path(road) + 'Z'} fill="none" stroke="var(--track-casing)" strokeWidth={wide + 7 * scale}/>
    <path d={path(road) + 'Z'} fill="none" stroke="var(--track-road)" strokeWidth={wide}/>
    {pit && pit.length > 1 && <path d={path(pit.map(p => { const q = view.at(p[0], p[1]); return [q[0], q[1] + view.lift * q[2] * (1 - (rise?.[base.nearest(p[0], p[1])] ?? 1))] }))} fill="none" stroke="var(--track-line)" strokeWidth="1.3" strokeDasharray="3 4" opacity=".6" {...tip('Pit lane')}/>}
    {pieces.map(p => p.tone !== 'var(--track-road)' && <g key={p.key} style={p.s?.style} className={`${p.s?.style ? 'tint ' : ''}${soft} ${p.s?.dim ? 'opacity-14' : ''}`} {...tip(p.s?.tip)}>
      <path d={path(run(road, p.a, p.b))} fill="none" stroke={p.tone} strokeWidth={wide} strokeLinecap="round"/>
      {p.s?.tip && <path d={path(run(road, p.a, p.b))} fill="none" stroke="transparent" strokeWidth="22" pointerEvents="stroke"/>}
    </g>)}
    {zones.map(z => <path key={z.kind + z.zone} d={path(base.along(zoneIndices(z, n), 11 * scale))} fill="none" stroke="var(--track-line)" strokeWidth="1.8" strokeLinecap="round" opacity=".8"
      {...tip({ who: (z.kind === 'drs' ? 'DRS zone ' : 'Straight mode zone ') + z.zone, text: z.source })}/>)}
    {cuts.map(t => <path key={t} d={path([base.side(index(t), 12 * scale), base.side(index(t), -12 * scale)])} stroke="var(--track-line)" strokeWidth={3 * scale} strokeLinecap="round"/>)}
    <g transform={`translate(${road[0]}) scale(${scale})`} {...tip('Start and finish line')}><circle r="6.5" fill="#fff" stroke="var(--track-casing)" strokeWidth="1.2"/><path d="M-3-3h3v3h-3zM0 0h3v3h-3z" fill="#07080c"/></g>
    {labels.map(l => { const on = l.label === turn
      return <g key={l.label} transform={`translate(${l.x.toFixed(1)} ${l.y.toFixed(1)})`} {...(pick && { onClick: () => pick(l.label), role: 'button', tabIndex: 0, 'aria-label': `Turn ${l.label}`, className: 'cursor-pointer',
        onKeyDown: (e: { key: string; preventDefault: () => void }) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(l.label) } } })}>
        {pick && <circle r="15" fill={on ? 'var(--text)' : 'transparent'}/>}
        <text y="4.5" className={`track-turn ${on ? 'on' : ''}`}>{l.label}</text></g> })}
    {[...pins].sort((a, b) => at(a.at)[1] - at(b.at)[1]).map(p => { const [x, y] = at(p.at), h = (14 + 76 * p.value / most) * scale, r = 7 * scale
      return <g key={p.at} {...tip(p.tip)}>
        <path d={`M${x - r} ${y}V${y - h}a${r} ${r / 2} 0 0 1 ${2 * r} 0V${y}a${r} ${r / 2} 0 0 1 ${-2 * r} 0Z`} fill="#f2a900" opacity=".92"/><ellipse cx={x} cy={y - h} rx={r} ry={r / 2} fill="#ffe39a"/>
        <text x={x} y={y - h - 9} className="track-turn strong">{p.value}</text></g> })}
    {spot != null && <g transform={`translate(${at(spot)})`} pointerEvents="none"><circle r="11" fill="none" stroke="var(--track-line)" strokeWidth="2.4"/><circle r="4" fill="var(--track-line)"/></g>}
    {poles.map(({ f, x, y, cx, w, tall, top }) => <g key={f.at + f.label} className={`${f.style ? 'tint ' : ''}${soft} ${f.dim ? 'opacity-14' : ''}`} style={f.style} {...tip(f.tip)}>
      <path d={`M${x} ${y}L${top} ${y - tall}`} stroke="var(--track-line)" opacity=".5"/><circle cx={x} cy={y} r="5" fill={f.tone ?? 'var(--series)'} stroke="#fff" strokeWidth="1.8"/>
      <rect x={cx - w / 2} y={y - tall - FLAG.h} width={w} height={FLAG.h} rx="7" fill="var(--track-flag)" stroke={f.tone ?? 'var(--series)'} strokeWidth="1.4"/>
      <text x={cx} y={y - tall - 6} className="track-flag">{f.label}</text></g>)}
  </g>
}

type TrackProps = Omit<RoadProps, 'points' | 'view' | 'width' | 'turns' | 'pit' | 'rise' | 'scale'> & {
  map: CircuitMap
  label: string
  /** the turns to number: all unless a list or none */
  turns?: string[] | 'none'
  pit?: boolean
  /** with the road's measured height, drawn larger than it is (needs heights_m) */
  hills?: boolean
  small?: boolean
  className?: string
  children?: ReactNode
}
const NONE: Turn[] = [], LOOK = { depth: .16, squash: .53 }

/** How a layout's measured heights are drawn: the wall's height in parts of the circuit's half width, the road's height at each point in
 *  parts of the wall, and how many times larger than on the ground (at most 8). */
export function hillsOf(map: CircuitMap) {
  const h = map.heights_m
  if (!h?.length) return null
  const xs = map.points.map(p => p[0]), ys = map.points.map(p => p[1])
  const half = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) / 20, range = Math.max(...h)
  const times = range > .5 ? Math.max(1, Math.min(8, .3 * half / range)) : 1, climb = range * times / half, wall = .055 + climb
  return { height: wall, rise: h.map(v => (.055 + v * times / half) / wall), range, times: Math.round(times * 10) / 10, top: h.indexOf(range) / h.length }
}

/** A circuit as every card draws it. */
export function Track({ map, label, turns, pit = false, hills = false, small = false, className = '', children, ...road }: TrackProps) {
  // drawn at the size it is shown, so names and numbers are equally large on every card
  const [el, wide] = useWidth<SVGSVGElement>(340, 900)
  const phone = wide < 480, [W, H] = small ? [260, 104] : [wide, Math.round(wide * (phone ? .8 : wide < 700 ? .64 : .56))]
  const up = useMemo(() => hills ? hillsOf(map) : null, [map, hills])
  const pins = !!road.pins?.length, high = pins || !!road.flags?.length, points = map.points as [number, number, number][]
  // every card draws a circuit standing the same way
  const turn = useMemo(() => tilt(points, map.rotation, { x: 0, y: 0, w: 770, h: 360 }, { ...LOOK, height: .055 }).turn, [points, map.rotation])
  const height = up?.height ?? .055
  const view = useMemo(() => {
    const side = small ? 8 : phone ? 26 : 44, top = small ? 8 : pins ? phone ? 92 : 116 : high ? phone ? 66 : 78 : phone ? 28 : 34, foot = small ? 20 : phone ? 42 : 48
    return tilt(points, map.rotation, { x: side, y: top, w: W - 2 * side, h: H - top - foot }, { ...LOOK, height, turn })
  }, [points, map.rotation, turn, W, H, pins, high, small, phone, height])
  // on a phone the names of the drivers need the room of the numbers
  const crowded = phone && (road.flags?.length ?? 0) > 4
  const named = useMemo(() => turns === 'none' || small || crowded ? NONE : map.corners.map(c => ({ label: c.number + c.letter, x: c.x, y: c.y })).filter(c => !turns || turns.includes(c.label)), [map.corners, turns, small, crowded])
  return <svg ref={el} className={`track block w-full h-auto ${className}`} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
    <Road points={points} view={view} width={W} rise={up?.rise} turns={named} pit={pit ? map.pit as [number, number][] | null : null} scale={small ? .55 : phone ? .8 : 1} {...road}/>
    {children}
  </svg>
}
