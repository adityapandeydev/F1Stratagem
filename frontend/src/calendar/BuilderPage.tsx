import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router'
import { useApi } from '../api/useApi'
import { ApiError } from '../api/client'
import { Card } from '../ui/Card'
import { Loaded } from '../ui/States'
import { Globe, type GlobeVenue } from './Globe'
import { SeasonLegend, SeasonLine, type Race } from './SeasonLine'
import { calendarApi, cycleYears, lineCount, seasonVenues, type CalendarBuild, type CalendarDocument, type Venue } from './builderApi'
import { currentAccount, openAccount, useAccount } from '../account/account'
import { ChampionshipPicker } from '../championship/ChampionshipPicker'
import { InfoDialog } from '../ui/InfoDialog'
import { CalendarList } from './FansPage'
import type { Rules } from '../api/types/calendar-venues'
import './calendar.css'
import './builder.css'

const DRAFT = 'f1s.calendar.draft'
const nextYear = () => new Date().getUTCFullYear() + 1
const blank = (): CalendarDocument => ({ title: '', philosophy: '', first_season: nextYear(), permanent: Array(16).fill(''), rotations: [], seasons: [] })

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

/** A document whose stored seasons hold only the venues racing in them. */
function prune(doc: CalendarDocument): CalendarDocument {
  return { ...doc, seasons: doc.seasons.map(s => {
    const ids = new Set(seasonVenues(doc, s.season))
    return { ...s, races: s.races.filter(r => ids.has(r.circuit)) }
  }).filter(s => s.season >= doc.first_season && s.season < doc.first_season + lineCount(doc.rotations)) }
}

export function BuilderPage() {
  const { id } = useParams()
  const savedId = id ? Number(id) : null
  const navigate = useNavigate()
  const venues = useApi(signal => calendarApi.venues(signal), [])
  const saved = useApi(signal => savedId ? calendarApi.get(savedId, signal) : Promise.resolve(null), [savedId])
  // "Start from a season" or "Start blank" on the calendar page
  const start = (useLocation().state as { start?: 'blank' | Pick<CalendarDocument, 'permanent' | 'rotations'> } | null)?.start
  if (saved.status === 'ok' && saved.data && !saved.data.mine) { navigate(`/community/calendars/${savedId}`, { replace: true }); return null }
  return <main className="championship builder" aria-labelledby="builder-title">
    <Loaded state={venues}>{v => <Loaded state={saved}>{s =>
      <Builder key={savedId ?? (start ? JSON.stringify(start).length : 'draft')} rules={v.rules} venues={v.venues} savedId={savedId}
        initial={s ? s.document : start === 'blank' ? blank() : start ? { ...blank(), ...start }
          : (() => { try { return JSON.parse(localStorage.getItem(DRAFT) ?? '') as CalendarDocument } catch { return blank() } })()}
        initialStatus={s?.status ?? null}/>}</Loaded>}</Loaded>
  </main>
}

function Builder({ rules, venues: list, savedId, initial, initialStatus }: { rules: Rules; venues: Venue[]; savedId: number | null; initial: CalendarDocument; initialStatus: string | null }) {
  const navigate = useNavigate()
  const venues = useMemo(() => new Map(list.map(v => [v.id, v])), [list])
  const [doc, setDoc] = useState<CalendarDocument>(() => prune({ ...blank(), ...initial }))
  const [dirty, setDirty] = useState(false)
  const [status, setStatus] = useState<string | null>(initialStatus)
  const [picked, setPicked] = useState<string | null>(null)
  const [focus, setFocus] = useState<{ id: string; n: number } | null>(null)
  const [offset, setOffset] = useState(0)
  const [line, setLine] = useState<number | null>(null)
  const [check, setCheck] = useState<CalendarBuild | null>(null)
  const [checking, setChecking] = useState(false)
  const [notice, setNotice] = useState<string | null>((useLocation().state as { notice?: string } | null)?.notice ?? null)
  const [busy, setBusy] = useState(false)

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
  const visited = doc.permanent.length + doc.rotations.reduce((a, r) => a + r.length, 0)
  const lines = Array.from({ length: n }, (_, k) => doc.first_season + offset + k)
  // the venues of the rotation slots: drawn as rotation venues in the season lines
  const rotationIds = new Set(doc.rotations.flat().filter(Boolean))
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
    if (doc.permanent.includes('') || doc.rotations.some(r => r.includes(''))) { setCheck(null); setChecking(false); return }
    const t = setTimeout(() => {
      setChecking(true)
      calendarApi.check({ first_season: doc.first_season, permanent: doc.permanent, rotations: doc.rotations, seasons: editable ? doc.seasons : [], lines, search: true }, ctl.signal)
        .then(r => { if (k === req.current) setCheck(r) }, () => null)
        .finally(() => { if (k === req.current) setChecking(false) })
    }, 350)
    return () => { clearTimeout(t); ctl.abort() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(doc.permanent), JSON.stringify(doc.rotations), JSON.stringify(doc.seasons), doc.first_season, offset])

  const role = (id: string): { role: GlobeVenue['role']; slot?: number } => {
    if (doc.permanent.includes(id)) return { role: 'permanent' }
    const s = doc.rotations.findIndex(r => r.includes(id))
    return s >= 0 ? { role: 'rotation', slot: s + 1 } : { role: 'none' }
  }
  const globe: GlobeVenue[] = list.filter(v => v.latitude != null && v.longitude != null).map(v => ({
    id: v.id, name: v.name, country: v.country, lon: v.longitude!, lat: v.latitude!, code: v.code, recent: v.recent, last: v.last_season, ...role(v.id) }))
  const built = (y: number) => check?.seasons.find(s => s.season === y) ?? null
  const lineRaces = (y: number): { races: Race[]; suggested: boolean } => {
    const own = editable ? doc.seasons.find(s => s.season === y) : undefined
    if (own) return { races: own.races, suggested: false }
    return { races: (built(y)?.best?.races ?? []).map(r => ({ circuit: r.circuit, date: r.date })), suggested: true }
  }
  const route: [number, number][] = lineRaces(shownLine).races.map(r => venues.get(r.circuit)).filter((v): v is Venue => !!v && v.latitude != null)
    .map(v => [v.longitude!, v.latitude!])
  // a venue picked on the globe or in the list goes into the highlighted slot (the first empty one unless the user chose
  // another); the next empty slot is highlighted after it
  const pick = (id: string, turn = true) => {
    setPicked(id)
    if (turn) setFocus({ id, n: Date.now() })
    if (role(id).role !== 'none' || !target) return
    const next = put(doc, target, id)
    update(() => next)
    setActive(slots(next).find(sl => !slotOf(next, sl)) ?? null)
  }
  const remove = (id: string) => update(d => ({ ...d, permanent: d.permanent.map(x => x === id ? '' : x), rotations: d.rotations.map(r => r.map(x => x === id ? '' : x)) }))
  const clear = (sl: Slot) => { update(d => put(d, sl, '')); setActive(sl) }
  const useSuggested = () => {
    if (!check) return
    update(d => ({ ...d, seasons: lines.map(y => ({ season: y, races: (built(y)?.best?.races ?? []).map(r => ({ circuit: r.circuit, date: r.date })) })).filter(s => s.races.length) }))
  }
  const setLineRaces = (y: number, rs: Race[]) => update(d => ({ ...d, seasons: [...d.seasons.filter(s => s.season !== y), { season: y, races: rs }] }))

  const fail = (e: unknown) => setNotice(e instanceof ApiError ? e.message : String(e))
  const save = async () => {
    if (currentAccount().status !== 'in' && !(await openAccount({ reason: 'Sign in or create an account to save your calendar. It stays on this device until you do.' }))) return
    setBusy(true); setNotice(null)
    try {
      const body = { ...doc, title: doc.title.trim() || 'Untitled calendar' }
      const r = savedId ? await calendarApi.save(savedId, body) : await calendarApi.create(body)
      setDirty(false); setStatus(r.status)
      setNotice(r.status === 'draft' && status === 'published' ? 'Saved. It breaks a rule now, so it went back to draft.' : 'Saved to your account.')
      if (!savedId) { localStorage.removeItem(DRAFT); navigate(`/calendar/build/${r.id}`, { replace: true, state: { notice: 'Saved to your account.' } }) }
    } catch (e) { fail(e) } finally { setBusy(false) }
  }
  const publish = async (on: boolean) => {
    if (!savedId) return
    setBusy(true); setNotice(null)
    try { const r = on ? await calendarApi.publish(savedId) : await calendarApi.unpublish(savedId); setStatus(r.status); setNotice(on ? 'Published: it is listed in the Community tab.' : 'Back to draft: only you see it.') }
    catch (e) { fail(e) } finally { setBusy(false) }
  }
  const del = async () => {
    if (!savedId || !confirm('Delete this calendar? This cannot be undone.')) return
    try { await calendarApi.remove(savedId); navigate('/calendar/build', { replace: true }) } catch (e) { fail(e) }
  }
  const startOver = () => { if (confirm('Start a new calendar? The one on screen stays only if it is saved.')) { localStorage.removeItem(DRAFT); setDoc(blank()); setOffset(0); if (savedId) navigate('/calendar/build') } }

  const problems = check?.problems ?? []
  const publishable = !!check?.publishable && offset === 0
  const anySuggested = lines.some(y => lineRaces(y).suggested)
  const sim = !savedId || dirty ? 'Save the calendar to your account first.' : !publishable ? 'Fix the broken rules of every season line first.' : 'Simulations open later: the championship simulation of a season line is being built.'

  return <>
    <header className="champ-heading builder-head">
      <div>
        <p className="eyebrow"><Link to="/calendar">Calendar</Link> · builder{savedId ? ` · ${status === 'published' ? 'published' : 'draft'}` : ''}{dirty && savedId ? ' · unsaved changes' : ''}</p>
        <input id="builder-title" className="builder-title" value={doc.title} maxLength={80} placeholder="Name your calendar" aria-label="Calendar title"
          onChange={e => update(d => ({ ...d, title: e.target.value }))}/>
      </div>
      <div className="builder-actions">
        <MyCalendars/>
        <button type="button" className="b-btn" onClick={startOver}>New</button>
        <button type="button" className="b-btn primary" disabled={busy || (!!savedId && !dirty)} onClick={save}>Save</button>
        {savedId && (status === 'published'
          ? <button type="button" className="b-btn" disabled={busy} onClick={() => publish(false)}>Unpublish</button>
          : <button type="button" className="b-btn" disabled={busy || dirty || !publishable} title={dirty ? 'Save first' : !publishable ? 'Every season line must keep every rule' : ''} onClick={() => publish(true)}>Publish</button>)}
        {savedId && <button type="button" className="b-btn danger" onClick={del}>Delete</button>}
      </div>
    </header>
    {notice && <p className="b-notice" role="status">{notice}</p>}

    <Card eyebrow="Shape" title={`${races} races a season · ${visited} venues${doc.rotations.length ? ` over ${cycle} season${cycle > 1 ? 's' : ''}` : ''}`}
      actions={<span className="year-range b-year">First season
        <ChampionshipPicker docked={false} label="First season" caption={String(doc.first_season)} value={String(doc.first_season)}
          options={Array.from({ length: 10 }, (_, k) => nextYear() + k).map(y => ({ id: String(y), label: String(y) }))}
          onChange={k => { setOffset(0); update(d => ({ ...d, first_season: Number(k), seasons: [] })) }}/></span>}>
      <div className="b-shape">
        <div className="b-step">
          <header><span>1</span><b>Races a season</b><small>{rules.min_races}–{rules.max_races}</small></header>
          <Stepper label="races a season" value={races} min={rules.min_races} max={rules.max_races}
            onChange={v => update(d => reshape(d, v, d.rotations.map(r => r.length).slice(0, maxRot(v))))}/>
        </div>
        <div className="b-step">
          <header><span>2</span><b>Rotation slots</b><small>0–{maxRot(races)}</small></header>
          <Stepper label="rotation slots" value={doc.rotations.length} min={0} max={maxRot(races)}
            onChange={v => update(d => reshape(d, races, Array.from({ length: v }, (_, s) => d.rotations[s]?.length ?? rules.min_rotation)))}/>
        </div>
        <div className="b-step">
          <header><span>3</span><b>{doc.rotations.length > 1 ? `Slots with ${rules.max_rotation} venues` : 'Venues in the rotation'}</b>
            <small>{doc.rotations.length > 1 ? `0–${doc.rotations.length}, the rest ${rules.min_rotation}` : `${rules.min_rotation} or ${rules.max_rotation}`}</small></header>
          {doc.rotations.length === 1 ? <div className="b-sizes"><span className="b-seg" role="group" aria-label="Venues in the rotation">
            {[rules.min_rotation, rules.max_rotation].map(n => <button key={n} type="button" aria-pressed={doc.rotations[0].length === n}
              onClick={() => update(d => reshape(d, races, [n]))}>{n} venues</button>)}
          </span></div>
            : doc.rotations.length > 1 ? <>
              <Stepper label={`slots with ${rules.max_rotation} venues`} value={doc.rotations.filter(r => r.length === rules.max_rotation).length} min={0} max={doc.rotations.length}
                onChange={v => update(d => bigFirst(d, races, v, rules.min_rotation, rules.max_rotation))}/>
              <p className="b-split">{(() => { const big = doc.rotations.filter(r => r.length === rules.max_rotation).length, small = doc.rotations.length - big
                return [big ? `${big} slot${big > 1 ? 's' : ''} of ${rules.max_rotation}` : '', small ? `${small} slot${small > 1 ? 's' : ''} of ${rules.min_rotation}` : ''].filter(Boolean).join(' · ') })()}</p>
            </> : <p className="b-none">No rotation slots</p>}
        </div>
      </div>
    </Card>

    <div className="builder-top">
      <Card className="globe-card" eyebrow="Pick venues" title="Every Formula One venue">
        <Globe venues={globe} route={route} picked={picked} focus={focus} onPick={id => pick(id, false)}/>
        <p className="cal-legend globe-legend">
          <span><i className="dot permanent"/>permanent</span><span><i className="dot rotation"/>in a rotation</span>
          <span><i className="dot recent"/>raced in the last {rules.recent_years} years</span><span><i className="dot historic"/>historic</span>
          {route.length > 1 && <span>line: route of {shownLine}</span>}
        </p>
      </Card>
      <VenuePanel list={list} picked={picked} rules={rules} role={role} target={target ? slotName(target) : null} onPick={pick} onRemove={remove}/>
    </div>

    <Card eyebrow="4 · Fill the slots" title={empty.length ? `${slots(doc).length - empty.length} of ${slots(doc).length} filled` : 'Every slot is filled'}>
      <p className="muted b-explain">{target ? <>Pick a venue on the globe or in the list: it goes into <b>{slotName(target)}</b>. Click any slot to fill or replace it.</> : 'Click a slot to replace its venue.'}</p>
      <div className="b-setup">
        <div>
          <h4>Permanent ({doc.permanent.length})</h4>
          <div className="b-pgrid">{doc.permanent.map((id, i) => <SlotButton key={i} label={`${i + 1}`} v={venues.get(id)} active={sameSlot(target, { kind: 'p', i })}
            onClick={() => { setActive({ kind: 'p', i }); if (id) pick(id) }} onClear={() => clear({ kind: 'p', i })}/>)}</div>
        </div>
        <div>
          <h4>Rotations ({doc.rotations.length})</h4>
          {doc.rotations.length === 0 && <p className="muted b-none">None: add rotation slots in step 2.</p>}
          <div className="b-slots">{doc.rotations.map((r, s) => <div key={s} className="b-slot">
            <b>Rotation {s + 1}<small>{r.length} venues, one a season</small></b>
            {r.map((id, k) => <div key={k} className="b-slot-row">
              <span className="yrs">{Array.from({ length: 2 }, (_, j) => doc.first_season + k + j * r.length).join(', ')}…</span>
              <SlotButton label={`R${s + 1}.${k + 1}`} v={venues.get(id)} active={sameSlot(target, { kind: 'r', s, k })}
                onClick={() => { setActive({ kind: 'r', s, k }); if (id) pick(id) }} onClear={() => clear({ kind: 'r', s, k })}/>
              <span className="b-move">
                <button type="button" disabled={k === 0} aria-label="Race earlier in the cycle" onClick={() => update(d => ({ ...d, rotations: d.rotations.map((x, j) => j !== s ? x : x.map((y, i) => i === k - 1 ? x[k] : i === k ? x[k - 1] : y)) }))}>↑</button>
                <button type="button" disabled={k === r.length - 1} aria-label="Race later in the cycle" onClick={() => update(d => ({ ...d, rotations: d.rotations.map((x, j) => j !== s ? x : x.map((y, i) => i === k + 1 ? x[k] : i === k ? x[k + 1] : y)) }))}>↓</button>
              </span>
            </div>)}
          </div>)}</div>
        </div>
      </div>
      {problems.length > 0 && <ul className="b-problems">{problems.map((p, i) => <li key={i}>{p}</li>)}</ul>}
    </Card>

    <Card eyebrow="Season lines" title={empty.length ? 'Fill every slot to see the seasons' : problems.length ? 'Fix the points above to see the seasons' : `${lines[0]}${n > 1 ? `–${lines[lines.length - 1]}` : ''}`}
      actions={problems.length || empty.length ? null : <div className="b-roll">
        {checking && <span className="muted">checking…</span>}
        {editable && anySuggested && check && <button type="button" className="b-btn primary" onClick={useSuggested}>Use the suggested order</button>}
        {editable && !anySuggested && <button type="button" className="b-btn" onClick={useSuggested}>Reset to the suggested order</button>}
        {doc.rotations.length > 0 && <>
          <button type="button" className="b-btn" disabled={offset === 0} onClick={() => setOffset(o => Math.max(0, o - n))}>◂ Earlier</button>
          <button type="button" className="b-btn" onClick={() => setOffset(o => o + n)}>Later ▸</button>
        </>}
      </div>}>
      {problems.length === 0 && empty.length === 0 && <>
        <p className="muted b-explain">{editable
          ? <>The calendar keeps {n === 1 ? 'one season line' : `${n} season lines`}: {doc.rotations.length ? `with the rotations, the venues repeat every ${cycle} season${cycle > 1 ? 's' : ''}; ` : ''}the program suggests the shortest-travel order that keeps every rule. Drag a round to another weekend, or click it and then a free week; every change is checked.</>
          : <>Later seasons of the cycle, as the program would order them (only the first {n === 1 ? 'season is' : `${n} seasons are`} saved with the calendar).</>}</p>
        {!check && <p className="muted">Searching the best order…</p>}
        <SeasonLegend/>
        {lines.map(y => { const l = lineRaces(y); return <SeasonLine key={y} year={y} races={l.races} venues={venues} built={built(y)} editable={editable} suggested={l.suggested}
          rotation={rotationIds}
          selected={y === shownLine} onSelect={() => setLine(y)} onChange={rs => setLineRaces(y, rs)}/> })}
      </>}
    </Card>

    <div className="builder-bottom">
      <Card eyebrow="Why this calendar" title="Your reasoning">
        <textarea className="b-text" value={doc.philosophy} maxLength={2000} rows={6} placeholder="What the calendar is built around: regions, travel, heritage, the fans…"
          onChange={e => update(d => ({ ...d, philosophy: e.target.value }))}/>
      </Card>
      <SimulationCard reason={sim} line={shownLine}/>
    </div>
    <RulesCard rules={rules}/>
  </>
}

const slotName = (sl: Slot) => sl.kind === 'p' ? `permanent slot ${sl.i + 1}` : `rotation ${sl.s + 1}, place ${sl.k + 1}`

function SlotButton({ label, v, active, onClick, onClear }: { label: string; v?: Venue; active: boolean; onClick: () => void; onClear: () => void }) {
  return <span className="b-slotbtn" data-active={active ? '' : undefined} data-empty={v ? undefined : ''}>
    <button type="button" onClick={onClick} title={v?.name ?? 'Empty slot'}><small>{label}</small>{v ? <><b>{v.code}</b> {v.locality || v.name}</> : <i>empty</i>}</button>
    {v && <button type="button" className="x" aria-label={`Empty this slot (${v.name})`} onClick={onClear}>×</button>}
  </span>
}

/** A number the user types (kept within min-max when the field is left) or steps with − and +. */
function Stepper({ value, min, max, onChange, label }: { value: number; min: number; max: number; onChange: (v: number) => void; label: string }) {
  const [text, setText] = useState(String(value))
  useEffect(() => setText(String(value)), [value])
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
  </span>
}

type Filter = 'all' | 'recent' | 'historic' | 'chosen'
function VenuePanel({ list, picked, rules, role, target, onPick, onRemove }: {
  list: Venue[]; picked: string | null; rules: Rules; role: (id: string) => { role: string; slot?: number }; target: string | null
  onPick: (id: string) => void; onRemove: (id: string) => void
}) {
  const [q, setQ] = useState(''), [filter, setFilter] = useState<Filter>('recent')
  const v = list.find(x => x.id === picked) ?? null
  const shown = list.filter(x => (filter === 'all' || (filter === 'recent' ? x.recent : filter === 'historic' ? !x.recent : role(x.id).role !== 'none'))
    && (!q || `${x.name} ${x.locality} ${x.country} ${x.code}`.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => b.last_season - a.last_season || a.name.localeCompare(b.name))
  const r = v ? role(v.id) : null
  return <Card className="venue-card" eyebrow="Venues" title={`${list.length} circuits`}>
    {v && r && <div className="v-detail">
      <h4>{v.name}</h4>
      <p className="muted">{[v.locality, v.country].filter(Boolean).join(', ')} · {v.races} championship race{v.races === 1 ? '' : 's'}, last in {v.last_season}
        {v.length_km ? ` · ${v.length_km.toFixed(3)} km` : ''}{v.recent ? '' : ' · historic'}</p>
      <p className="muted small">Races on the layout last used there, at the time it last raced.</p>
      <ClimateStrip v={v}/>
      <div className="v-actions">
        {r.role !== 'none' ? <>
          <span className="tag">{r.role === 'permanent' ? 'Permanent' : `Rotation ${r.slot}`}</span>
          <button type="button" className="b-btn" onClick={() => onRemove(v.id)}>Take it out</button>
        </> : <span className="muted small">Not in the calendar: every slot is filled, so empty one first (or click a slot to replace its venue).</span>}
      </div>
    </div>}
    {target && <p className="v-target">Next pick goes into <b>{target}</b></p>}
    <div className="v-tools">
      <input type="search" placeholder="Search circuit, city, country" value={q} onChange={e => setQ(e.target.value)} aria-label="Search venues"/>
      <div className="v-filters" role="group" aria-label="Show">
        {([['recent', `Last ${rules.recent_years} years`], ['historic', 'Historic'], ['all', 'All'], ['chosen', 'Chosen']] as [Filter, string][]).map(([k, l]) =>
          <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)}>{l}</button>)}
      </div>
    </div>
    <ul className="v-list">{shown.map(x => { const rr = role(x.id); return <li key={x.id}>
      <button type="button" aria-current={x.id === picked ? 'true' : undefined} onClick={() => onPick(x.id)}>
        <b>{x.code}</b><span>{x.name}<small>{x.country} · last {x.last_season}{x.recent ? ` · last ${rules.recent_years} years` : ''}</small></span>
        {rr.role !== 'none' && <em className={rr.role}>{rr.role === 'permanent' ? 'P' : `R${rr.slot}`}</em>}
      </button></li> })}
      {shown.length === 0 && <li className="muted">No venue matches.</li>}
    </ul>
  </Card>
}

/** The venue's climate over the racing season (March to mid-December), week by week. */
function ClimateStrip({ v }: { v: Venue }) {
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

function SimulationCard({ reason, line }: { reason: string; line: number }) {
  return <Card className="sim-card" eyebrow="Simulation" title={`Run the ${line} championship on your calendar`}>
    <div className="sim-empty">
      <p>A simulation runs the whole season on this calendar, race by race, with each venue's weather, and shows the
        championship it produces: points, titles and how often each driver wins.</p>
      <button type="button" className="b-btn primary" disabled aria-disabled="true" title={reason}>Run your own simulation</button>
      <p className="muted small">{reason}</p>
    </div>
    <div className="sim-states" aria-hidden="true">
      <div><small>While it runs</small><div className="sim-bar"><i/></div><span className="muted small">Simulating {line}: races run so far, time left</span></div>
      <div><small>Results</small><span className="muted small">Shown here: the standings it produces and each driver's chances.</span></div>
    </div>
  </Card>
}

function RulesCard({ rules }: { rules: Rules }) {
  const items: ReactNode[] = [
    `Races from the ${rules.first_weekend} to the ${rules.last_weekend}, on Sundays.`,
    `${rules.min_races} to ${rules.max_races} races a season; a venue appears once in a calendar.`,
    `At most ${rules.max_in_a_row} races in a row; ${rules.rest_after_triple} free weekends after a triple-header, ${rules.rest_after_other} after a double-header or a single race.`,
    `A summer break of at least ${rules.summer_break_weekends} free weekends in a row in July and August.`,
    `Rotation slots of ${rules.min_rotation} or ${rules.max_rotation} venues, taking turns year by year. At most half the races of a season are rotation slots, rounded down: 12 of 24, 11 of 23.`,
    `A week is blocked at a venue where snow or a freezing day came in ${Math.round(rules.blocked_cold_share * 100)} % of years or more; heat (a 31 °C day in half the years, a 40 °C day in ${Math.round(rules.warn_extreme_heat_share * 100)} %) only warns.`,
    'Each venue races on the layout last used there, at the time it last raced.',
  ]
  return <Card eyebrow="Rules" title="What every calendar keeps"><ul className="b-rules">{items.map((x, i) => <li key={i}>{x}</li>)}</ul></Card>
}

/** The signed-in user's saved calendars, drafts first, in a card above the page: open one in the builder. */
function MyCalendars() {
  const account = useAccount()
  const mine = useApi(signal => account.status === 'in' ? calendarApi.mine(signal) : Promise.resolve(null), [account.status])
  return <InfoDialog buttonClass="b-btn" icon={false} label="My calendars" eyebrow="Builder" title="My calendars">
    {account.status !== 'in'
      ? <div className="b-mine-out"><p>Sign in to see the calendars you saved.</p>
        <button type="button" className="b-btn primary" onClick={() => openAccount({ reason: 'Sign in to see the calendars you saved.' })}>Sign in</button></div>
      : <Loaded state={mine}>{m => {
        const items = [...(m?.calendars ?? [])].sort((a, b) => (a.status === 'draft' ? 0 : 1) - (b.status === 'draft' ? 0 : 1))
        return <CalendarList items={items} empty="No calendar saved yet: build one and save it." href={c => `/calendar/build/${c.id}`} status/>
      }}</Loaded>}
  </InfoDialog>
}
