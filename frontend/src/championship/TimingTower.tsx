import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'
import { Empty } from '../ui/States'
import { tip } from '../ui/tip'
import { tangents, type Point } from './curve'
import { raceCode, type Round } from './season'
import { colour, fmt, teammateSteps, type Entry } from './standings'

export type Metric = 'Points' | 'Gap to leader' | 'Position'

const STEPS = 12 // points drawn between two races
const ROWS = 26 // the most rows the tower holds
const ink = (size: number, weight = 400, fill = 'var(--muted)', more?: CSSProperties): CSSProperties => ({ fontSize: size, fontWeight: weight, fill, ...more })
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches
/** The size at which a name fits its place. */
const fitted = (name: string, size: number, width: number) => Math.max(7.5, Math.min(size, width / (name.length * .56)))
const points = (n: number) => fmt(n) + (n === 1 ? ' point' : ' points')
const gp = (name: string) => name.replace(/Grand Prix$/, 'GP')

/** Where everything stands: the mock-up's own sizes on a wide card, the card's real width on a narrow one. */
function layout(width: number, metric: Metric) {
  const wide = width >= 700, W = wide ? 940 : Math.max(width, 290), small = W < 520
  const tower = small ? 122 : wide ? 172 : 156, TX = W - tower - (small ? 8 : 14), L = small ? 30 : 40
  const T = 26 + (metric === 'Points' ? 0 : 56), B = 416
  return { W, H: 470, L, R: TX - (small ? 34 : wide ? 92 : 64), T, B, TX, TW: tower, small }
}

/** A series between the races too: smooth, and never beyond what was published. Null where nothing was. */
function smooth(values: (number | null)[]) {
  const slopes: number[] = values.map(() => 0)
  for (let a = 0; a < values.length; a++) {
    if (values[a] === null) continue
    let b = a
    while (b + 1 < values.length && values[b + 1] !== null) b++
    if (b > a) tangents(values.slice(a, b + 1).map((v, i): Point => [i, v!])).forEach((m, i) => { slopes[a + i] = m })
    a = b
  }
  return (t: number) => {
    const i = Math.min(Math.max(values.length - 2, 0), Math.floor(t)), u = t - i, a = values[i], b = values[i + 1] ?? null
    if (u < 1e-6) return a
    if (u > 1 - 1e-6) return b
    if (a === null || b === null) return null
    const u2 = u * u, u3 = u2 * u
    return (2 * u3 - 3 * u2 + 1) * a + (u3 - 2 * u2 + u) * slopes[i] + (3 * u2 - 2 * u3) * b + (u3 - u2) * slopes[i + 1]
  }
}

type Frame = { t: number; moving: boolean; rows: Map<string, { y: number; o: number }> }
/** Runs the lines and the rows to where they belong: the whole season when the graph opens, a short glide after that. */
function useGlide(t: number, rows: Map<string, number>): Frame {
  const placed = () => new Map([...rows].map(([id, y]) => [id, { y, o: 1 }]))
  const [frame, setFrame] = useState<Frame>(() => ({ t: still() ? t : 0, moving: !still(), rows: placed() }))
  const now = useRef(frame), opened = useRef(still())
  const goal = t + '|' + [...rows].join()
  useEffect(() => {
    const from = now.current, start = performance.now(), ms = opened.current ? (still() ? 0 : 190) : 1100
    let id = 0
    const step = (at: number) => {
      const p = ms ? Math.min(1, Math.max(0, at - start) / ms) : 1, e = opened.current ? 1 - (1 - p) ** 3 : p * p * (3 - 2 * p)
      now.current = { t: from.t + (t - from.t) * e, moving: p < 1, rows: new Map([...rows].map(([key, y]) => {
        const was = from.rows.get(key)
        return [key, was ? { y: was.y + (y - was.y) * e, o: was.o + (1 - was.o) * e } : { y, o: e }]
      })) }
      setFrame(now.current)
      if (p < 1) id = requestAnimationFrame(step)
      else opened.current = true
    }
    id = requestAnimationFrame(step)
    return () => cancelAnimationFrame(id)
  }, [goal]) // eslint-disable-line react-hooks/exhaustive-deps
  return frame
}

const polygon = (p: Point[]) => p.map(([x, y]) => x.toFixed(1) + ',' + y.toFixed(1)).join(' ')

/** The championship as a line graph whose lines open into the standings: a line is as thick as the weekend brought points,
 *  the space between first and second is the lead, and pointing at a race turns the standings back to that day. */
export function TimingTower({ entries, rounds, metric, limit, year }: { entries: Entry[]; rounds: Round[]; metric: Metric; limit: 'Top 6' | 'All'; year: number }) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const read = () => setWidth(Math.round(box.current!.clientWidth))
    read()
    const watch = new ResizeObserver(read)
    watch.observe(box.current!)
    return () => watch.disconnect()
  }, [])
  return <div ref={box} className="w-full min-w-0 self-center">{width > 0 && <Plot {...{ entries, rounds, metric, limit, year, width }}/>}</div>
}

function Plot({ entries, rounds, metric, limit, year, width }: Parameters<typeof TimingTower>[0] & { width: number }) {
  const [cursor, setCursor] = useState<number | null>(null)
  const uid = useId().replace(/[^\w-]/g, '')
  const { W, H, L, R, T, B, TX, TW, small } = layout(width, metric)
  const last = rounds.length - 1, at = Math.min(cursor ?? last, last), back = cursor !== null
  const X = (i: number) => L + i / Math.max(last, 1) * (R - L)

  // everything that does not change while pointing
  const g = useMemo(() => {
    const steps = teammateSteps(entries)
    const lead = rounds.map((_, i) => Math.max(0, ...entries.map(e => e.series[i]?.points ?? 0)))
    const all = entries.map((entry, n) => {
      // before a driver's first race of the season: no place yet, and no points
      const values = entry.series.map((s, i) => metric === 'Position' ? s?.position ?? null : metric === 'Points' ? s?.points ?? 0 : s?.gap ?? -lead[i])
      const gains = entry.series.map((s, i) => s ? s.points - (entry.series[i - 1]?.points ?? 0) : 0)
      return { entry, n, id: entry.id, values, gains, value: smooth(values), style: colour(entry.team, year, steps.get(entry.id) ?? 0) }
    })
    /** the standings of a day: the official places, those without one last */
    const order = (i: number) => all.filter(d => d.entry.series[i]).sort((a, b) => {
      const p = a.entry.series[i]!, q = b.entry.series[i]!
      return (p.position ?? 999) - (q.position ?? 999) || q.points - p.points
    })
    const days = rounds.map((_, i) => order(i))
    const most = limit === 'Top 6' ? 6 : days[last].length > ROWS ? ROWS - 1 : ROWS
    const shown = days.map(d => d.slice(0, most))
    const scope = [...shown[last].flatMap(d => d.values), ...shown.flatMap((day, i) => day.map(d => d.values[i]))].filter(v => v !== null)
    const top = Math.max(1, ...scope), low = Math.min(0, ...scope)
    // the scale: round steps, with the leader just under the top
    const rough = (metric === 'Points' ? top : metric === 'Position' ? top - 1 : -low) / 4.5, unit = 10 ** Math.floor(Math.log10(Math.max(rough, 1)))
    const step = ([1, 2, 5, 10].find(n => n * unit >= rough) ?? 10) * unit
    const hi = metric === 'Points' ? Math.ceil(top / (step / 2)) * (step / 2) : metric === 'Position' ? Math.max(2, top) : 0
    const lo = metric === 'Points' ? 0 : metric === 'Position' ? 1 : Math.min(-1, Math.floor(low / (step / 2)) * (step / 2))
    const Y = (v: number) => metric === 'Position' ? T + (v - lo) / (hi - lo) * (B - T) : B - (v - lo) / (hi - lo) * (B - T)
    const ticks = metric === 'Points' ? Array.from({ length: Math.floor(hi / step) + 1 }, (_, i) => i * step)
      : metric === 'Position' ? [1, ...Array.from({ length: Math.floor(hi / step) }, (_, i) => (i + 1) * step).filter(v => v > 1)]
        : Array.from({ length: Math.floor(-lo / step) + 1 }, (_, i) => i ? -i * step : 0)
    // a line is as thick as the weekend brought points
    const best = Math.max(1, ...all.flatMap(d => d.gains)), thin = limit === 'All' ? .6 : small ? .75 : 1
    const thick = (d: typeof all[number], t: number) => {
      const i = Math.min(Math.max(last - 1, 0), Math.floor(t)), u = t - i, a = d.gains[i], b = d.gains[i + 1] ?? a
      return thin * (1.5 + (a + (b - a) * u * u * (3 - 2 * u)) / best * 6.6)
    }
    const grid = Array.from({ length: last * STEPS + 1 }, (_, i) => i / STEPS)
    const lines = new Map(all.map(d => {
      const bands: string[] = [], threads: string[] = []
      let up: Point[] = [], down: Point[] = [], mid: Point[] = []
      const close = () => {
        if (mid.length > 1) { bands.push(polygon([...up, ...down.reverse()])); threads.push(polygon(mid)) }
        up = []; down = []; mid = []
      }
      grid.forEach(t => {
        const v = d.value(t)
        if (v === null) return close()
        const y = Y(v), before = d.value(Math.max(0, t - .02)) ?? v, after = d.value(Math.min(last, t + .02)) ?? v
        const dy = Y(after) - Y(before), dx = X(.04) - X(0), m = Math.hypot(dx, dy), h = thick(d, t) / 2
        up.push([X(t) - dy / m * h, y + dx / m * h]); down.push([X(t) + dy / m * h, y - dx / m * h]); mid.push([X(t), y])
      })
      close()
      return [d.id, { bands, threads }]
    }))
    // the lead: the space between first and second, in the colour of whoever is ahead
    const leads: { style: CSSProperties; shape: string }[] = []
    const ahead = (t: number) => {
      const two = all.flatMap(d => { const v = d.value(t); return v === null ? [] : [{ d, v }] }).sort((a, b) => b.v - a.v)
      return two.length > 1 ? { t, d: two[0].d, first: two[0].v, second: two[1].v } : null
    }
    if (metric !== 'Position') {
      const run = grid.map(ahead).filter(a => a !== null)
      for (let a = 0; a < run.length - 1;) {
        let b = a
        while (b < run.length - 1 && run[b + 1].d === run[a].d) b++
        const part = run.slice(a, b + 2)
        leads.push({ style: run[a].d.style, shape: polygon([...part.map((p): Point => [X(p.t), Y(p.first)]), ...part.reverse().map((p): Point => [X(p.t), Y(p.second)])]) })
        a = b + 1
      }
    }
    // each change of leader; level on points, the leader of the race before stays the leader
    const changes: { i: number; d: typeof all[number] }[] = []
    let leader: typeof all[number] | undefined
    days.forEach((day, i) => {
      const firsts = day.filter(d => d.entry.series[i]!.position === 1), next = firsts.find(d => d === leader) ?? firsts[0]
      if (leader && next && next !== leader) changes.push({ i, d: next })
      leader = next ?? leader
    })
    const winners = rounds.map(({ event }) => {
      const [w] = event.winners, d = w && all.find(a => a.id === w.driver.id)
      return w ? { style: d?.style ?? colour(w.constructor.name, year), name: event.winners.map(x => x.driver.name).join(' and ') } : null
    })
    return { days, shown, lines, leads, changes, winners, ticks, Y, thick, ahead }
  }, [entries, rounds, metric, limit, year, width]) // eslint-disable-line react-hooks/exhaustive-deps

  const list = g.shown[at], rest = g.days[at].length - list.length
  // the rows share the height of the graph; a short list keeps rows of a sensible height
  const thinRows = limit === 'All' && list.length > 8, between = thinRows ? 3 : 9, count = list.length + (limit === 'All' && rest > 0 ? 1 : 0)
  const rowH = Math.min(86, (417 - between * (count - 1)) / count), rowY = (i: number) => 14 + i * (rowH + between)
  const frame = useGlide(at, new Map(list.map((d, i) => [d.id, rowY(i)])))
  const x0 = X(frame.t), { Y } = g

  function point(e: PointerEvent<SVGSVGElement>) {
    const matrix = e.currentTarget.getScreenCTM()
    if (!matrix) return
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse())
    if (p.x < L - 8 || p.x > R + 8 || p.y < 2 || p.y > B + 40) return setCursor(null)
    setCursor(Math.max(0, Math.min(last, Math.round((p.x - L) / (R - L) * last))))
  }
  // a finger leaves the day standing until it touches something else
  const away = (e: PointerEvent) => { if (e.pointerType !== 'touch') setCursor(null) }
  function key(e: KeyboardEvent<SVGSVGElement>) {
    if (e.key === 'Escape') setCursor(null)
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault()
      setCursor(Math.max(0, Math.min(last, at + (e.key === 'ArrowLeft' ? -1 : 1))))
    }
  }
  if (!list.length) return <Empty>No progression published for these rounds.</Empty>

  const cell = (R - L) / Math.max(last, 1), every = Math.max(1, Math.ceil(22 / cell)), bar = Math.min(34, Math.max(2, cell - (cell > 14 ? 5 : 1.5)))
  const first = list[0].entry.series[at]!
  // the size of the lead goes inside it when there is room; otherwise the second row says it
  const inside = frame.t - Math.min(1.5, last * .12), gap = g.ahead(inside), room = metric !== 'Position' && gap && frame.t > 1 ? Y(gap.second) - Y(gap.first) : 0
  const lead = list[1] ? first.points - list[1].entry.series[at]!.points : 0
  const day = `After the ${gp(rounds[at].event.name)}`, tagW = day.length * 6.1 + 22, tagX = Math.max(tagW / 2 + 2, Math.min(W - tagW / 2 - 2, x0))

  // "takes the lead": the newest first, and only those with room for their words
  const placed: [number, number, number, number][] = []
  const marks = [...g.changes].reverse().filter(c => c.i <= frame.t + 1e-6).map(({ i, d }) => {
    const v = d.values[i]
    if (v === null) return null
    const y = Y(v), w = Math.max(d.entry.short.length * 7.4, 78), tall = metric === 'Points' ? 44 : 20
    // at the top of the graph the words stand to the left of the line, where it is still lower
    const beside = small || y - tall - 34 < 0, close = back && Math.abs(X(i) - x0) < w / 2 + 4, x = beside ? X(i) - 8 - w / 2 : close ? x0 - w / 2 - 6 : Math.min(R + 38 - w / 2, Math.max(w / 2, X(i))), base = beside ? Math.max(12, y - 20) : y - tall - 20
    const area: [number, number, number, number] = [x - w / 2, base - 13, x + w / 2, base + 18]
    const words = area[0] >= 0 && !placed.some(p => area[0] < p[2] && area[2] > p[0] && area[1] < p[3] && area[3] > p[1])
    if (words) placed.push(area)
    return { i, d, y, x, base, words, beside, tall }
  }).filter(m => m !== null)

  return <svg data-own-motion="" data-moving={frame.moving ? '' : undefined} className="overflow-visible w-full block [touch-action:pan-y] outline-offset-4" viewBox={`0 0 ${W} ${H}`} tabIndex={0} role="group"
    aria-label={metric + ' by round, with the standings of the race pointed at. Use left and right arrow keys to move through the races.'}
    onPointerMove={point} onPointerDown={point} onPointerLeave={away} onPointerCancel={away} onBlur={() => setCursor(null)} onKeyDown={key}>
    <defs><clipPath id={uid + 'past'}><rect x={0} y={-40} width={Math.max(0, x0)} height={B + 46}/></clipPath></defs>
    {g.ticks.map(v => <g key={v}><line x1={L} x2={R} y1={Y(v)} y2={Y(v)} className="stroke-line"/>
      <text x={L - 8} y={Y(v) + 4} textAnchor="end" style={ink(small ? 10 : 11.5)}>{fmt(v).replace('-', '−')}</text></g>)}
    {rounds.map(({ event }, i) => { const won = g.winners[i], now = back && i === at, off = i > at
      return <g key={event.event_key} className="tint" style={won?.style}
        {...tip({ who: event.name, side: 'R' + event.round, text: won ? `Won by ${won.name}.` : undefined })}>
        <rect x={X(i) - cell / 2} y={B + 8} width={cell} height={32} fill="transparent"/>
        <rect x={X(i) - bar / 2} y={B + 13} width={bar} height="5" rx="2.5" fill={won ? 'var(--series)' : 'var(--line)'} opacity={off ? .25 : 1}/>
        {(back && every > 1 ? now : i % every === 0) && <text x={X(i)} y={B + 33} textAnchor="middle" style={ink(small ? 10 : Math.min(11.5, cell * every * .35), now ? 750 : 400, now ? 'var(--text)' : undefined, { opacity: off ? .5 : 1 })}>{raceCode(event)}</text>}
      </g> })}

    {/* the rest of the season, faint, while a race is pointed at */}
    {back && at < last && list.map(d => <g key={d.id} className="tint" style={d.style}>{g.lines.get(d.id)!.threads.map((p, n) =>
      <polyline key={n} points={p} fill="none" stroke="var(--series)" strokeWidth="1.5" strokeOpacity=".2"/>)}</g>)}
    <g clipPath={`url(#${uid}past)`}>{g.leads.map((l, i) => <g key={i} className="tint" style={l.style}><polygon points={l.shape} fill="var(--series)" fillOpacity=".34"/></g>)}</g>

    {/* each line opens into its row */}
    {[...list].reverse().map(d => {
      const v = d.value(frame.t), row = frame.rows.get(d.id)
      if (v === null || !row) return null
      const y = Y(v), h = g.thick(d, frame.t) / 2 + .3, mid = (x0 + TX) / 2
      return <g key={d.id} className="tint" style={d.style} opacity={row.o * (back || thinRows ? .75 : 1)}>
        <defs><linearGradient id={`${uid}r${d.n}`} gradientUnits="userSpaceOnUse" x1={x0} x2={TX} y1="0" y2="0">
          <stop stopColor="var(--series)"/><stop offset=".45" stopColor="var(--series)" stopOpacity=".5"/><stop offset="1" stopColor="var(--series)" stopOpacity=".3"/></linearGradient></defs>
        <path d={`M${x0},${y - h} C${mid},${y - h} ${mid},${row.y} ${TX},${row.y} L${TX},${row.y + rowH} C${mid},${row.y + rowH} ${mid},${y + h} ${x0},${y + h} Z`} fill={`url(#${uid}r${d.n})`}/>
      </g>
    })}
    <g clipPath={`url(#${uid}past)`}>{[...list].reverse().map((d, i) => { const top = i === list.length - 1, { bands } = g.lines.get(d.id)!
      return <g key={d.id} className="tint" style={d.style}>
        <defs><linearGradient id={`${uid}c${d.n}`} gradientUnits="userSpaceOnUse" x1={L} x2={Math.max(x0, L + 1)} y1="0" y2="0">
          <stop stopColor="var(--series)" stopOpacity=".55"/><stop offset=".5" stopColor="var(--series)"/></linearGradient></defs>
        {bands.map((p, n) => <polygon key={n} points={p} fill={`url(#${uid}c${d.n})`}
          style={top || !thinRows ? { filter: top ? 'drop-shadow(0 0 7px var(--series))' : 'drop-shadow(0 0 3px color-mix(in srgb, var(--series) 40%, transparent))' } : undefined}/>)}
      </g> })}</g>

    <g className="pointer-events-none">
      {marks.map(m => <g key={m.i} className="tint" style={m.d.style}>
        {!(m.beside && m.words) && <line x1={X(m.i)} x2={X(m.i)} y1={m.y - 7} y2={m.y - (m.words ? m.tall : 16)} stroke="var(--series)" strokeWidth="1.4"/>}
        {m.words && <><text x={m.x} y={m.base} textAnchor="middle" style={ink(12.5, 750, 'var(--text)')}>{m.d.entry.short}</text>
          <text x={m.x} y={m.base + 14} textAnchor="middle" style={ink(11)}>takes the lead</text></>}
      </g>)}
      {gap && room > 44 && lead > 0 && <>
        <text x={X(inside)} y={(Y(gap.first) + Y(gap.second)) / 2 + 4} textAnchor="middle" style={ink(small ? 19 : 26, 300, 'var(--text)', { letterSpacing: '-.04em' })}>{fmt(lead)}</text>
        <text x={X(inside)} y={(Y(gap.first) + Y(gap.second)) / 2 + 18} textAnchor="middle" style={ink(small ? 9.5 : 11)}>{points(lead).replace(/^\S+ /, '')} clear</text></>}
      {back && <><line x1={x0} x2={x0} y1={14} y2={B + 10} stroke="var(--text)" strokeOpacity=".7" strokeWidth="1.2"/>
        <rect x={tagX - tagW / 2} y={2} width={tagW} height="24" rx="12" fill="var(--text)"/>
        <text x={tagX} y={18.5} textAnchor="middle" style={ink(11.5, 700, 'var(--canvas)')}>{day}</text></>}
    </g>

    {list.map((d, i) => {
      const s = d.entry.series[at]!, row = frame.rows.get(d.id), gained = d.gains[at], behind = first.points - s.points
      const unpaid = (s.gross ?? s.points) - (at ? d.entry.series[at - 1]?.gross ?? d.entry.series[at - 1]?.points ?? 0 : 0) > 0
      const brought = gained > 0 ? '+' + fmt(gained) : s.gross === undefined ? '' : unpaid ? 'none counted' : 'no points'
      const round = thinRows ? Math.min(6, rowH / 2) : 14, mid = rowH / 2, total = fmt(s.points), says = i === 0 ? 'leads' : behind > 0 ? fmt(behind) + ' behind' : 'level'
      const size = Math.min(11.5, rowH - 1.5), totalW = total.length * (thinRows ? 6.6 : 11), place = s.position ?? '–'
      const name = (x: number, y: number, big: number, weight: number, w: number) =>
        <text x={x} y={y} style={ink(fitted(d.entry.short, big, w), weight, 'var(--text)')}>{d.entry.short}</text>
      return <g key={d.id} className="tint" style={d.style} opacity={row?.o ?? 0} transform={`translate(${TX},${(row?.y ?? rowY(i)).toFixed(1)})`}>
        <defs><linearGradient id={`${uid}w${d.n}`}><stop stopColor="var(--series)" stopOpacity=".3"/><stop offset="1" stopColor="var(--series)" stopOpacity=".07"/></linearGradient></defs>
        <path d={`M0,0 h${TW - round} a${round},${round} 0 0 1 ${round},${round} v${rowH - 2 * round} a${round},${round} 0 0 1 -${round},${round} h${round - TW} z`} fill={`url(#${uid}w${d.n})`}/>
        <rect width="3" height={rowH} fill="var(--series)"/>
        {thinRows ? <>
          <text x={22} y={mid + size * .36} textAnchor="end" style={ink(size - 1)}>{place}</text>
          {name(small ? 27 : 31, mid + size * .36, size, 650, TW - (small ? 27 : 31) - totalW - 14)}
          <text x={TW - (small ? 6 : 9)} y={mid + size * .36} textAnchor="end" style={ink(size, 700, 'var(--text)')}>{total}</text>
        </> : small ? <>
          <text x={10} y={mid + 6} style={ink(15, 300)}>{place}</text>
          {name(28, mid - 4, 13, 700, TW - 34)}
          <text x={28} y={mid + 14} style={ink(14, 650, 'var(--text)')}>{total}</text>
          <text x={TW - 7} y={mid + 13} textAnchor="end" style={ink(fitted(says, 10, TW - 42 - total.length * 8.5))}>{says}</text>
        </> : <>
          <text x={15} y={mid + 7} style={ink(19, 300)}>{place}</text>
          {name(String(place).length > 1 ? 43 : 36, mid - 5, 14.5, 700, TW - 36 - totalW - 20)}
          <text x={String(place).length > 1 ? 43 : 36} y={mid + 13} style={ink(11.5)}>{says}</text>
          <text x={TW - 12} y={mid - 3} textAnchor="end" style={ink(20, 650, 'var(--text)', { letterSpacing: '-.02em' })}>{total}</text>
          <text x={TW - 12} y={mid + 14} textAnchor="end" style={ink(11.5, 600)}>{brought}</text>
        </>}
      </g>
    })}
    {limit === 'All' && rest > 0 && <text x={TX + 12} y={rowY(list.length) + rowH / 2 + 4} style={ink(10.5)}>and {rest} more, in the table below</text>}
    {back && <desc aria-live="polite">{day}: {list.slice(0, 3).map((d, i) => `${i + 1} ${d.entry.name} ${points(d.entry.series[at]!.points)}`).join(', ')}</desc>}
  </svg>
}
