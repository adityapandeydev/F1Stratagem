import { useId, useMemo, useRef, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import type { StrikeRate } from '../../api/types/strike-rate'
import { colour, fmt } from '../../championship/standings'
import { strikeClimb } from '../../methods/history'
import { sheet } from '../../share/sheet'
import { inkOn, teamDisplayName } from '../../theme/teamColours'
import { Card } from '../../ui/Card'
import { Method } from '../../ui/Method'
import { tip } from '../../ui/tip'
import { useWidth } from '../../ui/width'
import { CarPicture, RaceCar } from '../RaceCar'
import { TEAM_TONE } from '../picked'
import { ordinal } from '../Tyre'
import { after, and, COUNTS, pct, races, shorts, standing, type Count, type Pick } from './figures'

const NONE = 'none'
/** "After 256 races Schumacher had won 91, Hamilton 88 and Verstappen 76". */
function said(all: Pick[], count: Count, n: number): string {
  const there = standing(all, count, n).filter(p => p.there), word = COUNTS[count]
  if (!there.length) return `None of them started ${races(n)}`
  const some = there.filter(p => p.done), zero = there.filter(p => !p.done)
  if (!some.length) return `After ${races(n)} ${there.length > 1 ? 'none of them had' : `${there[0].short} had not`} ${word.done} yet`
  const rest = [...some.slice(1).map(p => `${p.short} ${p.done}`), ...(zero.length ? [`${and(zero.map(p => p.short))} ${NONE}`] : [])]
  const first = count === 'wins' || some[0].done !== 1 ? word.had(String(some[0].done)) : `had 1 ${word.noun(1)}`
  return `After ${races(n)} ${and([`${some[0].short} ${first}`, ...rest])}`
}

/** The same race of every career: how much each had done by then, and everything behind it. `move`: while the line is pulled, `settle`: when it stands. */
export function Climb({ all, d, count, n, to, move, settle }:
  { all: Pick[]; d: StrikeRate; count: Count; n: number; to: number; move: (n: number) => void; settle: (n: number) => void }) {
  const at = standing(all, count, n), word = COUNTS[count]
  const table = sheet(Array.from({ length: Math.max(...all.map(p => p.d.starts)) }, (_, i) => i + 1),
    { 'Race of the career': r => r, ...Object.fromEntries(all.map(p => [`${p.d.person.name}, ${word.title.toLowerCase()}`, (r: number) => r > p.d.starts ? null : after(p.d.at[count], r)])) })
  return <Card eyebrow="The same race of every career" title={said(all, count, n)} table={table}>
    <ul className="mb-5.5 grid grid-cols-(--cols) gap-3 upto-1280:grid-cols-2 upto-700:gap-2" style={{ '--cols': `repeat(${at.length},minmax(0,1fr))` } as CSSProperties}>
      {at.map((p, i) => <li key={p.d.person.id} data-driver={p.d.person.id} style={p.style}
        className="tint relative overflow-hidden rounded-[20px] border border-[color-mix(in_srgb,var(--series)_45%,var(--line))] bg-surface-2 bg-[linear-gradient(135deg,color-mix(in_srgb,var(--series)_34%,transparent),color-mix(in_srgb,var(--series)_5%,transparent)_72%)] px-5 pt-4.25 pb-3.75 upto-700:rounded-2xl upto-700:px-3.25 upto-700:pt-3.25 upto-700:pb-2.75">
        <CarPicture season={p.d.last} className="absolute -right-3.5 top-3 w-33 upto-1400:w-27 upto-700:-right-2.5 upto-700:top-8 upto-700:w-23"/>
        <span className="block text-muted text-[12.5px] font-semibold upto-700:text-[11px]">{p.there ? `${ordinal(i + 1)} after ${races(n)}` : `career of ${races(p.d.starts)}`}</span>
        <b className="mt-0.75 block truncate pr-26 text-[17.5px] upto-1400:pr-20 upto-1400:text-[15.5px] font-[740] tracking-[-.01em] upto-700:mt-10 upto-700:pr-0 upto-700:text-[15px]"><span className="upto-700:hidden">{p.d.person.name}</span><span className="hidden upto-700:inline">{p.short}</span></b>
        <span className="mt-1.25 flex items-baseline gap-1.75 whitespace-nowrap text-muted text-[14px] upto-700:text-[12.5px]"
          {...tip({ who: p.d.person.name, big: `${p.done} ${word.noun(p.done)}`, say: `in ${p.there ? 'the first ' : ''}${races(p.races)}`, foot: p.d.starts > p.races ? `${p.d.totals[count]} in ${races(p.d.starts)} by ${p.d.person.racing ? 'now' : 'the end'}` : undefined })}>
          <span className="text-[56px] font-[220] leading-none tracking-[-.05em] text-ink tabular-nums upto-700:text-[42px]">{p.done}</span>{count === 'points' ? <span className="upto-700:hidden">in the points</span> : word.noun(p.done)}
          <em className="ml-auto text-ink font-bold not-italic tabular-nums">{pct(p.done, p.races)}</em></span>
      </li>)}
    </ul>
    <Chart all={all} d={d} count={count} n={n} to={to} move={move} settle={settle}/>
    <Method m={strikeClimb} lead={`A thin line is every other career with three ${word.noun(3)} or more. Pull the white line to any race.`} notes={[
      count === 'points' && ['Finishes in the points', POINTS_RULE],
      all.some(p => p.d.first < 1958) && count !== 'poles' && ['Shared cars', SHARED],
      all.some(p => p.d.person.racing) && ['Still racing', `The careers of ${and(all.filter(p => p.d.person.racing).map(p => p.short))} go on: the end of the line is the latest race.`],
    ]}/>
  </Card>
}

export const POINTS_RULE = 'How many places score has changed: the first five in the 1950s, six from 1960, eight from 2003 and ten since 2010. The same finish can score today and not then.'
export const SHARED = 'Until 1957 drivers could share a car in a race. What the car brought counts for each of them.'

/** Round steps for an axis, about `want` of them. */
function ticks(to: number, want: number): number[] {
  const step = [1, 2, 5, 10, 20, 25, 50, 100].find(s => to / s <= want) ?? 100
  return Array.from({ length: Math.floor(to / step) + 1 }, (_, i) => i * step)
}

type Box = [x0: number, y0: number, x1: number, y1: number]
const touch = (a: Box, b: Box) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]
const HALO = '[paint-order:stroke] stroke-(--halo) stroke-[4px] [stroke-linejoin:round]'
const NAME = `fill-ink font-[720] ${HALO}`

function Chart({ all, d, count, n, to, move, settle }: { all: Pick[]; d: StrikeRate; count: Count; n: number; to: number; move: (n: number) => void; settle: (n: number) => void }) {
  const [el, W] = useWidth<HTMLDivElement>(260, 1500, 2), id = 'climb' + useId().replace(/[^a-zA-Z0-9]/g, '')
  const phone = W < 620, L = phone ? 74 : 104, R = phone ? 6 : 14, H = phone ? 330 : 540, top = 24, word = COUNTS[count]
  const high = Math.max(3, ...all.map(p => p.d.totals[count])) * 1.06
  const X = (r: number) => L + r / to * (W - L - R), Y = (v: number) => H - v / high * (H - top), x = X(n)
  const ids = all.map(p => p.d.person.id).join()
  const people = useMemo(() => new Map(d.drivers.map(s => [s.person.id, s])), [d])

  const others = useMemo(() => d.lines.filter(l => !ids.split(',').includes(l.id)).map(l => {
    const s = people.get(l.id)!, path = `M${X(0)} ${H}${l.at.map((r, i) => `L${X(r).toFixed(1)} ${Y(i + 1).toFixed(1)}`).join('')}L${X(s.starts).toFixed(1)} ${Y(l.at.length).toFixed(1)}`
    return <g key={l.id} fill="none" {...tip({ who: s.person.name, big: `${l.at.length} ${word.noun(l.at.length)}`, say: `in ${races(s.starts)}` })}>
      <path d={path} className="stroke-ink" strokeOpacity=".11"/><path d={path} stroke="transparent" strokeWidth="7" pointerEvents="stroke"/></g>
    // the scales follow from the width, the count and the drivers picked
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [d, ids, W, to, high])

  const order = standing(all, count, n), there = order.filter(p => p.there), over = order.filter(p => !p.there)
  const line = (p: Pick) => { let k = 0; return `M${X(0)} ${H}${p.d.at[count].map(r => { const s = `L${X(r - 1).toFixed(1)} ${Y(k).toFixed(1)}L${X(r).toFixed(1)} ${Y(++k).toFixed(1)}`; return s }).join('')}L${X(p.d.starts).toFixed(1)} ${Y(k).toFixed(1)}` }

  // ---- the names: those at the line under each other beside it, then the careers that ended before, each where nothing stands yet
  const boxes: Box[] = [[x - 7, 0, x + 7, H]], car = phone ? 0 : 72, letters = phone ? 6.3 : 8.2
  const widest = Math.max(0, ...there.map(p => (p.short.length + 3) * letters)), left = x + (car ? car + 28 : 20) + widest > W, dir = left ? -1 : 1
  const gap = phone ? 24 : 44, labels = there.map((p, i) => Y(p.done) + (i ? 0 : phone ? 14 : 30))
  labels.forEach((_, i) => { if (i && labels[i] - labels[i - 1] < gap) labels[i] = labels[i - 1] + gap })
  // at the foot of the chart they are pushed up again
  for (let i = labels.length - 1, floor = H - 12; i >= 0; i--, floor -= gap) labels[i] = Math.min(labels[i], floor)
  labels.forEach(y => boxes.push(left ? [x - 34 - car - widest, y - gap / 2, x, y + gap / 2] : [x, y - gap / 2, x + 34 + car + widest, y + gap / 2]))
  const ended = [...over].sort((a, b) => b.d.starts - a.d.starts).map(p => {
    const ex = X(p.d.starts), ey = Y(p.done), w = Math.max((p.short.length + 4) * letters, phone ? 0 : 98), reach: [number, number] = phone ? [-w, 8] : [-98, w - 12]
    const highest = (dx: number) => Math.min(ey, ...all.map(q => { const r = Math.min(q.d.starts, Math.max(0, Math.round((ex + dx + reach[1] - L) / (W - L - R) * to))); return Y(after(q.d.at[count], r)) }))
    // above its end, to the left of that, or on the other side of the line
    for (const dx of [...Array.from({ length: 13 }, (_, i) => i * -20), x + 14 - ex - reach[0]]) for (let y = highest(dx) - (phone ? 16 : 34); y > 26; y -= 10) {
      const box: Box = [ex + dx + reach[0], y - 26, ex + dx + reach[1], y + (phone ? 6 : 12)]
      if (box[0] > (phone ? 34 : L + 2) && box[2] < W && !boxes.some(b => touch(b, box))) { boxes.push(box); return { p, ex, ey, x: ex + dx, y } }
    }
    return { p, ex, ey, x: ex, y: Math.max(28, highest(0) - 34) }
  })
  const tail = (p: Pick) => Math.min(W - 44, X(p.d.starts))
  const tails = phone ? [] : there.filter(p => X(p.d.starts) - x > 60).filter(p => { const cx = tail(p), y = Y(p.d.totals[count]) - 13, b: Box = [cx - 48, y - 12, cx + 48, y + 4]; if (boxes.some(o => touch(o, b))) return false; boxes.push(b); return true })

  // ---- the line under the hand
  const svg = useRef<SVGSVGElement>(null), drag = useRef<{ from: number; off: number; step: number; moved: boolean; at: number } | null>(null), pill = phone ? 92 : 128
  const clamp = (r: number) => Math.min(to, Math.max(1, Math.round(r)))
  const point = (e: { clientX: number; clientY: number }) => { const b = svg.current!.getBoundingClientRect(), k = W / b.width; return { px: (e.clientX - b.left) * k, py: (e.clientY - b.top) * k } }
  const race = (px: number) => clamp((px - L) / (W - L - R) * to)
  const handle = Math.min(W - pill / 2, Math.max(pill / 2, x))
  const down = (e: PointerEvent) => {
    const { px, py } = point(e), on = py > H && Math.abs(px - handle) < pill / 2
    if (e.button || py > H + 34 || px < L - 8 && !on || e.pointerType === 'touch' && !on && Math.abs(px - x) > 30) return
    svg.current!.setPointerCapture(e.pointerId)
    drag.current = { from: px, off: on ? px - x : 0, step: on && Math.abs(px - handle) > pill / 2 - 30 ? Math.sign(px - handle) : 0, moved: !on, at: n }
    if (!on) { drag.current.at = race(px); move(drag.current.at) }
  }
  const pull = (e: PointerEvent) => {
    const g = drag.current
    if (!g) return
    const { px } = point(e)
    if (!g.moved && Math.abs(px - g.from) < 4) return
    g.moved = true
    const r = race(px - g.off)
    if (r !== g.at) { g.at = r; move(r) }
  }
  const drop = () => { const g = drag.current; drag.current = null; if (g) settle(g.moved ? g.at : clamp(n + g.step)) }
  const keys = (e: KeyboardEvent) => {
    const r = { ArrowLeft: n - 1, ArrowDown: n - 1, ArrowRight: n + 1, ArrowUp: n + 1, PageDown: n - 10, PageUp: n + 10, Home: 1, End: to }[e.key]
    if (r != null) { e.preventDefault(); settle(clamp(r)) }
  }

  // ---- under the chart, on the same line of races: the teams of each career, and who had done most
  const strip = phone ? 16 : 24, teams0 = H + 24 + (phone ? 26 : 32), lead0 = teams0 + all.length * (strip + (phone ? 6 : 7)) + (phone ? 22 : 26), block = phone ? 24 : 34, end = lead0 + 12 + block + 2
  const leaders = d.leaders.filter(l => l.from <= to), names = shorts([...new Set(leaders.map(l => l.id))].map(i => people.get(i)!.person))
  const axis = [1, ...ticks(to, phone ? 4 : 9).filter(r => r > 1 && to - r > to * .04), to].filter(r => Math.abs(X(r) - handle) > pill / 2 + 14)
  const inside = (text: string, w: number, k: number) => w > text.length * k + 10

  return <div ref={el} className="[--halo:#121419] light:[--halo:#f4f5f7]">
    <svg ref={svg} viewBox={`0 0 ${W} ${end}`} width="100%" data-own-motion="" className="block cursor-ew-resize select-none overflow-visible [touch-action:pan-y]"
      onPointerDown={down} onPointerMove={pull} onPointerUp={drop} onPointerCancel={drop} onClick={e => { if ((e.nativeEvent as unknown as globalThis.PointerEvent).pointerType !== 'touch') return; const { px, py } = point(e); if (py < H && px > L && Math.abs(px - x) > 30) settle(race(px)) }}>
      <defs>
        <clipPath id={`${id}-plot`}><rect x={L} y="0" width={W - L - R + 1} height={H}/></clipPath>
        <clipPath id={`${id}-done`}><rect x="0" y="0" width={x} height={H + 2}/></clipPath><clipPath id={`${id}-later`}><rect x={x} y="0" width={Math.max(0, W - x)} height={H + 2}/></clipPath>
        {all.map((p, i) => <linearGradient key={i} id={`${id}-${i}`} x1="0" y1="0" x2="0" y2="1" className="tint" style={p.style}><stop style={{ stopColor: 'var(--series)' }} stopOpacity=".62"/><stop offset="1" style={{ stopColor: 'var(--series)' }} stopOpacity=".03"/></linearGradient>)}
      </defs>
      {ticks(high, phone ? 5 : 6).map(v => <g key={v}><path d={`M${L} ${Y(v)}H${W - R}`} className="stroke-line"/><Text x={L - 12} y={Y(v) + 4} anchor="end" size={phone ? 11 : 12.5}>{v}</Text></g>)}
      <Text x={x < L + 90 ? Math.max(L, x) + 10 : L + 4} y={top - 8} size={phone ? 11 : 12.5}>{word.noun(2)}</Text>
      <g clipPath={`url(#${id}-plot)`}>{others}</g>
      {order.map(p => { const i = all.findIndex(q => q.d === p.d), path = line(p), area = `${path}V${H}Z`
        return <g key={p.d.person.id} className="tint" style={p.style} fill="none">
          <g clipPath={`url(#${id}-later)`} opacity=".3"><path d={area} fill={`url(#${id}-${i})`}/><path d={path} stroke="var(--series)" strokeWidth="2.4"/></g>
          <g clipPath={`url(#${id}-done)`}><path d={area} fill={`url(#${id}-${i})`}/><path d={path} stroke="var(--series)" strokeWidth="3" strokeLinejoin="round"/></g>
          {p.d.starts > n && <circle cx={X(p.d.starts)} cy={Y(p.d.totals[count])} r="4" className="fill-(--halo)" stroke="var(--series)" strokeWidth="2" {...tip({ who: p.d.person.name, big: `${p.d.totals[count]} ${word.noun(p.d.totals[count])}`, say: `in ${races(p.d.starts)}` })}/>}
        </g> })}
      {tails.map(p => <Text key={p.d.person.id} x={tail(p)} y={Y(p.d.totals[count]) - 13} anchor="middle" halo>{p.d.totals[count]} after {p.d.starts}</Text>)}
      <path d={`M${x} ${top - 8}V${H}`} className="stroke-ink" strokeWidth="1.8"/>
      {there.map((p, i) => { const y = labels[i], ly = Y(p.done)
        return <g key={p.d.person.id} className="tint pointer-events-none" style={p.style}>
          <path d={`M${x} ${ly}L${x + 16 * dir} ${y}`} stroke="var(--series)" strokeWidth="1.6"/><circle cx={x} cy={ly} r="5.5" fill="var(--series)" className="stroke-(--halo)" strokeWidth="2.4"/>
          {car > 0 && <Car x={left ? x - 18 - car : x + 18} y={y} w={car} season={p.d.last}/>}
          <text x={x + (car ? car + 28 : 20) * dir} y={y + 5} textAnchor={left ? 'end' : 'start'} className={NAME} style={{ fontSize: phone ? 12.5 : 15.5 }}>{p.short} <tspan className="font-light" fontSize="1.22em">{p.done}</tspan></text>
        </g> })}
      {ended.map(({ p, ex, ey, x: lx, y }) => <g key={p.d.person.id} className="tint pointer-events-none" style={p.style}>
        <path d={lx > ex ? `M${ex} ${ey}L${phone ? lx - 60 : lx - 102} ${phone ? y : y - 6}` : `M${ex} ${ey}L${lx} ${y + 12}`} stroke="var(--series)" strokeWidth="1.4"/><circle cx={ex} cy={ey} r="5.5" fill="var(--series)" className="stroke-(--halo)" strokeWidth="2.4"/>
        {car > 0 && <Car x={lx - 98} y={y - 8} w={car} season={p.d.last}/>}
        <text x={phone ? lx + 6 : lx - 16} y={phone ? y + 4 : y - 10} textAnchor={phone ? 'end' : 'start'} className={NAME} style={{ fontSize: phone ? 12.5 : 15.5 }}>{p.short} <tspan className="font-light" fontSize="1.22em">{p.done}</tspan></text>
        {!phone && <Text x={lx - 16} y={y + 6} halo>in {races(p.d.starts)}</Text>}
      </g>)}
      {axis.map(r => <Text key={r} x={X(r)} y={H + 24} anchor="middle" size={phone ? 11 : 12.5}>{r}</Text>)}
      <g role="slider" tabIndex={0} aria-label="Race of the career" aria-valuemin={1} aria-valuemax={to} aria-valuenow={n} aria-valuetext={said(all, count, n)} onKeyDown={keys} className="group outline-none">
        <rect x={handle - pill / 2} y={H + 6} width={pill} height="28" rx="14" className="fill-ink"/>
        <rect x={handle - pill / 2 - 4} y={H + 2} width={pill + 8} height="36" rx="18" fill="none" strokeWidth="2" className="stroke-transparent group-focus-visible:stroke-(--focus,var(--text))"/>
        <g className="fill-(--halo) font-[720]" style={{ fontSize: phone ? 12 : 13 }}><text x={handle} y={H + 25} textAnchor="middle" className="tabular-nums">race {n}</text>
          <text x={handle - pill / 2 + 14} y={H + 24.5} textAnchor="middle">‹</text><text x={handle + pill / 2 - 14} y={H + 24.5} textAnchor="middle">›</text></g>
      </g>
      {all.map((p, i) => { const y = teams0 + i * (strip + (phone ? 6 : 7))
        return <g key={p.d.person.id} className="cursor-default"><text x={L - 12} y={y + strip / 2 + 4} textAnchor="end" className="fill-ink font-[650]" style={{ fontSize: phone ? 11 : 13 }}>{p.short}</text>
          {runs(p.d.teams).map(r => { const x0 = X(r.from) + 1, w = Math.max(2, X(r.from + r.starts) - x0 - 1), won = after(p.d.at[count], r.from + r.starts) - after(p.d.at[count], r.from)
            return <Block key={r.from} x={x0} y={y} w={w} h={strip} r={5} team={r.team} season={r.season} faint={r.from >= n} text={inside(r.name, w, phone ? 6.4 : 7.4) ? r.name : ''} size={phone ? 10 : 12}
              say={{ who: r.name, side: r.season === r.last ? String(r.season) : `${r.season}–${r.last}`, big: `${won} ${word.noun(won)}`, say: `in ${races(r.starts)}`, foot: `${p.d.person.name}, race ${r.from + 1} to ${r.from + r.starts}` }}/> })}</g> })}
      <text x={phone ? 0 : L} y={lead0} className="fill-muted" style={{ fontSize: phone ? 12 : 13.5 }}><tspan className="fill-ink font-[720]">Most {word.noun(2)} of anyone</tspan>{phone ? ' after so many races' : ' after as many races, among all who started that often'}</text>
      <g className="cursor-default">{leaders.map(l => { const s = people.get(l.id)!, name = names.get(l.id)!, x0 = X(l.from - 1) + 1, w = Math.max(1.6, X(Math.min(l.to, to)) - x0 - 1), code = s.person.name.split(' ').slice(-1)[0].slice(0, 3).toUpperCase()
        const from = after(line3(d, l.id), l.from), done = after(line3(d, l.id), l.to)
        return <Block key={l.from} x={x0} y={lead0 + 12} w={w} h={block} r={w > 12 ? 7 : 2} team={s.person.team?.name ?? ''} season={s.person.season} size={phone ? 12 : 13.5} text={inside(name, w, phone ? 6.8 : 7.8) ? name : w > 34 ? code : ''}
          say={{ who: s.person.name, side: l.from === l.to ? `after race ${l.from}` : `after race ${l.from} to ${l.to}`, big: from && done > from ? `${from} to ${done}` : done ? String(done) : undefined, say: done ? word.noun(done) : `most ${word.noun(2)} of anyone by then`, foot: `${races(s.starts)} in all` }}/> })}</g>
    </svg>
  </div>
}

/** The races of a career that brought something; empty for careers too small to be drawn. */
const line3 = (d: StrikeRate, id: string) => d.lines.find(l => l.id === id)?.at ?? []

/** The seasons with one team put together. */
function runs(teams: Pick['d']['teams']) {
  const out: { name: string; team: string; season: number; last: number; from: number; starts: number }[] = []
  let from = 0
  for (const t of teams) {
    const name = teamDisplayName(t.team.name, t.season), l = out[out.length - 1]
    if (l?.name === name) { l.starts += t.starts; l.last = t.season } else out.push({ name, team: t.team.name, season: t.season, last: t.season, from, starts: t.starts })
    from += t.starts
  }
  return out
}

function Block({ x, y, w, h, r, team, season, faint, text, size, say }: { x: number; y: number; w: number; h: number; r: number; team: string; season: number; faint?: boolean; text: string; size: number; say: Parameters<typeof tip>[0] }) {
  const ink = { '--ink-dark': inkOn(team, season, 'dark'), '--ink-light': inkOn(team, season, 'light') }
  return <g className={TEAM_TONE} style={{ ...colour(team || undefined, season), ...ink } as CSSProperties} {...tip(say)}>
    <rect x={x} y={y} width={w} height={h} rx={r} fill="var(--c)" opacity={faint ? .42 : 1}/>
    {text && <text x={x + w / 2} y={y + h / 2 + size * .35} textAnchor="middle" className={`font-[720] ${faint ? 'fill-ink' : 'fill-(--ink-dark) light:fill-(--ink-light)'}`} style={{ fontSize: size }}>{text}</text>}
  </g>
}

/** A car inside a drawing, its middle at `y`. */
const Car = ({ x, y, w, season }: { x: number; y: number; w: number; season: number }) => <svg x={x} y={y - w * 54 / 126 / 2} width={w} height={w * 54 / 126} viewBox="-122 -27 126 54" className="overflow-visible [filter:drop-shadow(0_0_9px_var(--series))]"><RaceCar season={season}/></svg>
const Text = ({ x, y, anchor, size = 12.5, halo, children }: { x: number; y: number; anchor?: 'middle' | 'end'; size?: number; halo?: boolean; children: ReactNode }) =>
  <text x={x} y={y} textAnchor={anchor} className={`fill-muted tabular-nums ${halo ? HALO : ''}`} style={{ fontSize: size }}>{typeof children === 'number' ? fmt(children) : children}</text>
