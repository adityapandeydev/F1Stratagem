import { useState, type CSSProperties } from 'react'
import { Link } from 'react-router'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { Segments } from '../championship/Segments'
import type { SeasonCalendar, Weekend } from '../api/types/season-calendar'
import type { Rules, Venue } from '../api/types/calendar-venues'
import { climateWeek, seasonSundays } from './builderApi'
import { distanceKm, region } from './geo'
import { Globe, type GlobeVenue } from './Globe'

export const DAY = 86_400_000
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

export type RuleCheck = { ok: boolean; text: string }
/** The season against the calendar builder's hard rules. */
export function checkRules(all: Stop[], rules: Rules, year: number): RuleCheck[] {
  const { s, wk, runs } = shapeOf(all)
  if (!s.length) return []
  const out: RuleCheck[] = []
  const long = runs.filter(r => r.length > rules.max_in_a_row)
  out.push(long.length ? { ok: false, text: `${long[0].length} in a row: ${long[0].map(x => x.w.circuit.locality).join(' – ')}` } : { ok: true, text: `At most ${rules.max_in_a_row} in a row` })
  const seen = new Map<string, number>(); s.forEach(x => seen.set(x.w.circuit.id, (seen.get(x.w.circuit.id) ?? 0) + 1))
  const twice = s.filter((x, k) => seen.get(x.w.circuit.id)! > 1 && s.findIndex(y => y.w.circuit.id === x.w.circuit.id) === k)
  if (rules.unique_venues) out.push(twice.length ? { ok: false, text: `${twice.map(x => x.w.circuit.locality).join(', ')} twice` } : { ok: true, text: 'No venue twice' })
  const n = s.length
  out.push(n >= rules.min_races && n <= rules.max_races ? { ok: true, text: `${n} races, within ${rules.min_races}–${rules.max_races}` } : { ok: false, text: `${n} races, outside ${rules.min_races}–${rules.max_races}` })
  const sundays = seasonSundays(year)
  const outside = s.filter(x => x.w.date < new Date(Date.parse(sundays[0]) - DAY).toISOString().slice(0, 10) || x.w.date > sundays[sundays.length - 1])
  out.push(outside.length ? { ok: false, text: `${outside.map(x => x.w.circuit.locality).join(', ')} outside March to mid-December` } : { ok: true, text: 'Inside March to mid-December' })
  runs.forEach((r, k) => { if (r.length < rules.max_in_a_row || k === runs.length - 1) return
    const free = wk(runs[k + 1][0].w.date) - wk(r[r.length - 1].w.date) - 1
    if (free < rules.rest_after_triple) out.push({ ok: false, text: `only ${plural(free, 'free weekend')} after the ${r.map(x => x.w.circuit.locality).join(' – ')} triple` }) })
  if (runs.some(r => r.length >= rules.max_in_a_row) && !out.some(o => o.text.includes('triple')))
    out.push({ ok: true, text: `${rules.rest_after_triple} free weekends after each triple` })
  const brk = summerBreak(s, year)
  out.push(brk >= rules.summer_break_weekends ? { ok: true, text: `${rules.summer_break_weekends}-week summer break` } : { ok: false, text: `summer break shorter than ${rules.summer_break_weekends} weeks` })
  return out.sort((a, b) => Number(b.ok) - Number(a.ok))
}

/** Races, sprints, cancelled and added, and the checks against the builder's rules. */
export function Summary({ cal, all, checks }: { cal: SeasonCalendar; all: Stop[]; checks: RuleCheck[] | null }) {
  const cancelled = all.filter(x => x.w.status === 'cancelled'), added = all.filter(x => x.w.origin === 'added')
  const run = all.filter(x => x.w.status !== 'cancelled')
  return <section className="cs-summary">
    <div className="cs-figs">
      <p><small>Races</small><b>{run.length}</b><span>of {cal.planned} planned</span></p>
      <p><small>Sprints</small><b>{run.filter(x => x.sprint).length}</b><span>weekends</span></p>
      <p><small>Cancelled</small><b>{cancelled.length}</b><span>{cancelled.map(x => x.w.circuit.locality).join(', ') || 'none'}</span></p>
      <p><small>Added</small><b>{added.length}</b><span>{added.map(x => x.w.circuit.locality).join(', ') || 'none'}</span></p>
      <p><small>Under lights</small><b>{run.filter(x => x.night).length}</b><span>night races</span></p>
    </div>
    <div className="cs-rules"><small>Against the builder’s rules</small>
      <p>{checks == null ? <span className="cs-rule wait">checking…</span> : checks.map(c => <span key={c.text} className={'cs-rule ' + (c.ok ? 'ok' : 'bad')}>{c.ok ? '✓' : '✕'} {c.text}</span>)}</p>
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
    actions={<p className="cs-zones">{ZONES.filter(z => s.some(x => zone(x.w.circuit.country) === z)).map(z => <span key={z}><i style={{ background: ZONE_COLOUR[z] }}/>{z}</span>)}
      {all.some(x => x.w.status === 'cancelled') && <span><i className="cs-x"/>cancelled</span>}</p>}>
    <Globe venues={venues} route={s.filter(x => x.at).map(x => x.at!)} legColours={legs.map(l => zc(l.to.w))} picked={picked} focus={null}
      onPick={id => setPicked(p => p === id ? null : id)} label={`The ${year} route on a globe: every round in order, numbered`}/>
    <p className="cs-hint">Drag to spin · scroll to zoom · numbers = round</p>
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
  return <Card className="cs-list-card" eyebrow={`${cal.planned} weekends planned`} title={`${cal.rounds} on the calendar`}
    actions={<Segments label="Show" options={['All', 'Sprints', 'Changes'] as const} value={show} change={setShow}/>}>
    <ol className="cs-list">{rows.map(x => <li key={x.w.date + x.w.circuit.id} className={x.w.status + (x === next ? ' next' : '')}>
      <span className="cs-r">{x.w.round ? 'R' + x.w.round : '–'}</span>
      <i className="cs-dot" style={{ background: zc(x.w) }}/>
      <span className="cs-where"><b>{x.w.circuit.locality}</b><small>{gp(x.w.name)} · {day(x.w.date)}{x === next && days(x) >= 0 ? ` · in ${plural(days(x), 'day')}` : ''}</small></span>
      <span className="cs-tags">{x.w.status === 'run' && <em className="run" title="Raced">✓</em>}{x === next && <em className="next">next</em>}
        {x.sprint && <em className="spr">sprint</em>}{x.night && <em className="night">night</em>}
        {x.w.status === 'cancelled' && <em className="cancel">cancelled</em>}{x.w.origin === 'added' && <em className="added">added</em>}
        {x.w.planned_round != null && x.w.round != null && x.w.round !== x.w.planned_round && <em className="moved" title={`Round ${x.w.planned_round} when first published`}>was R{x.w.planned_round}</em>}</span>
    </li>)}
      {!rows.length && <li className="cs-empty">{show === 'Changes' ? 'Raced as first published.' : 'No sprint weekends.'}</li>}</ol>
    <Method lead="Every weekend of the season in date order.">
      A weekend is cancelled when it never got results while a later race of the season did, or when it left the schedule and its date
      passed. "Added" weekends joined after the calendar was first published. Under lights: the race (about 1 h 45 min from its start)
      ends after local sunset, worked out from the circuit's position and the race date. Dates are the race days.</Method>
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
    const c = venues?.get(x.w.circuit.id)?.climate?.[climateWeek(x.w.date) - 1]
    return !c ? '#5b6170' : c.status === 'blocked' ? '#e5484d' : c.status === 'warn' ? '#e0a21a' : '#14b89a'
  }
  const tipOf = (x: Stop) => {
    const l = legTo.get(x), c = venues?.get(x.w.circuit.id)?.climate?.[climateWeek(x.w.date) - 1]
    return [`${x.w.round ? 'R' + x.w.round + ' ' : ''}${x.w.name} · ${day(x.w.date)}`, x.w.status === 'cancelled' ? 'cancelled' : '', x.w.origin === 'added' ? 'added during the season' : '',
      x.sprint ? 'sprint weekend' : '', l ? `${km(l.km)} from ${l.from.w.circuit.locality}` : '',
      c ? `climate that week: ${c.status === 'ok' ? 'fine' : c.status}${c.why?.[0] ? ' (' + c.why[0] + ')' : ''}, typical high ${Math.round(c.tmax_median)} °C` : ''].filter(Boolean).join('\n')
  }
  const label = (x: Stop) => x.w.circuit.locality.length > 10 ? x.w.circuit.code : x.w.circuit.locality
  return <Card className="champ-full cs-strip-card" eyebrow="The season, weekend by weekend" title={`${day(dated[0].w.date, { day: 'numeric', month: 'long' })} – ${day(dated[dated.length - 1].w.date, { day: 'numeric', month: 'long', year: 'numeric' })}`}
    actions={<Segments label="Colour by" options={['Region', 'Travel', 'Climate'] as const} value={view} change={setView}/>}>
    <div className="cs-strip-wrap"><div className="cs-strip" style={{ '--n': n } as CSSProperties}>
      {Array.from({ length: n }, (_, k) => { const d = sunday(k), prev = k ? sunday(k - 1) : ''
        return d.slice(5, 7) !== prev.slice(5, 7) ? <span key={'m' + k} className="cs-month" style={{ gridColumn: k + 1 }}>{day(d, { month: 'short' })}</span> : null })}
      {Array.from({ length: n }, (_, k) => { const xs = at.get(k) ?? [], x = xs.find(y => y.w.status !== 'cancelled') ?? xs[0]
        if (!x) return <span key={k} className={'cs-week' + (rest.has(k) ? ' rest' : '')} style={{ gridColumn: k + 1 }} title={`${day(sunday(k))}: free${rest.has(k) ? ' · rest after a triple' : ''}`}><small>{Number(sunday(k).slice(8))}</small></span>
        const off = x.w.status === 'cancelled'
        return <span key={k} className={'cs-tile' + (off ? ' off' : '') + (x.w.origin === 'added' ? ' added' : '') + (x.w.status === 'upcoming' ? ' ahead' : '')}
          style={{ gridColumn: k + 1, '--c': colourOf(x) } as CSSProperties} title={tipOf(x) + (xs.length > 1 ? `\nalso: ${xs.filter(y => y !== x).map(y => y.w.name + (y.w.status === 'cancelled' ? ' (cancelled)' : '')).join(', ')}` : '')}>
          {x.w.origin === 'added' && <i className="cs-new">new</i>}
          <small>{off ? '✕' : x.w.round}</small><b>{label(x)}</b><small>{Number(x.w.date.slice(8))}</small>
          {x.sprint && <i className="cs-s">S</i>}
        </span> })}
      {runs.filter(r => r.length > 1).map(r => { const a = wk(r[0].w.date), b = wk(r[r.length - 1].w.date)
        return <span key={'b' + a} className="cs-block" style={{ gridColumn: `${a + 1} / ${b + 2}` }}><i/><small>{r.length === 2 ? 'double' : r.length === 3 ? 'triple' : `${r.length} in a row`}</small></span> })}
    </div></div>
    <p className="cs-key">{view === 'Region' ? ZONES.filter(z => dated.some(x => zone(x.w.circuit.country) === z)).map(z => <span key={z}><i style={{ background: ZONE_COLOUR[z] }}/>{z}</span>)
      : view === 'Travel' ? <span><i className="cs-travel"/>distance from the race before: short hop to longest leg ({km(maxKm)})</span>
      : venues ? <><span><i style={{ background: '#14b89a' }}/>fine</span><span><i style={{ background: '#e0a21a' }}/>caution (heat or rain likely)</span><span><i style={{ background: '#e5484d' }}/>blocked in the builder (cold)</span></>
      : <span>Loading the climate…</span>}
      <span><i className="cs-s-key">S</i>sprint weekend</span><span><i className="cs-off-key"/>cancelled</span><span><i className="cs-rest-key"/>rest weekend after a triple</span><span><i className="cs-new-key"/>added during the season</span></p>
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
  return <Card className="cs-changes" eyebrow="Changes" title="Planned against raced"
    actions={renumbered ? <span className="chip">{plural(renumbered, 'round')} renumbered</span> : undefined}>
    {rows.length ? <>
      <div className="cs-ch-head"><small>First published</small><span/><small>Raced</small></div>
      <ol className="cs-ch">{rows.map(x => <li key={x.w.date + x.w.circuit.id}>
        {x.w.planned_round != null ? <p><b>R{x.w.planned_round}</b> {x.w.circuit.locality}<small>{day(x.w.date)}</small></p> : <p className="none">not on the calendar</p>}
        <span className="cs-arrow">→</span>
        {x.w.status === 'cancelled' ? <p className="cancel">cancelled</p>
          : <p><b>R{x.w.round ?? '–'}</b> {x.w.circuit.locality}{x.w.origin === 'added' && <em className="added">added</em>}{x.w.status === 'upcoming' && <small>to come</small>}</p>}
      </li>)}</ol>
      <p className="cs-note">The cancellations, the added rounds and the rounds either side of each change. Every round after a change moves in number.</p>
    </> : <p className="cs-note">Raced as first published: no weekend cancelled or added.</p>}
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
  return <Card className="cs-numbers" eyebrow="This calendar" title="The route in numbers"
    actions={<span className="chip">{s.some(x => x.w.status === 'upcoming') ? 'as planned' : 'as raced'}</span>}>
    <div className="cs-tiles">
      <p><small>Travel</small><b>{Math.round(travel / 1000)}k km</b><span>great circle, race to race</span></p>
      <p><small>Longest leg</small><b>{longest ? km(longest.km) : '–'}</b><span>{longest ? `${longest.from.w.circuit.locality} → ${longest.to.w.circuit.locality}` : ''}</span></p>
      <p><small>Back-to-backs</small><b>{backs}</b><span>{triples ? `and ${plural(triples, 'triple-header')}` : 'two races on consecutive weekends'}</span></p>
      <p><small>Summer break</small><b>{plural(brk, 'week')}</b><span>longest gap in July–August</span></p>
    </div>
    <small className="cs-sub">Races by region</small>
    <div className="cs-regbar">{counts.map(([z, c]) => <i key={z} style={{ flexGrow: c, background: ZONE_COLOUR[z] }} title={`${z}: ${c}`}/>)}</div>
    <p className="cs-zones">{counts.map(([z, c]) => <span key={z}><i style={{ background: ZONE_COLOUR[z] }}/>{z} {c}</span>)}<span>{plural(moves, 'move')} between regions</span></p>
    <small className="cs-sub">Kilometres each leg</small>
    <div className="cs-legs">{legs.map(l => <i key={l.to.w.date} style={{ height: `${Math.max(2, l.km / maxKm * 100)}%`, background: zc(l.to.w) }}
      title={`${l.from.w.circuit.locality} → ${l.to.w.circuit.locality}: ${km(l.km)}, ${l.days} days`}/>)}</div>
    <p className="cs-legs-ends"><small>{s[0].w.circuit.locality}</small><small>{s[s.length - 1].w.circuit.locality}</small></p>
    <Method lead="Every weekend that ran or is still to run, in date order.">
      Travel: the great-circle distance between consecutive venues, the shortest way over the Earth's surface; freight and people
      travel further. Back-to-back: two races on consecutive weekends; a triple-header is three in a row. Regions: Europe (with Baku, Istanbul
      and Sochi), the Middle East, Asia and Oceania, the Americas and Africa. Land outline: Natural Earth (public domain).</Method>
  </Card>
}

/** The invitation to the builder: from this season's venues, or blank. */
export function YourTurn({ all, year }: { all: Stop[]; year: number }) {
  const { dated, wk } = shapeOf(all)
  const run = dated.filter(x => x.w.status !== 'cancelled')
  const n = dated.length ? wk(dated[dated.length - 1].w.date) + 1 : 0
  const at = new Map(run.map(x => [wk(x.w.date), x]))
  const start = { permanent: [...new Set(run.map(x => x.w.circuit.id))], rotations: [] as string[][] }
  return <section className="cs-turn">
    <div>
      <p className="eyebrow">Your turn</p>
      <h2>Build a better season</h2>
      <p>Start from this calendar or a blank one, pick venues on the globe, set rotation slots and drop each race on a weekend. The builder checks every rule as you go.</p>
      <p className="cs-turn-actions">
        <Link className="cs-btn primary" to="/calendar/build" state={{ start }}>Start from {year}</Link>
        <Link className="cs-btn" to="/calendar/build" state={{ start: 'blank' }}>Start blank</Link>
        <Link className="cs-btn" to="/community">Browse fan calendars</Link>
      </p>
    </div>
    <div className="cs-turn-art" aria-hidden="true" style={{ '--n': n } as CSSProperties}>{Array.from({ length: n }, (_, k) => { const x = at.get(k)
      return <i key={k} className={x ? 'on' : ''} style={x ? { background: zc(x.w) } : undefined}/> })}</div>
  </section>
}
