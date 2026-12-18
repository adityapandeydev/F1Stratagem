import type { CSSProperties, ReactNode } from 'react'

/** The kinds of chart on the site, each with its own empty form. */
export type ShapeName = 'bars' | 'sides' | 'lines' | 'dots' | 'ranges' | 'matrix' | 'table' | 'map' | 'lanes' | 'network' | 'figure' | 'globe' | 'list' | 'cards'

const NAMES = [92, 78, 104, 70, 88, 66, 98, 74, 84, 72, 94, 80]
const times = (n: number, f: (i: number) => ReactNode) => Array.from({ length: n }, (_, i) => f(i))
const name = (i: number) => <span className="sk-text" style={{ width: NAMES[i % NAMES.length] }}/>

// the points of the empty network: an even scatter, the same every time
const POINTS = times(46, i => { const a = i * 2.39996, r = Math.sqrt((i + .5) / 46); return <circle key={i} cx={(300 + 270 * r * Math.cos(a)).toFixed(1)} cy={(130 + 112 * r * Math.sin(a)).toFixed(1)} r="4"/> })

const plot = (inner: ReactNode, box = '0 0 600 260') => <svg className="sk-plot" viewBox={box} preserveAspectRatio={box === '0 0 600 260' ? 'none' : 'xMidYMid meet'} aria-hidden="true">{inner}</svg>
const GRID = times(5, i => <line key={i} x1="0" x2="600" y1={14 + i * 58} y2={14 + i * 58}/>)

/** An empty chart of one kind: its axes, lanes or cells without any data in them, so nothing in it can be read as a figure.
 *  `rows`: how many lines it has. `fill`: it takes the height of its card. */
export function Shape({ name: kind, rows, fill, label }: { name: ShapeName; rows?: number; fill?: boolean; label?: string }) {
  const n = rows ?? (kind === 'table' ? 12 : kind === 'list' ? 7 : 10)
  return <div className="skeleton" data-shape={kind} data-fill={fill || undefined} role={label ? 'status' : undefined} aria-live={label ? 'polite' : undefined}>
    {label && <span className="sr-only">{label}</span>}
    <div className="sk-body" aria-hidden="true" style={{ '--n': n } as CSSProperties}>{
      kind === 'bars' || kind === 'sides' || kind === 'ranges' || kind === 'lanes' ? times(n, i => <div key={i} className="sk-line">{name(i)}<i/></div>)
      : kind === 'lines' ? plot(GRID)
      : kind === 'dots' ? plot(<>{GRID}{times(6, i => <line key={'v' + i} y1="0" y2="260" x1={30 + i * 108} x2={30 + i * 108}/>)}</>)
      : kind === 'matrix' ? times(n, i => <div key={i} className="sk-cells">{name(i)}{times(12, j => <i key={j}/>)}</div>)
      : kind === 'table' ? times(n, i => <div key={i} className="sk-tr">{name(i)}{times(4, j => <span key={j} className="sk-text"/>)}</div>)
      : kind === 'map' ? plot(<path className="sk-track" d="M96 196C40 188 36 120 84 104S176 112 214 84 290 22 366 34 476 44 520 88s8 98-52 98-82-40-136-30-70 66-128 58-70-10-108-18Z"/>, '0 0 560 240')
      : kind === 'network' ? plot(<g className="sk-points">{POINTS}</g>, '0 0 600 260')
      : kind === 'globe' ? plot(<><circle cx="130" cy="130" r="122"/>{[40, 86].map(r => <ellipse key={r} cx="130" cy="130" rx={r} ry="122"/>)}{[70, 130, 190].map(y => { const h = Math.sqrt(122 ** 2 - (y - 130) ** 2); return <line key={y} x1={130 - h} x2={130 + h} y1={y} y2={y}/> })}</>, '0 0 260 260')
      : kind === 'figure' ? <div className="sk-figure"><span className="sk-text"/><span className="sk-text"/></div>
      : kind === 'cards' ? <div className="sk-tiles">{times(rows ?? 12, i => <div key={i}>{name(i)}<i/></div>)}</div>
      : times(n, i => <div key={i} className="sk-item"><i/>{name(i)}</div>)
    }</div>
  </div>
}
