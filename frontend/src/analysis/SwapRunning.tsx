import { useEffect, useState, type CSSProperties } from 'react'
import { colour } from '../championship/standings'

/* A swap nobody asked for before, being simulated: the driver's number drives along the finishing places and the bars of the car
   spring up behind it. The bars mean nothing yet, so they never stand still; the finished chart, in the same frame, takes their place. */

const W = 760, H = 270, L = 40, R = 8, T = 14, B = 26, PLACES = 20, LAP = 2.6

export function SwapRunning({ car, team, season, number, driver, draws, waiting }: {
  car: string; team: string; season: number; number?: string | number | null; driver: { team: string; season: number }; draws: number; waiting: boolean
}) {
  // a place in the queue is only worth a word once it lasts
  const [long, setLong] = useState(false)
  useEffect(() => {
    if (!waiting) { setLong(false); return }
    const t = setTimeout(() => setLong(true), 4000)
    return () => clearTimeout(t)
  }, [waiting])
  const n = PLACES + 1, band = (W - L - R) / n, bw = Math.min(band * .58, 26), room = H - T - B
  return <div className="swap-running tint px-4 pt-4 pb-2 gap-2 rounded-[18px] border border-line grid bg-surface-2" style={colour(team, season)}>
    <div className="swap-legend gap-4.5 flex items-center flex-wrap text-muted text-[12.5px]">
      <span className="tint"><i className="size-2.75 rounded-[3px] bg-(color:--series)"/>in the {car}</span>
      <span className="px-3 py-1.5 ml-auto rounded-[10px] border border-line text-muted" role="status">
        {long ? 'Other swaps are simulated first' : draws ? <>Running the season <b className="text-ink tabular-nums">{draws.toLocaleString('en')}</b> times<span className="swap-dots" aria-hidden="true"><i>.</i><i>.</i><i>.</i></span></> : 'Looking it up'}</span>
    </div>
    <svg viewBox={`0 0 ${W} ${H}`} className="swap-svg overflow-visible w-full h-auto" aria-hidden="true">
      {[0, .5, 1].map(v => <line key={v} className="grid" x1={L} x2={W - R} y1={T + room * v} y2={T + room * v}/>)}
      <line className="grid" x1={L + band * PLACES} x2={L + band * PLACES} y1={T} y2={H - B}/>
      {Array.from({ length: n }, (_, k) => {
        const h = room * (.5 + .22 * Math.sin(k * 1.9) + .12 * Math.cos(k * 3.1))
        return <g key={k}>
          <rect className="swap-running-bar" x={L + band * (k + .5) - bw / 2} y={H - B - h} width={bw} height={h} rx="4" style={{ animationDelay: `${((k + .5) / n - 1) * LAP}s` }}/>
          <text className="axis" x={L + band * (k + .5)} y={H - 8} textAnchor="middle">{k === PLACES ? 'DNF' : `P${k + 1}`}</text>
        </g>
      })}
      <g className="swap-running-car" style={{ '--way': `${W - L - R}px`, ...colour(driver.team, driver.season) } as CSSProperties}>
        <rect className="trail" x={L - 90} y={H - B - 2} width="90" height="4" rx="2"/>
        <rect className="chip" x={L - 17} y={H - B - 12} width="34" height="24" rx="12"/>
        <text x={L} y={H - B + 4.5} textAnchor="middle">{number ?? ''}</text>
      </g>
    </svg>
  </div>
}
