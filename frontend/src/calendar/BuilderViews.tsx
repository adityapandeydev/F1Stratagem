import { useState, type CSSProperties, type ReactNode } from 'react'
import { Card } from '../ui/Card'
import { Segments } from '../championship/Segments'
import type { BuiltSeason } from '../api/types/calendar-build'
import type { Rules } from '../api/types/calendar-venues'
import { climateWeek, seasonSundays, weekLabel, type CalendarDocument, type Venue } from './builderApi'
import { distanceKm } from './geo'
import { ZONE_COLOUR, tileSize, zone } from './CalendarViews'

export type Race = { circuit: string; date: string }
export type View = 'Region' | 'Travel' | 'Climate'
export const letter = (s: number) => String.fromCharCode(65 + s)
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const km = (x: number) => Math.round(x).toLocaleString('en-GB') + ' km'
const kShort = (x: number) => x >= 1000 ? `+${Math.round(x / 1000)}k` : `+${Math.round(x)}`
const day = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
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

/** Route kilometres of races in date order. */
export function routeKm(races: Race[], venues: Map<string, Venue>) {
  const s = [...races].sort((a, b) => a.date.localeCompare(b.date))
  let t = 0
  for (let k = 1; k < s.length; k++) { const a = where(venues.get(s[k - 1].circuit)), b = where(venues.get(s[k].circuit)); if (a && b) t += distanceKm(a, b) }
  return t
}

/** The season line's shape: runs of consecutive race weeks and the longest free run in July-August. */
function shape(weeks: number[], sundays: string[]) {
  const runs: number[][] = []
  for (const w of [...weeks].sort((a, b) => a - b)) { const last = runs[runs.length - 1]; if (last && w === last[last.length - 1] + 1) last.push(w); else runs.push([w]) }
  const taken = new Set(weeks), breaks: number[][] = []
  let cur: number[] = []
  sundays.forEach((d, k) => { const summer = d.slice(5, 7) === '07' || d.slice(5, 7) === '08'
    if (summer && !taken.has(k)) cur.push(k); else { if (cur.length) breaks.push(cur); cur = [] } })
  if (cur.length) breaks.push(cur)
  const longest = breaks.reduce<number[]>((b, x) => x.length > b.length ? x : b, [])
  return { runs, breaks, longest }
}

/** The rules a set of race weeks breaks: four in a row, a rest weekend after a triple taken, the summer break too short. */
function broken(weeks: number[], sundays: string[], rules: Rules) {
  const { runs, longest } = shape(weeks, sundays)
  const out: ('4x' | 'R' | 'S')[] = []
  if (runs.some(r => r.length > rules.max_in_a_row)) out.push('4x')
  if (runs.some((r, i) => r.length >= rules.max_in_a_row && runs[i + 1] && runs[i + 1][0] - r[r.length - 1] - 1 < rules.rest_after_triple)) out.push('R')
  if (longest.length < rules.summer_break_weekends) out.push('S')
  return out
}

export type Fit = { k: number; date: string; why: string[]; add: number | null; taken: boolean }
/** Every weekend tried for one venue in a season line: the rules first, then the kilometres it adds to the route. */
export function fitsFor(id: string, year: number, races: Race[], venues: Map<string, Venue>, rules: Rules): Fit[] {
  const sundays = seasonSundays(year), rest = races.filter(r => r.circuit !== id)
  const at = new Set(rest.map(r => r.date)), base = routeKm(rest, venues), c = venues.get(id)?.climate
  return sundays.map((d, k) => {
    if (at.has(d)) return { k, date: d, why: [], add: null, taken: true }
    const w = c?.[climateWeek(d) - 1]
    const why: string[] = broken([...rest.map(r => sundays.indexOf(r.date)), k], sundays, rules)
    if (w?.status === 'blocked') why.push('C')
    return { k, date: d, why, add: why.length ? null : routeKm([...rest, { circuit: id, date: d }], venues) - base, taken: false }
  })
}

export type Check = { ok: boolean; text: string; warn?: boolean }
/** A season line against the builder's rules, as chips. */
export function lineChecks(year: number, races: Race[], venues: Map<string, Venue>, rules: Rules, toPlace: string[], slotsLeft: number): Check[] {
  const sundays = seasonSundays(year), weeks = races.map(r => sundays.indexOf(r.date)).filter(k => k >= 0)
  const out: Check[] = []
  if (races.length) {
    const s = [...races].sort((a, b) => a.date.localeCompare(b.date))
    out.push({ ok: weeks.length === races.length, text: `Season ${day(s[0].date)} – ${day(s[s.length - 1].date)}` })
    const b = broken(weeks, sundays, rules), { longest } = shape(weeks, sundays)
    out.push({ ok: !b.includes('4x'), text: `At most ${rules.max_in_a_row} in a row` })
    out.push({ ok: !b.includes('R'), text: `${rules.rest_after_triple} free after a triple` })
    out.push({ ok: !b.includes('S'), text: `Summer break ${longest.length} week${longest.length === 1 ? '' : 's'}` })
    if (rules.unique_venues) out.push({ ok: new Set(races.map(r => r.circuit)).size === races.length, text: 'No venue twice' })
    const climate = races.map(r => venues.get(r.circuit)?.climate?.[climateWeek(r.date) - 1])
    const cold = climate.filter(w => w?.status === 'blocked').length, hot = climate.filter(w => w?.status === 'warn').length
    out.push(cold ? { ok: false, text: `${cold} race${cold > 1 ? 's' : ''} in a blocked week` } : { ok: true, warn: hot > 0, text: hot ? `Climate checked · ${hot} heat warning${hot > 1 ? 's' : ''}` : 'Climate checked' })
  }
  const total = races.length + toPlace.length + slotsLeft
  if (toPlace.length || slotsLeft) out.push({ ok: false, text: slotsLeft ? `${slotsLeft} slot${slotsLeft > 1 ? 's' : ''} to fill` : `${races.length} of ${total} placed · ${toPlace.join(', ')} to place` })
  return out
}

export function CheckChips({ checks, busy }: { checks: Check[]; busy: boolean }) {
  return <div className="bd-checks">{busy && <span className="bd-chip wait">checking…</span>}
    {checks.map(c => <span key={c.text} className={'bd-chip ' + (!c.ok ? 'bad' : c.warn ? 'warn' : 'ok')}>{c.ok ? '✓' : '●'} {c.text}</span>)}</div>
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
  return <span className="b-stepper" data-out={out ? '' : undefined}>
    <button type="button" aria-label={`Fewer ${label}`} disabled={value <= min} onClick={() => onChange(value - 1)}>−</button>
    <input type="text" inputMode="numeric" maxLength={2} aria-label={label} value={text}
      onFocus={e => { const el = e.target; requestAnimationFrame(() => el.select()) }}
      onChange={e => { const t = e.target.value.replace(/[^0-9]/g, ''); setText(t); const v = Number(t); if (t && v >= min && v <= max) onChange(v) }}
      onBlur={e => commit(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') commit((e.target as HTMLInputElement).value); if (e.key === 'ArrowUp' && value < max) { e.preventDefault(); onChange(value + 1) } if (e.key === 'ArrowDown' && value > min) { e.preventDefault(); onChange(value - 1) } }}/>
    <button type="button" aria-label={`More ${label}`} disabled={value >= max} onClick={() => onChange(value + 1)}>+</button>
    {hint && <small>{hint}</small>}
  </span>
}

// ---- the venue list

type Filter = 'all' | 'on' | 'free' | 'recent' | 'historic'
export type Role = { role: 'permanent' | 'rotation' | 'none'; slot?: number; plays?: number }
/** Every venue: search, filters, each row's place in the calendar (permanent, its rotation slot and next season) or a + to add it. */
export function VenueList({ list, picked, placing, rules, role, target, onPick, onAdd, onRemove, year }: {
  list: Venue[]; picked: string | null; placing: string | null; rules: Rules; role: (id: string) => Role; target: string | null
  onPick: (id: string) => void; onAdd: (id: string) => void; onRemove: (id: string) => void; year: number
}) {
  const [q, setQ] = useState(''), [filter, setFilter] = useState<Filter>('all')
  const on = list.filter(x => role(x.id).role !== 'none').length
  const since = year - rules.recent_years
  const shown = list.filter(x => (filter === 'all' || (filter === 'on' ? role(x.id).role !== 'none' : filter === 'free' ? role(x.id).role === 'none'
    : filter === 'recent' ? x.recent : !x.recent)) && (!q || `${x.name} ${x.locality} ${x.country} ${x.code}`.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => (a.id === picked ? -1 : b.id === picked ? 1 : 0) || b.last_season - a.last_season || a.name.localeCompare(b.name))
  return <Card className="bd-venues">
    <input type="search" className="bd-search" placeholder={`Search ${list.length} circuits`} value={q} onChange={e => setQ(e.target.value)} aria-label="Search venues"/>
    <div className="bd-filters" role="group" aria-label="Show">
      {([['all', 'All'], ['on', `On calendar ${on}`], ['free', 'Free'], ['recent', `Raced since ${since}`], ['historic', 'Historical']] as [Filter, string][]).map(([k, l]) =>
        <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)}>{l}</button>)}
    </div>
    <p className="bd-target">{target ? <>Next pick goes into <b>{target}</b></> : 'Every slot is filled: take a venue out to add another.'}</p>
    <ul className="bd-list">{shown.map(x => { const r = role(x.id), sel = x.id === picked
      return <li key={x.id} className={sel ? 'on' : ''}>
        <button type="button" className="bd-row" aria-current={sel ? 'true' : undefined} onClick={() => onPick(x.id)}>
          <i style={{ background: vColour(x) }}/>
          <span><b>{short(x)}<em>{x.code}</em></b><small className="bd-full">{x.name}</small><small>{r.role === 'rotation' ? `slot ${letter(r.slot!)} · plays ${r.plays}` : r.role === 'permanent' ? `${x.country} · every season`
            : `${x.country} · ${x.last_season >= since ? 'raced' : 'last raced'} ${x.last_season}`}</small></span>
        </button>
        {x.id === placing ? <span className="bd-act placing">Placing ↓</span>
          : r.role === 'rotation' ? <span className="bd-act">slot {letter(r.slot!)}<button type="button" aria-label={`Take ${x.name} out`} onClick={() => onRemove(x.id)}>×</button></span>
          : r.role === 'permanent' ? <span className="bd-act">permanent<button type="button" aria-label={`Take ${x.name} out`} onClick={() => onRemove(x.id)}>×</button></span>
          : <button type="button" className="bd-add" disabled={!target} aria-label={`Add ${x.name}`} title={target ? `Add to ${target}` : 'Every slot is filled'} onClick={() => onAdd(x.id)}>+</button>}
      </li> })}
      {shown.length === 0 && <li className="bd-none">No venue matches.</li>}
    </ul>
  </Card>
}

/** The venue's climate over the racing season (March to mid-December), week by week. */
export function ClimateStrip({ v }: { v: Venue }) {
  const weeks = v.climate.filter(w => w.week >= 9 && w.week <= 50)
  if (!weeks.length) return null
  return <div className="v-climate">
    <div className="v-weeks">{weeks.map(w => <i key={w.week} data-s={w.status}
      title={`Week ${w.week}: typical top ${w.tmax_median.toFixed(0)} °C, rain on ${Math.round(w.rain_day_share * 100)} % of days${w.why.length ? '\n' + w.why.join('\n') : ''}`}/>)}</div>
    <p className="muted small"><span>Mar</span><span>Jun</span><span>Sep</span><span>Dec</span></p>
    <p className="muted small">{v.climate_source === 'estimated' ? 'Estimated climate (from latitude) until the measured 30-year climate of this venue is in. ' : 'Climate of 30 years (1996-2025). '}
      <i className="key blocked"/> snow or freezing: weeks blocked · <i className="key warn"/> heat warning</p>
  </div>
}

/** The picked venue over the globe: what it is, its climate, how many weekends of the shown season it fits and the best one. */
export function PickCard({ v, r, fits, year, target, onAdd, onRemove, onPlace, onClose }: {
  v: Venue; r: Role; fits: Fit[] | null; year: number; target: string | null
  onAdd: () => void; onRemove: () => void; onPlace: (() => void) | null; onClose: () => void }) {
  const ok = fits?.filter(f => f.add != null) ?? []
  const best = ok.reduce<Fit | null>((b, f) => !b || f.add! < b.add! ? f : b, null)
  const season = v.climate.filter(w => w.week >= 9 && w.week <= 50), blocked = season.filter(w => w.status === 'blocked').length, warn = season.filter(w => w.status === 'warn').length
  return <div className="bd-pick" role="dialog" aria-label={v.name}>
    <button type="button" className="bd-pick-x" aria-label="Close" onClick={onClose}>×</button>
    <p className="bd-pick-top"><small>{r.role === 'none' ? 'Picking' : r.role === 'permanent' ? 'Permanent' : `Slot ${letter(r.slot!)}`}</small>
      <em>{v.recent ? `raced ${v.last_season}` : `last raced ${v.last_season}`}</em></p>
    <h3>{short(v)}</h3>
    <p className="bd-pick-sub">{v.name} · {v.country} · {v.races} championship race{v.races === 1 ? '' : 's'}{v.length_km ? ` · ${v.length_km.toFixed(3)} km` : ''}.
      Races on its {v.last_season} layout, at its last start time · climate {blocked ? `blocked ${blocked} week${blocked > 1 ? 's' : ''}` : 'OK'} March to December{warn ? `, heat warnings in ${warn}` : ''}.</p>
    <ClimateStrip v={v}/>
    {fits && <p className="bd-pick-fit"><b>{ok.length} weekend{ok.length === 1 ? '' : 's'} of {year} fit.</b>{best && <> Best: {day(best.date)}, adds {km(best.add!)}</>}</p>}
    <p className="bd-pick-actions">
      {r.role === 'none' ? <button type="button" className="b-btn primary" disabled={!target} onClick={onAdd}>{target ? `Add to ${target}` : 'Every slot is filled'}</button>
        : <button type="button" className="b-btn" onClick={onRemove}>Take it out</button>}
      {onPlace && <button type="button" className="b-btn" onClick={onPlace}>Choose its weekend ↓</button>}
    </p>
  </div>
}

// ---- the season line

/** One season of the calendar as a tile per weekend: rounds by region, travel or climate; rotation venues dashed with their slot;
 *  doubles, triples and the summer break marked. When editable, a round moves by dragging it, or by clicking it and then a
 *  free weekend; with a venue being placed, every free weekend shows whether it fits and what it adds. */
export function LineStrip({ year, races, venues, built, editable, slotOf, view, moving, setMoving, onChange, rules, toPlace }: {
  year: number; races: Race[]; venues: Map<string, Venue>; built: BuiltSeason | null; editable: boolean; slotOf: (id: string) => number | null
  view: View; moving: string | null; setMoving: (id: string | null) => void; onChange?: (races: Race[]) => void; rules: Rules; toPlace: string[]
}) {
  const sundays = seasonSundays(year)
  const at = new Map(races.map(r => [r.date, r.circuit]))
  const weeks = races.map(r => sundays.indexOf(r.date)).filter(k => k >= 0)
  const { runs, longest } = shape(weeks, sundays)
  const route = built?.user ?? built?.best ?? null
  const info = new Map((route?.races ?? []).map(r => [r.circuit, r]))
  const order = [...races].sort((a, b) => a.date.localeCompare(b.date)).map(r => r.circuit)
  const fits = moving && editable ? fitsFor(moving, year, races, venues, rules) : null
  const okFits = fits?.filter(f => f.add != null) ?? []
  const best = okFits.reduce<Fit | null>((b, f) => !b || f.add! < b.add! ? f : b, null)
  const maxKm = Math.max(1, ...(route?.races ?? []).map(r => r.leg_km))
  const place = (id: string, k: number) => {
    const f = fitsFor(id, year, races, venues, rules)[k]
    if (!editable || !onChange || f.taken || f.why.includes('C')) return
    onChange([...races.filter(r => r.circuit !== id), { circuit: id, date: sundays[k] }].sort((a, b) => a.date.localeCompare(b.date)))
    setMoving(null)
  }
  const months: { m: string; k: number }[] = []
  sundays.forEach((d, k) => { const m = MON[Number(d.slice(5, 7)) - 1]; if (!months.length || months[months.length - 1].m !== m) months.push({ m, k }) })
  const colourOf = (id: string, d: string) => {
    const v = venues.get(id)
    if (view === 'Region') return vColour(v)
    if (view === 'Travel') { const t = (info.get(id)?.leg_km ?? 0) / maxKm; return `color-mix(in srgb, #ff7a3d ${Math.round(15 + t * 85)}%, #2b3140)` }
    const c = v?.climate?.[climateWeek(d) - 1]
    return !c ? '#5b6170' : c.status === 'blocked' ? '#e5484d' : c.status === 'warn' ? '#e0a21a' : '#14b89a'
  }
  const codes: Record<string, string> = { '4x': '4×', R: 'R', S: 'S', C: 'C' }
  const mv = moving ? venues.get(moving) : undefined
  const prev = best ? order.filter(id => id !== moving).map(id => races.find(r => r.circuit === id)!).filter(r => r.date < best.date).pop() : undefined
  const next = best ? order.filter(id => id !== moving).map(id => races.find(r => r.circuit === id)!).find(r => r.date > best.date) : undefined
  return <>
    <div className="cs-strip-wrap"><div className="cs-strip bd-strip" style={{ '--n': sundays.length } as CSSProperties}>
      {months.map(m => <span key={m.m} className="cs-month" style={{ gridColumn: m.k + 1 }}>{m.m}</span>)}
      {sundays.map((d, k) => { const id = at.get(d)
        if (!id) { const f = fits?.[k]
          const open = f && !f.taken && !f.why.includes('C')
          return <span key={d} className={'cs-week' + (moving && f ? (f.add != null ? ' fit' : open ? ' risky' : ' no') : '')} style={{ gridColumn: k + 1 }}
            title={`${weekLabel(d)} (${d})${f ? f.add != null ? ` · fits, adds ${km(f.add)}` : f.why.length ? ` · ${f.why.map(w => w === '4x' ? 'four in a row' : w === 'R' ? 'takes a rest weekend after a triple' : w === 'S' ? 'summer break too short' : 'climate blocks this week').join(', ')}` : '' : ''}`}
            onDragOver={e => { if (editable && open) e.preventDefault() }} onDrop={e => { e.preventDefault(); place(e.dataTransfer.getData('text/plain'), k) }}
            onClick={() => { if (moving && open) place(moving, k) }}><small>{Number(d.slice(8))}</small></span> }
        const v = venues.get(id), slot = slotOf(id), r = info.get(id)
        const tip = [`R${order.indexOf(id) + 1} ${v?.name ?? id} · ${slot != null ? `rotation slot ${letter(slot)}` : 'permanent'}`, `${weekLabel(d)} (${d})`,
          r?.leg_km ? `${km(r.leg_km)} from the previous race` : '', ...(r?.warnings ?? [])].filter(Boolean).join('\n')
        return <button key={d} type="button" className={'cs-tile bd-tile' + (slot != null ? ' rot' : '') + (moving === id ? ' moving' : '')} draggable={editable}
          style={{ gridColumn: k + 1, '--c': colourOf(id, d) } as CSSProperties} title={tip} data-warn={r?.warnings?.length ? '' : undefined}
          onDragStart={e => { e.dataTransfer.setData('text/plain', id); setMoving(id) }} onDragEnd={() => setMoving(null)}
          onClick={() => { if (editable) setMoving(moving === id ? null : id) }}>
          {slot != null && <i className="bd-slot">{letter(slot)}</i>}
          <small>{order.indexOf(id) + 1}</small>{(t => <b style={{ fontSize: t.size }}>{t.text}</b>)(tileName(v, id))}<small>{Number(d.slice(8))}</small>
        </button> })}
      {runs.filter(r => r.length > 1).map(r => <span key={'r' + r[0]} className="cs-block" style={{ gridColumn: `${r[0] + 1} / ${r[r.length - 1] + 2}` }}><i/><small>{r.length === 2 ? 'double' : r.length === 3 ? 'triple' : `${r.length} in a row`}</small></span>)}
      {longest.length > 0 && <span className={'cs-block bd-break' + (longest.length < rules.summer_break_weekends ? ' short' : '')} style={{ gridColumn: `${longest[0] + 1} / ${longest[longest.length - 1] + 2}` }}><i/><small>summer break · {longest.length} week{longest.length > 1 ? 's' : ''}</small></span>}
      {fits && fits.map(f => f.taken ? <span key={'f' + f.k} className="bd-fit taken" style={{ gridColumn: f.k + 1 }}/>
        : <span key={'f' + f.k} className={'bd-fit' + (f.add != null ? ' ok' : ' no') + (f === best ? ' best' : '')} style={{ gridColumn: f.k + 1, ...(f.add != null ? { '--t': `${Math.round(30 + 70 * (1 - f.add / Math.max(1, ...okFits.map(x => x.add!))))}%` } : {}) } as CSSProperties}
          onClick={() => { if (f.add != null || !f.why.includes('C')) place(moving!, f.k) }}>{f.add != null ? kShort(f.add) : f.why.map(w => codes[w]).join(' ')}</span>)}
    </div></div>
    {fits && mv && <div className="bd-fits-note">
      <p><b className="bd-pink">Where {short(mv)} fits</b> every free weekend tried: the rules first, then the kilometres it adds to the route. Click a weekend to place it.
        {best && <> <b className="bd-green">Best · {day(best.date)}</b>: {[prev && (short(venues.get(prev.circuit), prev.circuit)), short(mv), next && (short(venues.get(next.circuit), next.circuit))].filter(Boolean).join(' → ')} · +{km(best.add!)}.</>}
        {okFits.length > 1 && <> Also fits: {[...okFits].sort((a, b) => a.add! - b.add!).slice(1, 3).map(f => `${day(f.date)} (+${km(f.add!)})`).join(', ')}.</>}
        {!okFits.length && ' No free weekend keeps every rule: move another round first.'}</p>
      <p className="bd-codes"><span><b>4×</b> would make four races in a row</span><span><b>R</b> takes a rest weekend after a triple-header</span>
        <span><b>S</b> leaves fewer than {rules.summer_break_weekends} free weekends in July–August</span><span><b>C</b> climate blocks the week (snow or freezing)</span>
        <span>{races.some(r => r.circuit === moving) && onChange ? <button type="button" className="link" onClick={() => { onChange(races.filter(r => r.circuit !== moving)); setMoving(null) }}>take its date away</button> : null}
          {' '}<button type="button" className="link" onClick={() => setMoving(null)}>cancel</button></span></p>
    </div>}
    {editable && toPlace.length > 0 && !moving && <p className="bd-tray"><small>No date yet:</small>{toPlace.map(id => <button key={id} type="button" className="b-btn" onClick={() => setMoving(id)}>{short(venues.get(id), id)} · place it ↓</button>)}</p>}
  </>
}

/** The regions, rotation, sprint-free key under the strip. */
export function StripKey({ view, venues }: { view: View; venues: Venue[] }) {
  const zones = [...new Set(venues.map(v => zone(v.country)))]
  return <p className="cs-key">{view === 'Region' ? zones.map(z => <span key={z}><i style={{ background: ZONE_COLOUR[z] }}/>{z}</span>)
    : view === 'Travel' ? <span><i className="cs-travel"/>distance from the race before: short hop to longest leg</span>
    : <><span><i style={{ background: '#14b89a' }}/>fine</span><span><i style={{ background: '#e0a21a' }}/>heat warning</span><span><i style={{ background: '#e5484d' }}/>blocked (snow or freezing)</span></>}
    <span><i className="bd-rot-key"/>rotation venue, with its slot</span><span><i className="cs-rest-key"/>free weekend</span></p>
}

export function ViewSwitch({ view, setView }: { view: View; setView: (v: View) => void }) {
  return <Segments label="Colour by" options={['Region', 'Travel', 'Climate'] as const} value={view} change={setView}/>
}

// ---- rotation

/** The rotation slots as a table: a row per slot, a column per season of the cycle, the venue racing there; click to fill or change. */
export function RotationTable({ doc, years, shown, venues, active, raceOf, onCell, onClear, onMove, permanent }: {
  doc: CalendarDocument; years: number[]; shown: number; venues: Map<string, Venue>; active: { s: number; k: number } | null
  raceOf: (id: string) => { date: string; round: number } | null; onCell: (s: number, k: number) => void; onClear: (s: number, k: number) => void
  onMove: (s: number, k: number, by: -1 | 1) => void; permanent: ReactNode }) {
  return <div className="bd-rot-wrap">
    {doc.rotations.length ? <div className="bd-rot" style={{ '--n': years.length } as CSSProperties}>
      <span/>{years.map(y => <small key={y} className={y === shown ? 'on' : ''}>{y}</small>)}
      {doc.rotations.map((r, s) => { const now = r[(shown - doc.first_season) % r.length], race = now ? raceOf(now) : null
        return [<p key={'h' + s} className="bd-rot-h"><b>Slot {letter(s)}</b><small>{race ? `${day(race.date)} · round ${race.round}` : now ? 'no date yet' : 'empty'}</small>
          <small className={r.length === 3 ? 'three' : ''}>{r.length} venues · every {r.length === 2 ? 'other' : r.length === 3 ? 'third' : `${r.length}th`} year</small></p>,
        ...years.map(y => { const k = (y - doc.first_season) % r.length, id = r[k], v = venues.get(id)
          const on = active?.s === s && active.k === k
          return <span key={s + '-' + y} className={'bd-cell' + (y === shown ? ' now' : '') + (on ? ' target' : '') + (id ? '' : ' empty')} style={{ '--c': vColour(v) } as CSSProperties}>
            <button type="button" onClick={() => onCell(s, k)} title={id ? `${v?.name} · slot ${letter(s)}, place ${k + 1}: races ${y}, then every ${r.length} years` : 'Empty: click, then pick a venue'}>{v ? short(v) : <i>{on ? 'pick a venue' : 'empty'}</i>}</button>
            {id && years.find(x => (x - doc.first_season) % r.length === k) === y && <span className="bd-cell-tools">
              <button type="button" disabled={k === 0} aria-label="Race a year earlier in the cycle" onClick={() => onMove(s, k, -1)}>←</button>
              <button type="button" disabled={k === r.length - 1} aria-label="Race a year later in the cycle" onClick={() => onMove(s, k, 1)}>→</button>
              <button type="button" aria-label={`Empty this place (${v?.name})`} onClick={() => onClear(s, k)}>×</button></span>}
          </span> })]
      })}
    </div> : <p className="muted">No rotation slots: add them in the shape above.</p>}
    {permanent}
  </div>
}
