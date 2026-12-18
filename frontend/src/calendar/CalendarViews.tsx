import { useState, type CSSProperties } from 'react'
import { Link } from 'react-router'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { calendarList, calendarTravel } from '../methods/other'
import { dateClimate } from './builderApi'
import { Segments } from '../championship/Segments'
import type { SeasonCalendar, Weekend } from '../api/types/season-calendar'
import type { Venue } from '../api/types/calendar-venues'
import { distanceKm, region } from './geo'
import { Globe, type GlobeVenue } from './Globe'
import { tip, type TipParts } from '../ui/tip'
import { sheet } from '../share/sheet'

const smallStyle = 'text-quiet text-[11px] font-bold tracking-[.16em] uppercase'
const csFigsB = 'text-[42px] font-light tracking-[-.03em] leading-[1.05] tabular-nums [&&]:upto-600:text-[32px]'
const csFigsSpan = 'text-muted text-[13px] max-w-40'
const csZonesSpan = 'gap-1.5 inline-flex items-center'
const csTileSmall = 'text-[10.5px] font-bold opacity-90'
const csChP = 'gap-x-1.5 gap-y-0 text-[16px] flex flex-wrap items-baseline'
const csChSmall = 'basis-full text-quiet text-[12.5px]'
const csNote = 'mt-3.5 text-quiet text-[12.5px]'
const csSub = 'mt-1 mb-2 text-quiet text-[11px] font-bold tracking-[.16em] uppercase block'
const csBtn = 'px-4.5 py-2.75 rounded-[14px] border border-line inline-flex items-center bg-surface text-ink no-underline text-[14.5px] font-semibold hover:border-muted'

export const DAY = 86_400_000
/** The font size that fits a name on a narrow vertical weekend tile: every tile shows the full name, never a code. */
export const tileSize = (text: string) => text.length <= 9 ? '13px' : text.length <= 12 ? '11px' : '9.5px'
export type Stop = { w: Weekend; at: [number, number] | null; race: number | null; sprint: boolean; night: boolean }

/** The four travel regions the page colours by (Asia and Oceania together, the two Americas together). */
export const ZONES = ['Europe', 'Middle East', 'Asia-Pacific', 'Americas', 'Africa'] as const
export type Zone = typeof ZONES[number]
export const zone = (country: string): Zone => {
  const r = region(country)
  return r === 'Asia' || r === 'Oceania' ? 'Asia-Pacific' : r === 'North America' || r === 'South America' ? 'Americas' : r as Zone
}
export const ZONE_COLOUR: Record<Zone, string> = { Europe: '#3d8bfd', 'Middle East': '#f2703c', 'Asia-Pacific': '#14b89a', Americas: '#e0a21a', Africa: '#b48cff' }
const zc = (w: Weekend) => ZONE_COLOUR[zone(w.circuit.country)]
const day = (d: string, o: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' }) => new Date(d + 'T12:00:00Z').toLocaleDateString(undefined, o)
const gp = (name: string) => name.replace(/Grand Prix/, 'GP')
const km = (x: number) => Math.round(x).toLocaleString() + ' km'
const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`

/** The season's shape: races in date order, week numbers from the first weekend, runs of consecutive weeks, legs between races. */
export function shapeOf(all: Stop[]) {
  const dated = [...all].sort((a, b) => a.w.date.localeCompare(b.w.date))
  const s = dated.filter(x => x.w.status !== 'cancelled')
  const t0 = dated.length ? Date.parse(dated[0].w.date) : 0
  const wk = (d: string) => Math.round((Date.parse(d) - t0) / (7 * DAY))
  const runs: Stop[][] = []
  for (const x of s) { const last = runs[runs.length - 1]
    if (last && wk(x.w.date) === wk(last[last.length - 1].w.date) + 1) last.push(x); else runs.push([x]) }
  const legs = s.slice(1).map((x, k) => ({ from: s[k], to: x, km: s[k].at && x.at ? distanceKm(s[k].at!, x.at) : 0,
    days: Math.round((Date.parse(x.w.date) - Date.parse(s[k].w.date)) / DAY) }))
  return { dated, s, wk, runs, legs }
}

/** The Sundays a season may race on: first Sunday of March to the second Sunday of December (YYYY-MM-DD). */
function seasonSundays(year: number): string[] {
  const d = new Date(Date.UTC(year, 2, 1))
  while (d.getUTCDay() !== 0) d.setUTCDate(d.getUTCDate() + 1)
  const end = new Date(Date.UTC(year, 11, 1))
  while (end.getUTCDay() !== 0) end.setUTCDate(end.getUTCDate() + 1)
  end.setUTCDate(end.getUTCDate() + 7)
  const out: string[] = []
  for (; d <= end; d.setUTCDate(d.getUTCDate() + 7)) out.push(d.toISOString().slice(0, 10))
  return out
}

/** The longest run of free weekends in July and August. */
function summerBreak(s: Stop[], year: number) {
  const taken = new Set(s.map(x => x.w.date))
  let best = 0, cur = 0
  for (const d of seasonSundays(year)) {
    if (d.slice(5, 7) !== '07' && d.slice(5, 7) !== '08') continue
    // a race on the Saturday counts for its Sunday
    const sat = new Date(Date.parse(d) - DAY).toISOString().slice(0, 10)
    if (taken.has(d) || taken.has(sat)) cur = 0; else best = Math.max(best, ++cur)
  }
  return best
}

/** Races, sprints, cancelled, added and night races. */
export function Summary({ cal, all }: { cal: SeasonCalendar; all: Stop[] }) {
  const cancelled = all.filter(x => x.w.status === 'cancelled'), added = all.filter(x => x.w.origin === 'added')
  const run = all.filter(x => x.w.status !== 'cancelled')
  return <section className="px-7 py-5.5 gap-x-8 gap-y-4.5 rounded-[24px] border border-line flex flex-nowrap justify-between bg-transparent bg-(image:--glass) shadow-(--card-shadow) [&&]:upto-1100:flex-wrap">
    <div className="gap-x-9 gap-y-3.5 flex-[0_1_auto] flex flex-wrap [&&]:upto-600:gap-x-6 [&&]:upto-600:gap-y-3">
      <p className="gap-1 grid content-start"><small className={smallStyle}>Races</small><b className={csFigsB}>{run.length}</b><span className={csFigsSpan}>of {cal.planned} planned</span></p>
      <p className="gap-1 grid content-start"><small className={smallStyle}>Sprints</small><b className={csFigsB}>{run.filter(x => x.sprint).length}</b><span className={csFigsSpan}>weekends</span></p>
      <p className="gap-1 grid content-start"><small className={smallStyle}>Cancelled</small><b className={csFigsB}>{cancelled.length}</b><span className={csFigsSpan}>{cancelled.map(x => x.w.circuit.locality).join(', ') || 'none'}</span></p>
      <p className="gap-1 grid content-start"><small className={smallStyle}>Added</small><b className={csFigsB}>{added.length}</b><span className={csFigsSpan}>{added.map(x => x.w.circuit.locality).join(', ') || 'none'}</span></p>
      <p className="gap-1 grid content-start"><small className={smallStyle}>Under lights</small><b className={csFigsB}>{run.filter(x => x.night).length}</b><span className={csFigsSpan}>night races</span></p>
    </div>
  </section>
}

/** The route on a globe: each round a numbered ring in its region's colour, legs coloured by where they go, cancelled venues crossed. */
export function RouteGlobe({ all, year }: { all: Stop[]; year: number }) {
  const { s, legs } = shapeOf(all)
  const [picked, setPicked] = useState<string | null>(null)
  const venues: GlobeVenue[] = all.filter(x => x.at).map(x => {
    const leg = legs.find(l => l.to === x)
    return { id: x.w.circuit.id + x.w.date, name: x.w.name, country: x.w.circuit.country, lon: x.at![0], lat: x.at![1], code: x.w.circuit.code, recent: true,
      last: year, role: 'none', mark: { colour: zc(x.w), label: String(x.w.round ?? ''), cancelled: x.w.status === 'cancelled',
        tip: [x.w.status === 'cancelled' ? `${day(x.w.date)} · cancelled` : `Round ${x.w.round} · ${day(x.w.date)}${x.w.origin === 'added' ? ' · added' : ''}`,
          leg ? `from ${leg.from.w.circuit.locality} · ${km(leg.km)} · ${leg.days} days` : x === s[0] ? 'the opener' : ''] } }
  })
  return <Card className="cs-globe-card" eyebrow="The route" title="Round by round"
    actions={<p className="gap-x-4 gap-y-1.5 flex flex-wrap text-muted text-[12.5px]">{ZONES.filter(z => s.some(x => zone(x.w.circuit.country) === z)).map(z => <span className={csZonesSpan} key={z}><i className="size-2.25 rounded-[3px]" style={{ background: ZONE_COLOUR[z] }}/>{z}</span>)}
      {all.some(x => x.w.status === 'cancelled') && <span className={csZonesSpan}><i className="size-2.25 rounded-circle border-[1.6px] border-[#ff6b6b] box-border bg-transparent"/>cancelled</span>}</p>}>
    <Globe glow venues={venues} route={s.filter(x => x.at).map(x => x.at!)} legColours={legs.map(l => zc(l.to.w))} picked={picked} focus={null}
      onPick={id => setPicked(p => p === id ? null : id)} label={`The ${year} route on a globe: every round in order, numbered`}/>
    <p className="mt-1.5 text-quiet text-[12.5px]">Drag to spin · scroll to zoom · numbers = round</p>
  </Card>
}

/** Every weekend in date order: all, the sprints, or what changed from the calendar first published. */
export function WeekendList({ cal, all }: { cal: SeasonCalendar; all: Stop[] }) {
  const [show, setShow] = useState<'All' | 'Sprints' | 'Changes'>('All')
  const { dated } = shapeOf(all)
  const next = dated.find(x => x.w.status === 'upcoming')
  const days = (x: Stop) => Math.ceil((Date.parse(x.w.date + 'T00:00:00Z') - Date.now()) / DAY)
  const changed = (x: Stop) => x.w.status === 'cancelled' || x.w.origin === 'added' || (x.w.planned_round != null && x.w.round != null && x.w.round !== x.w.planned_round)
  const rows = dated.filter(x => show === 'All' || (show === 'Sprints' ? x.sprint : changed(x)))
  return <Card className="flex flex-col" eyebrow={`${cal.planned} weekends planned`} title={`${cal.rounds} on the calendar`} table={sheet(rows, { Round: x => x.w.round, Weekend: x => x.w.name, Circuit: x => x.w.circuit.name, Country: x => x.w.circuit.country, 'Race day': x => x.w.date, Sprint: x => x.sprint, Status: x => x.w.status })}
    actions={<Segments label="Show" options={['All', 'Sprints', 'Changes'] as const} value={show} change={setShow}/>}>
    <ol className="cs-list overflow-y-auto flex-[1_1_0] min-h-0 [overscroll-behavior-y:contain] [scrollbar-width:none] [mask-image:linear-gradient(180deg,#000_calc(100%_-_36px),transparent)] upto-1100:max-h-[560px] [&&]:upto-1100:flex-none [&::-webkit-scrollbar]:hidden">{rows.map(x => <li key={x.w.date + x.w.circuit.id} className={`py-2.5 gap-2.5 border-t border-t-[color-mix(in_srgb,var(--line)_60%,transparent)] grid grid-cols-[34px_12px_minmax(0,1fr)_auto] items-center first:border-t-0 ${x.w.status + (x === next ? ' next' : '')}`}>
      <span className="text-quiet text-[12.5px] tabular-nums">{x.w.round ? 'R' + x.w.round : '–'}</span>
      <i className="cs-dot size-2.25 rounded-circle" style={{ background: zc(x.w) }}/>
      <span className="cs-where grid min-w-0"><b className="text-[15px]">{x.w.circuit.locality}</b><small>{gp(x.w.name)} · {day(x.w.date)}{x === next && days(x) >= 0 ? ` · in ${plural(days(x), 'day')}` : ''}</small></span>
      <span className="gap-1.25 flex flex-wrap justify-end">{x.w.status === 'run' && <em className="run p-0.5 rounded-[7px] border-0 border-current not-italic text-[11px] font-bold text-quiet" {...tip('Raced')}>✓</em>}{x === next && <em className="next px-2 py-0.5 rounded-[7px] border border-current not-italic text-[11px] font-bold text-[#a99cff]">next</em>}
        {x.sprint && <em className="px-2 py-0.5 rounded-[7px] border border-current not-italic text-[11px] font-bold text-[#e0b400]">sprint</em>}{x.night && <em className="px-2 py-0.5 rounded-[7px] border border-current not-italic text-[11px] font-bold text-[#38bdf8]">night</em>}
        {x.w.status === 'cancelled' && <em className="px-2 py-0.5 rounded-[7px] border border-current not-italic text-[11px] font-bold text-[#ff6b6b]">cancelled</em>}{x.w.origin === 'added' && <em className="added px-2 py-0.5 rounded-[7px] border border-current not-italic text-[11px] font-bold text-[#4ade80]">added</em>}
        {x.w.planned_round != null && x.w.round != null && x.w.round !== x.w.planned_round && <em className="px-2 py-0.5 rounded-[7px] border border-line not-italic text-[11px] font-bold text-muted" {...tip({ who: x.w.circuit.locality, steps: [[`R${x.w.planned_round}`, 'first published'], [`R${x.w.round}`, 'now']] })}>was R{x.w.planned_round}</em>}</span>
    </li>)}
      {!rows.length && <li className="py-2.5 gap-2.5 border-t border-t-[color-mix(in_srgb,var(--line)_60%,transparent)] block grid-cols-[34px_12px_minmax(0,1fr)_auto] items-center text-muted first:border-t-0">{show === 'Changes' ? 'Raced as first published.' : 'No sprint weekends.'}</li>}</ol>
    <Method lead="Every weekend of the season in date order." m={calendarList}/>
  </Card>
}

/** The season weekend by weekend: each race a tile on its week (by region, travel or climate), free weeks, blocks marked. */
export function WeekStrip({ all, venues }: { all: Stop[]; venues: Map<string, Venue> | null }) {
  const [view, setView] = useState<'Region' | 'Travel' | 'Climate'>('Region')
  const { dated, wk, runs, legs } = shapeOf(all)
  if (!dated.length) return null
  const n = wk(dated[dated.length - 1].w.date) + 1, t0 = Date.parse(dated[0].w.date)
  const sunday = (k: number) => new Date(t0 + k * 7 * DAY).toISOString().slice(0, 10)
  const at = new Map<number, Stop[]>(); dated.forEach(x => at.set(wk(x.w.date), [...(at.get(wk(x.w.date)) ?? []), x]))
  const rest = new Set<number>()
  runs.forEach(r => { if (r.length >= 3) { const e = wk(r[r.length - 1].w.date); [1, 2].forEach(j => { if (!at.get(e + j)?.some(x => x.w.status !== 'cancelled')) rest.add(e + j) }) } })
  const maxKm = Math.max(1, ...legs.map(l => l.km))
  const legTo = new Map(legs.map(l => [l.to, l]))
  const colourOf = (x: Stop): string => {
    if (view === 'Region') return zc(x.w)
    if (view === 'Travel') { const l = legTo.get(x), t = l ? l.km / maxKm : 0; return `color-mix(in srgb, #ff7a3d ${Math.round(15 + t * 85)}%, #2b3140)` }
    const c = dateClimate(venues?.get(x.w.circuit.id), x.w.date)
    return !c ? '#5b6170' : c.status === 'blocked' ? '#e5484d' : c.status === 'warn' ? '#e0a21a' : '#14b89a'
  }
  const tipOf = (x: Stop, also: Stop[]): TipParts => {
    const l = legTo.get(x), c = dateClimate(venues?.get(x.w.circuit.id), x.w.date)
    return { who: `${x.w.round ? 'R' + x.w.round + ' ' : ''}${x.w.name}`, side: day(x.w.date),
      flag: [x.w.status === 'cancelled' && 'Cancelled', x.w.origin === 'added' && 'Added during the season', x.sprint && 'Sprint weekend'].filter(Boolean).join(' · ') || undefined,
      rows: [...l ? [[`From ${l.from.w.circuit.locality}`, km(l.km)] as const] : [],
        ...c ? [['Climate', `${c.status === 'ok' ? 'fine' : c.status}${c.why?.[0] ? ` (${c.why[0]})` : ''}`], ['Typical high', `${Math.round(c.tmax_median)} °C`], ['Days with rain', `${Math.round(c.rain_day_share * 100)} %`]] as const : []],
      foot: also.length ? `also: ${also.map(y => y.w.name + (y.w.status === 'cancelled' ? ' (cancelled)' : '')).join(', ')}` : undefined }
  }
  return <Card className="champ-full cs-strip-card" eyebrow="The season, weekend by weekend" title={`${day(dated[0].w.date, { day: 'numeric', month: 'long' })} – ${day(dated[dated.length - 1].w.date, { day: 'numeric', month: 'long', year: 'numeric' })}`}
    actions={<Segments label="Colour by" options={['Region', 'Travel', 'Climate'] as const} value={view} change={setView}/>}>
    <div data-least="860" className="pb-1 overflow-x-auto"><div className="gap-x-1.25 gap-y-1.5 grid grid-cols-[repeat(var(--n),minmax(22px,1fr))] min-w-[760px]" style={{ '--n': n } as CSSProperties}>
      {Array.from({ length: n }, (_, k) => { const d = sunday(k), prev = k ? sunday(k - 1) : ''
        return d.slice(5, 7) !== prev.slice(5, 7) ? <span key={'m' + k} className="row-[1] text-quiet text-[11px] font-bold tracking-[.12em] uppercase whitespace-nowrap" style={{ gridColumn: k + 1 }}>{day(d, { month: 'short' })}</span> : null })}
      {Array.from({ length: n }, (_, k) => { const xs = at.get(k) ?? [], x = xs.find(y => y.w.status !== 'cancelled') ?? xs[0]
        if (!x) return <span key={k} className={'pt-1.5 pb-1.75 rounded-[9px] row-[2] relative h-32 grid grid-rows-[auto_1fr_auto] justify-items-center bg-ink-4 bg-none content-end [&.rest]:bg-transparent [&.rest]:bg-[repeating-linear-gradient(135deg,color-mix(in_srgb,var(--text)_13%,transparent)_0_2px,transparent_2px_6px)]' + (rest.has(k) ? ' rest' : '')} style={{ gridColumn: k + 1 }} {...tip({ who: day(sunday(k)), text: rest.has(k) ? 'Free: a rest after a triple.' : 'Free.' })}><small className="row-[3] text-quiet text-[10px]">{Number(sunday(k).slice(8))}</small></span>
        const off = x.w.status === 'cancelled'
        return <span key={k} className={'cs-tile pt-1.5 pb-1.75 rounded-[9px] row-[2] relative h-32 grid grid-rows-[auto_1fr_auto] justify-items-center bg-transparent bg-[linear-gradient(180deg,var(--c),color-mix(in_srgb,var(--c)_62%,#000))] text-white [&.off]:bg-transparent [&.off]:bg-[repeating-linear-gradient(135deg,color-mix(in_srgb,#ff6b6b_22%,transparent)_0_2px,transparent_2px_6px)] [&.off]:text-[#ff6b6b] [&.off]:[box-shadow:inset_0_0_0_1px_color-mix(in_srgb,#ff6b6b_55%,transparent)] [&.added]:[outline:2px_dashed_#4ade80] [&.added]:outline-offset-2 [&.ahead]:opacity-80' + (off ? ' off' : '') + (x.w.origin === 'added' ? ' added' : '') + (x.w.status === 'upcoming' ? ' ahead' : '')}
          style={{ gridColumn: k + 1, '--c': colourOf(x) } as CSSProperties} {...tip(tipOf(x, xs.filter(y => y !== x)))}>
          {x.w.origin === 'added' && <i className="px-1.25 py-px left-[50%] -top-2.25 rounded-md border border-[#4ade80] absolute transform-[translateX(-50%)] not-italic text-[9px] font-extrabold bg-[#0f3d2c] text-[#4ade80]">new</i>}
          <small className={csTileSmall}>{off ? '✕' : x.w.round}</small><b className="overflow-hidden [writing-mode:vertical-rl] transform-[rotate(180deg)] text-[13px] font-[750] tracking-[.01em] whitespace-nowrap self-center max-h-21 [.cs-tile.off_&]:[text-decoration-line:line-through]" style={{ fontSize: tileSize(x.w.circuit.locality) }}>{x.w.circuit.locality}</b><small className={csTileSmall}>{Number(x.w.date.slice(8))}</small>
          {x.sprint && <i className="left-[50%] -bottom-2 size-4 rounded-circle absolute transform-[translateX(-50%)] bg-[#ffd60a] text-[#111] not-italic text-[9.5px] font-extrabold grid items-center justify-items-center">S</i>}
        </span> })}
      {runs.filter(r => r.length > 1).map(r => { const a = wk(r[0].w.date), b = wk(r[r.length - 1].w.date)
        return <span key={'b' + a} className="mt-1.5 row-[3] relative text-center" style={{ gridColumn: `${a + 1} / ${b + 2}` }}><i className="mx-1 rounded-t-none rounded-b-[5px] border-x-[1.5px] border-t-0 border-b-[1.5px] border-muted block h-1.75 opacity-70"/><small className="text-muted text-[11px]">{r.length === 2 ? 'double' : r.length === 3 ? 'triple' : `${r.length} in a row`}</small></span> })}
    </div></div>
    <p className="cs-key mt-3.5 gap-x-4.5 gap-y-1.5 flex flex-wrap text-muted text-[12.5px]">{view === 'Region' ? ZONES.filter(z => dated.some(x => zone(x.w.circuit.country) === z)).map(z => <span key={z}><i style={{ background: ZONE_COLOUR[z] }}/>{z}</span>)
      : view === 'Travel' ? <span><i className="w-15 bg-transparent bg-[linear-gradient(90deg,color-mix(in_srgb,#ff7a3d_15%,#2b3140),#ff7a3d)]"/>distance from the race before: short hop to longest leg ({km(maxKm)})</span>
      : venues ? <><span><i style={{ background: '#14b89a' }}/>fine</span><span><i style={{ background: '#e0a21a' }}/>heat likely</span><span><i style={{ background: '#e5484d' }}/>blocked in the builder (cold)</span></>
      : <span>Loading the climate…</span>}
      <span><i className="size-3.5 rounded-circle grid bg-[#ffd60a] text-[#111] text-[8.5px] font-extrabold items-center justify-items-center">S</i>sprint weekend</span><span><i className="bg-transparent bg-[repeating-linear-gradient(135deg,#ff6b6b_0_2px,transparent_2px_4px)]"/>cancelled</span><span><i className="bg-transparent bg-[repeating-linear-gradient(135deg,var(--muted)_0_2px,transparent_2px_4px)]"/>rest weekend after a triple</span><span><i className="border-[1.5px] border-[#4ade80] border-dashed"/>added during the season</span></p>
  </Card>
}

/** The calendar first published against the one raced: cancellations, additions and the rounds either side of each change. */
export function Changes({ all }: { all: Stop[] }) {
  const { dated } = shapeOf(all)
  const renumbered = dated.filter(x => x.w.planned_round != null && x.w.round != null && x.w.round !== x.w.planned_round).length
  const change = (x: Stop) => x.w.status === 'cancelled' || x.w.origin === 'added'
  const keep = new Set<number>()
  dated.forEach((x, k) => { if (!change(x)) return; keep.add(k)
    for (let j = k - 1; j >= 0; j--) if (!change(dated[j])) { keep.add(j); break }
    for (let j = k + 1; j < dated.length; j++) if (!change(dated[j])) { keep.add(j); break } })
  const rows = dated.filter((_, k) => keep.has(k))
  return <Card className="cs-changes" eyebrow="Changes" title="Planned against raced" table={sheet(rows, { 'Planned round': x => x.w.planned_round, Round: x => x.w.round, Weekend: x => x.w.name, Circuit: x => x.w.circuit.name, Country: x => x.w.circuit.country, 'Race day': x => x.w.date, Change: x => x.w.status === 'cancelled' ? 'cancelled' : x.w.origin === 'added' ? 'added' : null })}
    actions={renumbered ? <span className="chip">{plural(renumbered, 'round')} renumbered</span> : undefined}>
    {rows.length ? <>
      <div className="pt-1 pb-2 border-b border-b-line grid grid-cols-[1fr_40px_1fr]"><small className={smallStyle}>First published</small><span/><small className={smallStyle}>Raced</small></div>
      <ol className="cs-ch">{rows.map(x => <li className="py-3 border-b border-b-[color-mix(in_srgb,var(--line)_60%,transparent)] grid grid-cols-[1fr_40px_1fr] items-center" key={x.w.date + x.w.circuit.id}>
        {x.w.planned_round != null ? <p className={csChP}><b>R{x.w.planned_round}</b> {x.w.circuit.locality}<small className={csChSmall}>{day(x.w.date)}</small></p> : <p className={`none ${csChP}`}>not on the calendar</p>}
        <span className="text-quiet">→</span>
        {x.w.status === 'cancelled' ? <p className="gap-x-1.5 gap-y-0 text-[16px] flex flex-wrap items-baseline text-[#ff6b6b] font-bold">cancelled</p>
          : <p className={csChP}><b>R{x.w.round ?? '–'}</b> {x.w.circuit.locality}{x.w.origin === 'added' && <em className="added px-1.75 py-px rounded-[7px] border border-[#4ade80] not-italic text-[11px] font-bold text-[#4ade80]">added</em>}{x.w.status === 'upcoming' && <small className={csChSmall}>to come</small>}</p>}
      </li>)}</ol>
      <p className={csNote}>The cancellations, the added rounds and the rounds either side of each change. Every round after a change moves in number.</p>
    </> : <p className={csNote}>Raced as first published: no weekend cancelled or added.</p>}
  </Card>
}

/** Travel, the longest leg, back-to-backs, the summer break, races by region and the kilometres of every leg. */
export function RouteNumbers({ all, year }: { all: Stop[]; year: number }) {
  const { s, legs, runs } = shapeOf(all)
  if (!s.length) return null
  const travel = legs.reduce((t, l) => t + l.km, 0)
  // on consecutive weekends (a Saturday race counts for its weekend): doubles and triple-headers
  const backs = runs.filter(r => r.length === 2).length
  const triples = runs.filter(r => r.length >= 3).length
  const longest = legs.reduce<typeof legs[0] | null>((b, l) => !b || l.km > b.km ? l : b, null)
  const moves = legs.filter(l => zone(l.from.w.circuit.country) !== zone(l.to.w.circuit.country)).length
  const brk = summerBreak(s, year)
  const counts = ZONES.map(z => [z, s.filter(x => zone(x.w.circuit.country) === z).length] as const).filter(([, c]) => c)
  const maxKm = Math.max(1, ...legs.map(l => l.km))
  return <Card eyebrow="This calendar" title="The route in numbers"
    actions={<span className="chip">{s.some(x => x.w.status === 'upcoming') ? 'as planned' : 'as raced'}</span>}>
    <div className="cs-tiles">
      <p><small>Travel</small><b>{Math.round(travel / 1000)}k km</b><span>great circle, race to race</span></p>
      <p><small>Longest leg</small><b>{longest ? km(longest.km) : '–'}</b><span>{longest ? `${longest.from.w.circuit.locality} → ${longest.to.w.circuit.locality}` : ''}</span></p>
      <p><small>Back-to-backs</small><b>{backs}</b><span>{triples ? `and ${plural(triples, 'triple-header')}` : 'two races on consecutive weekends'}</span></p>
      <p><small>Summer break</small><b>{plural(brk, 'week')}</b><span>longest gap in July–August</span></p>
    </div>
    <small className={csSub}>Races by region</small>
    <div className="mb-2 gap-0.75 overflow-hidden rounded-md flex h-3">{counts.map(([z, c]) => <i className="block" key={z} style={{ flexGrow: c, background: ZONE_COLOUR[z] }} {...tip({ who: z, big: String(c), say: c === 1 ? 'race' : 'races', tone: ZONE_COLOUR[z] })}/>)}</div>
    <p className="mb-4.5 gap-x-4 gap-y-1.5 flex flex-wrap text-muted text-[12.5px]">{counts.map(([z, c]) => <span className={csZonesSpan} key={z}><i className="size-2.25 rounded-[3px]" style={{ background: ZONE_COLOUR[z] }}/>{z} {c}</span>)}<span className={csZonesSpan}>{plural(moves, 'move')} between regions</span></p>
    <small className={csSub}>Kilometres each leg</small>
    <div className="gap-0.75 flex items-end h-30">{legs.map(l => <i className="rounded-t-[3px] rounded-b-none flex-1 min-w-1" key={l.to.w.date} style={{ height: `${Math.max(2, l.km / maxKm * 100)}%`, background: zc(l.to.w) }}
      {...tip({ who: `${l.from.w.circuit.locality} → ${l.to.w.circuit.locality}`, big: km(l.km), say: `${l.days} days`, tone: zc(l.to.w) })}/>)}</div>
    <p className="mt-1 flex justify-between text-quiet text-[11.5px]"><small>{s[0].w.circuit.locality}</small><small>{s[s.length - 1].w.circuit.locality}</small></p>
    <Method lead="Every weekend that ran or is still to run, in date order." m={calendarTravel}/>
  </Card>
}

/** The invitation to the builder: from this season's venues, or blank. */
export function YourTurn({ all, year }: { all: Stop[]; year: number }) {
  const { dated, wk } = shapeOf(all)
  const run = dated.filter(x => x.w.status !== 'cancelled')
  const n = dated.length ? wk(dated[dated.length - 1].w.date) + 1 : 0
  const at = new Map(run.map(x => [wk(x.w.date), x]))
  const start = { permanent: [...new Set(run.map(x => x.w.circuit.id))], rotations: [] as string[][] }
  return <section className="cs-turn px-11 py-10 gap-7 rounded-[28px] border border-[color-mix(in_srgb,#ff5c8a_25%,var(--line))] grid grid-cols-[minmax(0,1fr)_minmax(0,.9fr)] items-center [background:linear-gradient(120deg,color-mix(in_srgb,#ff2d6f_14%,transparent),transparent_60%),var(--glass)] shadow-(--card-shadow) [&&]:upto-600:px-5.5 [&&]:upto-600:py-6.5 [&&]:upto-1100:grid-cols-[1fr]">
    <div>
      <p className="eyebrow">Your turn</p>
      <h2 className="mt-1.5 mb-3 text-[clamp(34px,5vw,60px)] font-[750] tracking-[-.04em] leading-[1.02]">Build a better season</h2>
      <p>Start from this calendar or a blank one, pick venues on the globe, set rotation slots and drop each race on a weekend. The builder checks every rule as you go.</p>
      <p className="mt-5.5 gap-2.5 flex flex-wrap">
        <Link className="px-4.5 py-2.75 rounded-[14px] border border-transparent inline-flex items-center bg-transparent bg-(image:--tab-ink) text-tab-ink-text no-underline text-[14.5px] font-semibold shadow-(--tab-ink-shadow)" to="/calendar/build" state={{ start }}>Start from {year}</Link>
        <Link className={csBtn} to="/calendar/build" state={{ start: 'blank' }}>Start blank</Link>
        <Link className={csBtn} to="/community">Browse fan calendars</Link>
      </p>
    </div>
    <div className="cs-turn-art gap-1 grid grid-cols-[repeat(var(--n),minmax(0,1fr))] items-end h-22.5" aria-hidden="true" style={{ '--n': n } as CSSProperties}>{Array.from({ length: n }, (_, k) => { const x = at.get(k)
      return <i key={k} className={x ? 'on' : ''} style={x ? { background: zc(x.w) } : undefined}/> })}</div>
  </section>
}
