import { useId } from 'react'
import { at, paint, pct, when } from '../../analysis/turning/figures'
import { ordinal } from '../../analysis/Tyre'
import { tip } from '../../ui/tip'
import { useWidth } from '../../ui/width'
import { TINT } from './pictures'
import { named, type Driver, type Race, type Thing } from './words'

/** A driver has an own band from this chance on; the rest are one grey band. */
const BAND = .02, BANDS = 10

/** Everybody's chance of winning after every lap, one on top of the other, the winner's at the foot; on it the laps of the findings. */
export function River({ race, things }: { race: Race; things: Thing[] }) {
  const [el, W] = useWidth<HTMLDivElement>(260, 1700, 2), id = 'five' + useId().replace(/[^a-zA-Z0-9]/g, '')
  const phone = W < 560, N = race.laps, year = race.event.season, top = phone ? 30 : 36, H = top + (phone ? 230 : 300), R = phone ? 11 : 14, X = (l: number) => l / N * W, Y = (v: number) => H - v * (H - top)
  const all = Array.from({ length: N + 1 }, (_, l) => l), area = (d: Driver) => d.chances.reduce((a, b) => a + b, 0)
  const own = race.drivers.filter(d => d.driver.id === race.winner || d.best >= BAND).sort((a, b) => b.best - a.best).slice(0, BANDS), winner = race.drivers.find(d => d.driver.id === race.winner)
  if (winner && !own.includes(winner)) own[own.length - 1] = winner
  // from the foot: the winner, the teammate, then team by team, those with most of the river first
  const size = (d: Driver) => d.team.id === winner?.team.id ? Infinity : own.filter(x => x.team.id === d.team.id).reduce((a, x) => a + area(x), 0)
  const stack: (Driver | null)[] = [...own.sort((a, b) => a.team.id === b.team.id ? Number(b === winner) - Number(a === winner) || area(b) - area(a) : size(b) - size(a) || (a.team.id < b.team.id ? -1 : 1)), null]
  const share = all.map(l => { const mine = stack.map(d => d ? at(d, l) : 0), sum = mine.reduce((a, b) => a + b, 0); mine[mine.length - 1] = Math.max(0, 1 - sum); return sum > 1 ? mine.map(v => v / sum) : mine })
  const foot = (l: number, i: number) => share[l].slice(0, i).reduce((a, b) => a + b, 0), head = (l: number, i: number) => foot(l, i) + share[l][i]
  const edge = (of: (l: number) => number, back = false) => (back ? [...all].reverse() : all).map((l, k) => {
    const x = X(l), y = Y(of(l)), p = back ? l + 1 : l - 1, m = (X(p) + x) / 2
    return k ? `C${m.toFixed(1)} ${Y(of(p)).toFixed(1)} ${m.toFixed(1)} ${y.toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)}` : `${back ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`
  }).join('')

  // the numbers stand on their laps, moved apart where two are close
  const marks = things.filter(t => t.lap != null), places = marks.map(t => X(t.lap!)), least = 2 * R + 3
  places.forEach((_, i) => { places[i] = Math.max(places[i], i ? places[i - 1] + least : R) })
  for (let i = places.length - 1; i >= 0; i--) places[i] = Math.min(places[i], i === places.length - 1 ? W - R : places[i + 1] - least)

  /** Where a name fits best in its band: as thick as possible all along the name, and off the lines of the findings. */
  const font = phone ? 15 : 19, spot = (i: number, far?: number) => {
    const text = phone ? stack[i]!.code : named(stack[i]!), half = text.length * font * .3, span = Math.ceil(half / X(1))
    let best: { x: number; y: number; h: number; l: number; text: string } | null = null
    for (let l = span; l <= N - span; l++) {
      if (far != null && Math.abs(l - far) < N * .28) continue
      let lo = 0, hi = 1
      for (let k = l - span; k <= l + span; k++) { lo = Math.max(lo, foot(k, i)); hi = Math.min(hi, head(k, i)) }
      const h = (hi - lo) * (H - top), clear = marks.every(t => Math.abs(X(t.lap!) - X(l)) > half + 6), worth = clear ? h : h * .55
      if (h > font * 1.3 && (!best || worth > best.h)) best = { x: X(l), y: Y((lo + hi) / 2) + font * .34, h: worth, l, text }
    }
    return best
  }
  const names = stack.flatMap((d, i) => { if (!d) return []; const a = spot(i), b = a && d === winner && !phone ? spot(i, a.l) : null; return [a, b].filter(s => s != null) })
  const step = N > 60 && phone ? 20 : 10, axis = [0, ...Array.from({ length: Math.floor(N / step) }, (_, i) => (i + 1) * step).filter(l => X(N) - X(l) > 26), N]
  return <div ref={el} className="mt-4.5">
    <svg viewBox={`0 0 ${W} ${H + 26}`} width="100%" className="block h-auto overflow-visible">
      <defs><clipPath id={id + 'c'}><rect y={top} width={W} height={H - top} rx="16"/></clipPath><pattern id={id + 'h'} width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path d="M0 0V8" stroke="#fff" strokeOpacity=".34" strokeWidth="2.5"/></pattern></defs>
      <g clipPath={`url(#${id}c)`}>
        {stack.map((d, i) => <path key={d?.driver.id ?? 'rest'} d={`${edge(l => head(l, i))}${edge(l => foot(l, i), true)}Z`} className={`${d ? TINT + ' fill-(--series)' : 'fill-[color-mix(in_srgb,var(--muted)_45%,var(--canvas))]'} stroke-canvas`} style={d ? paint(d, year) : undefined} strokeWidth="1.6" strokeLinejoin="round" data-driver={d?.driver.id}
          {...tip(d ? { who: d.driver.name, side: d.team.name, big: pct(d.best), say: `to win at best, ${when(d.best_lap)}`, rows: [['Started', d.grid ? ordinal(d.grid) : 'from the pits'], ['Finished', d.finish ? ordinal(d.finish) : 'not classified']] } : { who: 'All the others', big: pct(Math.max(...share.map(s => s[i]))), say: 'to win at best, together', tone: 'var(--muted)' })}/>)}
        {race.neutral.filter(n => n.from_lap != null).map((n, i) => { const a = X(n.from_lap! - 1), b = X(n.to_lap ?? n.from_lap!); return <rect key={i} x={a} y={top} width={Math.max(5, b - a)} height={H - top} fill={`url(#${id}h)`} className="pointer-events-none"/> })}
        {marks.map(t => <path key={t.no} d={`M${X(t.lap!)} ${top}V${H}`} stroke="#fff" strokeOpacity=".75" strokeWidth="1.6" strokeDasharray="3 5" className="pointer-events-none"/>)}
        {names.map((s, i) => <text key={i} x={s.x} y={s.y} textAnchor="middle" fontSize={font} className="pointer-events-none fill-white stroke-[#0008] [stroke-width:3px] [paint-order:stroke] font-bold">{s.text}</text>)}
      </g>
      {marks.map((t, i) => <g key={t.no} className="cursor-default" {...tip({ who: `Lap ${t.lap}`, text: t.head })}><circle cx={places[i]} cy={R} r={R} className="fill-ink"/><text x={places[i]} y={R + 5} textAnchor="middle" className="fill-canvas font-extrabold" fontSize={phone ? 12 : 14}>{t.no}</text></g>)}
      {axis.map(l => <text key={l} x={X(l)} y={H + 21} textAnchor={l === 0 ? 'start' : l === N ? 'end' : 'middle'} className="fill-muted" fontSize="12">{l || 'Start'}</text>)}
    </svg>
  </div>
}
