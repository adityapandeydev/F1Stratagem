import { useEffect, useState, type ReactNode } from 'react'
import { getJson } from '../api/client'
import type { CalendarRoutes } from '../api/types/calendar-routes'
import { useApi } from '../api/useApi'
import { Segments } from '../championship/Segments'
import { calendarBuild, venueClimate } from '../methods/other'
import { sheet } from '../share/sheet'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { tip } from '../ui/tip'
import type { Build } from './BuilderPage'
import { calendarApi, cycleYears, inSummer, weekendClimate, weekendLabel, type CalendarBuild } from './builderApi'
import { Globe } from './Globe'
import { short, vColour } from './names'
import { brokenBy, inOrder, legKm, maxShared, raceKm, racing, shape, sharedCount, toDocument, yearRaces, yearsOf, type Race, type Slot, type Venues } from './plan'
import { BuilderSimulation } from './Simulated'
import { SeasonStrip, StripKey, ViewSwitch, km, type View } from './SeasonStrip'
import { primary } from './Stepper'

const many = (n: number, one: string) => `${n || 'no'} ${one}${n === 1 ? '' : 's'}`

/** The third step: the season as others will see it, every rule with what it found, the name, and publishing. */
export function BuilderCheck({ b, saving, dirty, status, save, own }: { b: Build; saving: boolean; dirty: boolean; status: string | null; save: (publish?: boolean) => void; own: ReactNode }) {
  const { plan, venues, rules, season } = b, slots = inOrder(b.offer?.slots ?? plan.slots), years = yearsOf(slots), [year, setYear] = useState(1), shown = years.includes(year) ? year : 1, [view, setView] = useState<View>('Region')
  const races = yearRaces(slots, shown), whole = plan.slots.length === plan.races, doc = toDocument(plan), key = JSON.stringify([doc.permanent, doc.rotations, doc.seasons])
  const check = useApi<CalendarBuild | null>(signal => whole ? calendarApi.check({ permanent: doc.permanent, rotations: doc.rotations, seasons: doc.seasons }, signal) : Promise.resolve(null), [key])
  const real = useApi(signal => getJson<CalendarRoutes>('/api/v1/calendar/routes', signal), []), last = real.status === 'ok' && season ? real.data.seasons.find(s => s.season === season.season) : undefined
  // a whole calendar is measured against the best order once, by itself
  const { bestOrder } = b, [asked, setAsked] = useState<string | null>(null), [better, setBetter] = useState<number | null>(null)
  useEffect(() => { if (!whole || asked === key || plan.slots.length < 2) return
    const ctl = new AbortController(); setAsked(key); setBetter(null)
    calendarApi.order({ slots: plan.slots, races: plan.races }, ctl.signal).then(r => setBetter(r.none || r.was_km == null ? null : r.was_km - r.total_km), () => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, whole])
  const weeks = slots.map(s => s.weekend), { runs, rest } = shape(weeks), broken = brokenBy(weeks, rules), doubles = runs.filter(r => r.length === 2).length, triples = runs.filter(r => r.length === 3).length
  const climate = slots.flatMap(s => s.circuits.map(id => ({ id, c: weekendClimate(venues.get(id), s.weekend) }))), cold = climate.filter(x => x.c?.status === 'blocked'), hot = climate.filter(x => x.c?.status === 'warn')
  const shared = sharedCount(slots), max = maxShared(plan.races, rules), circuits = new Set(slots.flatMap(s => s.circuits)).size, cycle = cycleYears(slots.map(s => s.circuits))
  const names = (list: { id: string }[]) => list.slice(0, 4).map(x => short(venues.get(x.id))).join(', ') + (list.length > 4 ? ` and ${list.length - 4} more` : '')
  const said = check.status === 'ok' && check.data ? [...new Set([...check.data.problems, ...check.data.seasons.flatMap(s => s.broken)])] : [], ready = whole && check.status === 'ok' && !check.stale && !!check.data?.publishable
  const list: [ok: boolean, title: string, why: string][] = [
    [whole, `${plan.slots.length} of ${plan.races} races placed`, whole ? `${rules.min_races} to ${rules.max_races} are allowed` : `place ${plan.races - plan.slots.length} more, or ask for fewer races`],
    [true, 'March to December', slots.length ? `first race on the ${weekendLabel(weeks[0])}, last on the ${weekendLabel(weeks.at(-1)!)}` : 'no race yet'],
    [!broken.includes('row') && !broken.includes('triple'), 'Never more than three in a row', broken.includes('row') ? 'four races stand on weekends in a row' : broken.includes('triple') ? 'a triple-header needs two free weekends after it' : `${many(doubles, 'double')}, ${many(triples, 'triple')}; a free weekend after each${triples ? ', two after a triple' : ''}`],
    [!broken.includes('summer'), `A summer break of ${rest.length} weekend${rest.length === 1 ? '' : 's'}`, `at least ${rules.summer_break_weekends} are needed in July and August`],
    [!cold.length, 'No snow, no frost', cold.length ? `move ${names(cold)}` : hot.length ? `${hot.length === 1 ? 'one hot weekend' : `${hot.length} hot weekends`}: ${names(hot)}` : 'and no weekend with a heat warning'],
    [shared <= max, shared ? `Shared weekends: ${shared} of ${max} possible` : 'No shared weekend', shared ? `${circuits} different circuits over ${cycle} years` : `${circuits} circuits, every year the same; up to ${max} weekends may be shared`]]
  return <>
    <div className="grid grid-cols-[minmax(0,1.17fr)_minmax(0,1fr)] gap-(--section-gap) items-stretch upto-1100:grid-cols-1">
      <Card eyebrow={`Year ${shown}`} title={b.offer ? 'The shorter order' : `${races.length} races, ${km(raceKm(races, venues))}`} actions={years.length > 1 ? <Segments label="Year" options={years.map(y => `Year ${y}`)} value={`Year ${shown}`} change={y => setYear(Number(y.slice(5)))}/> : undefined}>
        <RouteGlobe races={races} venues={venues} label={`The Year ${shown} route on a globe, every round numbered`}/></Card>
      <section className="card flex flex-col gap-4">
        <p className="eyebrow">Your calendar</p>
        <input className="pb-2.5 border-b border-dashed border-line w-full box-border bg-transparent text-ink text-[28px] font-[680] tracking-[-.02em] focus:border-muted focus:[outline:none]" value={plan.title} maxLength={80} placeholder="Give it a name" aria-label="Name of the calendar" onChange={e => { const title = e.target.value; b.change(p => ({ ...p, title })) }}/>
        <textarea className="w-full box-border bg-transparent text-[15px] leading-[1.6] text-muted focus:text-ink focus:[outline:none] [resize:vertical] min-h-18" rows={3} value={plan.philosophy} maxLength={2000} placeholder="What is the idea behind it? Regions, travel, old circuits, the fans…" aria-label="The idea behind it" onChange={e => { const philosophy = e.target.value; b.change(p => ({ ...p, philosophy })) }}/>
        <ul className="pt-4 border-t border-line grid gap-3.5">{list.map(([ok, title, why]) => <li key={title} className="grid grid-cols-[26px_1fr] gap-3 items-start"><span className={`size-6.5 rounded-full grid place-items-center text-[13px] font-bold ${ok ? 'text-better bg-[color-mix(in_srgb,var(--better)_18%,transparent)]' : 'text-worse bg-[color-mix(in_srgb,var(--worse)_18%,transparent)]'}`}>{ok ? '✓' : '!'}</span>
          <p><b className="text-[15.5px] font-[650]">{title}</b><small className="block mt-0.5 text-muted text-[13px]">{why}</small></p></li>)}</ul>
        {said.length > 0 && list.every(l => l[0]) && <ul className="text-worse text-[13px] grid gap-1">{said.map(s => <li key={s}>{s}</li>)}</ul>}
        {check.status === 'error' && <p className="text-worse text-[13px]">The rules could not be checked just now. Change something or reload to try again.</p>}
        <div className="mt-auto pt-2 grid grid-cols-[1fr_auto] gap-3">
          <button type="button" className={`${primary} [&&]:justify-center [&&]:py-3.25 [&&]:text-[15px]`} disabled={saving || !ready || (status === 'published' && !dirty)} {...tip(status === 'published' && !dirty ? { who: 'Published', why: 'Fans see it as it is here.' } : !whole ? { who: 'Cannot publish yet', why: 'Place every race first.' } : !ready && { who: 'Cannot publish yet', why: 'Every rule must be kept.' })} onClick={() => save(true)}>{status === 'published' ? dirty ? 'Publish the changes' : 'Published' : 'Publish'}</button>
          <button type="button" className="b-btn [&&]:px-5" disabled={saving || !dirty} onClick={() => save()}>{status === 'published' ? 'Save' : 'Save as a draft'}</button></div>
        {own && <div className="flex flex-wrap justify-center gap-2">{own}</div>}
      </section>
    </div>
    <BuilderSimulation years={years.map(y => ({ year: y, races: yearRaces(slots, y) }))} year={shown} venues={venues}/>
    <Card eyebrow={years.length > 1 ? 'The seasons' : 'The season'} title={years.length > 1 ? 'What repeats, and what takes turns' : 'Every year the same'} actions={<ViewSwitch view={view} setView={setView}/>} table={seasonSheet(slots, venues)}>
      <SeasonStrip rows={years.map(y => ({ year: y, races: yearRaces(slots, y) }))} venues={venues} rules={rules} view={view} shared={id => slots.some(s => s.circuits.length > 1 && s.circuits.includes(id))}/>
      <StripKey view={view} races={slots.flatMap(s => s.circuits.map(circuit => ({ circuit, weekend: s.weekend })))} venues={venues} turns={years.length > 1}/>
      <div className="mt-5 pt-5 border-t border-line flex flex-wrap items-stretch gap-x-10 gap-y-5"><RouteFigures races={races} venues={venues} year={shown} compare={last ? `${last.season}: ${km(last.real_km)}` : undefined}/>
        {b.offer ? <div className="ml-auto rounded-2xl bg-ink-6 px-5 py-4 min-w-65"><b className="text-[14.5px]">{km(b.offer.total_km)} a season</b><small className="block text-muted text-[13px]">{b.offer.was_km != null ? `${km(b.offer.was_km - b.offer.total_km)} less than yours` : ''}</small><p className="mt-2.5 flex gap-2"><button type="button" className={primary} onClick={() => b.answer(true)}>Use it</button><button type="button" className="b-btn" onClick={() => b.answer(false)}>Keep mine</button></p></div>
          : whole && better != null && (better >= 1 ? <div className="ml-auto rounded-2xl bg-ink-6 px-5 py-4 min-w-65"><b className="text-[14.5px]">A shorter order exists</b><small className="block text-muted text-[13px]">same circuits, {km(better)} less{years.length > 1 ? ' a season on average' : ''}</small><button type="button" className="b-btn mt-2.5" disabled={!!b.busy} onClick={bestOrder}>{b.busy ? 'Searching…' : 'Show it'}</button></div>
            : <div className="ml-auto rounded-2xl bg-ink-6 px-5 py-4 min-w-65"><b className="text-[14.5px]">No shorter order was found</b><small className="block text-muted text-[13px]">with these circuits and rules</small></div>)}</div>
      <Method m={view === 'Climate' ? venueClimate : calendarBuild} lead={cycle > years.length ? `Circuits take turns in twos and threes, so the whole pattern repeats every ${cycle} years.` : undefined}/>
    </Card>
  </>
}

/** A table of the weekends, a column for each year. */
export const seasonSheet = (slots: Slot[], venues: Venues) => slots.length ? sheet(slots, { Weekend: s => weekendLabel(s.weekend), ...Object.fromEntries(yearsOf(slots).map(y => [`Year ${y}`, (s: Slot) => venues.get(racing(s, y))?.name ?? ''])) }) : undefined

/** One year's route on the globe, every round numbered. */
export function RouteGlobe({ races, venues, label }: { races: Race[]; venues: Venues; label: string }) {
  const stops = races.flatMap(r => { const v = venues.get(r.circuit); return v?.latitude != null && v.longitude != null ? [{ v, r }] : [] })
  return <div className="bd-globe my-auto [&_.globe]:max-w-145"><Globe glow picked={null} onPick={() => {}} label={label} route={stops.map(({ v }) => [v.longitude!, v.latitude!])} legColours={stops.slice(1).map(({ v }) => vColour(v))}
    venues={stops.map(({ v, r }, k) => ({ id: v.id, name: v.name, country: v.country, lon: v.longitude!, lat: v.latitude!, code: v.code, recent: v.recent, last: v.last_season, role: 'none',
      mark: { colour: vColour(v), ink: '#fff', label: String(k + 1), tip: [`Round ${k + 1} · ${weekendLabel(r.weekend)}`, k ? `${km(legKm(stops[k - 1].v.id, v.id, venues))} from ${short(stops[k - 1].v)}` : 'the opener'] } }))}/></div>
}

/** A year in numbers: travel, the longest trip, the summer break and the back-to-backs. */
export function RouteFigures({ races, venues, year, compare }: { races: Race[]; venues: Venues; year: number; compare?: string }) {
  const legs = races.slice(1).map((r, k) => ({ from: races[k].circuit, to: r.circuit, km: legKm(races[k].circuit, r.circuit, venues) })), long = legs.reduce<(typeof legs)[number] | null>((a, l) => !a || l.km > a.km ? l : a, null)
  const { runs, rest } = shape(races.map(r => r.weekend)), triples = runs.filter(r => r.length >= 3).length
  const figure = (label: string, value: string, under: string) => <p key={label} className="min-w-36"><small className="block text-muted text-[13px]">{label}</small><b className="block my-0.5 text-[38px] font-[230] tracking-[-.035em] leading-[1.15] tabular-nums upto-700:text-[29px]">{value}</b><span className="text-muted text-[13px]">{under}</span></p>
  return <>{figure(`Travelled in Year ${year}`, km(raceKm(races, venues)), compare ?? 'race to race, the shortest way')}
    {figure('Longest trip', long ? km(long.km) : '–', long ? `${short(venues.get(long.from))} to ${short(venues.get(long.to))}` : 'no trip yet')}
    {figure('Summer break', `${rest.length} weekend${rest.length === 1 ? '' : 's'}`, rest.length && inSummer(rest[0]) ? 'in July and August' : 'none free')}
    {figure('Back-to-backs', String(runs.filter(r => r.length === 2).length), triples ? many(triples, 'triple-header') : 'no triple-headers')}</>
}
