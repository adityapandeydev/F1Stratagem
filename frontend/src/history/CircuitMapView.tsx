import type { CircuitMap } from '../api/types/circuit-map'
import { H, W, projector, speedColor, zoneIndices } from '../components/TrackCard'
import { tip } from '../ui/tip'

/** A layout's map, drawn like the Weekend track (without cars): the road coloured by speed along the quickest laps,
 *  the pit lane, the numbered turns and the chosen overtaking zones. A placeholder outline is drawn plain. `marks` puts a
 *  bubble on numbered turns, its area by the turn's count (passing places). */
export function CircuitMapView({ map, zones, marks, className = 'circuit circuit-static' }:
  { map: CircuitMap; zones: 'drs' | 'straight_mode' | null; marks?: Record<string, number>; className?: string }) {
  const project = projector(map.rotation, map.points.map(p => p[0]), map.points.map(p => p[1]))
  const samples = map.points.map(([x, y, v]) => { const [px, py] = project(x, y); return { x: px, y: py, color: speedColor(v) } })
  const path = 'M' + samples.map(p => p.x.toFixed(1) + ',' + p.y.toFixed(1)).join(' L') + ' Z'
  const centre = [samples.reduce((a, p) => a + p.x, 0) / samples.length, samples.reduce((a, p) => a + p.y, 0) / samples.length]
  const pit = map.pit?.length ? 'M' + map.pit.map(([x, y]) => project(x, y).map(v => v.toFixed(1)).join(',')).join(' L') : ''
  const start = samples[0], angle = samples.length > 1 ? Math.atan2(samples[1].y - start.y, samples[1].x - start.x) * 180 / Math.PI : 0
  const shown = map.zones.filter(z => z.kind === zones)
  const most = marks ? Math.max(1, ...Object.values(marks)) : 1
  return <svg className={className} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Circuit map">
    <defs><filter id="map-glow" x="-25%" y="-35%" width="150%" height="170%"><feGaussianBlur stdDeviation="9" /></filter></defs>
    <g fill="none" strokeLinejoin="round">
      <path d={path} className="road-glow" strokeWidth="40" filter="url(#map-glow)" />
      <path d={path} className="road-edge" strokeWidth="24" />
      <path d={path} className="road" strokeWidth="20" />
      {shown.map(z => {
        const idx = zoneIndices(z, samples.length)
        return <path key={z.kind + z.zone} className="zone-line" strokeWidth="30" strokeLinecap="round"
          d={'M' + idx.map(i => samples[i].x.toFixed(1) + ',' + samples[i].y.toFixed(1)).join(' L')} {...tip({ who: (z.kind === 'drs' ? 'DRS zone ' : 'Straight mode zone ') + z.zone, text: z.source })}>
          </path>
      })}
      {map.kind === 'outline' ? <path d={path} className="road-plain" strokeWidth="5" />
        : samples.map((p, i) => {
          const next = samples[(i + 1) % samples.length]
          return <line key={i} x1={p.x} y1={p.y} x2={next.x} y2={next.y} stroke={p.color} strokeWidth="7" strokeLinecap="round" />
        })}
    </g>
    {pit && <path d={pit} fill="none" className="pit-under" strokeWidth="6" strokeLinejoin="round" strokeLinecap="round" />}
    {pit && <path d={pit} fill="none" className="pit-line" strokeWidth="1.6" strokeDasharray="4 4" strokeLinejoin="round" />}
    {map.kind !== 'outline' && <g transform={`translate(${start.x} ${start.y}) rotate(${angle})`}>
      {Array.from({ length: 8 }, (_, i) => <rect key={i} x={(i % 2) * 3 - 3} y={Math.floor(i / 2) * 7 - 14} width="3" height="7" fill={(i + Math.floor(i / 2)) % 2 ? 'white' : '#111'} />)}
    </g>}
    {marks && map.corners.filter(c => marks[c.number + c.letter]).map(c => {
      const [x0, y0] = project(c.x, c.y), n = marks[c.number + c.letter]
      return <circle key={'m' + c.number + c.letter} cx={x0} cy={y0} r={6 + 26 * Math.sqrt(n / most)} className="fill-[#f2a900] [fill-opacity:.4] stroke-[#f2a900] stroke-[number:2.5]" {...tip({ who: `Turn ${c.number}${c.letter}`, big: String(n), say: n === 1 ? 'pass' : 'passes', tone: '#f2a900' })}>
        </circle>
    })}
    {map.corners.map(c => {
      const [x0, y0] = project(c.x, c.y)
      const a = Math.atan2(y0 - centre[1], x0 - centre[0])
      return <g key={c.number + c.letter} transform={`translate(${x0 + Math.cos(a) * 29} ${y0 + Math.sin(a) * 29})`}>
        <circle r="10" className="turn-dot" /><text className="turn-number" y="3.8">{c.number}{c.letter}</text></g>
    })}
  </svg>
}
