import { useState, type CSSProperties, type ReactNode } from 'react'
import { useApi } from '../api/useApi'
import { InfoDialog } from '../ui/InfoDialog'
import { Loaded } from '../ui/States'
import { WEEKENDS, calendarApi } from './builderApi'
import type { Build } from './BuilderPage'
import { primary } from './Stepper'
import { ZONES, ZONE_COLOUR, zone, type Zone } from './CalendarViews'
import { vColour } from './names'
import { emptyPlan, fromDocument, fromSeason, regionShares, type Slot, type Venues } from './plan'

/** The 42 weekends in small, the races in the colour of their part of the world. */
export function Ribbon({ slots, venues }: { slots: Slot[]; venues: Venues }) {
  const at = new Map(slots.map(s => [s.weekend, s.circuits[0]]))
  return <div className="grid grid-cols-[repeat(42,1fr)] gap-0.5 h-14" aria-hidden="true">{WEEKENDS.map(w => <i key={w} className={`rounded-[2px] ${at.has(w) ? '' : 'bg-ink-6'}`} style={at.has(w) ? { background: vColour(venues.get(at.get(w)!)) } : undefined}/>)}</div>
}

/** The first step: how many races, and what to begin with. */
export function BuilderStart({ b }: { b: Build }) {
  const { plan, venues, rules, season } = b, [races, setRaces] = useState(plan.races), [own, setOwn] = useState<Record<Zone, number> | null>(null)
  const min = rules.min_races, max = rules.max_races, counts = Array.from({ length: max - min + 1 }, (_, k) => min + k), want = own ?? regionShares(races, season)
  const have = (z: Zone) => [...venues.values()].filter(v => zone(v.country) === z && !v.unavailable).length
  const set = (n: number) => { setRaces(n); setOwn(null); if (plan.slots.length && n >= plan.slots.length) b.change(p => ({ ...p, races: n })) }
  // one race more or fewer in a part of the world is one race more or fewer in the season
  const step = (z: Zone, by: number) => { setOwn({ ...want, [z]: want[z] + by }); setRaces(races + by) }
  const real = season ? fromSeason(season, venues, rules) : null, going = plan.slots.length > 0
  return <>
    <section className="card grid grid-cols-[minmax(250px,1fr)_minmax(0,2.4fr)] gap-x-12 gap-y-6 items-center upto-900:grid-cols-1">
      <div><p className="eyebrow">How many races?</p>
        <div className="mt-3 flex items-end gap-4"><b className="text-[104px] font-[180] leading-[.86] tracking-[-.05em] tabular-nums">{races}</b><p className="pb-1 text-muted text-[13.5px] leading-[1.55]">a season<br/>{min} at least, {max} at most</p></div></div>
      <div className="grid gap-3">
        <input type="range" min={min} max={max} step={1} value={races} aria-label="Races a season" onChange={e => set(Number(e.target.value))} style={{ '--at': `${(races - min) / (max - min) * 100}%` } as CSSProperties}
          className="h-8 w-full cursor-pointer appearance-none bg-transparent [&::-webkit-slider-runnable-track]:h-1.5 [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:bg-[linear-gradient(90deg,var(--text)_var(--at),var(--line)_var(--at))] [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:size-8 [&::-webkit-slider-thumb]:-mt-3.25 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-ink [&::-moz-range-track]:h-1.5 [&::-moz-range-track]:rounded-full [&::-moz-range-track]:bg-[linear-gradient(90deg,var(--text)_var(--at),var(--line)_var(--at))] [&::-moz-range-thumb]:size-8 [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:bg-ink"/>
        <div className="flex justify-between px-1">{counts.map(n => <button key={n} type="button" onClick={() => set(n)} className={`w-6 text-center text-[14px] tabular-nums cursor-pointer ${n === races ? 'font-bold' : 'text-muted hover:text-ink'}`}>{n}</button>)}</div>
        <p className="text-muted text-[13.5px]">You can change this at any time. Circuits that take turns are not asked for here: put two circuits on one weekend and they share it.</p>
      </div>
    </section>
    <h2 className="mt-3 text-[25px]">{going ? 'Go on, or begin again' : 'How do you want to begin?'}</h2>
    <div className="grid grid-cols-4 gap-(--section-gap) upto-1200:grid-cols-2 upto-700:grid-cols-1">
      {going ? <Way title="Go on with yours" text={`${plan.slots.length} of ${plan.races} races are placed.`} art={<Ribbon slots={plan.slots} venues={venues}/>} first>
        <button type="button" className={primary} onClick={() => b.go(2)}>Go on</button><button type="button" className="b-btn" onClick={() => b.begin(emptyPlan(races))}>Begin with nothing</button></Way>
        : <Way title="Race by race" text="Pick the opener. The page then shows where you could go next, and how far it is." art={<Ribbon slots={[]} venues={venues}/>} first>
          <button type="button" className={primary} onClick={() => b.begin(emptyPlan(races))}>Pick the opener</button></Way>}
      <Way title={season ? `From the ${season.season} season` : 'From the real season'} text="Start with the real one and change what you would do differently." art={<Ribbon slots={real?.slots ?? []} venues={venues}/>}>
        <button type="button" className="b-btn" disabled={!real} onClick={() => real && b.begin(real)}>{season ? `Use ${season.season}` : 'Loading'}</button></Way>
      <Way title="From a fan calendar" text="Take a published one as your starting point. The original stays as it is." art={<Newest b={b}/>}>
        <InfoDialog buttonClass="b-btn" icon={false} label="Browse" eyebrow="Community" title="Fan calendars"><Published b={b}/></InfoDialog></Way>
      <Way title="Fill it for me" text="Say how many races each part of the world gets. A short season that keeps the rules comes back." art={<ul className="grid gap-1.5">{ZONES.map(z => <li key={z} className="grid grid-cols-[10px_1fr_auto] items-center gap-2 text-[13.5px]"><i className="size-2.5 rounded-[3px]" style={{ background: ZONE_COLOUR[z] }}/>{z}
        <span className="grid grid-cols-[24px_22px_24px] items-center text-center tabular-nums"><button type="button" className="text-muted cursor-pointer hover:text-ink disabled:opacity-30 disabled:cursor-default" aria-label={`Fewer in ${z}`} disabled={!want[z] || races <= min} onClick={() => step(z, -1)}>−</button><b>{want[z]}</b><button type="button" className="text-muted cursor-pointer hover:text-ink disabled:opacity-30 disabled:cursor-default" aria-label={`More in ${z}`} disabled={races >= max || want[z] >= have(z)} onClick={() => step(z, 1)}>+</button></span></li>)}</ul>}>
        <button type="button" className="b-btn" disabled={b.busy === 'fill'} onClick={() => b.fill(want, races)}>{b.busy === 'fill' ? 'Searching the shortest order…' : `Fill ${races} races`}</button></Way>
    </div>
  </>
}

function Way({ title, text, art, children, first }: { title: string; text: string; art: ReactNode; children: ReactNode; first?: boolean }) {
  return <section className={`card grid grid-rows-[auto_1fr_auto] gap-5 ${first ? '[&&]:border-muted' : ''}`}><div><h3 className="text-[19px]">{title}</h3><p className="mt-2 text-muted text-[13.5px] leading-[1.55]">{text}</p></div><div className="self-end">{art}</div><p className="flex flex-wrap gap-2">{children}</p></section>
}

/** The calendar published last, as a picture. */
function Newest({ b }: { b: Build }) {
  const list = useApi(signal => calendarApi.published(signal), []), id = list.status === 'ok' ? list.data.calendars[0]?.id : undefined
  const one = useApi(signal => id ? calendarApi.get(id, signal) : Promise.resolve(null), [id])
  return <Ribbon slots={one.status === 'ok' && one.data ? fromDocument(one.data.document).plan.slots : []} venues={b.venues}/>
}

function Published({ b }: { b: Build }) {
  const list = useApi(signal => calendarApi.published(signal), []), [busy, setBusy] = useState<number | null>(null)
  const take = async (id: number) => { setBusy(id); try { const { plan, loose } = fromDocument((await calendarApi.get(id)).document); b.begin(plan, loose) } catch { b.say('That calendar could not be loaded. Try again.') } finally { setBusy(null) } }
  return <Loaded state={list}>{l => l.calendars.length ? <ul className="grid gap-2">{l.calendars.map(c => <li key={c.id}><button type="button" disabled={busy != null} onClick={() => take(c.id)} className="w-full px-4 py-3 rounded-xl border border-line grid gap-0.5 text-left cursor-pointer hover:border-muted disabled:opacity-60">
    <b>{c.title}</b><span className="text-muted text-[13px]">by {c.author} · {c.races} races · {c.venues} circuits</span></button></li>)}</ul> : <p className="text-muted">Nobody has published a calendar yet.</p>}</Loaded>
}
