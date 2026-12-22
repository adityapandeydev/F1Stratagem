import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, Navigate, useBlocker, useLocation, useNavigate, useParams } from 'react-router'
import { openAccount, signedIn, useAccount } from '../account/account'
import { ApiError } from '../api/client'
import type { Rules } from '../api/types/calendar-venues'
import { useApi } from '../api/useApi'
import { InfoDialog } from '../ui/InfoDialog'
import { Loaded } from '../ui/States'
import { useTitle } from '../ui/title'
import { tip } from '../ui/tip'
import { BuilderCheck } from './BuilderCheck'
import { BuilderPlace } from './BuilderPlace'
import { BuilderStart } from './BuilderStart'
import { calendarApi, withoutRealYears, type CalendarDocument, type CalendarOrder, type Venue } from './builderApi'
import { CalendarList } from './FansPage'
import { useLatestCalendar } from './latest'
import { nameVenues } from './names'
import { primary } from './Stepper'
import { circuitsFor, emptyPlan, fromDocument, fromSeason, regionShares, toDocument, type Plan, type Slot, type Venues } from './plan'
import { zone, type Zone } from './CalendarViews'

const DRAFT = 'f1s.calendar.draft'
const blank: CalendarDocument = { title: '', philosophy: '', permanent: Array(20).fill(''), rotations: [], seasons: [] }

/** The calendar not saved to an account yet, kept in this browser. */
function readDraft(): CalendarDocument | null {
  try { const d = withoutRealYears(JSON.parse(localStorage.getItem(DRAFT) ?? '')); return d && Array.isArray(d.permanent) && Array.isArray(d.rotations) ? { ...blank, ...d } : null } catch { return null }
}

export type Step = 1 | 2 | 3
/** A season the order search found, shown before it is taken. */
export type Offer = CalendarOrder & { kind: 'order' | 'fill' }
/** What the three steps share. */
export type Build = {
  plan: Plan; venues: Venues; rules: Rules; season: ReturnType<typeof useLatestCalendar>
  change: (f: (p: Plan) => Plan) => void; begin: (p: Plan, loose?: string[][]) => void; go: (s: Step) => void
  offer: Offer | null; busy: 'order' | 'fill' | null; bestOrder: () => void; fill: (want?: Record<Zone, number>, races?: number) => void; answer: (yes: boolean) => void
  say: (text: string | null) => void
}

export function BuilderPage() {
  useTitle('Build a season', 'Calendar')
  const { id } = useParams(), savedId = id ? Number(id) : null
  const venues = useApi(signal => calendarApi.venues(signal), [])
  const saved = useApi(signal => savedId ? calendarApi.get(savedId, signal) : Promise.resolve(null), [savedId])
  if (saved.status === 'ok' && saved.data && !saved.data.mine) return <Navigate replace to={`/community/calendars/${savedId}`}/>
  return <main className="championship builder" aria-labelledby="builder-title">
    <Loaded state={venues}>{v => <Loaded state={saved}>{s => (s?.id ?? null) === savedId &&
      <Builder key={savedId ?? 'draft'} rules={v.rules} list={v.venues} savedId={savedId} initial={s ? s.document : readDraft() ?? blank} initialStatus={s?.status ?? null}/>}</Loaded>}</Loaded>
  </main>
}

function Builder({ rules, list, savedId, initial, initialStatus }: { rules: Rules; list: Venue[]; savedId: number | null; initial: CalendarDocument; initialStatus: string | null }) {
  const navigate = useNavigate(), location = useLocation(), season = useLatestCalendar()
  const from = location.state as { start?: 'blank' | 'season'; notice?: string; step?: Step } | null
  const venues = useMemo(() => { nameVenues(list); return new Map(list.map(v => [v.id, v])) }, [list])
  const [read] = useState(() => fromDocument(initial))
  const [plan, setPlan] = useState(read.plan), [past, setPast] = useState<Plan[]>([]), [dirty, setDirty] = useState(false)
  const [status, setStatus] = useState(initialStatus), [step, setStep] = useState<Step>(from?.step ?? (read.plan.slots.length || read.loose.length ? 2 : 1))
  const [notice, setNotice] = useState<string | null>(from?.notice ?? (read.moved ? 'Some races had another weekend in another year. Now a race keeps one weekend in every year: the one of its first year.' : null))
  const [offer, setOffer] = useState<Offer | null>(null), [busy, setBusy] = useState<'order' | 'fill' | null>(null), [saving, setSaving] = useState(false)

  // a calendar on an account loses its unsaved changes when the page goes: ask first. A new one stays in this browser by itself.
  const unsaved = useRef(false); unsaved.current = savedId != null && dirty
  const blocker = useBlocker(({ currentLocation, nextLocation }) => unsaved.current && currentLocation.pathname !== nextLocation.pathname)
  useEffect(() => {
    if (blocker.state !== 'blocked') return
    if (confirm('Leave without saving? The changes to this calendar will be lost.')) blocker.proceed(); else blocker.reset()
  }, [blocker])
  useEffect(() => {
    const ask = (e: BeforeUnloadEvent) => { if (unsaved.current) e.preventDefault() }
    addEventListener('beforeunload', ask); return () => removeEventListener('beforeunload', ask)
  }, [])
  useEffect(() => { if (savedId == null) localStorage.setItem(DRAFT, JSON.stringify(toDocument(plan))) }, [plan, savedId])

  // the newest search only: a change made meanwhile makes its answer worthless
  const search = useRef(0)
  const stop = () => { search.current++; setBusy(null); setOffer(null) }
  const change = (f: (p: Plan) => Plan) => { const next = f(plan); if (next === plan) return; stop(); setPast(h => [...h.slice(-60), plan]); setPlan(next); setDirty(true) }
  const undo = () => { const last = past.at(-1); if (!last) return; stop(); setPlan(last); setPast(h => h.slice(0, -1)); setDirty(true) }
  const fail = (e: unknown) => setNotice(e instanceof ApiError ? e.message.charAt(0).toUpperCase() + e.message.slice(1) + '.' : String(e))
  const ask = async (kind: 'order' | 'fill', p: Plan, slots: Slot[], take: boolean) => {
    const k = ++search.current; setBusy(kind); setOffer(null); setNotice(null)
    try {
      const r = await calendarApi.order({ slots, races: p.races })
      if (k !== search.current) return
      if (r.none) setNotice(r.none.charAt(0).toUpperCase() + r.none.slice(1) + '.')
      else if (take) { setPast(h => [...h.slice(-60), plan]); setPlan({ ...p, slots: r.slots }); setDirty(true); setStep(2) }
      else setOffer({ ...r, kind })
    } catch (e) { if (k === search.current) fail(e) } finally { if (k === search.current) setBusy(null) }
  }
  const b: Build = {
    plan, venues, rules, season, change, say: setNotice, offer, busy,
    go: s => { setStep(s); if (s === 1) stop(); window.scrollTo({ top: 0, behavior: 'smooth' }) },
    begin: (p, loose = []) => {
      const next = { ...p, title: plan.title, philosophy: plan.philosophy }
      if (savedId != null) {  // a saved calendar stays as it is: this starts another one
        localStorage.setItem(DRAFT, JSON.stringify({ ...toDocument(p) })); navigate('/calendar/build', { state: { step: 2 } }); return
      }
      if (loose.length) void ask('fill', next, [...p.slots, ...loose.map(circuits => ({ circuits, weekend: 0 }))], true)
      else { change(() => next); setStep(2) }
      setNotice(null)
    },
    bestOrder: () => void ask('order', plan, plan.slots, false),
    fill: (want, races) => {
      const p = want ? { ...plan, races: races ?? plan.races, slots: [] } : plan, used = new Set(p.slots.flatMap(s => s.circuits))
      const missing = want ?? regionShares(p.races, season)
      if (!want) for (const s of p.slots) { const z = zoneOf(venues.get(s.circuits[0])); if (z && missing[z] > 0) missing[z]-- }
      const ids = circuitsFor(missing, venues, used).slice(0, p.races - p.slots.length)
      void ask('fill', p, [...p.slots, ...ids.map(id => ({ circuits: [id], weekend: 0 }))], !!want)
    },
    answer: yes => { if (yes && offer) { const slots = offer.slots; change(p => ({ ...p, slots })) } setOffer(null) },
  }
  // "Start from the season" and "Start blank" on the calendar page: once, then out of the address, so a reload keeps the draft
  const started = useRef<string | null>(null)
  useEffect(() => {
    if (!from?.start || started.current === location.key || (from.start === 'season' && !season)) return
    started.current = location.key
    if (!plan.slots.length || confirm('Replace the calendar you were building? It is not saved.')) {
      if (from.start === 'blank') { change(() => emptyPlan()); setStep(1) } else { change(() => fromSeason(season!, venues, rules)); setStep(2) }
    }
    navigate(location.pathname, { replace: true, state: null })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from, season, location.key])
  // circuits of an older draft that never got a weekend
  useEffect(() => { if (read.loose.length) void ask('fill', read.plan, [...read.plan.slots, ...read.loose.map(circuits => ({ circuits, weekend: 0 }))], true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const save = async (publish = false) => {
    setSaving(true); setNotice(null)
    try {
      const body = { ...toDocument(plan), title: plan.title.trim() || 'Untitled calendar' }
      let r = savedId && !dirty ? { id: savedId, status: status ?? 'draft' }
        : await signedIn(savedId ? 'Sign in to save your changes: they stay on this page until you do.' : 'Sign in or create an account to save your calendar. It stays in this browser until you do.', () => savedId ? calendarApi.save(savedId, body) : calendarApi.create(body))
      if (!r) return
      const id = r.id, back = r.status === 'draft' && status === 'published'
      unsaved.current = false; setDirty(false); setStatus(r.status)
      let text = back ? 'Saved. It breaks a rule now, so it went back to draft.' : 'Saved to your account.'
      if (publish) try { r = await calendarApi.publish(id); setStatus(r.status); text = 'Published: it is listed in the Community tab.' } catch (e) { text = 'Saved, but not published: ' + (e instanceof ApiError ? e.message : String(e)) + '.' }
      setNotice(text)
      if (!savedId) { localStorage.removeItem(DRAFT); navigate(`/calendar/build/${id}`, { replace: true, state: { notice: text, step } }) }
    } catch (e) { fail(e) } finally { setSaving(false) }
  }
  const unpublish = async () => {
    try { const r = await signedIn('Sign in to change your calendar.', () => calendarApi.unpublish(savedId!)); if (r) { setStatus(r.status); setNotice('Back to draft: only you see it.') } } catch (e) { fail(e) }
  }
  const share = async () => {
    const url = `${window.location.origin}/community/calendars/${savedId}`
    try { await navigator.clipboard.writeText(url); setNotice(`Link copied: ${url}`) } catch { setNotice(`Share this link: ${url}`) }
  }
  const remove = async () => {
    if (!confirm('Delete this calendar? This cannot be undone.')) return
    try { if (await signedIn('Sign in to delete your calendar.', async () => { await calendarApi.remove(savedId!); return true })) { unsaved.current = false; navigate('/calendar/build', { replace: true }) } } catch (e) { fail(e) }
  }
  const own: ReactNode = savedId && <>
    {status === 'published' && <><button type="button" className="b-btn" onClick={share}>Copy the link</button><button type="button" className="b-btn" onClick={unpublish}>Unpublish</button></>}
    <button type="button" className="b-btn danger" onClick={remove}>Delete</button></>

  return <>
    <header className="champ-heading">
      <div><p className="eyebrow"><Link to="/calendar">Calendar</Link> · build your own{savedId ? ` · ${status === 'published' ? 'published' : 'draft'}` : ''}{dirty && savedId ? ' · unsaved changes' : ''}</p>
        <h1 id="builder-title">Build a season</h1></div>
      <div className="gap-4 grid justify-items-end [&&]:upto-1080:justify-items-start">
        <Steps step={step} filled={plan.slots.length > 0} whole={plan.slots.length >= plan.races} go={b.go}/>
        <div className="gap-2 flex items-center flex-wrap">
          <MyCalendars/>
          {step > 1 && <><button type="button" className="b-btn" disabled={!past.length} {...tip(!past.length && { who: 'Nothing to undo', why: 'No change yet.' })} onClick={undo}>↶ Undo</button>
            <button type="button" className="b-btn" disabled={saving || (!!savedId && !dirty)} {...tip(!!savedId && !dirty && { who: 'Nothing to save', why: 'No change since the last save.' })} onClick={() => save()}>Save</button></>}
        </div></div>
    </header>
    {notice && <p className="px-4 py-3 rounded-2xl border border-line bg-surface flex items-center gap-3 text-[14px]" role="status"><span className="flex-1">{notice}</span><button type="button" className="text-muted text-[17px] leading-none cursor-pointer hover:text-ink" aria-label="Close" onClick={() => setNotice(null)}>×</button></p>}
    {step === 1 ? <BuilderStart b={b}/> : step === 2 ? <BuilderPlace b={b}/> : <BuilderCheck b={b} saving={saving} dirty={dirty || !savedId} status={status} save={save} own={own}/>}
  </>
}

const zoneOf = (v?: Venue) => v ? zone(v.country) : null

/** The three steps: any of them can be opened at any time, except those that have nothing to show yet. */
function Steps({ step, filled, whole, go }: { step: Step; filled: boolean; whole: boolean; go: (s: Step) => void }) {
  return <ol className="flex items-center gap-3 upto-700:gap-2">{(['Start', 'Choose and place', 'Check and publish'] as const).map((name, i) => { const n = (i + 1) as Step, on = n === step, done = n < step || (n === 1 && filled) || (n === 2 && whole)
    return <li key={name} className="flex items-center gap-3 upto-700:gap-2">{i > 0 && <i className="w-10 h-px bg-line upto-1080:w-5 upto-700:w-3"/>}
      <button type="button" aria-current={on ? 'step' : undefined} disabled={n === 3 && !filled} {...tip(n === 3 && !filled && { who: name, why: 'Place a race first.' })} onClick={() => go(n)} className={`flex items-center gap-2.5 text-[14.5px] font-[650] cursor-pointer disabled:cursor-default ${on ? 'text-ink' : 'text-quiet enabled:hover:text-ink'}`}>
        <span className={`size-7.5 rounded-full grid place-items-center text-[13px] font-bold border ${on ? 'border-transparent bg-(image:--tab-ink) text-tab-ink-text' : done ? 'border-[color-mix(in_srgb,var(--better)_45%,transparent)] text-better' : 'border-line'}`}>{done && !on ? '✓' : n}</span>
        <span className={on ? '' : 'upto-700:hidden'}>{name}</span></button></li> })}</ol>
}

/** The signed-in reader's saved calendars, drafts first. */
function MyCalendars() {
  const account = useAccount()
  const mine = useApi(signal => account.status === 'in' ? calendarApi.mine(signal) : Promise.resolve(null), [account.status])
  return <InfoDialog buttonClass="b-btn" icon={false} label="My calendars" eyebrow="Builder" title="My calendars">
    {account.status !== 'in'
      ? <div className="gap-3 grid justify-items-start"><p className="text-muted">Sign in to see the calendars you saved.</p>
        <button type="button" className={primary} onClick={() => openAccount({ reason: 'Sign in to see the calendars you saved.' })}>Sign in</button></div>
      : <Loaded state={mine}>{m => <CalendarList items={[...(m?.calendars ?? [])].sort((a, b) => (a.status === 'draft' ? 0 : 1) - (b.status === 'draft' ? 0 : 1))} empty="No calendar saved yet: build one and save it." href={c => `/calendar/build/${c.id}`} status/>}</Loaded>}
  </InfoDialog>
}
