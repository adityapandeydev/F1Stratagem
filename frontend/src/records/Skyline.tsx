import type { Records } from '../api/types/records'
import type { Record as Detail } from '../api/types/record'
import { TEAM_TONE } from '../analysis/picked'
import { fmt } from '../championship/standings'
import { tip } from '../ui/tip'
import { useWidth } from '../ui/width'
import { about, date, forYears, gp, inWords, named, plain, said, short, tint, verb, yearsBetween, type Entry, type Kind, type Reign } from './figures'

type Line = NonNullable<Detail['careers']>['named'][number]
type Label = { x: number; y: number; anchor: 'start' | 'middle' | 'end'; name: string; sub?: string }

/** Round steps for an axis: three to six of them. */
function ticks(lo: number, hi: number): number[] {
  const raw = (hi - lo) / 5, ten = 10 ** Math.floor(Math.log10(raw)), step = Math.max([1, 2, 2.5, 5, 10].map(k => k * ten).find(s => s >= raw)!, 1), out = []
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) out.push(v)
  return out
}

/** The record through the years: the careers of everyone who held it, filled in their team's colour; dotted where it stood though its
 *  holder had stopped, a white dot where it changed hands. A record that is no career total is drawn as its own steps. */
export function Skyline({ kind, r, careers, asOf, chosen, choose, byStarts }:
  { kind: Kind; r: Entry; careers: Detail['careers']; asOf: Records['as_of']; chosen: number; choose: (reign: number) => void; byStarts: boolean }) {
  const [el, W] = useWidth<HTMLDivElement>(260, 1300, 2), phone = W < 640
  const H = phone ? 300 : 470, L = phone ? 32 : 44, B = 28, now = decimal(asOf.date), years = r.unit === 'age' || r.unit === 'span' ? 365.25 : 1
  const reigns = r.reigns, first = reigns[0].at
  const lines = careers?.named ?? [], others = careers?.others ?? []
  const values = reigns.flatMap(x => x.steps.map(s => s[1] / years))
  const hi = Math.max(...values, ...lines.map(l => l.points[l.points.length - 1][2])), low = careers ? 0 : r.unit === 'age' ? Math.min(...values) - (hi - Math.min(...values)) * .25 - .5 : 0
  const top = low + (hi - low) * 1.16
  const from = byStarts ? 0 : Math.min(1950, first), to = byStarts ? Math.max(...lines.map(l => l.points[l.points.length - 1][1]), 1) : now
  const X = (v: number) => L + (v - from) / (to - from) * (W - L - 8), Y = (v: number) => H - B - (v - low) / (top - low) * (H - B - 26)
  const at = (p: number[]) => X(p[byStarts ? 1 : 0]), floor = Y(low)
  const path = (pts: number[][]) => pts.map(p => `${at(p).toFixed(1)} ${Y(p[2]).toFixed(1)}`).join('L')
  const holding = (id: string) => reigns.map((x, i) => ({ x, i })).filter(o => o.x.person.id === id)
  const endOf = (i: number) => i + 1 < reigns.length ? reigns[i + 1].at : now
  const on = chosen < reigns.length - 1 ? reigns[chosen] : null

  // ---- the words: the most important first, each only where nothing stands yet
  const words: Label[] = [], boxes: [number, number, number, number][] = []
  const wide = (s: string, k: number) => s.length * k
  const put = (l: Label) => {
    const w = Math.max(wide(l.name, 7.9), wide(l.sub ?? '', 6.15)), x = l.anchor === 'end' ? l.x - w : l.anchor === 'middle' ? l.x - w / 2 : l.x, box: typeof boxes[number] = [x - 5, l.y - 15, x + w + 5, l.y + (l.sub ? 23 : 6)]
    if (box[0] < L - 6 || box[2] > W + 2 || box[1] < 0 || boxes.some(b => box[0] < b[2] && b[0] < box[2] && box[1] < b[3] && b[1] < box[3])) return false
    boxes.push(box); words.push(l); return true
  }
  const last = reigns[reigns.length - 1], lead = r.holder, value = lead.value.value / years
  const end = (l: Line) => l.points[l.points.length - 1]
  const mine = lines.find(l => l.person.id === lead.person.id), tipX = byStarts && mine ? at(end(mine)) : X(now)
  put({ x: tipX - 10, y: Y(value) - 13, anchor: 'end', name: byStarts ? `${short(kind, lead.person)} ${plain(r.unit, lead.value.value)}` : plain(r.unit, lead.value.value) })
  boxes.push([tipX - 9, Y(value) - 9, tipX + 9, Y(value) + 9])
  if (!byStarts) for (const x of reigns) boxes.push([X(x.at) - 6, Y(x.steps[0][1] / years) - 6, X(x.at) + 6, Y(x.steps[0][1] / years) + 6])
  const chaser = lines.filter(l => l.person.racing && l.person.id !== lead.person.id).sort((a, b) => end(b)[2] - end(a)[2])[0]
  if (chaser) { const x = at(end(chaser)), y = Y(end(chaser)[2]), t = `${short(kind, chaser.person)} ${fmt(end(chaser)[2])}`; put({ x: x - 10, y: y + 24, anchor: 'end', name: t }) || put({ x: x - 10, y: y - 12, anchor: 'end', name: t }) }
  const peak = (l: Line) => l.points.find(p => p[2] === end(l)[2])!
  if (byStarts) for (const l of lines) { const p = peak(l), t = `${short(kind, l.person)} ${fmt(p[2])}`; if (l !== mine && l !== chaser) put({ x: at(p), y: Y(p[2]) - 12, anchor: 'middle', name: t }) || put({ x: at(p) + 10, y: Y(p[2]) + 4, anchor: 'start', name: t }) }
  else {
    const taken = reigns.length > 1 && !phone && { x: X(last.at) - 12, y: Y(last.steps[0][1] / years) - 32, name: `${said(kind, last.person, short)} ${verb(kind, 'takes', 'take')} it`, sub: `${gp(last.from)}, ${date(last.from)}` }
    // a record that falls has its room to the right, above the line
    if (taken) r.lowest ? put({ ...taken, x: X(last.at) + 4, anchor: 'start' }) || put({ ...taken, x: W - 4, y: taken.y - 26, anchor: 'end' }) : put({ ...taken, anchor: 'end' }) || put({ ...taken, y: taken.y - 26, anchor: 'end' })
    reigns.map((x, i) => ({ x, i, long: endOf(i) - x.at })).slice(0, -1).filter(o => o.long > (now - from) * (phone ? .12 : .025) && Y(o.x.value.value / years) < floor - 60).sort((a, b) => b.long - a.long).forEach(({ x, i, long }) => {
      const l = lines.find(k => k.person.id === x.person.id), v = x.value.value / years, px = l ? X(Math.min(l.points.find(p => p[2] === v)?.[0] ?? endOf(i), endOf(i))) : X(x.steps[x.steps.length - 1][0])
      const t = { y: Y(v) - (phone ? 12 : 30), name: `${short(kind, x.person)} ${plain(r.unit, x.value.value)}`, sub: phone ? undefined : long < 1 ? String(x.from.season) : `held it for ${forYears(yearsBetween(x.from, reigns[i + 1].from))}` }
      if (r.lowest) put({ ...t, x: px + 6, anchor: 'start' })
      else put({ ...t, x: px - 12, anchor: 'end' }) || put({ ...t, x: px, anchor: 'middle' }) || put({ ...t, x: px + 6, anchor: 'start' }) })
  }

  const steps = (x: Reign, i: number) => { const e = X(endOf(i)); let d = '', y = 0
    x.steps.forEach((s, k) => { y = Y(s[1] / years); d += k ? `H${X(s[0]).toFixed(1)}V${y.toFixed(1)}` : `M${X(s[0]).toFixed(1)} ${y.toFixed(1)}` })
    return { d: d + `H${e.toFixed(1)}`, area: `${d}H${e.toFixed(1)}V${floor}H${X(x.at).toFixed(1)}Z` } }
  const fade = (id: string, strong: boolean) => <linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop style={{ stopColor: 'var(--c)' }} stopOpacity={strong ? .5 : .16}/><stop offset="1" style={{ stopColor: 'var(--c)' }} stopOpacity=".02"/></linearGradient>
  const xTicks = byStarts ? ticks(0, to) : Array.from({ length: 20 }, (_, i) => 1950 + i * (phone ? 20 : 10)).filter(y => y >= from && y < now - 1)
  const quiet = (id: string) => on && on.person.id !== id ? .22 : 1

  return <div ref={el}><svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} className="block overflow-visible [&_text]:fill-muted [&_text]:text-[12px]" role="img" aria-label={`${r.title}: who held the record when`}>
    {ticks(low, top).map(v => <g key={v}><path d={`M${L} ${Y(v)}H${W}`} className="stroke-line"/><text x={L - 10} y={Y(v) + 4} textAnchor="end">{fmt(v)}</text></g>)}
    {xTicks.map(v => <text key={v} x={X(v)} y={H - 6} textAnchor={X(v) < L + 12 ? 'start' : 'middle'}>{byStarts ? fmt(v) : v}</text>)}
    {others.map(l => <path key={l.person.id} d={'M' + path([[l.points[0][0], 0, 0], ...l.points])} fill="none" className="stroke-ink" strokeOpacity=".09"/>)}
    {lines.map(l => { const held = holding(l.person.id), strong = held.length > 0, p = peak(l), stop = l.person.racing ? end(l) : p, k = l.points.indexOf(stop) + 1, until = held.length && !byStarts ? Math.max(endOf(held[held.length - 1].i), stop[0]) : 0
      const pts = l.points.slice(0, k), x2 = until ? X(until) : at(stop), id = `sky-${l.person.id}`
      return <g key={l.person.id} className={TEAM_TONE} style={{ ...tint(kind, l.person), opacity: quiet(l.person.id), transition: 'opacity .2s' }} {...tip({ who: named(kind, l.person), rows: [[r.title.replace(/^Most /, '').replace(/^./, c => c.toUpperCase()), fmt(end(l)[2])], [kind === 'drivers' ? 'Starts' : 'Races', fmt(end(l)[1])]], foot: strong ? 'Held the record' : undefined })}>
        <defs>{fade(id, strong)}</defs>
        <path d={`M${at(l.points[0])} ${floor}L${path(pts)}L${x2} ${Y(stop[2])}V${floor}Z`} fill={`url(#${id})`}/>
        <path d={`M${at(l.points[0])} ${floor}L${path(pts)}`} fill="none" className="stroke-(--c)" strokeWidth={strong ? 2.6 : 1.4} strokeOpacity={strong ? 1 : .6} strokeLinejoin="round"/>
        {until > stop[0] && <path d={`M${at(stop)} ${Y(stop[2])}H${x2}`} className="stroke-(--c)" strokeWidth="2.2" strokeDasharray="2 6" strokeLinecap="round"/>}
      </g> })}
    {!careers && reigns.map((x, i) => { const s = steps(x, i), id = `step-${i}`, lastStep = x.steps[x.steps.length - 1]
      return <g key={i} className={`${TEAM_TONE} cursor-pointer`} style={{ ...tint(kind, x.person), opacity: on && on !== x ? .22 : 1, transition: 'opacity .2s' }} onClick={() => choose(i)} {...tip({ who: named(kind, x.person), side: String(x.from.season), big: inWords(r.unit, x.value) })}>
        <defs>{fade(id, true)}</defs><path d={s.area} fill={`url(#${id})`}/><path d={s.d.slice(0, s.d.lastIndexOf('H'))} fill="none" className="stroke-(--c)" strokeWidth="2.6" strokeLinejoin="round"/>
        <path d={`M${X(lastStep[0])} ${Y(lastStep[1] / years)}H${X(endOf(i))}`} className="stroke-(--c)" strokeWidth="2.2" strokeDasharray="2 6" strokeLinecap="round"/></g> })}
    {!byStarts && reigns.slice(1).map((x, i) => { const cx = X(x.at), cy = Y(x.steps[0][1] / years), crowded = X(x.at) - X(reigns[i].at) < 9 && i > 0
      return !crowded && floor - cy > 30 && <g key={i} className={TEAM_TONE} style={tint(kind, x.person)} {...tip({ who: named(kind, x.person), side: 'takes the record', rows: [[gp(x.from), date(x.from)], ['Before', named(kind, reigns[i].person)], ['With', inWords(r.unit, { value: x.steps[0][1], years: null, days: null }) === String(x.steps[0][1]) || years === 1 ? fmt(x.steps[0][1]) : plain(r.unit, x.steps[0][1]) + ' years']] })}>
        <circle cx={cx} cy={cy} r={phone ? 8 : 11} className="fill-(--c)" fillOpacity=".25"/><circle cx={cx} cy={cy} r={phone ? 4 : 5} fill="#fff" className="light:stroke-(--c) light:[stroke-width:1.5px]"/></g> })}
    <circle cx={tipX} cy={Y(value)} r="6" className="fill-canvas stroke-ink" strokeWidth="2.4"/>
    {chaser && <circle cx={at(end(chaser))} cy={Y(end(chaser)[2])} r="5" className={`${TEAM_TONE} fill-canvas stroke-(--c)`} style={tint(kind, chaser.person)} strokeWidth="2.4"/>}
    <g className="pointer-events-none">{words.map((l, i) => <g key={i} textAnchor={l.anchor}><text x={l.x} y={l.y} className="font-bold" style={{ fill: 'var(--text)', fontSize: phone ? 12.5 : 14.5 }}>{l.name}</text>{l.sub && <text x={l.x} y={l.y + 17} style={{ fontSize: 12.5 }} className="font-medium">{l.sub}</text>}</g>)}</g>
  </svg>
  {!byStarts && <div className="relative h-8 mt-3.5" role="group" aria-label="Who held the record when">
    {reigns.map((x, i) => { const a = X(x.at), w = X(endOf(i)) - a, name = short(kind, x.person), room = w - 14, text = room > name.length * 7.4 ? name : room > 24 ? name.slice(0, 3).toUpperCase() : ''
      return <button key={i} type="button" aria-pressed={i === chosen} aria-label={`${named(kind, x.person)}, from ${x.from.season}`} onClick={() => choose(i)} {...about(kind, x.person)}
        {...tip({ who: named(kind, x.person), side: `${x.from.season}${x.to ? x.to.season === x.from.season ? '' : `–${x.to.season}` : ' to today'}`, big: inWords(r.unit, x.value), go: 'see this reign' })}
        className={`${TEAM_TONE} absolute! inset-y-0 grid place-items-center overflow-hidden rounded-lg bg-(--c) ${kind === 'nations' ? 'text-canvas' : 'text-white'} text-[12.5px] font-bold cursor-pointer transition-opacity duration-200 ${on && i !== chosen ? 'opacity-35 hover:opacity-70' : ''}`}
        style={{ ...tint(kind, x.person), left: a, width: Math.max(3, w - (w > 12 ? 4 : 1)), borderRadius: Math.min(8, w / 3) }}>{text}</button> })}
  </div>}</div>
}

/** A date as a point on the axis of years, as the API places the races. */
function decimal(iso: string) {
  const d = new Date(iso + 'T00:00:00Z'), y = d.getUTCFullYear(), a = Date.UTC(y, 0, 1)
  return y + (d.getTime() - a) / (Date.UTC(y + 1, 0, 1) - a)
}
