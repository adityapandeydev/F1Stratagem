import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Link, Navigate, useBlocker, useLocation, useNavigate, useParams } from 'react-router'
import { useApi } from '../api/useApi'
import { ApiError } from '../api/client'
import { Card } from '../ui/Card'
import { Loaded } from '../ui/States'
import { Globe, type GlobeVenue } from './Globe'
import { CheckChips, LineStrip, PickCard, RotationTable, StripKey, Stepper, VenueList, ViewSwitch, fitsFor, nameVenues, short, letter, lineChecks, vColour, type Race, type Role, type View } from './BuilderViews'
import { ZONES, ZONE_COLOUR, zone } from './CalendarViews'
import { Segments } from '../championship/Segments'
import { WEEKENDS, calendarApi, cycleYears, inSummer, lineCount, weekendLabel, withoutRealYears, yearVenues, type CalendarBuild, type CalendarDocument, type Venue } from './builderApi'
import type { BuiltRoute } from '../api/types/calendar-build'
import { openAccount, signedIn, useAccount } from '../account/account'
import { useTitle } from '../ui/title'
import { InfoDialog } from '../ui/InfoDialog'
import { CalendarList } from './FansPage'
import type { Rules } from '../api/types/calendar-venues'
import { tip } from '../ui/tip'
import './calendar.css'
import './builder.css'

const primaryClass = 'border-(color:--tab-ink) bg-transparent bg-(image:--tab-ink) text-tab-ink-text [box-shadow:var(--tab-ink-shadow,none)] [&:not(:disabled)]:hover:border-muted'
const bdFieldSmall = 'text-quiet text-[11px] font-bold tracking-[.16em] uppercase'
const bdPill = 'px-3 py-1.25 rounded-pill border border-line text-muted text-[12.5px] whitespace-nowrap'
const simStatesDiv = 'p-2.5 gap-1.5 rounded-xl border border-line border-dashed grid'
const simStatesSmall = 'text-[11px] tracking-[.12em] uppercase text-muted'

const DRAFT = 'f1s.calendar.draft'
const blank = (): CalendarDocument => ({ title: '', philosophy: '', permanent: Array(16).fill(''), rotations: [], seasons: [] })

/** A slot of the calendar: permanent slot i, or place k (year order) of rotation slot s. */
type Slot = { kind: 'p'; i: number } | { kind: 'r'; s: number; k: number }
const slotOf = (d: CalendarDocument, sl: Slot) => sl.kind === 'p' ? d.permanent[sl.i] : d.rotations[sl.s]?.[sl.k]
const slots = (d: CalendarDocument): Slot[] => [...d.permanent.map((_, i) => ({ kind: 'p', i }) as Slot),
  ...d.rotations.flatMap((r, s) => r.map((_, k) => ({ kind: 'r', s, k }) as Slot))]
const sameSlot = (a: Slot | null, b: Slot) => !!a && a.kind === b.kind && (a.kind === 'p' ? a.i === (b as { i: number }).i : a.s === (b as { s: number }).s && a.k === (b as { k: number }).k)
const put = (d: CalendarDocument, sl: Slot, id: string): CalendarDocument => sl.kind === 'p'
  ? { ...d, permanent: d.permanent.map((x, i) => i === sl.i ? id : x) }
  : { ...d, rotations: d.rotations.map((r, s) => s !== sl.s ? r : r.map((x, k) => k === sl.k ? id : x)) }

/** The calendar resized to a shape: races a season, and the size of each rotation slot. Venues already placed stay where
 * they are while their slot exists; a shrinking list drops its empty slots first. */
function reshape(d: CalendarDocument, races: number, sizes: number[]): CalendarDocument {
  const fit = (xs: string[], n: number) => {
    let out = [...xs]
    while (out.length > n) { const e = out.lastIndexOf(''); out.splice(e >= 0 ? e : out.length - 1, 1) }
    while (out.length < n) out.push('')
    return out
  }
  return { ...d, permanent: fit(d.permanent, races - sizes.length), rotations: sizes.map((n, s) => fit(d.rotations[s] ?? [], n)) }
}

/** The rotation slots resized so that `big` of them hold the larger number of venues and the rest the smaller: the slots are
 * reordered larger first (the slots with the most venues placed keep the larger size), and placed venues stay in their slot. */
function bigFirst(d: CalendarDocument, races: number, big: number, small: number, large: number): CalendarDocument {
  const filled = (r: string[]) => r.filter(Boolean).length
  const order = d.rotations.map((r, s) => ({ r, s })).sort((a, b) => b.r.length - a.r.length || filled(b.r) - filled(a.r) || a.s - b.s)
  return reshape({ ...d, rotations: order.map(x => x.r) }, races, order.map((_, k) => k < big ? large : small))
}

/** A document whose stored years hold only the venues racing in them. */
function prune(doc: CalendarDocument): CalendarDocument {
  return { ...doc, seasons: doc.seasons.map(s => {
    const ids = new Set(yearVenues(doc, s.year))
    return { ...s, races: s.races.filter(r => ids.has(r.circuit)) }
  }).filter(s => s.year >= 1 && s.year <= lineCount(doc.rotations)) }
}

/** The unsaved calendar kept on this device, if any (one kept with real years is converted). */
function readDraft(): CalendarDocument | null {
  try { return withoutRealYears(JSON.parse(localStorage.getItem(DRAFT) ?? '')) } catch { return null }
}

/** A draft worth keeping: a title, a reason or any venue placed. */
function hasWork(d: CalendarDocument | null): boolean {
  return !!d && (!!d.title.trim() || !!d.philosophy.trim() || d.permanent.some(Boolean) || d.rotations.some(r => r.some(Boolean)))
}

/** Two calendars with nothing between them to lose: every field the owner of one could have edited is equal. */
function sameCalendar(a: CalendarDocument, b: CalendarDocument): boolean {
  const all = (d: CalendarDocument) => JSON.stringify([d.title.trim(), d.philosophy.trim(), d.permanent, d.rotations, d.seasons])
  return all(a) === all(b)
}

export function BuilderPage() {
  useTitle('Build a season', 'Calendar')
  const { id } = useParams()
  const savedId = id ? Number(id) : null
  const navigate = useNavigate()
  const location = useLocation()
  const venues = useApi(signal => calendarApi.venues(signal), [])
  const saved = useApi(signal => savedId ? calendarApi.get(savedId, signal) : Promise.resolve(null), [savedId])
  // "Start from a season" or "Start blank" on the calendar page: applied ONCE to the draft (asking before an unsaved calendar
  // is replaced), then cleared from the address, so a reload brings back the draft and never the start again
  const start = (location.state as { start?: 'blank' | Pick<CalendarDocument, 'permanent' | 'rotations'> } | null)?.start
  const [seed, setSeed] = useState(0)
  const handled = useRef<string | null>(null)
  useEffect(() => {
    if (!start || savedId != null || handled.current === location.key) return
    handled.current = location.key
    const next = start === 'blank' ? blank() : { ...blank(), ...start }
    const old = readDraft()
    // the same venues are not the same calendar: a title, the reasons or moved races are work too
    if (!old || !hasWork(old) || sameCalendar({ ...blank(), ...old }, next) || confirm('Replace the calendar you were building (it is not saved) with this start?')) {
      localStorage.setItem(DRAFT, JSON.stringify(next))
      setSeed(n => n + 1)
    }
    navigate(location.pathname, { replace: true, state: null })
  }, [start, savedId, location.key, location.pathname, navigate])
  if (saved.status === 'ok' && saved.data && !saved.data.mine) return <Navigate replace to={`/community/calendars/${savedId}`}/>
  if (start && savedId == null) return null
  return <main className="championship builder" aria-labelledby="builder-title">
    <Loaded state={venues}>{v => <Loaded state={saved}>{s =>
      <Builder key={savedId ?? `draft-${seed}`} rules={v.rules} venues={v.venues} savedId={savedId}
        initial={s ? s.document : readDraft() ?? blank()}
        initialStatus={s?.status ?? null}/>}</Loaded>}</Loaded>
  </main>
}

function Builder({ rules, venues: list, savedId, initial, initialStatus }: { rules: Rules; venues: Venue[]; savedId: number | null; initial: CalendarDocument; initialStatus: string | null }) {
  const navigate = useNavigate()
  const venues = useMemo(() => { nameVenues(list); return new Map(list.map(v => [v.id, v])) }, [list])
  const [doc, setDoc] = useState<CalendarDocument>(() => prune({ ...blank(), ...initial }))
  const [dirty, setDirty] = useState(false)
  const [status, setStatus] = useState<string | null>(initialStatus)
  const [picked, setPicked] = useState<string | null>(null)
  const [focus, setFocus] = useState<{ id: string; n: number } | null>(null)
  const [offset, setOffset] = useState(0)
  const [line, setLine] = useState<number | null>(null)
  const [check, setCheck] = useState<CalendarBuild | null>(null)
  const [checking, setChecking] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const [tries, setTries] = useState(0)
  const [notice, setNotice] = useState<string | null>((useLocation().state as { notice?: string } | null)?.notice ?? null)
  const [busy, setBusy] = useState(false)
  const [view, setView] = useState<View>('Region')
  const [moving, setMoving] = useState<string | null>(null)

  // a calendar on an account loses its unsaved changes when the page goes: ask first. A new one stays on this device by itself.
  const unsaved = useRef(false)
  unsaved.current = savedId != null && dirty
  const blocker = useBlocker(({ currentLocation, nextLocation }) => unsaved.current && currentLocation.pathname !== nextLocation.pathname)
  useEffect(() => {
    if (blocker.state !== 'blocked') return
    if (confirm('Leave without saving? The changes to this calendar will be lost.')) blocker.proceed(); else blocker.reset()
  }, [blocker])
  useEffect(() => {
    const ask = (e: BeforeUnloadEvent) => { if (unsaved.current) e.preventDefault() }
    addEventListener('beforeunload', ask)
    return () => removeEventListener('beforeunload', ask)
  }, [])

  const update = (f: (d: CalendarDocument) => CalendarDocument) => { setDoc(d => prune(f(d))); setDirty(true) }
  const [active, setActive] = useState<Slot | null>(null)
  const empty = slots(doc).filter(sl => !slotOf(doc, sl))
  // the slot the next pick fills: the one the user clicked (while it still exists: fewer races remove slots), else the first
  // empty one
  const live = active && slots(doc).some(sl => sameSlot(sl, active)) ? active : null
  const target: Slot | null = live ?? empty[0] ?? null
  const n = lineCount(doc.rotations), cycle = cycleYears(doc.rotations)
  // rotation slots allowed for a number of races: half, rounded down
  const maxRot = (r: number) => Math.floor(r * (rules.max_rotation_slot_share || 0.5))
  const races = doc.permanent.length + doc.rotations.length
  const lines = Array.from({ length: n }, (_, k) => 1 + offset + k)
  const editable = offset === 0
  const shownLine = line != null && lines.includes(line) ? line : lines[0]

  // the draft of a calendar not yet on an account stays on this device
  useEffect(() => { if (savedId == null) localStorage.setItem(DRAFT, JSON.stringify(doc)) }, [doc, savedId])
  // every change is checked (the best order of each line is searched once per set of venues, then cached)
  const req = useRef(0)
  useEffect(() => {
    const k = ++req.current
    const ctl = new AbortController()
    // an incomplete calendar is not checked; a check still running for an earlier version is dropped with its flag
    if (doc.permanent.includes('') || doc.rotations.some(r => r.includes(''))) { setCheck(null); setChecking(false); setFailed(null); return }
    const t = setTimeout(() => {
      setChecking(true); setFailed(null)
      calendarApi.check({ permanent: doc.permanent, rotations: doc.rotations, seasons: editable ? doc.seasons : [], lines, search: true }, ctl.signal)
        .then(r => { if (k === req.current) setCheck(r) }, e => {
          // the last answer was for another version of the calendar: it goes, and the reason is shown
          if (k === req.current && !ctl.signal.aborted) { setCheck(null); setFailed(e instanceof ApiError ? e.message : String(e)) }
        })
        .finally(() => { if (k === req.current) setChecking(false) })
    }, 350)
    return () => { clearTimeout(t); ctl.abort() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(doc.permanent), JSON.stringify(doc.rotations), JSON.stringify(doc.seasons), offset, tries])

  const role = (id: string): Role => {
    if (doc.permanent.includes(id)) return { role: 'permanent' }
    const s = doc.rotations.findIndex(r => r.includes(id))
    if (s < 0) return { role: 'none' }
    const r = doc.rotations[s], k = r.indexOf(id)
    let y = 1 + k
    while (y < shownLine) y += r.length
    return { role: 'rotation', slot: s, plays: y }
  }
  const built = (y: number) => check?.seasons.find(s => s.year === y) ?? null
  const lineRaces = (y: number): { races: Race[]; suggested: boolean } => {
    const own = editable ? doc.seasons.find(s => s.year === y) : undefined
    if (own) return { races: own.races, suggested: false }
    return { races: (built(y)?.best?.races ?? []).map(r => ({ circuit: r.circuit, weekend: r.weekend })), suggested: true }
  }
  const shown = lineRaces(shownLine)
  const order = [...shown.races].sort((a, b) => a.weekend - b.weekend)
  const lineIds = yearVenues(doc, shownLine).filter(Boolean)
  const toPlace = shown.races.length ? lineIds.filter(id => !shown.races.some(r => r.circuit === id)) : []
  const slotIn = (id: string) => { const s = doc.rotations.findIndex(r => r.includes(id)); return s >= 0 ? s : null }
  // the globe: the shown season's rounds numbered in their region's colour, every other venue a dot to pick
  const globe: GlobeVenue[] = list.filter(v => v.latitude != null && v.longitude != null).map(v => {
    const k = order.findIndex(r => r.circuit === v.id), r = role(v.id)
    const base = { id: v.id, name: v.name, country: v.country, lon: v.longitude!, lat: v.latitude!, code: v.code, recent: v.recent, last: v.last_season,
      role: r.role, slot: r.slot != null ? r.slot + 1 : undefined }
    if (k < 0) return base
    const prev = k > 0 ? venues.get(order[k - 1].circuit) : undefined, leg = built(shownLine)?.[shown.suggested ? 'best' : 'user']?.races.find(x => x.circuit === v.id)?.leg_km
    return { ...base, mark: { colour: vColour(v), label: String(k + 1), tip: [`Round ${k + 1} · ${weekendLabel(order[k].weekend)}${r.role === 'rotation' ? ` · slot ${letter(r.slot!)}` : ''}`,
      prev ? `from ${short(prev)}${leg ? ` · ${Math.round(leg).toLocaleString('en-GB')} km` : ''}` : 'the opener'] as [string, string] } }
  })
  const routeVenues = order.map(r => venues.get(r.circuit)).filter((v): v is Venue => !!v && v.latitude != null)
  const route: [number, number][] = routeVenues.map(v => [v.longitude!, v.latitude!])
  // a venue picked on the globe or in the list opens its card; + (or Add in the card) puts it into the highlighted slot (the
  // first empty one unless the user chose another), and the next empty slot is highlighted after it
  const pick = (id: string, turn = true) => { setPicked(p => p === id && !turn ? null : id); if (turn) setFocus({ id, n: Date.now() }) }
  const add = (id: string) => {
    if (role(id).role !== 'none' || !target) return
    const next = put(doc, target, id)
    update(() => next)
    setActive(slots(next).find(sl => !slotOf(next, sl)) ?? null)
    setPicked(id); setFocus({ id, n: Date.now() })
    // a season the user ordered by hand has no weekend for it yet: place it on the strip
    if (editable && doc.seasons.some(s => s.year === shownLine) && yearVenues(next, shownLine).includes(id)) setMoving(id)
  }
  const remove = (id: string) => { update(d => ({ ...d, permanent: d.permanent.map(x => x === id ? '' : x), rotations: d.rotations.map(r => r.map(x => x === id ? '' : x)) })); if (moving === id) setMoving(null) }
  const clear = (sl: Slot) => { update(d => put(d, sl, '')); setActive(sl) }
  const useSuggested = () => {
    if (!check) return
    update(d => ({ ...d, seasons: lines.map(y => ({ year: y, races: (built(y)?.best?.races ?? []).map(r => ({ circuit: r.circuit, weekend: r.weekend })) })).filter(s => s.races.length) }))
  }
  const setLineRaces = (y: number, rs: Race[]) => update(d => ({ ...d, seasons: [...d.seasons.filter(s => s.year !== y), { year: y, races: rs }] }))

  const fail = (e: unknown) => setNotice(e instanceof ApiError ? e.message : String(e))
  const save = async () => {
    setBusy(true); setNotice(null)
    try {
      const body = { ...doc, title: doc.title.trim() || 'Untitled calendar' }
      const r = await signedIn(savedId ? 'Sign in to save your changes: they stay on this page until you do.' : 'Sign in or create an account to save your calendar. It stays on this device until you do.',
        () => savedId ? calendarApi.save(savedId, body) : calendarApi.create(body))
      if (!r) return
      setDirty(false); setStatus(r.status)
      setNotice(r.status === 'draft' && status === 'published' ? 'Saved. It breaks a rule now, so it went back to draft.' : 'Saved to your account.')
      if (!savedId) { localStorage.removeItem(DRAFT); navigate(`/calendar/build/${r.id}`, { replace: true, state: { notice: 'Saved to your account.' } }) }
    } catch (e) { fail(e) } finally { setBusy(false) }
  }
  const publish = async (on: boolean) => {
    if (!savedId) return
    setBusy(true); setNotice(null)
    try {
      const r = await signedIn('Sign in to change your calendar.', () => on ? calendarApi.publish(savedId) : calendarApi.unpublish(savedId))
      if (!r) return
      setStatus(r.status); setNotice(on ? 'Published: it is listed in the Community tab.' : 'Back to draft: only you see it.')
    } catch (e) { fail(e) } finally { setBusy(false) }
  }
  const share = async () => {
    if (!savedId) return
    const url = `${location.origin}/community/calendars/${savedId}`
    try { await navigator.clipboard.writeText(url); setNotice(`Link copied: ${url}`) } catch { setNotice(`Share this link: ${url}`) }
  }
  const del = async () => {
    if (!savedId || !confirm('Delete this calendar? This cannot be undone.')) return
    try {
      if (await signedIn('Sign in to delete your calendar.', async () => { await calendarApi.remove(savedId); return true })) { unsaved.current = false; navigate('/calendar/build', { replace: true }) }
    } catch (e) { fail(e) }
  }
  const startOver = () => { if (confirm('Start a new calendar? The one on screen stays only if it is saved.')) { localStorage.removeItem(DRAFT); setDoc(blank()); setOffset(0); setMoving(null); if (savedId) { unsaved.current = false; navigate('/calendar/build') } } }

  const problems = check?.problems ?? []
  const publishable = !!check?.publishable && offset === 0
  const anySuggested = lines.some(y => lineRaces(y).suggested)
  const sim = !savedId || dirty ? 'Save the calendar to your account first.' : !publishable ? 'Fix the broken rules of every season line first.' : 'Simulations open later: the championship simulation of a season line is being built.'
  const b = built(shownLine)
  const checks = lineChecks(shown.races, venues, rules, toPlace.map(id => short(venues.get(id), id)), empty.length)
  const brokenRules = b?.broken ?? []
  if (brokenRules.length && !shown.suggested) checks.push({ ok: false, text: `${brokenRules.length} rule${brokenRules.length > 1 ? 's' : ''} broken: see the season` })
  const pv = picked ? venues.get(picked) : undefined
  const big = doc.rotations.filter(r => r.length === rules.max_rotation).length
  const rot = doc.rotations.length
  const words = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve']
  const span = order.length ? `Year ${shownLine}: ${weekendLabel(order[0].weekend)} – ${weekendLabel(order[order.length - 1].weekend)}` : `Year ${shownLine}`

  return <>
    <header className="champ-heading">
      <div>
        <p className="eyebrow"><Link to="/calendar">Calendar</Link> · build your own · “{doc.title.trim() || 'Untitled'}”
          {savedId ? ` · ${status === 'published' ? 'published' : 'draft'}` : ''}{dirty && savedId ? ' · unsaved changes' : ''}</p>
        <h1 id="builder-title">Build a season</h1>
        <p className="mt-2.5 max-w-[640px] text-muted text-[15px] leading-[1.5]">Set the shape, pick venues on the globe, then drop each one on a weekend. Every weekend that breaks a rule says which one.</p>
      </div>
      <div className="gap-2 flex items-center flex-wrap justify-end">
        <MyCalendars/>
        <button type="button" className="b-btn" onClick={startOver}>New</button>
        <button type="button" className="b-btn" disabled={!savedId || status !== 'published'} {...tip(status === 'published' ? 'Copy the link to this calendar' : { who: 'Cannot share yet', why: 'Publish the calendar first.' })} onClick={share}>Share</button>
        <button type="button" className="b-btn ghost border-dashed bg-transparent text-muted" disabled {...tip({ who: 'Coming later', why: sim })}>Simulate championship · coming</button>
        {savedId && (status === 'published'
          ? <button type="button" className="b-btn" disabled={busy} onClick={() => publish(false)}>Unpublish</button>
          : <button type="button" className="b-btn" disabled={busy || dirty || !publishable} {...tip(dirty ? { who: 'Cannot publish yet', why: 'Save first.' } : !publishable && { who: 'Cannot publish yet', why: 'Every season line must keep every rule.' })} onClick={() => publish(true)}>Publish</button>)}
        {savedId && <button type="button" className="b-btn danger" onClick={del}>Delete</button>}
        <button type="button" className={`b-btn ${primaryClass}`} disabled={busy || (!!savedId && !dirty)} {...tip(!!savedId && !dirty && { who: 'Nothing to save', why: 'No change since the last save.' })} onClick={save}>Save calendar</button>
      </div>
    </header>
    {notice && <p className="px-3.5 py-2.5 mb-3 rounded-xl border border-line bg-surface" role="status">{notice}</p>}

    <Card className="bd-shape">
      <div className="gap-x-7.5 gap-y-4.5 flex flex-wrap items-end">
        <div className="gap-2.5 grid"><small className={bdFieldSmall}>Races a season</small>
          <Stepper label="races a season" value={races} min={rules.min_races} max={rules.max_races} hint={`${rules.min_races}–${rules.max_races}`}
            onChange={v => update(d => reshape(d, v, d.rotations.map(r => r.length).slice(0, maxRot(v))))}/></div>
        <div className="gap-2.5 grid"><small className={bdFieldSmall}>Rotation slots</small>
          <Stepper label="rotation slots" value={rot} min={0} max={maxRot(races)} hint={`max ${maxRot(races)}`}
            onChange={v => update(d => reshape(d, races, Array.from({ length: v }, (_, s) => d.rotations[s]?.length ?? rules.min_rotation)))}/></div>
        <div className="gap-2.5 grid"><small className={bdFieldSmall}>{rot > 1 ? `Slots with ${rules.max_rotation} venues` : 'Venues in the slot'}</small>
          {rot === 1 ? <span className="b-seg overflow-hidden rounded-pill border border-line inline-flex items-center" role="group" aria-label="Venues in the rotation slot">
            {[rules.min_rotation, rules.max_rotation].map(k => <button className="px-3.5 py-2 border-l border-l-line bg-transparent bg-none text-muted cursor-pointer text-[13px] enabled:cursor-pointer aria-pressed:bg-transparent aria-pressed:bg-(image:--tab-ink) aria-pressed:text-tab-ink-text" key={k} type="button" aria-pressed={doc.rotations[0].length === k}
              onClick={() => update(d => reshape(d, races, [k]))}>{k} venues</button>)}</span>
            : rot > 1 ? <Stepper label={`slots with ${rules.max_rotation} venues`} value={big} min={0} max={rot} hint={`the other ${rot - big} hold ${rules.min_rotation}`}
              onChange={v => update(d => bigFirst(d, races, v, rules.min_rotation, rules.max_rotation))}/>
            : <span className="text-quiet text-[13px] leading-[40px] list-none">no rotation slots</span>}</div>
        <CheckChips checks={checks} busy={checking}/>
      </div>
    </Card>

    <div className="gap-4 grid grid-cols-[minmax(0,1.6fr)_minmax(330px,1fr)] items-stretch [&&]:upto-1100:grid-cols-[1fr]">
      <Card className="bd-globe-card" eyebrow="Pick venues" title="The route, round by round"
        actions={<p className="gap-x-4 gap-y-1.5 flex flex-wrap text-muted text-[12.5px]">{ZONES.filter(z => routeVenues.some(v => zone(v.country) === z)).map(z => <span className="gap-1.5 inline-flex items-center" key={z}><i className="size-2.25 rounded-[3px]" style={{ background: ZONE_COLOUR[z] }}/>{z}</span>)}</p>}>
        <div className="bd-globe relative">
          <Globe glow venues={globe} route={route} legColours={routeVenues.slice(1).map(v => vColour(v))} picked={picked} focus={focus} onPick={id => pick(id, false)}
            label={`Every Formula One venue on a globe, with the Year ${shownLine} route of this calendar numbered round by round`}/>
          {pv && <PickCard v={pv} r={role(pv.id)} year={shownLine} target={target ? slotName(target) : null}
            fits={lineIds.includes(pv.id) || role(pv.id).role === 'none' ? fitsFor(pv.id, shown.races, venues, rules) : null}
            onAdd={() => add(pv.id)} onRemove={() => remove(pv.id)} onClose={() => setPicked(null)}
            onPlace={editable && lineIds.includes(pv.id) && shown.races.length ? () => { setMoving(pv.id); document.querySelector(".bd-season")?.scrollIntoView({ behavior: 'smooth', block: 'center' }) } : null}/>}
        </div>
        <p className="mt-1.5 text-quiet text-[12.5px]">Drag to spin · scroll to zoom · far side faded · numbers = round · click a venue to see it</p>
      </Card>
      <VenueList list={list} picked={picked} placing={moving} rules={rules} role={role} target={target ? slotName(target) : null}
        onPick={id => pick(id)} onAdd={add} onRemove={remove}/>
    </div>

    <Card className="bd-season" eyebrow="The season, weekend by weekend"
      title={empty.length ? 'Fill every slot to see the seasons' : problems.length ? 'Fix the points below to see the seasons' : span}
      actions={<div className="gap-2.5 flex flex-wrap">
        {n > 1 && <Segments label="Year" options={lines.map(y => `Year ${y}`)} value={`Year ${shownLine}`} change={y => { setLine(Number(y.slice(5))); setMoving(null) }}/>}
        <ViewSwitch view={view} setView={setView}/>
      </div>}>
      {problems.length > 0 && <ul className="pr-3.5 pl-7.5 py-2.5 mt-3.5 gap-0.75 rounded-xl bg-[color-mix(in_oklab,#e5484d_9%,transparent)] text-[#e5484d] grid text-[13.5px]">{problems.map((p, i) => <li key={i}>{p}</li>)}</ul>}
      {empty.length > 0 && <p className="muted">{empty.length} of {slots(doc).length} slots are empty: pick venues on the globe or in the list. The next pick goes into <b>{target ? slotName(target) : ''}</b>.</p>}
      {problems.length === 0 && empty.length === 0 && <>
        {failed ? <div className="state error" role="alert"><p>The calendar could not be checked. {failed.charAt(0).toUpperCase() + failed.slice(1)}{/[.!?]$/.test(failed) ? '' : '.'}</p><button type="button" className="button" onClick={() => setTries(n => n + 1)}>Try again</button></div>
          : !check && <p className="muted">Searching the best order…</p>}
        <LineStrip races={shown.races} venues={venues} built={b} editable={editable} slotOf={slotIn} view={view}
          moving={moving} setMoving={setMoving} onChange={rs => setLineRaces(shownLine, rs)} rules={rules} toPlace={editable ? toPlace : []}/>
        <StripKey view={view} venues={routeVenues}/>
        <div className="mt-4.5 mb-2 gap-2.5 flex flex-wrap items-center justify-between">
          <p className="gap-2.5 flex items-center">{b == null ? (checking ? 'checking…' : '') : b.infeasible ? <span className="bad gap-2 flex flex-wrap">{b.infeasible}</span>
            : shown.suggested && b.timed_out ? 'No order that keeps every rule was found in the time the search may take. There may be one: change a venue, or place the races yourself.'
            : shown.suggested ? b.best && <>{km(b.best.total_km)} · {b.proved ? 'the shortest order that keeps every rule' : `the best order found, at most ${km(b.gap_km)} above the shortest possible`}</>
            : b.user && <>{km(b.user.total_km)}{b.more_km != null && (b.more_km > 0.5 ? ` · ${km(b.more_km)} more than the best order` : ' · as short as the best order')}</>}
            {shown.suggested && editable && <em className="not-italic text-[11px] font-[750] text-[#8b7cf6] tracking-[.05em] uppercase">Suggested</em>}</p>
          <span className="gap-2 flex flex-wrap">
            {editable && anySuggested && check && <button type="button" className={`b-btn ${primaryClass}`} onClick={useSuggested}>Use the suggested order</button>}
            {editable && !anySuggested && <button type="button" className="b-btn" onClick={useSuggested}>Reset to the suggested order</button>}
            {rot > 0 && <>
              <button type="button" className="b-btn" disabled={offset === 0} {...tip(offset === 0 && 'These are the first years')} onClick={() => { setOffset(o => Math.max(0, o - n)); setMoving(null) }}>◂ Earlier</button>
              <button type="button" className="b-btn" onClick={() => { setOffset(o => o + n); setMoving(null) }}>Later ▸</button></>}
          </span>
        </div>
        {brokenRules.length > 0 && !shown.suggested && <ul className="pl-4.5 mt-2 gap-0.5 text-[#e5484d] text-[13px] grid">{brokenRules.map((x, i) => <li key={i}>{x}</li>)}</ul>}
        <p className="muted small">{editable
          ? <>The program suggests the shortest-travel order that keeps every rule. Drag a round to another weekend, or click it and then a free weekend; every change is checked.{n > 1 ? ` The calendar keeps ${n} season lines` : ''}{rot ? `; with the rotations, the venues repeat every ${cycle} year${cycle > 1 ? 's' : ''}.` : '.'}</>
          : <>Later years of the cycle, as the program would order them (only the first {n === 1 ? 'year is' : `${n} years are`} saved with the calendar).</>}</p>
      </>}
    </Card>

    <RouteFigures year={shownLine} route={b ? (shown.suggested ? b.best : b.user) : null} order={order} venues={venues} rules={rules}/>
      <Card eyebrow="Rotation" title={rot ? `${words[rot] ?? rot} slot${rot > 1 ? 's' : ''}, ${big === 0 ? `${rules.min_rotation} venues each` : big === rot ? `${rules.max_rotation} venues each` : `${rules.min_rotation} or ${rules.max_rotation} venues each`}` : 'Every venue races every season'}
        actions={rot ? <span className={bdPill}>pattern repeats every {cycle} year{cycle > 1 ? 's' : ''}</span> : null}>
        <RotationTable doc={doc} years={lines} shown={shownLine} venues={venues} active={target?.kind === 'r' ? target : null}
          raceOf={id => { const k = order.findIndex(r => r.circuit === id); return k < 0 ? null : { weekend: order[k].weekend, round: k + 1 } }}
          onCell={(s, k) => { setActive({ kind: 'r', s, k }); const id = doc.rotations[s][k]; if (id) pick(id) }} onClear={(s, k) => clear({ kind: 'r', s, k })}
          onMove={(s, k, by) => update(d => ({ ...d, rotations: d.rotations.map((x, j) => j !== s ? x : x.map((y, i) => i === k + by ? x[k] : i === k ? x[k + by] : y)) }))}
          permanent={<div className="pl-9 mt-0 border-l border-l-line [&&]:upto-1100:pl-0 [&&]:upto-1100:border-l-0">
            <p className="mb-2.5 gap-3 min-h-3.75 flex items-baseline"><b className="text-[14px]">Permanent</b><small className="text-quiet text-[12px]">{doc.permanent.filter(Boolean).length} of {doc.permanent.length} · every season</small></p>
            <div className="gap-2 grid grid-cols-[repeat(auto-fill,minmax(124px,1fr))]">{doc.permanent.map((id, i) => { const v = venues.get(id), on = sameSlot(target, { kind: 'p', i })
              return <span key={i} className={'bd-cell relative block' + (on ? ' target' : '') + (id ? '' : ' empty')} style={{ '--c': vColour(v) } as CSSProperties}>
                <button className="px-2.5 py-2.25 truncate rounded-[10px] border-r border-l-3 border-y border-r-line border-l-(color:--c) border-y-line w-full box-border text-left bg-ink-2 text-ink text-[13px] cursor-pointer enabled:cursor-pointer [.bd-cell.empty>&]:border-l-line [.bd-cell.empty>&]:border-dashed [.bd-cell.target>&]:[outline:2px_dashed_#ff5c8a] [.bd-cell.target>&]:outline-offset-1" type="button" onClick={() => { setActive({ kind: 'p', i }); if (id) pick(id) }} {...tip(v ? v.name : 'Empty: click, then pick a venue')}>{v ? short(v) : <i className="text-quiet">{on ? 'pick a venue' : 'empty'}</i>}</button>
                {id && <span className="right-1.5 top-[50%] gap-px absolute transform-[translateY(-50%)] flex opacity-0 transition-[opacity] [.bd-cell:hover_&]:opacity-100 [.bd-cell:focus-within_&]:opacity-100"><button className="size-5.5 rounded-md bg-surface text-muted cursor-pointer text-[12px] enabled:cursor-pointer disabled:opacity-30 [&:not(:disabled)]:hover:text-ink" type="button" aria-label={`Empty this slot (${v?.name})`} onClick={() => clear({ kind: 'p', i })}>×</button></span>}
              </span> })}</div>
          </div>}/>
        <p className="muted small mt-4.5 leading-[1.5]">Each slot keeps its weekend and sets its own venue count: {rules.min_rotation} venues take turns every other year, {rules.max_rotation} venues every third year.
          {` ${doc.permanent.length} permanent venues + ${rot} slot${rot === 1 ? '' : 's'} = ${races} races a season, ${doc.permanent.length + doc.rotations.reduce((a, r) => a + r.length, 0)} venues in all.`}</p>
      </Card>

    <div className="gap-4 grid grid-cols-[1fr_1fr] [&&]:upto-980:grid-cols-[1fr]">
      <Card eyebrow="This calendar" title="Name and reasoning">
        <input className="py-1 mb-3 border-b border-b-line border-dashed text-[20px] font-[650] w-full box-border bg-transparent text-ink focus:border-b-[#ff5c8a] focus:[outline:none]" value={doc.title} maxLength={80} placeholder="Name your calendar" aria-label="Calendar title" onChange={e => update(d => ({ ...d, title: e.target.value }))}/>
        <textarea className="px-3 py-2.5 rounded-xl border border-line w-full box-border bg-surface text-ink [resize:vertical]" value={doc.philosophy} maxLength={2000} rows={6} placeholder="What the calendar is built around: regions, travel, heritage, the fans…"
          onChange={e => update(d => ({ ...d, philosophy: e.target.value }))}/>
      </Card>
      <SimulationCard reason={sim} line={shownLine}/>
    </div>
    <RulesCard rules={rules}/>
  </>
}

const slotName = (sl: Slot) => sl.kind === 'p' ? `permanent slot ${sl.i + 1}` : `slot ${letter(sl.s)}, place ${sl.k + 1}`
const km = (x: number) => Math.round(x).toLocaleString('en-GB') + ' km'

/** The shown season's route in numbers: travel, longest leg, back-to-backs and triples, the summer break. */
function RouteFigures({ year, route, order, venues, rules }: { year: number; route: BuiltRoute | null; order: Race[]; venues: Map<string, Venue>; rules: Rules }) {
  const name = (id?: string) => { const v = id ? venues.get(id) : undefined; return short(v) }
  const legs = (route?.races ?? []).map((r, k, a) => ({ km: r.leg_km, from: a[k - 1]?.circuit, to: r.circuit })).filter(l => l.from)
  const longest = legs.reduce<(typeof legs)[number] | null>((b, l) => !b || l.km > b.km ? l : b, null)
  const weeks = order.map(r => r.weekend).filter(w => WEEKENDS.includes(w)).sort((a, b) => a - b)
  const runs: number[][] = []
  for (const w of weeks) { const l = runs[runs.length - 1]; if (l && w === l[l.length - 1] + 1) l.push(w); else runs.push([w]) }
  const doubles = runs.filter(r => r.length === 2).length, triples = runs.filter(r => r.length >= 3).length
  const taken = new Set(weeks)
  let brk: number[] = [], cur: number[] = []
  WEEKENDS.forEach(w => { if (inSummer(w) && !taken.has(w)) cur.push(w); else { if (cur.length > brk.length) brk = cur; cur = [] } })
  if (cur.length > brk.length) brk = cur
  return <Card className="bd-figs" eyebrow="This calendar" title="The route in numbers" actions={<span className={bdPill}>Year {year}</span>}>
    {order.length ? <div className="cs-tiles upto-900:grid-cols-2">
      <p><small>Travel</small><b>{route ? `${Math.round(route.total_km / 1000)}k km` : '–'}</b><span>great circle, race to race</span></p>
      <p><small>Longest leg</small><b>{longest ? km(longest.km) : '–'}</b><span>{longest ? `${name(longest.from)} → ${name(longest.to)}` : 'no route yet'}</span></p>
      <p><small>Back-to-backs</small><b>{doubles}</b><span>and {triples} triple-header{triples === 1 ? '' : 's'}</span></p>
      <p><small>Summer break</small><b>{brk.length} week{brk.length === 1 ? '' : 's'}</b>
        <span>{brk.length ? `${weekendLabel(brk[0])} – ${weekendLabel(brk[brk.length - 1])}, nothing raced` : 'no free weekend in July–August'}{brk.length < rules.summer_break_weekends ? ` · needs ${rules.summer_break_weekends}` : ''}</span></p>
    </div> : <p className="muted">The figures appear once every slot is filled and the season is ordered.</p>}
  </Card>
}

function SimulationCard({ reason, line }: { reason: string; line: number }) {
  return <Card className="sim-card" eyebrow="Simulation" title={`Run the Year ${line} championship on your calendar`}>
    <div className="gap-2.5 grid justify-items-start">
      <p>A simulation runs the whole season on this calendar, race by race, with each venue's weather, and shows the
        championship it produces: points, titles and how often each driver wins.</p>
      <button type="button" className={`b-btn ${primaryClass}`} disabled aria-disabled="true" {...tip({ who: 'Coming later', why: reason })}>Run your own simulation</button>
      <p className="muted small">{reason}</p>
    </div>
    <div className="mt-3.5 gap-2.5 grid grid-cols-[1fr_1fr] opacity-55" aria-hidden="true">
      <div className={simStatesDiv}><small className={simStatesSmall}>While it runs</small><div className="overflow-hidden rounded-[3px] h-1.5 bg-line"><i className="block w-[35%] h-full bg-[#8b7cf6]"/></div><span className="muted small">Simulating Year {line}: races run so far, time left</span></div>
      <div className={simStatesDiv}><small className={simStatesSmall}>Results</small><span className="muted small">Shown here: the standings it produces and each driver's chances.</span></div>
    </div>
  </Card>
}

function RulesCard({ rules }: { rules: Rules }) {
  const items: ReactNode[] = [
    `Races from the ${rules.first_weekend} to the ${rules.last_weekend}: the same ${WEEKENDS.length} weekends every year.`,
    `${rules.min_races} to ${rules.max_races} races a season; a venue appears once in a calendar.`,
    `At most ${rules.max_in_a_row} races in a row; ${rules.rest_after_triple} free weekends after a triple-header, ${rules.rest_after_other} after a double-header or a single race.`,
    `A summer break of at least ${rules.summer_break_weekends} free weekends in a row in July and August.`,
    `Rotation slots of ${rules.min_rotation} or ${rules.max_rotation} venues, taking turns year by year. At most half the races of a season are rotation slots, rounded down: 12 of 24, 11 of 23.`,
    `A week is blocked at a venue where its race weekend (Friday to Sunday) had snow or a freezing day in ${Math.round(rules.blocked_cold_share * 100)} % of years or more; heat (a 31 °C weekend day in half the years, a 40 °C one in ${Math.round(rules.warn_extreme_heat_share * 100)} %) only warns. Only the race weekend counts, never the rest of the week.`,
    'Each venue races on the layout last used there, at the time it last raced.',
  ]
  return <Card eyebrow="Rules" title="What every calendar keeps"><ul className="pl-4.5 gap-1 grid text-muted text-[13.5px]">{items.map((x, i) => <li key={i}>{x}</li>)}</ul></Card>
}

/** The signed-in user's saved calendars, drafts first, in a card above the page: open one in the builder. */
function MyCalendars() {
  const account = useAccount()
  const mine = useApi(signal => account.status === 'in' ? calendarApi.mine(signal) : Promise.resolve(null), [account.status])
  return <InfoDialog buttonClass="b-btn" icon={false} label="My calendars" eyebrow="Builder" title="My calendars">
    {account.status !== 'in'
      ? <div className="gap-3 grid justify-items-start"><p className="text-muted">Sign in to see the calendars you saved.</p>
        <button type="button" className={`b-btn ${primaryClass}`} onClick={() => openAccount({ reason: 'Sign in to see the calendars you saved.' })}>Sign in</button></div>
      : <Loaded state={mine}>{m => {
        const items = [...(m?.calendars ?? [])].sort((a, b) => (a.status === 'draft' ? 0 : 1) - (b.status === 'draft' ? 0 : 1))
        return <CalendarList items={items} empty="No calendar saved yet: build one and save it." href={c => `/calendar/build/${c.id}`} status/>
      }}</Loaded>}
  </InfoDialog>
}
