import { useId, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'
import type { ChanceRun, RaceChance, TurningPoint } from '../../api/types/turning-point'
import { turningPoint } from '../../methods/race'
import { sheet } from '../../share/sheet'
import { Card } from '../../ui/Card'
import { Method } from '../../ui/Method'
import { tip } from '../../ui/tip'
import { useWidth } from '../../ui/width'
import { CarPicture, RaceCar } from '../RaceCar'
import { ordinal } from '../Tyre'
import { at, Flag, KIND, lapsOf, near, paint, pct, points, runSays, THIN, turnTitle, when } from './figures'

/** A driver has an own band from this chance on; the rest are one grey band. */
const BAND = .08
const BANDS = 7
const NEUTRAL: Record<string, string> = { sc: '#ffd60a', vsc: '#ff9f0a', red: '#ff453a', slow: '#8b8f9c' }

/** One race: every driver's chance of winning after every lap, the lap it turned on, and the laps that moved it most. */
export function RiverCard({ d, names }: { d: TurningPoint; names: Map<string, string> }) {
  const [lap, setLap] = useState(() => {
    if (d.turn.lap) return Math.min(d.turn.lap, d.laps)
    const most = d.runs.reduce<ChanceRun | null>((a, r) => !a || Math.abs(r.after - r.before) > Math.abs(a.after - a.before) ? r : a, null)
    return most?.to ?? Math.round(d.laps / 2)
  })
  // the four likeliest after this lap; who lost most on it takes the fourth place, to be seen
  const now = [...d.drivers].sort((a, b) => at(b, lap) - at(a, lap)), four = now.slice(0, 4)
  const lost = lap ? [...d.drivers].sort((a, b) => (at(a, lap) - at(a, lap - 1)) - (at(b, lap) - at(b, lap - 1)))[0] : undefined
  if (lost && !four.includes(lost) && at(lost, lap - 1) - at(lost, lap) >= .02) four[3] = lost
  const season = d.event.season, seventy = near(d.checks, .7)
  const table = sheet(d.drivers.flatMap(x => x.chances.map((c, k) => ({ x, c, k }))), { Driver: r => r.x.driver.name, Team: r => r.x.team.name, 'After lap': r => r.k, Place: r => r.x.places[r.k], 'Chance of winning (%)': r => r.c * 100 })
  return <Card className="champ-full" eyebrow="Turning point" title={turnTitle(d, names)} table={table}>
    <ul className="mb-6 grid grid-cols-4 gap-3 upto-900:grid-cols-2 upto-700:gap-2">{four.map(x => <Now key={x.driver.id} d={x} lap={lap} season={season} name={names.get(x.driver.id)!}/>)}</ul>
    <River d={d} names={names} lap={lap} setLap={setLap}/>
    {d.runs.length > 0 && <>
      <h3 className="mt-6 mb-3 text-[15.5px] font-[720]">The laps that moved it most <span data-screen="" className="ml-1.5 text-muted text-[13.5px] font-normal">pick one to go there</span></h3>
      <ul className="grid grid-cols-(--cols) gap-3 upto-1100:grid-cols-2 upto-700:grid-cols-1 upto-700:gap-2" style={{ '--cols': `repeat(${Math.max(3, d.runs.length)},minmax(0,1fr))` } as CSSProperties}>
        {d.runs.map(r => <li key={r.from}><Moment r={r} d={d} names={names} on={lap === r.to} pick={() => setLap(r.to)}/></li>)}</ul></>}
    <Method m={turningPoint} c={{ said: seventy && Math.round(seventy.said * 100), won: seventy && Math.round(seventy.won * 100) }} lead="Every driver’s chance of winning after every lap. Pull the white line to any lap." notes={[
      season < 2018 && ['Less to go by', 'Before 2018 only lap times and pit stops are known. What the track was like is not, so a safety car and heavy rain both show as slow laps. Positions, gaps and lap times car by car start in 2018.'],
      season < 2006 && ['The first ten seasons', 'From 1996 to 2005 a season’s chances are learnt from the other nine, those after it included. From 2006 on only earlier seasons are used.'],
      d.turn.cause === 'stewards' && ['Decided after the flag', 'The chances follow the race on the road. The last value is the official result.'],
    ]}/>
  </Card>
}

function Now({ d, lap, season, name }: { d: RaceChance; lap: number; season: number; name: string }) {
  const v = at(d, lap), before = lap ? at(d, lap - 1) : null, move = before == null ? 0 : v - before, gone = d.chances.length <= lap, place = d.places[lap]
  return <li data-driver={d.driver.id} style={paint(d, season)} {...tip({ who: d.driver.name, side: d.team.name, big: pct(v), say: `to win, ${when(lap)}`, rows: [['Place', gone ? 'out' : place ? ordinal(place) : undefined], ['The lap before', before == null ? undefined : pct(before)]] })}
    className="tint relative h-33.5 min-w-0 overflow-hidden rounded-[20px] border border-[color-mix(in_srgb,var(--series)_45%,var(--line))] bg-surface-2 bg-[linear-gradient(135deg,color-mix(in_srgb,var(--series)_34%,transparent),color-mix(in_srgb,var(--series)_5%,transparent)_72%)] px-5 pt-3.75 upto-700:h-27 upto-700:rounded-2xl upto-700:px-3.25 upto-700:pt-3">
    <CarPicture season={season} className="absolute -right-4 top-3 w-29.5 upto-700:-right-7 upto-700:w-22"/>
    <span className="block text-muted text-[12.5px] upto-700:text-[11.5px]">{when(lap)}</span>
    <b className="mt-0.5 block truncate pr-20 text-[16.5px] font-bold upto-700:pr-13 upto-700:text-[14px]">{name}</b>
    <span className="absolute inset-x-5 bottom-3.5 flex items-baseline justify-between upto-700:inset-x-3.25 upto-700:bottom-2.75"><span className={`${THIN} text-[48px] upto-700:text-[33px]`}>{pct(v)}</span>
      {lap > 0 && <b className={`text-[13px] tabular-nums ${Math.abs(move) < .0005 ? 'text-muted' : move > 0 ? 'text-(--better)' : 'text-(--worse)'}`}>{gone && before === 0 ? 'out' : points(move)}</b>}</span>
  </li>
}

function Moment({ r, d, names, on, pick }: { r: ChanceRun; d: TurningPoint; names: Map<string, string>; on: boolean; pick: () => void }) {
  const who = d.drivers.find(x => x.driver.id === r.driver)!, turn = d.turn.lap >= r.from && d.turn.lap <= r.to && d.turn.lap > 0, lo = Math.min(r.before, r.after) * 100, hi = Math.max(r.before, r.after) * 100
  return <button type="button" aria-pressed={on} onClick={pick} data-driver={r.driver} style={paint(who, d.event.season)}
    className={`tint h-full w-full cursor-pointer rounded-2xl border bg-surface-2 px-4.5 pt-3.5 pb-4 text-left transition-[border-color,background] duration-200 hover:bg-surface-hover ${on ? 'border-ink' : 'border-line hover:border-ink-34'}`}>
    <span className="flex items-baseline justify-between gap-2"><b className="text-[15px]">{lapsOf(r)}</b>{turn && <span className="eyebrow [&&]:text-ink">the turn</span>}</span>
    <span className="mt-0.75 block min-h-9.5 text-muted text-[13.5px] leading-[1.4] upto-700:min-h-0">{runSays(r, d.neutral, names)}</span>
    <span className="relative mt-3 mb-2 block h-3 rounded-[6px] bg-ink-7" aria-hidden="true">
      <i className="absolute inset-y-0 left-0 rounded-[6px] bg-(--series) opacity-45" style={{ width: lo + '%' }}/>
      <i className={`absolute inset-y-0 rounded-[4px] ${r.after > r.before ? 'bg-(--series)' : 'bg-[repeating-linear-gradient(115deg,var(--series)_0_3px,transparent_3px_7px)]'}`} style={{ left: lo + '%', width: hi - lo + '%' }}/>
      <i className="absolute -inset-y-1 w-0.75 rounded-[2px] bg-ink" style={{ left: `calc(${r.after * 100}% - 1.5px)` }}/></span>
    <span className="block text-[13.5px]"><b>{names.get(r.driver)}</b> <span className="text-muted">{pct(r.before)} to</span> <b>{pct(r.after)}</b></span>
  </button>
}

/** Every driver's share of the chances after every lap, the winner's at the foot. The line stands on one lap and can be pulled. */
function River({ d, names, lap, setLap }: { d: TurningPoint; names: Map<string, string>; lap: number; setLap: (lap: number) => void }) {
  const [el, W] = useWidth<HTMLDivElement>(260, 1600, 2), id = 'river' + useId().replace(/[^a-zA-Z0-9]/g, '')
  const phone = W < 620, N = d.laps, season = d.event.season, L = phone ? 32 : 54, R = phone ? 12 : 132, top = 16, H = phone ? 300 : 440, pill = phone ? 92 : 128
  const X = (l: number) => L + l / N * (W - L - R), Y = (v: number) => top + (1 - v) * (H - top), x = X(lap)
  const all = Array.from({ length: N + 1 }, (_, l) => l), area = (x: RaceChance) => x.chances.reduce((a, b) => a + b, 0)
  const own = [...d.drivers].filter(x => x.driver.id === d.winner || x.best >= BAND).sort((a, b) => b.best - a.best).slice(0, BANDS)
  if (!own.some(x => x.driver.id === d.winner)) own[own.length - 1] = d.drivers.find(x => x.driver.id === d.winner)!
  // from the foot: the winner, all without a band of their own, then the others by how much of the river is theirs
  const winner = own.find(x => x.driver.id === d.winner)!, rest = own.filter(x => x !== winner).sort((a, b) => area(a) - area(b)), stack: (RaceChance | null)[] = [winner, null, ...rest]
  const share = all.map(l => { const mine = stack.map(x => x ? at(x, l) : 0); mine[1] = Math.max(0, 1 - mine.reduce((a, b) => a + b, 0)); return mine })
  const base = (l: number, i: number) => share[l].slice(0, i).reduce((a, b) => a + b, 0)

  /** Where a name fits best in its band: the lap at which the band is thickest all along the name. */
  const label = (i: number) => {
    const b = stack[i], text = b ? names.get(b.driver.id)! : 'the others', big = b ? phone ? 19 : 30 : phone ? 12 : 14, small = phone ? 12 : 13
    for (let size = big; size >= small; size -= 2) {
      const half = text.length * size * .29, span = Math.ceil(half / (X(1) - X(0)))
      let best: { l: number; y: number; h: number } | null = null
      for (let l = span; l <= N - span; l++) {
        let lo = 0, hi = 1
        for (let k = l - span; k <= l + span; k++) { lo = Math.max(lo, base(k, i)); hi = Math.min(hi, base(k, i) + share[k][i]) }
        const h = (hi - lo) * (H - top)
        if (h > size * 1.35 && (!best || h > best.h)) best = { l, y: Y((lo + hi) / 2), h }
      }
      if (best) return { ...best, size, text, say: b && best.h > size + (phone ? 34 : 46) ? b.grid ? `started ${ordinal(b.grid)}` : 'started from the pits' : '' }
    }
    return null
  }

  // ---- the line under the hand
  const svg = useRef<SVGSVGElement>(null), drag = useRef<{ from: number; off: number; step: number; moved: boolean } | null>(null)
  const clamp = (l: number) => Math.min(N, Math.max(0, Math.round(l))), handle = Math.min(W - pill / 2, Math.max(pill / 2, x))
  const point = (e: { clientX: number; clientY: number }) => { const b = svg.current!.getBoundingClientRect(), k = W / b.width; return { px: (e.clientX - b.left) * k, py: (e.clientY - b.top) * k } }
  const lapAt = (px: number) => clamp((px - L) / (W - L - R) * N)
  const down = (e: PointerEvent) => {
    const { px, py } = point(e), on = py > H && Math.abs(px - handle) < pill / 2
    if (e.button || py > H + 40 || px < L - 8 && !on || e.pointerType === 'touch' && !on && Math.abs(px - x) > 30) return
    svg.current!.setPointerCapture(e.pointerId)
    drag.current = { from: px, off: on ? px - x : 0, step: on && Math.abs(px - handle) > pill / 2 - 30 ? Math.sign(px - handle) : 0, moved: !on }
    if (!on) setLap(lapAt(px))
  }
  const pull = (e: PointerEvent) => {
    const g = drag.current
    if (!g) return
    const { px } = point(e)
    if (!g.moved && Math.abs(px - g.from) < 4) return
    g.moved = true
    setLap(lapAt(px - g.off))
  }
  const drop = () => { const g = drag.current; drag.current = null; if (g && !g.moved && g.step) setLap(clamp(lap + g.step)) }
  const keys = (e: KeyboardEvent) => {
    const l = { ArrowLeft: lap - 1, ArrowDown: lap - 1, ArrowRight: lap + 1, ArrowUp: lap + 1, PageDown: lap - 10, PageUp: lap + 10, Home: 0, End: N }[e.key]
    if (l != null) { e.preventDefault(); setLap(clamp(l)) }
  }

  const step = N > 60 && phone ? 20 : 10, axis = [1, ...Array.from({ length: Math.floor(N / step) }, (_, i) => (i + 1) * step).filter(l => N - l > N * .04), N].filter(l => Math.abs(X(l) - handle) > pill / 2 + 12)
  const strips = d.neutral.filter(n => n.from_lap != null).map(n => ({ kind: n.kind, a: X(n.from_lap! - 1), b: Math.max(X(n.from_lap! - 1) + 6, X(n.to_lap ?? n.from_lap!)), from: n.from_lap!, to: n.to_lap ?? n.from_lap! })), low = H + 38
  // each kind is named once, beside the first strip with room for it
  const named = Object.keys(KIND).flatMap(kind => { const i = strips.findIndex((s, k) => { const end = s.b + 8 + KIND[kind].length * (phone ? 5.4 : 6.4); return s.kind === kind && end < W && strips.every((o, j) => j === k || o.b < s.a || o.a > end) }); return i < 0 ? [] : [{ kind, x: strips[i].b + 8 }] })
  const labels = stack.map((_, i) => label(i))
  const end = strips.length ? low + 14 : H + 38, reading = stack.map((b, i) => ({ b, v: share[lap][i], y: Y(base(lap, i) + share[lap][i]) })).filter(r => r.b && r.v > .03).sort((a, b) => b.v - a.v)[0]
  return <div ref={el}>
    <svg ref={svg} viewBox={`0 0 ${W} ${end}`} width="100%" data-own-motion="" className="block cursor-ew-resize select-none overflow-visible [touch-action:pan-y]" onPointerDown={down} onPointerMove={pull} onPointerUp={drop} onPointerCancel={drop}
      onClick={e => { if ((e.nativeEvent as unknown as globalThis.PointerEvent).pointerType !== 'touch') return; const { px, py } = point(e); if (py < H && px > L && Math.abs(px - x) > 30) setLap(lapAt(px)) }}>
      <defs><clipPath id={`${id}-in`}><rect x={L} y={top} width={W - L - R} height={H - top} rx="14"/></clipPath>
        {stack.map((b, i) => <linearGradient key={i} id={`${id}-${i}`} className="tint" style={b ? paint(b, season) : undefined}><stop style={{ stopColor: b ? 'var(--series)' : 'var(--muted)' }} stopOpacity={b ? .78 : .34}/><stop offset="1" style={{ stopColor: b ? 'var(--series)' : 'var(--muted)' }} stopOpacity={b ? 1 : .42}/></linearGradient>)}</defs>
      {[0, .25, .5, .75, 1].map(v => <text key={v} x={L - 9} y={Y(v) + 4} textAnchor="end" className="fill-muted" fontSize={phone ? 10.5 : 12.5}>{v * 100}{v === 1 && !phone ? ' %' : ''}</text>)}
      <g clipPath={`url(#${id}-in)`}>
        {stack.map((b, i) => <path key={i} d={`M${all.map(l => `${X(l).toFixed(1)} ${Y(base(l, i) + share[l][i]).toFixed(1)}`).join('L')}L${[...all].reverse().map(l => `${X(l).toFixed(1)} ${Y(base(l, i)).toFixed(1)}`).join('L')}Z`} fill={`url(#${id}-${i})`} className="stroke-canvas" strokeWidth="1.6" strokeLinejoin="round"
          data-driver={b?.driver.id} {...tip({ who: b ? b.driver.name : 'All the others', side: b?.team.name, big: pct(share[lap][i]), say: `to win, ${when(lap)}`, tone: b ? undefined : 'var(--muted)', rows: b ? [['Best chance', `${pct(b.best)}, ${when(b.best_lap)}`], ['Finished', b.finish ? ordinal(b.finish) : 'not classified']] : undefined })}/>)}
        {[.25, .5, .75].map(v => <path key={v} d={`M${L} ${Y(v)}H${W - R}`} stroke="#fff" strokeOpacity=".13" strokeDasharray="3 6" className="pointer-events-none"/>)}
        <rect x={x} y={top} width={Math.max(0, W - R - x)} height={H - top} fill="#fff" opacity=".07" className="pointer-events-none"/>
      </g>
      <Flag x={W - R + 1} y={top} h={H - top} n={phone ? 1 : 3}/>
      {!phone && <svg x={W - R + 26} y={Y(.5) - 23} width="106" height="45.4" viewBox="-122 -27 126 54" className="tint overflow-visible [filter:drop-shadow(0_0_9px_var(--series))]" style={paint(winner, season)} {...tip({ who: winner.driver.name, side: winner.team.name, big: 'Winner' })}><RaceCar season={season}/></svg>}
      <path d={`M${x} ${top - 12}V${H + 8}`} className="stroke-ink pointer-events-none" strokeWidth="2"/>
      {labels.map((s, i) => s && <g key={i} className="tint pointer-events-none" style={stack[i] ? paint(stack[i], season) : undefined} textAnchor="middle">
        <text x={X(s.l)} y={s.y + s.size * (s.say ? .1 : .34)} fontSize={s.size} className={`font-[720] tracking-[-.02em] ${stack[i] ? 'fill-(--ink-dark) light:fill-(--ink-light)' : 'fill-ink'}`}>{s.text}</text>
        {s.say && <text x={X(s.l)} y={s.y + s.size * .1 + (phone ? 15 : 21)} fontSize={phone ? 11 : 13} className="fill-(--ink-dark) light:fill-(--ink-light) opacity-85">{s.say}</text>}</g>)}
      {reading?.b && <circle cx={x} cy={reading.y} r="6" className="tint fill-(--series) stroke-ink pointer-events-none" strokeWidth="2" style={paint(reading.b, season)}/>}
      {axis.map(l => <text key={l} x={X(l)} y={H + 24} textAnchor="middle" className="fill-muted" fontSize={phone ? 11 : 12.5}>{l === 1 ? 'lap 1' : l}</text>)}
      {strips.map((s, i) => <rect key={i} x={s.a} y={low} width={s.b - s.a} height="9" rx="4.5" fill={NEUTRAL[s.kind] ?? NEUTRAL.slow} {...tip({ who: KIND[s.kind][0].toUpperCase() + KIND[s.kind].slice(1), big: lapsOf(s), tone: NEUTRAL[s.kind] })}/>)}
      {named.map(n => <text key={n.kind} x={n.x} y={low + 8.5} className="fill-muted" fontSize={phone ? 10.5 : 12}>{KIND[n.kind]}</text>)}
      <g role="slider" tabIndex={0} aria-label="Lap" aria-valuemin={0} aria-valuemax={N} aria-valuenow={lap} aria-valuetext={when(lap)} onKeyDown={keys} className="group cursor-ew-resize outline-none">
        <rect x={handle - pill / 2} y={H + 8} width={pill} height="28" rx="14" className="fill-ink group-focus-visible:stroke-(--series) group-focus-visible:stroke-2"/>
        <g className="fill-canvas" fontSize="13" fontWeight="720" textAnchor="middle"><text x={handle} y={H + 27}>{lap ? `lap ${lap}` : 'the start'}</text><text x={handle - pill / 2 + 14} y={H + 26.5}>‹</text><text x={handle + pill / 2 - 14} y={H + 26.5}>›</text></g></g>
    </svg>
  </div>
}
