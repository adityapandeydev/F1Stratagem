// Who each safety car, virtual safety car and red flag of a Grand Prix moved: places counting the stops still owed, just
// before it and at the end of the first green lap after it.
import { useState } from 'react'
import { api, getJson } from '../api/client'
import { useApi } from '../api/useApi'
import type { EventSafetyCarLuck, SafetyCarCar, SafetyCarPeriod } from '../api/types/event-safety-car-luck'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { safetyCarLuck } from '../methods/race'
import { eventKey } from '../seasons/shared'
import { Card } from '../ui/Card'
import { Method, type Note } from '../ui/Method'
import { count } from './Tyre'
import { tip } from '../ui/tip'
import { useWidth } from '../ui/width'
import { TONES } from './LapTape'
import { CarAbove } from './StopRoad'
import { Tile } from './Tile'

const KIND: Record<string, string> = { sc: 'Safety car', vsc: 'Virtual safety car', red: 'Red flag' }
const TOOK: Record<string, string> = { under: 'stopped under it', just: 'had just stopped', owed: 'stayed out, a stop still owed', earlier: 'stopped earlier' }
const VIEWS = ['Chart', 'Table'] as const
type View = typeof VIEWS[number]
const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine']

const sgn = (v: number) => v > 0 ? `+${v}` : v < 0 ? `−${-v}` : '0'
const secs = (v: number | null) => v == null ? '–' : `${v.toFixed(1)} s`
const laps = (p: SafetyCarPeriod) => p.from_lap == null ? '' : p.to_lap == null || p.to_lap === p.from_lap ? `lap ${p.from_lap}` : `laps ${p.from_lap}–${p.to_lap}`
const moved = (c: SafetyCarCar) => (c.place_before ?? 0) - (c.place_after ?? 0)
const tone = (c: SafetyCarCar) => moved(c) > 0 ? 'var(--better)' : moved(c) < 0 ? 'var(--worse)' : 'color-mix(in srgb, var(--muted) 60%, transparent)'

/** The order on the road before and after, the first car at the right: a ribbon from each car's place to its new one, as thick as the move. */
function Order({ p, year }: { p: SafetyCarPeriod; year: number }) {
  const [el, W] = useWidth<SVGSVGElement>(940, 1400), n = p.cars.length, side = 92, step = (W - side - 12) / Math.max(n, 12), x = (i: number) => W - 12 - step * (i + .5)
  const before = [...p.cars].sort((a, b) => a.place_before! - b.place_before!), after = [...p.cars].sort((a, b) => a.place_after! - b.place_after!)
  const about = (c: SafetyCarCar) => tip({ who: c.driver.code, side: moved(c) ? `${sgn(moved(c))} ${Math.abs(moved(c)) === 1 ? 'place' : 'places'}` : 'no change', steps: [[`P${c.place_before}`, `before, ${secs(c.gap_before_s)} behind`], [`P${c.place_after}`, `after, ${secs(c.gap_after_s)} behind`]], foot: TOOK[c.took ?? ''] })
  const up = 100, down = 288, size = Math.min(1, step / 58), gap = (v: number | null, i: number) => i === 0 ? 'first' : v == null ? '–' : `+${v.toFixed(1)}`
  const road = (y: number) => <><rect x={side} y={y - 30} width={W - side} height="60" rx="16" className="fill-ink" opacity=".05"/><path d={`M${side + 10} ${y}H${W - 10}`} className="stroke-ink" opacity=".15" strokeDasharray="14 16"/></>
  const lines = before.map((c, i) => ({ c, i, j: after.indexOf(c) })).sort((a, b) => Math.abs(moved(a.c)) - Math.abs(moved(b.c)))
  return <div className="overflow-x-auto"><svg ref={el} className="block w-full min-w-[940px] h-auto" viewBox={`0 0 ${W} 384`} role="img" aria-label={`Places before and after: ${p.cars.map(c => `${c.driver.code} ${c.place_before} to ${c.place_after}`).join(', ')}`}>
    {road(up)}{road(down)}
    <text y={up - 4} className="fill-ink text-[15px] font-bold">Before</text><text y={up + 14} className="cp-axis">lap {p.from_lap}</text>
    <text y={down - 10} className="fill-ink text-[15px] font-bold">After</text><text y={down + 8} className="cp-axis">first green</text><text y={down + 23} className="cp-axis">lap</text>
    {lines.map(({ c, i, j }) => { const m = moved(c)
      return <path key={c.driver.code} d={`M${x(i)} 133C${x(i)} 194 ${x(j)} 194 ${x(j)} 255`} fill="none" stroke={m ? tone(c) : 'var(--muted)'} strokeWidth={m ? 3 + Math.min(6, Math.abs(m)) * 2 : 1.2} opacity={m ? .85 : .35} strokeLinecap="round" {...about(c)}/> })}
    {before.map((c, i) => <g key={c.driver.code} className="tint" style={colour(c.driver.team.name, year)} {...about(c)}><CarAbove x={x(i)} y={up} scale={size}/>
      <text x={x(i)} y={up - 63} textAnchor="middle" className="cp-axis tabular-nums">{gap(c.gap_before_s, i)}</text><text x={x(i)} y={up - 45} textAnchor="middle" className="fill-ink text-[14px] font-[750]">{c.driver.code}</text></g>)}
    {after.map((c, i) => { const m = moved(c)
      return <g key={c.driver.code} className="tint" style={colour(c.driver.team.name, year)} {...about(c)}><CarAbove x={x(i)} y={down} scale={size} look={c.took === 'owed' ? 'outline' : c.took === 'under' ? 'full' : 'pale'}/>
        <text x={x(i)} y={down + 53} textAnchor="middle" className="fill-ink text-[14px] font-[750]">{c.driver.code}</text><text x={x(i)} y={down + 70} textAnchor="middle" className="cp-axis tabular-nums">{gap(c.gap_after_s, i)}</text>
        {m !== 0 && <text x={x(i)} y={down + 91} textAnchor="middle" className="text-[12.5px] font-bold tabular-nums" style={{ fill: tone(c) }}>{m > 0 ? '▲' : '▼'} {Math.abs(m)}</text>}</g> })}
  </svg></div>
}

function Table({ p, year }: { p: SafetyCarPeriod; year: number }) {
  const th = 'pb-2 text-quiet text-[11px] font-bold tracking-[.12em] uppercase'
  return <div className="overflow-x-auto"><table className="w-full min-w-[620px] border-collapse text-[13.5px] tabular-nums">
    <thead><tr className="border-b border-line text-left"><th className={th}>Driver</th><th className={`${th} text-right`}>Before</th><th className={`${th} text-right`} {...tip({ who: 'Behind', text: 'The gap to the first car, with the stops each car still had to make added.' })}>Behind</th>
      <th className={`${th} text-right`}>After</th><th className={`${th} text-right`} {...tip({ who: 'Behind', text: 'The gap to the first car, with the stops each car still had to make added.' })}>Behind</th><th className={`${th} text-right`} {...tip({ who: 'Moved', text: 'Places gained (+) or lost (−) from before the safety car to the first green lap after it.' })}>Moved</th><th className={`${th} pl-6`}>Stops</th></tr></thead>
    <tbody>{p.cars.map(c => <tr key={c.driver.code} className="tint h-8.5 border-b border-[color-mix(in_srgb,var(--line)_55%,transparent)]" style={colour(c.driver.team.name, year)}>
      <td><span className="gap-2 inline-flex items-center"><i className="w-0.75 h-3.5 rounded-[2px] bg-(--series)"/><b>{c.driver.code}</b></span></td>
      <td className="text-right">P{c.place_before}</td><td className="text-right text-muted">{secs(c.gap_before_s)}</td>
      <td className="text-right">P{c.place_after}</td><td className="text-right text-muted">{secs(c.gap_after_s)}</td>
      <td className="text-right font-bold" style={{ color: moved(c) ? tone(c) : undefined }}>{moved(c) ? sgn(moved(c)) : '–'}</td>
      <td className="pl-6 text-muted">{TOOK[c.took ?? ''] ?? ''}</td></tr>)}</tbody>
  </table></div>
}

/** Safety-car luck for one Grand Prix: one neutralisation at a time when it had several. Hidden when the race had none. */
export function SafetyCarLuck({ year, round }: { year: number; round: number }) {
  const key = eventKey(year, round)
  const state = useApi(signal => year < 2018 ? Promise.resolve(null) : getJson<EventSafetyCarLuck>(`/api/v1/events/${key}/safety-car-luck`, signal), [key])
  const res = useApi(signal => api.results(key, signal), [key])
  const [pick, setPick] = useState<number | null>(null)
  const [view, setView] = useState<View>(() => matchMedia('(max-width: 640px)').matches ? 'Table' : 'Chart')
  const d = state.status === 'ok' ? state.data : null
  if (!d || !d.periods.length) return null
  const names = new Map(res.status === 'ok' ? res.data.results.map(r => [r.driver.id, r.driver.family_name]) : [])
  const name = (c: SafetyCarCar) => names.get(c.driver.id) ?? c.driver.code
  const measured = d.periods.filter(p => p.measured)
  const p = measured.find(x => x.seq === pick) ?? measured[0]
  const tab = (x: SafetyCarPeriod) => `${KIND[x.kind] ?? x.kind}, ${laps(x)}`
  const notes: Note[] = []
  const owed = p?.cars.filter(c => c.took === 'owed') ?? []
  if (owed.length) notes.push([`${owed.map(name).join(', ')} stayed out`, `${owed.length === 1 ? 'Still owed a stop' : 'Each still owed a stop'} and did not take the cheap one: the team's choice, not luck. Drawn as an outline.`])
  for (const c of p?.left_out ?? []) notes.push([`${name(c)} not shown`, c.reason.charAt(0).toUpperCase() + c.reason.slice(1) + '.'])
  for (const x of d.periods.filter(x => !x.measured)) notes.push([`${tab(x)}: not measured`, x.reason.charAt(0).toUpperCase() + x.reason.slice(1) + '.'])
  if (p && p.neutral_loss_s == null) notes.push(p.neutral_stops
    ? ['No time for a stop under it', `${count(p.neutral_stops, 'stop')} while it was out, but fewer than three say what a stop cost: the others joined the queue behind the safety car, had no car that stayed out near them on the track, were long stops or served a penalty.`]
    : ['No stop under it', 'Nobody stopped while it was out, so there is no time for a stop under it.'])
  if (!p) return <Card className="champ-full" eyebrow="Safety-car luck" title="Who the safety car moved">
    <p className="card-sub">No neutralisation of this race could be measured.</p>
    <Method m={safetyCarLuck} notes={notes}/>
  </Card>
  const n = p.cars.length, two = p.cars.filter(c => Math.abs(moved(c)) >= 2).length
  const top = Math.max(...p.cars.map(moved)), best = p.cars.filter(c => moved(c) === top)
  const kindName = (KIND[p.kind] ?? p.kind).toLowerCase(), places = `${WORDS[top] ?? top} ${top === 1 ? 'place' : 'places'}`
  const title = top <= 0 ? `Nobody gained a place from the ${kindName}` : best.length > 2 ? `The ${kindName} moved ${WORDS[best.length] ?? best.length} cars up ${places}` : `${best.map(name).join(' and ')} gained ${places} from the ${kindName}`
  const has = (took: string) => p.cars.some(c => c.took === took)
  return <Card className={`champ-full ${TONES}`} eyebrow={`Safety-car luck · ${tab(p)}`} title={title}
    actions={<span className="gap-2 flex flex-wrap justify-end">
      {measured.length > 1 && <Segments label="Neutralisation" options={measured.map(tab)} value={tab(p)} change={v => setPick(measured.find(x => tab(x) === v)?.seq ?? null)}/>}
      <Segments label="View" options={VIEWS} value={view} change={setView}/></span>}>
    <div className="mt-1.5 mb-6 gap-3 grid grid-cols-3 upto-700:grid-cols-1">
      <Tile label="A stop under it" tone={`var(--${p.kind})`} big={p.neutral_loss_s == null ? '–' : p.neutral_loss_s.toFixed(1)} unit={p.neutral_loss_s == null ? undefined : 's'}
        say={p.green_loss_s != null && p.neutral_loss_s != null ? `under green ${secs(p.green_loss_s)}: ${Math.abs(p.green_loss_s - p.neutral_loss_s).toFixed(1)} s ${p.green_loss_s >= p.neutral_loss_s ? 'cheaper' : 'dearer'}` : `not measured; under green ${secs(p.green_loss_s)}`}/>
      <Tile label="Moved two places or more" tone="var(--blue)" big={two} unit={`of ${n}`} say={d.usual_moved2 != null ? `at the races before, about ${Math.round(d.usual_moved2 * 100)} in 100` : 'cars compared'}/>
      <Tile label="Gained most" tone="var(--better)" big={top > 0 ? `${best.length === 1 ? best[0].driver.code + ' ' : ''}${sgn(top)}` : '–'}
        say={top <= 0 ? 'nobody gained a place' : best.every(c => c.took === 'under') ? `${best.length === 1 ? '' : best.map(name).join(', ') + ': '}stopped under it` : best.length === 1 ? TOOK[best[0].took ?? ''] ?? name(best[0]) : best.map(name).join(', ')}/>
    </div>
    {view === 'Chart' ? <Order p={p} year={year}/> : <Table p={p} year={year}/>}
    {view === 'Chart' && <p className="mt-3 gap-x-5 gap-y-2 flex flex-wrap text-[12.5px] text-muted">
      <span className="gap-1.75 inline-flex items-center"><i className="w-4 h-0.75 rounded-full bg-better"/>gained</span><span className="gap-1.75 inline-flex items-center"><i className="w-4 h-0.75 rounded-full bg-worse"/>lost</span>
      {has('under') && <span>filled car: stopped under it</span>}{has('owed') && <span>outlined car: stayed out, its stop still to come</span>}{p.cars.some(c => c.took !== 'under' && c.took !== 'owed') && <span>pale car: had already stopped</span>}<span>seconds behind the first car</span>
    </p>}
    <Method m={safetyCarLuck} lead="The order once every car has made the stops it still owed. The race went on after it." notes={notes}/>
  </Card>
}
