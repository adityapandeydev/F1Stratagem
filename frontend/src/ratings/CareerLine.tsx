import type { AllTimeDriver } from '../api/types/ratings-all-time'

/** The average driver on the grid. */
export const AVERAGE = 1500
/** Ratings from the bottom to the top of a drawing. */
export type Height = { lo: number; hi: number }

/** A career in pieces: a driver who stayed away for a season or more has a gap. */
const pieces = (d: AllTimeDriver) => {
  const out: [at: number, v: number][][] = []
  d.at.forEach((t, i) => { if (!i || t - d.at[i - 1] > 1.6) out.push([]); out[out.length - 1].push([t, d.line[i]]) })
  return out
}
/** The race the peak was held after. */
export const peakAt = (d: AllTimeDriver) => {
  const top = Math.round(d.peak.rating), i = d.line.findIndex((v, i) => v === top && Math.floor(d.at[i]) === d.peak.season)
  return i < 0 ? d.line.indexOf(Math.max(...d.line)) : i
}

/** The line of a career and the area under it, in any units. */
export function careerPaths(d: AllTimeDriver, x: (at: number) => number, y: (v: number) => number, foot: number) {
  const f = (n: number) => n.toFixed(1), lines = pieces(d).map(p => p.map(([t, v]) => `${f(x(t))} ${f(y(v))}`))
  return { line: lines.map(p => 'M' + p.join('L')).join(''),
    area: pieces(d).map((p, i) => `M${f(x(p[0][0]))} ${f(foot)}L${lines[i].join('L')}L${f(x(p[p.length - 1][0]))} ${f(foot)}Z`).join('') }
}

/** One career as a mountain that fills its box: the peak a filled dot, the last rating an open one, the average driver dotted. */
export function CareerLine({ d, from, to, height: { lo, hi }, width = 2, dots = 9, average = true, className = '' }: { d: AllTimeDriver; from: number; to: number; height: Height; width?: number; dots?: number; average?: boolean; className?: string }) {
  const x = (t: number) => (t - from) / (to - from) * 1000, y = (v: number) => (hi - v) / (hi - lo) * 1000
  const { line, area } = careerPaths(d, x, y, 1000), k = peakAt(d), n = d.at.length - 1, id = `career-${d.driver.id}-${Math.round(from)}-${dots}`
  const dot = (i: number) => ({ left: `${x(d.at[i]) / 10}%`, top: `${y(d.line[i]) / 10}%`, width: dots, height: dots, margin: -dots / 2 })
  return <span className={`relative block ${className}`}>
    <svg viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true" className="absolute inset-0 size-full overflow-visible">
      <defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="var(--series)" stopOpacity=".7"/><stop offset="1" stopColor="var(--series)" stopOpacity=".04"/></linearGradient></defs>
      <path d={area} fill={`url(#${id})`}/>
      <path d={line} fill="none" stroke="var(--series)" strokeWidth={width} strokeLinejoin="round" vectorEffect="non-scaling-stroke"/>
    </svg>
    {average && <i className="absolute inset-x-0 border-t border-dashed border-ink opacity-25" style={{ top: `${y(AVERAGE) / 10}%` }}/>}
    <i className="absolute rounded-full bg-(--series) [box-shadow:0_0_0_2px_var(--canvas)]" style={dot(k)}/>
    {k !== n && <i className="absolute rounded-full bg-canvas border-2 border-ink" style={dot(n)}/>}
  </span>
}
