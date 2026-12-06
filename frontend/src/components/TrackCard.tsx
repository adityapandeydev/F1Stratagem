import { useState } from 'react'
import circuit from '../data/yas-marina.json'
import { cars } from '../data/weekend'

type Point = { x: number; y: number }
const scale = 798
function project({ x, y }: Point): Point {
  return { x: 40 + x * scale, y: 78 + (y + circuit.height - 1) * scale }
}

const stops = [
  [0, 150, 80, 255], [.25, 80, 110, 255], [.45, 40, 200, 255],
  [.65, 50, 230, 140], [.82, 255, 214, 10], [1, 255, 120, 40],
]
function speedColor(speed: number) {
  const t = Math.min(1, Math.max(0, (speed - 80) / 250))
  const index = stops.findIndex(([end], i) => i > 0 && t <= end)
  const a = stops[index - 1], b = stops[index]
  const fraction = (t - a[0]) / (b[0] - a[0])
  const rgb = [1, 2, 3].map(i => Math.round(a[i] + fraction * (b[i] - a[i])))
  return 'rgb(' + rgb.join(',') + ')'
}

const samples = circuit.samples.map(sample => ({ ...project(sample), color: speedColor(sample.speed) }))
const outline = 'M' + samples.map(({ x, y }) => x.toFixed(1) + ',' + y.toFixed(1)).join(' L') + ' Z'
const start = samples[0]
const startAngle = Math.atan2(samples[1].y - start.y, samples[1].x - start.x) * 180 / Math.PI

function CircuitMap({ teams }: { teams: boolean }) {
  return (
    <svg className="circuit" viewBox="0 0 878 475" role="img" aria-labelledby="track-title track-desc">
      <title id="track-title">Yas Marina Circuit</title>
      <desc id="track-desc">{teams ? 'Team-coloured car positions' : 'Speed from violet at 80 to orange at 330 kilometres per hour'}. Sixteen numbered turns and twenty cars in the preview session.</desc>
      <defs><filter id="track-glow" x="-25%" y="-35%" width="150%" height="170%"><feGaussianBlur stdDeviation="9"/></filter></defs>
      <g fill="none" strokeLinejoin="round">
        <path d={outline} stroke="#7c8cff" opacity=".25" strokeWidth="40" filter="url(#track-glow)"/>
        <path d={outline} stroke="#282b35" strokeWidth="24"/>
        <path d={outline} stroke="#11131a" strokeWidth="20"/>
        {teams ? <path d={outline} stroke="#868b9d" strokeWidth="5"/> :
          samples.map((p, i) => {
            const next = samples[(i + 1) % samples.length]
            return <line key={i} x1={p.x} y1={p.y} x2={next.x} y2={next.y} stroke={p.color} strokeWidth="7" strokeLinecap="round"/>
          })}
      </g>
      <g transform={`translate(${start.x} ${start.y}) rotate(${startAngle})`}>
        {Array.from({ length: 8 }, (_, i) => <rect key={i} x={(i % 2) * 3 - 3} y={Math.floor(i / 2) * 7 - 14} width="3" height="7" fill={(i + Math.floor(i / 2)) % 2 ? 'white' : '#111'}/>)}
      </g>
      {circuit.corners.map(corner => {
        const p = project(corner)
        const angle = Math.atan2(p.y - (78 + scale * circuit.height / 2), p.x - (40 + scale / 2))
        const x = p.x + Math.cos(angle) * 29, y = p.y + Math.sin(angle) * 29
        return <g key={corner.label} transform={`translate(${x} ${y})`}><circle r="10" fill="#101219" stroke="#444754"/><text className="turn-number" y="3.8">{corner.label}</text></g>
      })}
      {cars.map(([code, color, fraction], i) => {
        const p = samples[Math.floor(fraction * samples.length)]
        const dx = i % 2 ? 13 : -54, dy = i % 2 ? -16 : 18
        return (
          <g key={code} transform={`translate(${p.x} ${p.y})`}>
            <title>{code}</title><circle r="11" fill={color} opacity=".25"/><circle r="6" fill={color} stroke="#0a0b0e" strokeWidth="2.5"/>
            {i < 5 && <g transform={`translate(${dx} ${dy})`}><rect y="-11" width="42" height="22" rx="11" fill="#0b0d13" stroke={color}/><text x="21" y="4" className="car-code">{code}</text></g>}
          </g>
        )
      })}
    </svg>
  )
}

export function TrackCard() {
  const [mode, setMode] = useState<'Speed' | 'Teams'>('Speed')
  return (
    <section className="card track" aria-labelledby="track-heading">
      <div className="track-head">
        <div><p className="eyebrow">Live track</p><h2 id="track-heading">20 cars on circuit · Green flag</h2></div>
        <div className="track-tools">
          <div className="seg" role="group" aria-label="Track colouring">
            {(['Speed', 'Teams'] as const).map(option => <button key={option} aria-pressed={mode === option} onClick={() => setMode(option)}>{option}</button>)}
          </div>
          <span className="chip clear"><i className="dot" />Track clear</span>
        </div>
      </div>
      <div className="track-well">
        <CircuitMap teams={mode === 'Teams'} />
        <div className="track-foot">
          {mode === 'Speed' ? <div className="speed-key">80 <i /> 330 km/h</div> : <span className="speed-key">Car markers show team colours</span>}
          <div className="splits">{['S1 · 27.9', 'S2 · 31.2', 'S3 · 25.3'].map(s => <span key={s}>{s}</span>)}</div>
        </div>
      </div>
    </section>
  )
}
