// The lap explorer's telemetry: speed, throttle, brake, gear and the gap, on distance or on time, the laps overlaid or each
// in its own band; a cursor follows the playback and dragging on the chart moves it.
import { memo, useMemo, useRef } from 'react'
import { distAt, timeAt, type Lap } from './lapMath'

const lxGrid = 'stroke-(color:--map-line)'

const W = 1400, L = 70, R = 24, TOP = 34
type Lane = { key: 'speed' | 'throttle' | 'brake' | 'gear' | 'gap'; name: string; y: number; h: number }
const LANES: Lane[] = [
  { key: 'speed', name: 'Speed', y: TOP, h: 230 },
  { key: 'throttle', name: 'Throttle', y: TOP + 250, h: 72 },
  { key: 'brake', name: 'Brake', y: TOP + 342, h: 40 },
  { key: 'gear', name: 'Gear', y: TOP + 400, h: 84 },
  { key: 'gap', name: 'Gap', y: TOP + 504, h: 96 },
]
const HEIGHT = TOP + 504 + 96 + 30

interface Props {
  laps: Lap[]
  length: number
  turns: { name: string; d: number }[]
  axis: 'distance' | 'time'
  stacked: boolean
  t: number
  onScrub: (t: number) => void
}

export function Telemetry(p: Props) {
  const svg = useRef<SVGSVGElement>(null)
  const tMax = Math.max(...p.laps.map(l => l.t[l.t.length - 1]))
  const xOfD = (d: number) => L + d / p.length * (W - L - R)
  const xOfT = (t: number) => L + t / tMax * (W - L - R)
  const lead = p.laps[0]
  const toT = (clientX: number) => {
    const r = svg.current!.getBoundingClientRect()
    const x = (clientX - r.left) / r.width * W
    const f = Math.max(0, Math.min(1, (x - L) / (W - L - R)))
    return p.axis === 'distance' ? timeAt(lead, f * p.length) : f * tMax
  }
  const drag = useRef(false)
  // cursor positions: each lap where it is at the time
  const at = p.laps.map(l => distAt(l, p.t))
  const cx = (k: number) => p.axis === 'distance' ? xOfD(at[k]) : xOfT(Math.min(p.t, p.laps[k].t[p.laps[k].t.length - 1]))
  const speedY = useMemo(() => {
    const lo = Math.min(...p.laps.flatMap(l => l.speed)), hi = Math.max(...p.laps.flatMap(l => l.speed))
    const a = Math.floor(lo / 50) * 50, b = Math.ceil(hi / 50) * 50
    return { a, b, y: (v: number, band = 0, bands = 1) => { const ln = LANES[0], h = ln.h / bands; return ln.y + band * h + h - (v - a) / (b - a) * (h - 6) - 3 } }
  }, [p.laps])
  return <svg ref={svg} className="block w-full h-auto cursor-col-resize [touch-action:none] select-none" viewBox={`0 0 ${W} ${HEIGHT}`} role="img"
    aria-label={`Speed, throttle, brake, gear and the gap of ${p.laps.map(l => l.who.driver.code).join(', ')} along the lap`}
    onPointerDown={e => { drag.current = true; (e.target as Element).setPointerCapture?.(e.pointerId); p.onScrub(toT(e.clientX)) }}
    onPointerMove={e => { if (drag.current) p.onScrub(toT(e.clientX)) }}
    onPointerUp={() => { drag.current = false }} onPointerCancel={() => { drag.current = false }}>
    {/* a new axis, layout or set of laps fades in */}
    <g key={`${p.axis}-${p.stacked}-${p.laps.map(l => l.id).join(',')}`} className="animate-[lx-fade_320ms_ease-out] [&&]:motion-reduce:animate-none"><Static laps={p.laps} length={p.length} turns={p.turns} axis={p.axis} stacked={p.stacked} speedY={speedY} tMax={tMax}/></g>
    {/* cursor: the first lap solid, the others dashed in their colour */}
    {p.laps.map((l, k) => { const x = cx(k), kk = Math.min(l.d.length - 1, Math.round(at[k] / (l.d[1] || 10)))
      const bands = p.stacked ? p.laps.length : 1, band = p.stacked ? k : 0
      return <g key={l.id} className="lx-cursor">
        <line x1={x} x2={x} y1={TOP - 8} y2={HEIGHT - 26} stroke={k === 0 ? 'var(--text)' : l.colour} strokeOpacity={k === 0 ? .75 : .7} strokeWidth={k === 0 ? 1.4 : 1.2} strokeDasharray={k === 0 ? undefined : '3 4'}/>
        <circle cx={x} cy={speedY.y(l.speed[kk], band, bands)} r={5} fill={l.colour} stroke="var(--map-bg)" strokeWidth={2.5}/>
      </g> })}
    {(() => { const x = cx(0), label = p.axis === 'distance' ? `${Math.round(at[0])} m` : `${p.t.toFixed(1)} s`
      return <g><rect className="fill-ink" x={x - 34} y={HEIGHT - 24} width={68} height={18} rx={9}/><text className="text-[10.5px] font-[750] fill-canvas" x={x} y={HEIGHT - 11} textAnchor="middle">{label}</text></g> })()}
  </svg>
}

/** Everything that does not move with the cursor. */
const Static = memo(function Static({ laps, length, turns, axis, stacked, speedY, tMax }: Omit<Props, 't' | 'onScrub'> & { speedY: { a: number; b: number; y: (v: number, band?: number, bands?: number) => number }; tMax: number }) {
  const xOfD = (d: number) => L + d / length * (W - L - R)
  const xOfT = (t: number) => L + t / tMax * (W - L - R)
  const X = (l: Lap, k: number) => axis === 'distance' ? xOfD(l.d[k]) : xOfT(l.t[k])
  const bands = stacked ? laps.length : 1
  const path = (l: Lap, f: (k: number) => number | null) => {
    let d = '', pen = false
    for (let k = 0; k < l.d.length; k++) {
      const y = f(k)
      if (y == null) { pen = false; continue }
      d += (pen ? 'L' : 'M') + X(l, k).toFixed(1) + ',' + y.toFixed(1)
      pen = true
    }
    return d
  }
  const laneY = (ln: Lane, band: number, frac: number, inset = 4) => { const h = ln.h / bands; return ln.y + band * h + h - inset - frac * (h - 2 * inset) }
  const lead = laps[0]
  // gap of each other lap to the first at the same distance (s): positive = the first lap ahead
  // smoothed over about 90 m: timing between telemetry samples is interpolated, so the raw gap is jagged metre to metre
  const smooth = (v: number[], w = 4) => v.map((_, k) => { let s = 0, c = 0; for (let j = Math.max(0, k - w); j <= Math.min(v.length - 1, k + w); j++) { s += v[j]; c++ } return s / c })
  const gaps = laps.slice(1).map(l => smooth(lead.d.map(d => timeAt(l, d) - timeAt(lead, d))))
  const gmax = Math.max(.1, ...gaps.flatMap(g => g.map(Math.abs)))
  const gl = LANES[4], g0 = gl.y + gl.h / 2
  const gy = (v: number) => g0 - v / gmax * (gl.h / 2 - 6)
  const gx = (k: number) => axis === 'distance' ? xOfD(lead.d[k]) : xOfT(lead.t[k])
  const area = gaps[0] ? 'M' + gx(0) + ',' + g0 + gaps[0].map((v, k) => 'L' + gx(k).toFixed(1) + ',' + gy(v).toFixed(1)).join('') + 'L' + gx(lead.d.length - 1) + ',' + g0 + 'Z' : ''
  const turnX = (d: number) => axis === 'distance' ? xOfD(d) : xOfT(timeAt(lead, d))
  return <g>
    <defs>
      <clipPath id="lx-up"><rect x={0} y={0} width={W} height={g0}/></clipPath>
      <clipPath id="lx-dn"><rect x={0} y={g0} width={W} height={HEIGHT}/></clipPath>
    </defs>
    {LANES.map(ln => <g key={ln.key}>
      <rect x={L} y={ln.y} width={W - L - R} height={ln.h} rx={8} className="fill-surface-2"/>
      <text x={L - 12} y={ln.y + 15} textAnchor="end" className="text-[11px] font-[650] fill-quiet">{ln.name}</text>
      {stacked && ln.key !== 'gap' && laps.length > 1 && laps.slice(1).map((_, b) => <line key={b} x1={L} x2={W - R} y1={ln.y + (b + 1) * ln.h / bands} y2={ln.y + (b + 1) * ln.h / bands} className={lxGrid}/>)}
    </g>)}
    {turns.map(tn => { const x = turnX(tn.d)
      return <g key={tn.name}><line x1={x} x2={x} y1={TOP - 4} y2={HEIGHT - 28} className={lxGrid}/>
        <circle cx={x} cy={TOP - 16} r={9} className="fill-(color:--turn-bg) stroke-(color:--turn-stroke)"/><text x={x} y={TOP - 12.5} textAnchor="middle" className="text-[9.5px] font-bold fill-(color:--turn-text)">{tn.name}</text></g> })}
    {!stacked && [speedY.a, (speedY.a + speedY.b) / 2, speedY.b].map(v => <g key={v}>
      <line x1={L} x2={W - R} y1={speedY.y(v)} y2={speedY.y(v)} className={lxGrid}/>
      <text x={L + 6} y={speedY.y(v) - 4} className="text-[10px] fill-quiet">{Math.round(v)}</text></g>)}
    {laps.map((l, k) => { const band = stacked ? k : 0
      return <g key={l.id} stroke={l.colour} fill="none" strokeLinejoin="round" opacity={k === 0 ? 1 : .92}>
        <path d={path(l, i => speedY.y(l.speed[i], band, bands))} strokeWidth={2.2}/>
        <path d={path(l, i => laneY(LANES[1], band, l.throttle[i] / 100))} strokeWidth={1.6}/>
        <path d={path(l, i => l.brake[i] == null ? null : laneY(LANES[2], band, l.brake[i]!, 6 + (stacked ? 0 : k * 2)))} strokeWidth={1.6}/>
        <path d={path(l, i => l.gear[i] == null ? null : laneY(LANES[3], band, (l.gear[i]! - 1) / 7))} strokeWidth={1.6}/>
      </g> })}
    {gaps.length > 0 && <g>
      <line x1={L} x2={W - R} y1={g0} y2={g0} className="stroke-quiet [stroke-opacity:.5]"/>
      <path d={area} fill={laps[0].colour} fillOpacity={.32} clipPath="url(#lx-up)"/>
      <path d={area} fill={laps[1].colour} fillOpacity={.32} clipPath="url(#lx-dn)"/>
      {gaps.map((g, i) => <path key={i} d={'M' + g.map((v, k) => gx(k).toFixed(1) + ',' + gy(v).toFixed(1)).join('L')} fill="none"
        stroke={i === 0 ? 'var(--text)' : laps[i + 1].colour} strokeOpacity={.85} strokeWidth={1.6}/>)}
      <text x={W - R - 8} y={gl.y + 15} textAnchor="end" className="text-[11px] font-[650]" fill={laps[0].colour}>{laps[0].who.driver.code} ahead ↑</text>
      <text x={W - R - 8} y={gl.y + gl.h - 7} textAnchor="end" className="text-[11px] font-[650]" fill={laps[1].colour}>{laps[1].who.driver.code} ahead ↓</text>
      <text x={L + 6} y={gl.y + 15} className="text-[10px] fill-quiet">±{gmax.toFixed(2)} s</text>
    </g>}
  </g>
})
