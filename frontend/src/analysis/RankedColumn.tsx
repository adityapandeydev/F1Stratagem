import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'

export type RankedItem = { key: string; code: string; team: string; step?: number; value: number; detail?: string }

/**
 * A ranked dot column: every entry placed at its value on a vertical axis (best at the top), clusters visible,
 * codes beside the dots; optionally the exact figures as a numbered list beside it.
 */
export function RankedColumn({ items, year, show, axis, higherIsBetter = false, list = true, best = 'Quickest', height = 460 }: {
  items: RankedItem[]; year: number; show: (v: number) => string; axis: string; higherIsBetter?: boolean; list?: boolean; best?: string; height?: number
}) {
  if (!items.length) return null
  const sorted = [...items].sort((a, b) => higherIsBetter ? b.value - a.value : a.value - b.value)
  const top = sorted[0].value, bottom = sorted[sorted.length - 1].value
  const lo = Math.min(top, bottom), hi = Math.max(top, bottom), pad = Math.max((hi - lo) * .04, 1e-6)
  const T = 18, B = height - 18, W = 330, X0 = 64, SLOT = 52
  const y = (v: number) => { const f = (v - lo + pad) / (hi - lo + 2 * pad); return higherIsBetter ? B - f * (B - T) : T + f * (B - T) }
  // place each entry in the first slot free of a neighbour within 13 px: centre, then right, left, ...
  const placed: { it: RankedItem; cy: number; slot: number }[] = []
  for (const it of sorted) {
    const cy = y(it.value)
    let slot = 0
    for (let k = 0; k < 12; k++) {
      const s = k === 0 ? 0 : k % 2 ? (k + 1) / 2 : -k / 2
      if (!placed.some(p => p.slot === s && Math.abs(p.cy - cy) < 13)) { slot = s; break }
    }
    placed.push({ it, cy, slot })
  }
  const minSlot = Math.min(...placed.map(p => p.slot)), maxSlot = Math.max(...placed.map(p => p.slot))
  const cx0 = X0 + 14 + (-minSlot) * SLOT, w = Math.max(W, cx0 + (maxSlot + 1) * SLOT)
  const ticks = niceTicks(lo, hi, 5)
  return <div className={'rc' + (list ? ' with-list' : '')}>
    <figure className="rc-fig"><figcaption className="rc-cap">{axis}</figcaption>
    <svg viewBox={`0 0 ${w} ${height}`} width={w} height={height} className="rc-col" role="img" aria-label={axis}>
      {ticks.map(t => <g key={t}><line x1={X0 - 4} x2={w - 4} y1={y(t)} y2={y(t)} className="grid"/>
        <text x={X0 - 8} y={y(t) + 3.5} textAnchor="end" className="axis">{show(t)}</text></g>)}
      <line x1={X0} x2={X0} y1={T} y2={B} className="rc-spine"/>
      {placed.map(({ it, cy, slot }) => <g key={it.key} className="tint" style={colour(it.team, year, it.step ?? 0)}
        transform={`translate(${cx0 + slot * SLOT} ${cy})`}>
        <circle r="5.5" className="rc-dot"/><text x="9" y="3.8" className="rc-code">{it.code}</text>
        <title>{`${it.code}${it.detail ? ' · ' + it.detail : ''}: ${show(it.value)}`}</title>
      </g>)}
    </svg></figure>
    {list && <ol className="rc-list">{sorted.map((it, k) => <li key={it.key}>
      <span className="rc-pos">{k + 1}</span>
      <span className="pace-team tint" style={colour(it.team, year, it.step ?? 0)}><i/>{it.code}<small>{it.detail ?? teamDisplayName(it.team, year)}</small></span>
      <b className={'fl-num' + (k === 0 ? ' fl-best' : '')}>{k === 0 && best ? best : show(it.value)}</b>
    </li>)}</ol>}
  </div>
}

function niceTicks(lo: number, hi: number, n: number) {
  const span = hi - lo || Math.abs(hi) || 1, raw = span / n, mag = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw) ?? raw
  const out: number[] = []
  for (let t = Math.ceil(lo / step) * step; t <= hi + 1e-9; t += step) out.push(+t.toFixed(10))
  return out
}
