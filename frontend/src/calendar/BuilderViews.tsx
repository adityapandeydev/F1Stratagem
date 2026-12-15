import { useState, type CSSProperties, type ReactNode } from 'react'
import { Card } from '../ui/Card'
import { Segments } from '../championship/Segments'
import type { BuiltSeason } from '../api/types/calendar-build'
import type { Rules } from '../api/types/calendar-venues'
import { WEEKENDS, inSummer, turn, weekendClimate, weekendLabel, weekendMonth, weekendOrdinal, type CalendarDocument, type Venue } from './builderApi'
import { distanceKm } from './geo'
import { ZONE_COLOUR, tileSize, zone } from './CalendarViews'
import { tip, type TipParts } from '../ui/tip'

const bStepperButton = 'size-9.5 bg-transparent text-ink text-[18px] cursor-pointer first:rounded-l-pill first:rounded-r-none enabled:cursor-pointer disabled:opacity-30 [&&]:disabled:cursor-default [&:nth-of-type(2)]:rounded-r-none [&&]:[&:nth-of-type(2)]:rounded-l-none [.b-stepper:not(:has(>_small))>&]:[&:nth-of-type(2)]:rounded-l-none [.b-stepper:not(:has(>_small))>&]:[&:nth-of-type(2)]:rounded-r-pill'
const bdAct = 'pr-1.5 pl-2.75 py-1 gap-1 rounded-pill border border-line inline-flex items-center text-muted text-[12px] whitespace-nowrap'
const bdActButton = 'px-0.75 bg-transparent text-quiet cursor-pointer text-[14px] hover:text-[#ff5c8a] enabled:cursor-pointer'
const vClimateP = 'm-0 first-of-type:m-0 first-of-type:flex first-of-type:justify-between'
const csTileSmall = 'text-[10.5px] font-bold opacity-90'
const csBlock = 'mt-1.5 row-[3] relative text-center'
const linkClass = 'bg-transparent text-[#8b7cf6] cursor-pointer underline enabled:cursor-pointer'
const bdCellToolsButton = 'size-5.5 rounded-md bg-surface text-muted cursor-pointer text-[12px] enabled:cursor-pointer disabled:opacity-30 [&:not(:disabled)]:hover:text-ink'

export type Race = { circuit: string; weekend: number }
export type View = 'Region' | 'Travel' | 'Climate'
export const letter = (s: number) => String.fromCharCode(65 + s)
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const km = (x: number) => Math.round(x).toLocaleString('en-GB') + ' km'
const kShort = (x: number) => x >= 1000 ? `+${Math.round(x / 1000)}k` : `+${Math.round(x)}`
// a region rather than a town (Kyalami is in Midrand, Long Beach in California): the circuit's own name reads better
const REGIONISH = new Set(['Midrand', 'Nevada', 'California', 'Florida', 'Kent', 'Ontario', 'Quebec', 'Styria', 'Eastern Cape Province', 'New York State', 'Uttar Pradesh', 'Oyama'])
/** A circuit's name without the generic words: "Circuit de Pedralbes" -> "Pedralbes", "Las Vegas Strip Street Circuit" -> "Las Vegas Strip". */
const clean = (n: string) => n
  .replace(/^(Autódromo|Autodromo|Circuito|Circuit)( (Internacional|Internazionale|Nazionale|Park|de|do|da|di|del|of the))*\s+/i, '')
  .replace(/\s+(International\s+)?(Street\s+|Motor\s+)?(Grand Prix Circuit|Circuit|Raceway|Speedway|Park|Autodrome|Autodrom)$/i, '')
const town = (v: Venue) => REGIONISH.has(v.locality) ? clean(v.name) : v.locality || clean(v.name)
let LABELS = new Map<string, string>()
/** Names every venue once per list so each name is unique: the venue raced most recently keeps its town ("Barcelona", "Las Vegas",
 *  "Madrid"); an older venue in the same town goes by its circuit ("Montjuïc", "Pedralbes", "Jarama"), with its last season added
 *  if even that is taken ("Las Vegas (1982)"). */
export function nameVenues(list: Venue[]) {
  const out = new Map<string, string>(), used = new Set<string>()
  for (const v of [...list].sort((a, b) => b.last_season - a.last_season || b.races - a.races)) {
    let n = town(v)
    if (used.has(n)) n = clean(v.name)
    if (used.has(n)) n = `${town(v)} (${v.last_season})`
    used.add(n); out.set(v.id, n)
  }
  LABELS = out
}
/** A venue's short, unique name (see nameVenues). */
export const short = (v?: Venue, fallback = '') => !v ? fallback : LABELS.get(v.id) ?? town(v)
/** A name for a narrow vertical tile: the short name, or the circuit's own name where that is shorter ("Jerez" for Jerez de la
 *  Frontera), and a font size that fits it. */
export function tileName(v: Venue | undefined, fallback: string): { text: string; size: string } {
  let text = short(v, fallback)
  if (v && text.length > 12) { const c = clean(v.name); if (c.length < text.length) text = c }
  return { text, size: tileSize(text) }
}
export const vColour = (v?: Venue) => v ? ZONE_COLOUR[zone(v.country)] : '#5b6170'
const where = (v: Venue | undefined): [number, number] | null => v && v.latitude != null && v.longitude != null ? [v.longitude, v.latitude] : null

/** Route kilometres of races in weekend order. */
export function routeKm(races: Race[], venues: Map<string, Venue>) {
  const s = [...races].sort((a, b) => a.weekend - b.weekend)
  let t = 0
  for (let k = 1; k < s.length; k++) { const a = where(venues.get(s[k - 1].circuit)), b = where(venues.get(s[k].circuit)); if (a && b) t += distanceKm(a, b) }
  return t
}

/** The season line's shape: runs of consecutive race weekends and the longest free run in July-August. */
function shape(weeks: number[]) {
  const runs: number[][] = []
  for (const w of [...weeks].sort((a, b) => a - b)) { const last = runs[runs.length - 1]; if (last && w === last[last.length - 1] + 1) last.push(w); else runs.push([w]) }
  const taken = new Set(weeks), breaks: number[][] = []
  let cur: number[] = []
  WEEKENDS.forEach(w => { if (inSummer(w) && !taken.has(w)) cur.push(w); else { if (cur.length) breaks.push(cur); cur = [] } })
  if (cur.length) breaks.push(cur)
  const longest = breaks.reduce<number[]>((b, x) => x.length > b.length ? x : b, [])
  return { runs, breaks, longest }
}

/** The rules a set of race weeks breaks: four in a row, a rest weekend after a triple taken, the summer break too short. */
function broken(weeks: number[], rules: Rules) {
  const { runs, longest } = shape(weeks)
  const out: ('4x' | 'R' | 'S')[] = []
  if (runs.some(r => r.length > rules.max_in_a_row)) out.push('4x')
  if (runs.some((r, i) => r.length >= rules.max_in_a_row && runs[i + 1] && runs[i + 1][0] - r[r.length - 1] - 1 < rules.rest_after_triple)) out.push('R')
  if (longest.length < rules.summer_break_weekends) out.push('S')
  return out
}

export type Fit = { weekend: number; why: string[]; add: number | null; taken: boolean }
/** Every weekend tried for one venue in a season line: the rules first, then the kilometres it adds to the route. */
export function fitsFor(id: string, races: Race[], venues: Map<string, Venue>, rules: Rules): Fit[] {
  const rest = races.filter(r => r.circuit !== id)
  const at = new Set(rest.map(r => r.weekend)), base = routeKm(rest, venues), v = venues.get(id)
  return WEEKENDS.map(weekend => {
    if (at.has(weekend)) return { weekend, why: [], add: null, taken: true }
    const why: string[] = broken([...rest.map(r => r.weekend), weekend], rules)
    if (weekendClimate(v, weekend)?.status === 'blocked') why.push('C')
    return { weekend, why, add: why.length ? null : routeKm([...rest, { circuit: id, weekend }], venues) - base, taken: false }
  })
}

export type Check = { ok: boolean; text: string; warn?: boolean }
/** A season line against the builder's rules, as chips. */
export function lineChecks(races: Race[], venues: Map<string, Venue>, rules: Rules, toPlace: string[], slotsLeft: number): Check[] {
  const weeks = races.map(r => r.weekend).filter(w => WEEKENDS.includes(w))
  const out: Check[] = []
  if (races.length) {
    const s = [...races].sort((a, b) => a.weekend - b.weekend)
    out.push({ ok: weeks.length === races.length, text: `${weekendLabel(s[0].weekend)} – ${weekendLabel(s[s.length - 1].weekend)}` })
    const b = broken(weeks, rules), { longest } = shape(weeks)
    out.push({ ok: !b.includes('4x'), text: `At most ${rules.max_in_a_row} in a row` })
    out.push({ ok: !b.includes('R'), text: `${rules.rest_after_triple} free after a triple` })
    out.push({ ok: !b.includes('S'), text: `Summer break ${longest.length} week${longest.length === 1 ? '' : 's'}` })
    if (rules.unique_venues) out.push({ ok: new Set(races.map(r => r.circuit)).size === races.length, text: 'No venue twice' })
    const climate = races.map(r => weekendClimate(venues.get(r.circuit), r.weekend))
    const cold = climate.filter(w => w?.status === 'blocked').length, hot = climate.filter(w => w?.status === 'warn').length
    out.push(cold ? { ok: false, text: `${cold} race${cold > 1 ? 's' : ''} on a blocked weekend` } : { ok: true, warn: hot > 0, text: hot ? `Climate checked · ${hot} heat warning${hot > 1 ? 's' : ''}` : 'Climate checked' })
  }
  const total = races.length + toPlace.length + slotsLeft
  if (toPlace.length || slotsLeft) out.push({ ok: false, text: slotsLeft ? `${slotsLeft} slot${slotsLeft > 1 ? 's' : ''} to fill` : `${races.length} of ${total} placed · ${toPlace.join(', ')} to place` })
  return out
}

export function CheckChips({ checks, busy }: { checks: Check[]; busy: boolean }) {
  return <div className="ml-auto gap-2 flex flex-wrap justify-end max-w-[620px] [&&]:upto-1100:ml-0 [&&]:upto-1100:justify-start">{busy && <span className="px-3 py-1.25 rounded-pill border border-line text-[12.5px] whitespace-nowrap text-muted">checking…</span>}
    {checks.map(c => <span key={c.text} className={'px-3 py-1.25 rounded-pill border border-current text-[12.5px] whitespace-nowrap [&.ok]:border-[color-mix(in_srgb,#4ade80_35%,transparent)] [&.ok]:text-[#4ade80] [&.ok]:bg-[color-mix(in_srgb,#4ade80_7%,transparent)] [&&]:[&.warn]:border-[color-mix(in_srgb,#e0a21a_40%,transparent)] [&&]:[&.warn]:text-[#e0a21a] [&&]:[&.warn]:bg-[color-mix(in_srgb,#e0a21a_7%,transparent)] [&&&]:[&.bad]:border-[color-mix(in_srgb,#ff5c8a_40%,transparent)] [&&&]:[&.bad]:text-[#ff5c8a] [&&&]:[&.bad]:bg-[color-mix(in_srgb,#ff5c8a_8%,transparent)] [&&]:light:[&.ok]:text-[#15803d] [&&&]:light:[&.warn]:text-[#a16207] [&&&&]:light:[&.bad]:text-[#be185d] ' + (!c.ok ? 'bad' : c.warn ? 'warn' : 'ok')}>{c.ok ? '✓' : '●'} {c.text}</span>)}</div>
}

/** A number typed (kept within min-max when the field is left) or stepped with − and +. */
export function Stepper({ value, min, max, onChange, label, hint }: { value: number; min: number; max: number; onChange: (v: number) => void; label: string; hint?: string }) {
  const [text, setText] = useState(String(value))
  const [seen, setSeen] = useState(value)
  if (seen !== value) { setSeen(value); setText(String(value)) }
  const commit = (t: string) => {
    const n = Math.round(Number(t))
    if (t.trim() === '' || !Number.isFinite(n)) { setText(String(value)); return }
    const c = Math.min(max, Math.max(min, n))
    setText(String(c))
    if (c !== value) onChange(c)
  }
  const n = Number(text), out = text !== '' && Number.isFinite(n) && (n < min || n > max)
  return <span className="b-stepper rounded-pill border border-line inline-flex items-center w-max relative data-out:border-[color:var(--error,#ff5a5f)]" data-out={out ? '' : undefined}>
    <button className={bStepperButton} type="button" aria-label={`Fewer ${label}`} disabled={value <= min} {...tip(value <= min && { who: `Fewer ${label}`, why: `${min} is the fewest here.` })} onClick={() => onChange(value - 1)}>−</button>
    <input className="py-1 border-x border-x-line w-11.5 bg-transparent text-ink text-center text-[20px] font-light tabular-nums [outline:none] focus:bg-[color-mix(in_oklab,var(--text)_8%,transparent)]" type="text" inputMode="numeric" maxLength={2} aria-label={label} value={text}
      onFocus={e => { const el = e.target; requestAnimationFrame(() => el.select()) }}
      onChange={e => { const t = e.target.value.replace(/[^0-9]/g, ''); setText(t); const v = Number(t); if (t && v >= min && v <= max) onChange(v) }}
      onBlur={e => commit(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') commit((e.target as HTMLInputElement).value); if (e.key === 'ArrowUp' && value < max) { e.preventDefault(); onChange(value + 1) } if (e.key === 'ArrowDown' && value > min) { e.preventDefault(); onChange(value - 1) } }}/>
    <button className={bStepperButton} type="button" aria-label={`More ${label}`} disabled={value >= max} {...tip(value >= max && { who: `More ${label}`, why: `${max} is the most here.` })} onClick={() => onChange(value + 1)}>+</button>
    {hint && <small className="pr-3.5 pl-1 text-quiet text-[12px] whitespace-nowrap">{hint}</small>}
  </span>
}

// ---- the venue list

type Filter = 'all' | 'on' | 'free' | 'recent' | 'historic'
export type Role = { role: 'permanent' | 'rotation' | 'none'; slot?: number; plays?: number }
/** Every venue: search, filters, each row's place in the calendar (permanent, its rotation slot and next year) or a + to add it. */
export function VenueList({ list, picked, placing, rules, role, target, onPick, onAdd, onRemove }: {
  list: Venue[]; picked: string | null; placing: string | null; rules: Rules; role: (id: string) => Role; target: string | null
  onPick: (id: string) => void; onAdd: (id: string) => void; onRemove: (id: string) => void
}) {
  const [q, setQ] = useState(''), [filter, setFilter] = useState<Filter>('all')
  const on = list.filter(x => role(x.id).role !== 'none').length
  // "raced recently" is about the real races, so it counts from today's year (as the API's `recent` does), not the calendar's
  const since = new Date().getUTCFullYear() - rules.recent_years
  const shown = list.filter(x => (filter === 'all' || (filter === 'on' ? role(x.id).role !== 'none' : filter === 'free' ? role(x.id).role === 'none'
    : filter === 'recent' ? x.recent : !x.recent)) && (!q || `${x.name} ${x.locality} ${x.country} ${x.code}`.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => (a.id === picked ? -1 : b.id === picked ? 1 : 0) || b.last_season - a.last_season || a.name.localeCompare(b.name))
  return <Card className="flex flex-col min-h-0 [contain:size] [&&]:upto-1100:[contain:none]">
    <input type="search" className="px-3.5 py-2.25 rounded-pill border border-line w-full box-border bg-ink-3 text-ink last:flex-1 last:min-h-0 last:flex last:flex-col" placeholder={`Search ${list.length} circuits`} value={q} onChange={e => setQ(e.target.value)} aria-label="Search venues"/>
    <div className="mt-3 mb-1.5 gap-1.5 flex flex-wrap last:flex-1 last:min-h-0 last:flex last:flex-col" role="group" aria-label="Show">
      {([['all', 'All'], ['on', `On calendar ${on}`], ['free', 'Free'], ['recent', `Raced since ${since}`], ['historic', 'Historical']] as [Filter, string][]).map(([k, l]) =>
        <button className="px-3 py-1.5 rounded-pill border border-line text-[12.5px] bg-transparent bg-none text-muted cursor-pointer enabled:cursor-pointer aria-pressed:border-(color:--tab-ink) aria-pressed:bg-transparent aria-pressed:bg-(image:--tab-ink) aria-pressed:text-tab-ink-text" key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)}>{l}</button>)}
    </div>
    <p className="mx-0.5 mt-1 mb-2 text-quiet text-[12.5px] last:flex-1 last:min-h-0 last:flex last:flex-col">{target ? <>Next pick goes into <b className="text-ink font-[650]">{target}</b></> : 'Every slot is filled: take a venue out to add another.'}</p>
    <ul className="bd-list gap-1 overflow-y-auto flex-[1_1_0] min-h-65 grid content-start [scrollbar-width:none] [mask-image:linear-gradient(180deg,#000_calc(100%_-_36px),transparent)] last:flex-1 last:min-h-0 last:flex last:flex-col upto-1100:max-h-[440px] [&::-webkit-scrollbar]:hidden">{shown.map(x => { const r = role(x.id), sel = x.id === picked
      return <li key={x.id} className={`pr-2.5 gap-2.5 rounded-xl border border-transparent grid grid-cols-[1fr_auto] items-center [&.on]:border-[color-mix(in_srgb,#ff5c8a_55%,transparent)] ${sel ? 'on' : ''}`}>
        <button type="button" className="px-3 py-2.25 gap-3 grid grid-cols-[10px_1fr] items-center text-left bg-transparent text-ink cursor-pointer enabled:cursor-pointer" aria-current={sel ? 'true' : undefined} onClick={() => onPick(x.id)}>
          <i className="size-2.25 rounded-circle" style={{ background: vColour(x) }}/>
          <span className="gap-px grid"><b className="text-[14px] font-semibold">{short(x)}<em className="ml-2 not-italic text-quiet text-[10.5px] font-bold tracking-[.08em]">{x.code}</em></b><small className="text-muted text-[12px]">{x.name}</small><small className="text-quiet text-[12px]">{r.role === 'rotation' ? `slot ${letter(r.slot!)} · races in Year ${r.plays}` : r.role === 'permanent' ? `${x.country} · every season`
            : `${x.country} · ${x.last_season >= since ? 'raced' : 'last raced'} ${x.last_season}`}</small></span>
        </button>
        {x.id === placing ? <span className="px-2.75 py-1 gap-1 rounded-pill border border-[color-mix(in_srgb,#ff5c8a_60%,transparent)] inline-flex items-center text-ink text-[12px] whitespace-nowrap">Placing ↓</span>
          : r.role === 'rotation' ? <span className={bdAct}>slot {letter(r.slot!)}<button className={bdActButton} type="button" aria-label={`Take ${x.name} out`} onClick={() => onRemove(x.id)}>×</button></span>
          : r.role === 'permanent' ? <span className={bdAct}>permanent<button className={bdActButton} type="button" aria-label={`Take ${x.name} out`} onClick={() => onRemove(x.id)}>×</button></span>
          : <button type="button" className="size-7 rounded-lg border border-line bg-transparent text-ink text-[16px] cursor-pointer enabled:cursor-pointer disabled:opacity-35 [&&]:disabled:cursor-not-allowed [&:not(:disabled)]:hover:border-muted" disabled={!target} aria-label={`Add ${x.name}`} {...tip(target ? `Add to ${target}` : { who: 'Cannot add', why: 'Every slot is filled.' })} onClick={() => onAdd(x.id)}>+</button>}
      </li> })}
      {shown.length === 0 && <li className="pr-2.5 gap-2.5 rounded-xl border border-transparent text-quiet text-[13px] leading-[40px] grid grid-cols-[1fr_auto] items-center list-none">No venue matches.</li>}
    </ul>
  </Card>
}

/** The venue's climate over the racing season (March to mid-December), weekend by weekend. */
export function ClimateStrip({ v }: { v: Venue }) {
  if (!v.climate.length) return null
  return <div className="gap-0.75 grid">
    <div className="gap-px grid grid-cols-[repeat(42,1fr)] h-3.5">{v.climate.map(w => <i className="rounded-[2px] bg-[color-mix(in_oklab,#4ade80_45%,var(--line))] data-[s=warn]:bg-[#f5a524] [&&]:data-[s=blocked]:bg-[#60a5fa]" key={w.weekend} data-s={w.status}
      {...tip({ who: weekendLabel(w.weekend), rows: [['Typical top', `${w.tmax_median.toFixed(0)} °C`], ['Days with rain', `${Math.round(w.rain_day_share * 100)} %`]], foot: w.why.join(' · ') || undefined })}/>)}</div>
    <p className={`muted small ${vClimateP}`}><span>Mar</span><span>Jun</span><span>Sep</span><span>Dec</span></p>
    <p className={`muted small ${vClimateP}`}>Climate of 30 years (1996-2025).{' '}
      <i className="size-2.25 rounded-[2px] inline-block align-[-1px] bg-[#60a5fa]"/> snow or freezing: blocked · <i className="warn size-2.25 rounded-[2px] inline-block align-[-1px] bg-[#f5a524]"/> heat warning</p>
  </div>
}

/** The picked venue over the globe: what it is, its climate, how many weekends of the shown season it fits and the best one. */
export function PickCard({ v, r, fits, year, target, onAdd, onRemove, onPlace, onClose }: {
  v: Venue; r: Role; fits: Fit[] | null; year: number; target: string | null
  onAdd: () => void; onRemove: () => void; onPlace: (() => void) | null; onClose: () => void }) {
  const ok = fits?.filter(f => f.add != null) ?? []
  const best = ok.reduce<Fit | null>((b, f) => !b || f.add! < b.add! ? f : b, null)
  const blocked = v.climate.filter(w => w.status === 'blocked').length, warn = v.climate.filter(w => w.status === 'warn').length
  return <div className="px-4 pt-3.5 pb-4 right-[2%] bottom-[4%] gap-2 rounded-[14px] border border-[color-mix(in_srgb,#ff5c8a_55%,var(--line))] absolute w-[min(330px,62%)] z-2 bg-[color-mix(in_srgb,var(--surface)_88%,transparent)] [backdrop-filter:blur(10px)] [box-shadow:0_18px_50px_rgba(0,0,0,.35)] grid upto-640:mt-2.5 [&&]:upto-640:static [&&]:upto-640:w-auto" role="dialog" aria-label={v.name}>
    <button type="button" className="right-2 top-2 size-6.5 rounded-circle absolute bg-transparent text-muted text-[18px] cursor-pointer hover:bg-ink-8 hover:text-ink enabled:cursor-pointer" aria-label="Close" onClick={onClose}>×</button>
    <p className="pr-5.5 gap-2.5 flex items-center justify-between"><small className="text-[#ff5c8a] text-[11px] font-[750] tracking-[.18em] uppercase">{r.role === 'none' ? 'Picking' : r.role === 'permanent' ? 'Permanent' : `Slot ${letter(r.slot!)}`}</small>
      <em className="px-2 py-0.5 rounded-md border border-[color-mix(in_srgb,#ffd60a_55%,transparent)] not-italic text-[10.5px] font-[750] tracking-[.08em] uppercase text-[#ffd60a] light:text-[#a16207]">{v.recent ? `raced ${v.last_season}` : `last raced ${v.last_season}`}</em></p>
    <h3 className="text-[20px]">{short(v)}</h3>
    <p className="text-muted text-[13px] leading-[1.45]">{v.name} · {v.country} · {v.races} championship race{v.races === 1 ? '' : 's'}{v.length_km ? ` · ${v.length_km.toFixed(3)} km` : ''}.
      Races on its {v.last_season} layout, at its last start time · climate {blocked ? `blocked on ${blocked} weekend${blocked > 1 ? 's' : ''}` : 'OK'} March to December{warn ? `, heat warnings in ${warn}` : ''}.</p>
    <ClimateStrip v={v}/>
    {fits && <p className="text-[13.5px]"><b>{ok.length} weekend{ok.length === 1 ? '' : 's'} of Year {year} fit.</b>{best && <> Best: {weekendLabel(best.weekend)}, adds {km(best.add!)}</>}</p>}
    <p className="mt-0.5 gap-1.5 flex flex-wrap">
      {r.role === 'none' ? <button type="button" className="b-btn border-(color:--tab-ink) bg-transparent bg-(image:--tab-ink) text-tab-ink-text [box-shadow:var(--tab-ink-shadow,none)] [&:not(:disabled)]:hover:border-muted" disabled={!target} onClick={onAdd}>{target ? `Add to ${target}` : 'Every slot is filled'}</button>
        : <button type="button" className="b-btn" onClick={onRemove}>Take it out</button>}
      {onPlace && <button type="button" className="b-btn" onClick={onPlace}>Choose its weekend ↓</button>}
    </p>
  </div>
}

// ---- the season line

/** One season of the calendar as a tile per weekend: rounds by region, travel or climate; rotation venues dashed with their slot;
 *  doubles, triples and the summer break marked. When editable, a round moves by dragging it, or by clicking it and then a
 *  free weekend; with a venue being placed, every free weekend shows whether it fits and what it adds. */
export function LineStrip({ races, venues, built, editable, slotOf, view, moving, setMoving, onChange, rules, toPlace }: {
  races: Race[]; venues: Map<string, Venue>; built: BuiltSeason | null; editable: boolean; slotOf: (id: string) => number | null
  view: View; moving: string | null; setMoving: (id: string | null) => void; onChange?: (races: Race[]) => void; rules: Rules; toPlace: string[]
}) {
  const at = new Map(races.map(r => [r.weekend, r.circuit]))
  const { runs, longest } = shape(races.map(r => r.weekend).filter(w => WEEKENDS.includes(w)))
  const route = built?.user ?? built?.best ?? null
  const info = new Map((route?.races ?? []).map(r => [r.circuit, r]))
  const order = [...races].sort((a, b) => a.weekend - b.weekend).map(r => r.circuit)
  const fits = moving && editable ? fitsFor(moving, races, venues, rules) : null
  const okFits = fits?.filter(f => f.add != null) ?? []
  const best = okFits.reduce<Fit | null>((b, f) => !b || f.add! < b.add! ? f : b, null)
  const maxKm = Math.max(1, ...(route?.races ?? []).map(r => r.leg_km))
  const place = (id: string, weekend: number) => {
    const f = fitsFor(id, races, venues, rules)[weekend - 1]
    if (!editable || !onChange || f.taken || f.why.includes('C')) return
    onChange([...races.filter(r => r.circuit !== id), { circuit: id, weekend }].sort((a, b) => a.weekend - b.weekend))
    setMoving(null)
  }
  const months: { m: string; w: number }[] = []
  WEEKENDS.forEach(w => { const m = MON[weekendMonth(w)]; if (!months.length || months[months.length - 1].m !== m) months.push({ m, w }) })
  const colourOf = (id: string, weekend: number) => {
    const v = venues.get(id)
    if (view === 'Region') return vColour(v)
    if (view === 'Travel') { const t = (info.get(id)?.leg_km ?? 0) / maxKm; return `color-mix(in srgb, #ff7a3d ${Math.round(15 + t * 85)}%, #2b3140)` }
    const c = weekendClimate(v, weekend)
    return !c ? '#5b6170' : c.status === 'blocked' ? '#e5484d' : c.status === 'warn' ? '#e0a21a' : '#14b89a'
  }
  const codes: Record<string, string> = { '4x': '4×', R: 'R', S: 'S', C: 'C' }
  const mv = moving ? venues.get(moving) : undefined
  const prev = best ? order.filter(id => id !== moving).map(id => races.find(r => r.circuit === id)!).filter(r => r.weekend < best.weekend).pop() : undefined
  const next = best ? order.filter(id => id !== moving).map(id => races.find(r => r.circuit === id)!).find(r => r.weekend > best.weekend) : undefined
  return <>
    <div className="pb-1 overflow-x-auto"><div className="gap-x-1.25 gap-y-1.5 grid grid-cols-[repeat(var(--n),minmax(22px,1fr))] min-w-[760px] grid-rows-[auto_128px_auto_auto]" style={{ '--n': WEEKENDS.length } as CSSProperties}>
      {months.map(m => <span key={m.m} className="row-[1] text-quiet text-[11px] font-bold tracking-[.12em] uppercase whitespace-nowrap" style={{ gridColumn: m.w }}>{m.m}</span>)}
      {WEEKENDS.map(w => { const id = at.get(w)
        if (!id) { const f = fits?.[w - 1]
          const open = f && !f.taken && !f.why.includes('C')
          return <span key={w} className={'pt-1.5 pb-1.75 rounded-[9px] row-[2] relative h-32 grid grid-rows-[auto_1fr_auto] justify-items-center bg-ink-4 content-end [&.no]:opacity-55 [&.fit]:cursor-pointer [&.fit]:[box-shadow:inset_0_0_0_1.5px_color-mix(in_srgb,#4ade80_55%,transparent)] [&.risky]:cursor-pointer' + (moving && f ? (f.add != null ? ' fit' : open ? ' risky' : ' no') : '')} style={{ gridColumn: w }}
            {...tip(!f ? weekendLabel(w) : f.add != null ? { who: weekendLabel(w), big: `+${km(f.add)}`, say: 'it fits here' } : !f.why.length ? weekendLabel(w)
              : { who: weekendLabel(w), why: f.why.map(x => x === '4x' ? 'four in a row' : x === 'R' ? 'takes a rest weekend after a triple' : x === 'S' ? 'summer break too short' : 'climate blocks this week').join(', ') })}
            onDragOver={e => { if (editable && open) e.preventDefault() }} onDrop={e => { e.preventDefault(); place(e.dataTransfer.getData('text/plain'), w) }}
            onClick={() => { if (moving && open) place(moving, w) }}><small className="row-[3] text-quiet text-[10px]">{weekendOrdinal(w)}</small></span> }
        const v = venues.get(id), slot = slotOf(id), r = info.get(id)
        const about: TipParts = { who: `R${order.indexOf(id) + 1} ${v?.name ?? id}`, side: slot != null ? `rotation slot ${letter(slot)}` : 'permanent', text: weekendLabel(w),
          foot: r?.leg_km ? `${km(r.leg_km)} from the previous race` : undefined, flag: r?.warnings?.join(' · ') || undefined }
        return <button key={w} type="button" className={`cs-tile pt-1.5 pb-1.75 rounded-[9px] row-[2] relative h-32 grid grid-rows-[auto_1fr_auto] justify-items-center bg-transparent bg-[linear-gradient(180deg,var(--c),color-mix(in_srgb,var(--c)_62%,#000))] text-white cursor-pointer enabled:cursor-pointer [&.rot]:[box-shadow:inset_0_0_0_1.5px_transparent] [&.rot]:[outline:1.5px_dashed_color-mix(in_srgb,#fff_70%,transparent)] [&.rot]:-outline-offset-3 [&.moving]:opacity-55 data-warn:after:right-1 data-warn:after:bottom-1 data-warn:after:size-1.5 data-warn:after:rounded-circle data-warn:after:absolute data-warn:after:bg-[#ffd60a] data-warn:after:bg-none data-warn:after:content-[''] [&&]:[&.moving]:[outline:2px_dashed_#ff5c8a] [&&]:[&.moving]:outline-offset-2` + (slot != null ? ' rot' : '') + (moving === id ? ' moving' : '')} draggable={editable}
          style={{ gridColumn: w, '--c': colourOf(id, w) } as CSSProperties} {...tip(about)} data-warn={r?.warnings?.length ? '' : undefined}
          onDragStart={e => { e.dataTransfer.setData('text/plain', id); setMoving(id) }} onDragEnd={() => setMoving(null)}
          onClick={() => { if (editable) setMoving(moving === id ? null : id) }}>
          {slot != null && <i className="left-[50%] -top-2 size-4 rounded-circle absolute transform-[translateX(-50%)] bg-white text-[#111] not-italic text-[9px] font-extrabold grid items-center justify-items-center [box-shadow:0_0_0_2px_var(--canvas,#000)]">{letter(slot)}</i>}
          <small className={csTileSmall}>{order.indexOf(id) + 1}</small>{(t => <b className="overflow-hidden [writing-mode:vertical-rl] transform-[rotate(180deg)] text-[13px] font-[750] tracking-[.01em] whitespace-nowrap self-center max-h-21" style={{ fontSize: t.size }}>{t.text}</b>)(tileName(v, id))}<small className={csTileSmall}>{weekendOrdinal(w)}</small>
        </button> })}
      {runs.filter(r => r.length > 1).map(r => <span key={'r' + r[0]} className={csBlock} style={{ gridColumn: `${r[0]} / ${r[r.length - 1] + 1}` }}><i className="mx-1 rounded-t-none rounded-b-[5px] border-x-[1.5px] border-t-0 border-b-[1.5px] border-muted block h-1.75 opacity-70"/><small className="text-muted text-[11px]">{r.length === 2 ? 'double' : r.length === 3 ? 'triple' : `${r.length} in a row`}</small></span>)}
      {longest.length > 0 && <span className={`${csBlock} bd-break` + (longest.length < rules.summer_break_weekends ? ' short' : '')} style={{ gridColumn: `${longest[0]} / ${longest[longest.length - 1] + 1}` }}><i className="mx-1 rounded-t-none rounded-b-[5px] border-x-[1.5px] border-t-0 border-b-[1.5px] border-[#e0a21a] block h-1.75 opacity-70 [.bd-break.short_&]:border-[#ff5c8a]"/><small className="text-[#e0a21a] text-[11px] [.bd-break.short_&]:text-[#ff5c8a]">summer break · {longest.length} week{longest.length > 1 ? 's' : ''}</small></span>}
      {fits && fits.map(f => f.taken ? <span key={'f' + f.weekend} className="mt-2.5 overflow-hidden rounded-[7px] row-[4] h-7.5 grid items-center justify-items-center text-[10.5px] font-[750] whitespace-nowrap bg-ink-4" style={{ gridColumn: f.weekend }}/>
        : <span key={'f' + f.weekend} className={'mt-2.5 overflow-hidden rounded-[7px] row-[4] h-7.5 grid items-center justify-items-center text-[10.5px] font-[750] whitespace-nowrap [&.no]:text-[#ff5c8a] [&.no]:bg-transparent [&.no]:bg-[repeating-linear-gradient(135deg,color-mix(in_srgb,#ff5c8a_22%,transparent)_0_2px,transparent_2px_6px)] [&.no]:[box-shadow:inset_0_0_0_1px_color-mix(in_srgb,#ff5c8a_35%,transparent)] [&.ok]:cursor-pointer [&&]:[&.ok]:text-white [&&]:[&.ok]:bg-[color-mix(in_srgb,#22c55e_var(--t,50%),#10231a)] [&&]:[&.ok]:bg-none [&&]:[&.best]:bg-none [&&]:[&.best]:[box-shadow:0_0_18px_color-mix(in_srgb,#4ade80_60%,transparent)] [&&&]:[&.best]:text-[#062b14] [&&&]:[&.best]:bg-[#4ade80] [&&]:[&.no:has(+_*)]:cursor-default' + (f.add != null ? ' ok' : ' no') + (f === best ? ' best' : '')} style={{ gridColumn: f.weekend, ...(f.add != null ? { '--t': `${Math.round(30 + 70 * (1 - f.add / Math.max(1, ...okFits.map(x => x.add!))))}%` } : {}) } as CSSProperties}
          onClick={() => { if (f.add != null || !f.why.includes('C')) place(moving!, f.weekend) }}>{f.add != null ? kShort(f.add) : f.why.map(w => codes[w]).join(' ')}</span>)}
    </div></div>
    {fits && mv && <div className="mt-4 gap-2.5 grid text-[13.5px] text-muted">
      <p className="leading-[1.55]"><b className="mr-2.5 text-[#ff5c8a] text-[11.5px] tracking-[.16em] uppercase">Where {short(mv)} fits</b> every free weekend tried: the rules first, then the kilometres it adds to the route. Click a weekend to place it.
        {best && <> <b className="text-[#4ade80] light:text-[#15803d]">Best · {weekendLabel(best.weekend)}</b>: {[prev && (short(venues.get(prev.circuit), prev.circuit)), short(mv), next && (short(venues.get(next.circuit), next.circuit))].filter(Boolean).join(' → ')} · +{km(best.add!)}.</>}
        {okFits.length > 1 && <> Also fits: {[...okFits].sort((a, b) => a.add! - b.add!).slice(1, 3).map(f => `${weekendLabel(f.weekend)} (+${km(f.add!)})`).join(', ')}.</>}
        {!okFits.length && ' No free weekend keeps every rule: move another round first.'}</p>
      <p className="gap-x-5.5 gap-y-1.5 leading-[1.55] flex flex-wrap text-[12.5px]"><span><b className="mr-1 text-[#ff5c8a]">4×</b> would make four races in a row</span><span><b className="mr-1 text-[#ff5c8a]">R</b> takes a rest weekend after a triple-header</span>
        <span><b className="mr-1 text-[#ff5c8a]">S</b> leaves fewer than {rules.summer_break_weekends} free weekends in July–August</span><span><b className="mr-1 text-[#ff5c8a]">C</b> climate blocks the week (snow or freezing)</span>
        <span>{races.some(r => r.circuit === moving) && onChange ? <button type="button" className={linkClass} onClick={() => { onChange(races.filter(r => r.circuit !== moving)); setMoving(null) }}>take it off its weekend</button> : null}
          {' '}<button type="button" className={linkClass} onClick={() => setMoving(null)}>cancel</button></span></p>
    </div>}
    {editable && toPlace.length > 0 && !moving && <p className="mt-3.5 gap-2 flex flex-wrap items-center"><small className="text-muted">No weekend yet:</small>{toPlace.map(id => <button key={id} type="button" className="b-btn" onClick={() => setMoving(id)}>{short(venues.get(id), id)} · place it ↓</button>)}</p>}
  </>
}

/** The regions, rotation, sprint-free key under the strip. */
export function StripKey({ view, venues }: { view: View; venues: Venue[] }) {
  const zones = [...new Set(venues.map(v => zone(v.country)))]
  return <p className="cs-key mt-3.5 gap-x-4.5 gap-y-1.5 flex flex-wrap text-muted text-[12.5px]">{view === 'Region' ? zones.map(z => <span key={z}><i style={{ background: ZONE_COLOUR[z] }}/>{z}</span>)
    : view === 'Travel' ? <span><i className="w-15 bg-transparent bg-[linear-gradient(90deg,color-mix(in_srgb,#ff7a3d_15%,#2b3140),#ff7a3d)]"/>distance from the race before: short hop to longest leg</span>
    : <><span><i style={{ background: '#14b89a' }}/>fine</span><span><i style={{ background: '#e0a21a' }}/>heat warning</span><span><i style={{ background: '#e5484d' }}/>blocked (snow or freezing)</span></>}
    <span><i className="border-[1.5px] border-muted border-dashed bg-transparent"/>rotation venue, with its slot</span><span><i className="bg-transparent bg-[repeating-linear-gradient(135deg,var(--muted)_0_2px,transparent_2px_4px)]"/>free weekend</span></p>
}

export function ViewSwitch({ view, setView }: { view: View; setView: (v: View) => void }) {
  return <Segments label="Colour by" options={['Region', 'Travel', 'Climate'] as const} value={view} change={setView}/>
}

// ---- rotation

/** The rotation slots as a table: a row per slot, a column per year of the cycle, the venue racing there; click to fill or change. */
export function RotationTable({ doc, years, shown, venues, active, raceOf, onCell, onClear, onMove, permanent }: {
  doc: CalendarDocument; years: number[]; shown: number; venues: Map<string, Venue>; active: { s: number; k: number } | null
  raceOf: (id: string) => { weekend: number; round: number } | null; onCell: (s: number, k: number) => void; onClear: (s: number, k: number) => void
  onMove: (s: number, k: number, by: -1 | 1) => void; permanent: ReactNode }) {
  return <div className="gap-x-9 gap-y-5 grid grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] items-start [&&]:upto-1100:grid-cols-[1fr]">
    {doc.rotations.length ? <div className="bd-rot gap-3 grid grid-cols-[150px_repeat(var(--n),minmax(0,1fr))] items-center [&&]:upto-640:gap-2 [&&]:upto-640:grid-cols-[96px_repeat(var(--n),minmax(0,1fr))]" style={{ '--n': years.length } as CSSProperties}>
      <span/>{years.map(y => <small key={y} className={y === shown ? 'on' : ''}>Year {y}</small>)}
      {doc.rotations.map((r, s) => { const now = r[turn(shown, r.length)], race = now ? raceOf(now) : null
        return [<p key={'h' + s} className="gap-0.5 grid"><b className="text-[14px]">Slot {letter(s)}</b><small className="text-quiet text-[12px]">{race ? `Round ${race.round} · ${weekendLabel(race.weekend)}` : now ? 'no weekend yet' : 'empty'}</small>
          <small className={`text-quiet text-[12px] [&.three]:text-[#ff5c8a] ${r.length === 3 ? 'three' : ''}`}>{r.length} venues · every {r.length === 2 ? 'other' : r.length === 3 ? 'third' : `${r.length}th`} year</small></p>,
        ...years.map(y => { const k = turn(y, r.length), id = r[k], v = venues.get(id)
          const on = active?.s === s && active.k === k
          return <span key={s + '-' + y} className={'bd-cell relative block' + (y === shown ? ' now' : '') + (on ? ' target' : '') + (id ? '' : ' empty')} style={{ '--c': vColour(v) } as CSSProperties}>
            <button className="px-3 py-2.75 truncate rounded-[10px] border-r border-l-3 border-y border-r-line border-l-(color:--c) border-y-line w-full box-border text-left bg-ink-2 text-muted text-[13.5px] [font-weight:inherit] cursor-pointer enabled:cursor-pointer [.bd-cell.now>&]:bg-ink-6 [.bd-cell.now>&]:text-ink [.bd-cell.now>&]:font-[650] [.bd-cell.empty>&]:border-l-line [.bd-cell.empty>&]:border-dashed [.bd-cell.target>&]:[outline:2px_dashed_#ff5c8a] [.bd-cell.target>&]:outline-offset-1" type="button" onClick={() => onCell(s, k)} {...tip(id ? { who: v?.name, side: `slot ${letter(s)}, place ${k + 1}`, text: `Races in Year ${k + 1}, then every ${r.length} years.` } : 'Empty: click, then pick a venue')}>{v ? short(v) : <i className="[.bd-cell.empty_&]:text-quiet">{on ? 'pick a venue' : 'empty'}</i>}</button>
            {id && years.find(x => turn(x, r.length) === k) === y && <span className="right-1.5 top-[50%] gap-px absolute transform-[translateY(-50%)] flex opacity-0 transition-[opacity] [.bd-cell:hover_&]:opacity-100 [.bd-cell:focus-within_&]:opacity-100">
              <button className={bdCellToolsButton} type="button" disabled={k === 0} aria-label="Race a year earlier in the cycle" {...tip(k === 0 && { who: 'A year earlier', why: 'It already races first in the cycle.' })} onClick={() => onMove(s, k, -1)}>←</button>
              <button className={bdCellToolsButton} type="button" disabled={k === r.length - 1} aria-label="Race a year later in the cycle" {...tip(k === r.length - 1 && { who: 'A year later', why: 'It already races last in the cycle.' })} onClick={() => onMove(s, k, 1)}>→</button>
              <button className={bdCellToolsButton} type="button" aria-label={`Empty this place (${v?.name})`} onClick={() => onClear(s, k)}>×</button></span>}
          </span> })]
      })}
    </div> : <p className="muted">No rotation slots: add them in the shape above.</p>}
    {permanent}
  </div>
}
