import { useState, type CSSProperties, type ReactNode } from 'react'
import { calendarBuild, venueClimate } from '../methods/other'
import { sheet } from '../share/sheet'
import { Segments } from '../championship/Segments'
import { Card } from '../ui/Card'
import { Drawing } from '../ui/Drawing'
import { Method } from '../ui/Method'
import { tip } from '../ui/tip'
import { WEEKENDS, inSummer, weekendClimate, weekendLabel, type Venue } from './builderApi'
import type { Build } from './BuilderPage'
import { ZONES, zone, type Zone } from './CalendarViews'
import { Globe, type GlobeVenue } from './Globe'
import { short, vColour } from './names'
import { SeasonStrip, StripKey, ViewSwitch, km, type View } from './SeasonStrip'
import { Stepper, primary } from './Stepper'
import { WHY, bestFits, fits, inOrder, maxShared, meanLeg, planBroken, racing, seasonKm, shape, sharedCount, shares, yearRaces, yearsOf, type Fit, type Slot } from './plan'

/** What the reader is placing: a circuit not in the calendar yet, or a weekend of it. */
type Pick = { id: string } | { weekend: number } | null
const words = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten']
const word = (n: number) => words[n] ?? String(n)
const at = (v?: Venue): [number, number] | null => v?.latitude != null && v.longitude != null ? [v.longitude, v.latitude] : null
const signed = (x: number) => (x < -.5 ? '−' : '+') + km(Math.abs(x))
/** The weather of a circuit on a weekend, in words. */
const weather = (v: Venue | undefined, w: number) => { const c = weekendClimate(v, w); if (!c) return ''
  const rain = c.rain_day_share < .05 ? 'hardly any rain' : `rain 1 day in ${Math.max(1, Math.round(1 / c.rain_day_share))}`
  return `usual high ${c.tmax_median.toFixed(0)}° · ${rain}` }

/** The second step: where next, or when; the globe, the choices and the season always in view. */
export function BuilderPlace({ b }: { b: Build }) {
  const { plan, venues, rules } = b, [pick, setPick] = useState<Pick>(null), [aim, setAim] = useState<number | null>(null), [view, setView] = useState<View>('Region'), [year, setYear] = useState(1)
  const slots = inOrder(b.offer?.slots ?? plan.slots), years = yearsOf(slots), shown = years.includes(year) ? year : 1, full = plan.slots.length >= plan.races
  const used = new Set(slots.flatMap(s => s.circuits)), picked = pick && 'weekend' in pick ? slots.find(s => s.weekend === pick.weekend) : undefined
  const moving = picked ? picked.circuits : pick && 'id' in pick && !used.has(pick.id) ? [pick.id] : null, others = picked ? slots.filter(s => s !== picked) : slots
  const answers = moving && !b.offer && (picked || !full) ? fits(moving, others, venues, rules) : null
  // the weekends that could take one more race, and the one the next circuit goes to: the reader's, else the first after the last race
  const free = fits([], slots, venues, rules).filter(f => !f.taken && !f.why.length).map(f => f.weekend), last = slots.at(-1)
  const target = full ? null : aim != null && free.includes(aim) ? aim : free.find(w => !last || w > last.weekend) ?? free[0] ?? null
  const before = target == null ? undefined : slots.filter(s => s.weekend < target).at(-1), after = target == null ? undefined : slots.find(s => s.weekend > target)
  const base = seasonKm(slots, venues)
  const choices = target == null ? [] : [...venues.values()].filter(v => !used.has(v.id) && !v.unavailable && at(v) && weekendClimate(v, target)?.status !== 'blocked')
    .map(v => ({ v, add: slots.length ? seasonKm([...slots, { circuits: [v.id], weekend: target }], venues) - base : 0 })).sort((x, y) => x.add - y.add || y.v.last_season - x.v.last_season || y.v.races - x.v.races)
  const [five, setFive] = useState<string[]>([])
  const choose = (id: string) => { const s = slots.find(x => x.circuits.includes(id)); setPick(s ? { weekend: s.weekend } : { id }) }
  const put = (id: string, weekend: number) => { b.change(p => ({ ...p, slots: inOrder([...p.slots, { circuits: [id], weekend }]) })); setPick(null); setAim(null) }
  const move = (from: number, to: number) => {
    const s = plan.slots.find(x => x.weekend === from), other = plan.slots.find(x => x.weekend === to); if (!s || from === to) return
    const cold = (x: Slot | undefined, w: number) => x?.circuits.find(id => weekendClimate(venues.get(id), w)?.status === 'blocked'), stop = cold(s, to) ?? cold(other, from)
    if (stop) { b.say(`${short(venues.get(stop))} cannot race on the ${weekendLabel(stop === cold(s, to) ? to : from)}: ${WHY.cold}.`); return }
    b.change(p => ({ ...p, slots: inOrder(p.slots.map(x => x === s ? { ...x, weekend: to } : x === other ? { ...x, weekend: from } : x)) })); setPick(null)
  }
  const join = (id: string, weekend: number) => { b.change(p => ({ ...p, slots: p.slots.map(s => s.weekend === weekend ? { ...s, circuits: [...s.circuits, id] } : s) })); setPick({ weekend }) }
  const off = (id: string) => { b.change(p => ({ ...p, slots: p.slots.flatMap(s => { const left = s.circuits.filter(c => c !== id); return left.length ? [{ ...s, circuits: left }] : [] }) })); if (!picked || picked.circuits.length < 2) setPick(null) }
  const turnUp = (weekend: number, k: number) => b.change(p => ({ ...p, slots: p.slots.map(s => s.weekend !== weekend ? s : { ...s, circuits: s.circuits.map((c, i) => i === k - 1 ? s.circuits[k] : i === k ? s.circuits[k - 1] : c) }) }))
  const race = (weekend: number) => {
    const s = slots.find(x => x.weekend === weekend); if (!s) return
    if (pick && 'id' in pick && moving) { const can = shares(pick.id, slots, plan.races, venues, rules).some(x => x.slot.weekend === weekend)
      if (can) join(pick.id, weekend); else b.say(s.circuits.length >= rules.max_rotation ? `${rules.max_rotation} circuits already take turns on this weekend.` : weekendClimate(venues.get(pick.id), weekend)?.status === 'blocked' ? `${short(venues.get(pick.id))} cannot race then: ${WHY.cold}.` : `Only ${maxShared(plan.races, rules)} of ${plan.races} weekends may be shared.`)
      return }
    if (pick && 'weekend' in pick && pick.weekend === weekend) { setPick(null); return }
    setPick({ weekend })
  }

  // the globe: the rounds of the year shown, then the five nearest choices, or the one being placed
  const races = yearRaces(slots, shown), stops = races.map(r => venues.get(r.circuit)!).filter(v => at(v)), numbers = new Map(races.map((r, k) => [r.circuit, k])), lettered = pick || b.offer ? [] : five
  const globe: GlobeVenue[] = [...venues.values()].filter(v => at(v)).flatMap(v => {
    const k = numbers.get(v.id), l = lettered.indexOf(v.id), here = pick && 'id' in pick && pick.id === v.id
    const g = { id: v.id, name: v.name, country: v.country, lon: v.longitude!, lat: v.latitude!, code: v.code, recent: v.recent, last: v.last_season, role: 'none' as const }
    if (here) return [{ ...g, mark: { colour: 'text', ink: 'canvas', label: '●', name: short(v), tip: [v.country, 'being placed'] as [string, string] } }]
    if (k != null) return [{ ...g, mark: { colour: vColour(v), ink: '#fff', label: String(k + 1), tip: [`Round ${k + 1} · ${weekendLabel(races[k].weekend)}`, k ? `${km(raceLeg(k))} from ${short(stops[k - 1])}` : 'the opener'] as [string, string] } }]
    if (l >= 0) return [{ ...g, mark: { colour: 'text', ink: 'canvas', label: 'ABCDE'[l], name: short(v), tip: [v.country, signed(choices.find(c => c.v === v)?.add ?? 0)] as [string, string] } }]
    return used.has(v.id) || pick || b.offer || choices.some(c => c.v === v) ? [g] : []
  })
  function raceLeg(k: number) { return seasonKm([{ circuits: [races[k - 1].circuit], weekend: 1 }, { circuits: [races[k].circuit], weekend: 2 }], venues) }
  const from = before && at(venues.get(racing(before, shown)))
  // the part of the world in question: the race before with what could follow, or the picked circuit with its neighbours
  const near = pick ? moving && [...moving, ...(picked ? [slots[slots.indexOf(picked) - 1], slots[slots.indexOf(picked) + 1]] : [last]).flatMap(s => s ? [racing(s, shown)] : [])] : [...(before ? [racing(before, shown)] : []), ...five]
  const look = b.offer || (full && !pick) || !near ? null : near.flatMap(id => { const p = at(venues.get(id)); return p ? [p] : [] })
  const name = moving?.map(id => short(venues.get(id))).join(' and ') ?? '', { rest } = shape(slots.map(s => s.weekend))

  return <>
    <Bar b={b} slots={slots}/>
    <div className="grid grid-cols-[minmax(0,1.17fr)_minmax(0,1fr)] gap-(--section-gap) items-stretch upto-1100:grid-cols-1">
      <Card eyebrow={b.offer ? 'The order found' : pick ? picked ? `The ${weekendLabel(picked.weekend)}` : 'Placing a circuit' : before && !after ? `After ${short(venues.get(racing(before, shown)))}` : target ? `The ${weekendLabel(target)}` : 'The route'}
        title={b.offer ? 'What it would look like' : pick ? picked ? name : full ? `Who could ${name} take turns with?` : `When should ${name} race?` : full ? `${word(slots.length)} races placed` : slots.length ? 'Where next?' : 'Where does it open?'}
        actions={years.length > 1 ? <Segments label="Year" options={years.map(y => `Year ${y}`)} value={`Year ${shown}`} change={y => setYear(Number(y.slice(5)))}/> : undefined}>
        <div className="bd-globe my-auto [&_.globe]:max-w-135"><Globe glow venues={globe} route={stops.map(v => at(v)!)} legColours={stops.slice(1).map(vColour)} picked={null} look={look} onPick={choose}
          ideas={from && !pick && !b.offer ? lettered.flatMap(id => { const p = at(venues.get(id)); return p ? [[from, p] as [[number, number], [number, number]]] : [] }) : []} label="The route on a globe, every round numbered; the circuits that could follow are lettered"/></div>
      </Card>
      {pick && moving ? <When key={JSON.stringify(pick)} b={b} circuits={moving} slot={picked} others={others} answers={answers} full={full} close={() => setPick(null)}
          place={w => picked ? move(picked.weekend, w) : put(moving[0], w)} join={w => join(moving[0], w)} off={off} turnUp={turnUp}/>
        : <Where b={b} target={target} before={before} after={after} choices={choices} full={full} letters={setFive} open={choose} add={id => put(id, target!)}/>}
    </div>
    <Card eyebrow={answers ? 'Every weekend answers' : 'The season'} title={answers ? picked ? `Where ${name} could go` : `What ${name} would add to the journey` : `${word(slots.length)} of ${WEEKENDS.length} weekends filled`}
      actions={<div className="flex flex-wrap items-center gap-2.5"><span className="px-3 py-1.25 rounded-pill border border-line text-muted text-[12.5px]">{sharedCount(slots)} of {maxShared(plan.races, rules)} weekends shared</span><ViewSwitch view={view} setView={setView}/></div>}
      table={slots.length ? sheet(slots, { Weekend: s => weekendLabel(s.weekend), ...Object.fromEntries(years.map(y => [`Year ${y}`, (s: Slot) => venues.get(racing(s, y))?.name ?? ''])) }) : undefined}>
      <SeasonStrip rows={years.map(y => ({ year: y, races: yearRaces(slots, y) }))} venues={venues} rules={rules} view={view} shared={id => slots.some(s => s.circuits.length > 1 && s.circuits.includes(id))}
        target={b.offer ? null : target} picked={picked?.weekend ?? null} answers={answers} open={full ? undefined : new Set(free)} onRace={b.offer ? undefined : race} onDrop={b.offer ? undefined : move}
        onFree={b.offer ? undefined : w => { if (moving) { if (answers?.[w - 1].add != null) { if (picked) move(picked.weekend, w); else put(moving[0], w) } } else if (free.includes(w) && !full) setAim(w) }}/>
      <StripKey view={view} races={slots.flatMap(s => s.circuits.map(circuit => ({ circuit, weekend: s.weekend })))} venues={venues} turns={years.length > 1}/>
      <Method m={view === 'Climate' && !answers ? venueClimate : calendarBuild} lead={answers ? `Click a green weekend to put ${name} there${picked ? '' : ', or a race to share its weekend'}. The lower the bar, the shorter the trip; hatched weekends are closed.` : moving ? `Click a race to let ${name} share its weekend.` : 'Click a free weekend to choose a circuit for it. Drag a race to move it, or onto another race to change places.'}
        notes={[rest.length < rules.summer_break_weekends && ['The summer break is too short', `${rules.summer_break_weekends} free weekends in a row are needed in July and August; the longest run now has ${rest.length}.`]]}/>
    </Card>
  </>
}

/** How far the season is, what it breaks, and the two helpers: the best order and the rest filled in. */
function Bar({ b, slots }: { b: Build; slots: Slot[] }) {
  const { plan, venues, rules } = b, n = slots.length, broken = planBroken(slots, venues, rules), left = plan.races - n, last = Math.max(0, ...slots.map(s => s.weekend)), max = maxShared(plan.races, rules), too = sharedCount(slots) > max
  const chip = 'px-3 py-1.25 rounded-pill border text-[12.5px] whitespace-nowrap', good = 'border-[color-mix(in_srgb,var(--better)_40%,transparent)] text-better', bad = 'border-[color-mix(in_srgb,var(--worse)_45%,transparent)] text-worse'
  const o = b.offer, saved = o && o.was_km != null ? o.was_km - o.total_km : null
  return <section className="card flex flex-wrap items-center gap-x-8 gap-y-4 [&&]:py-5">
    <p className="flex items-center gap-2 text-muted text-[14.5px]"><b className="text-ink text-[34px] font-[250] leading-none tabular-nums">{n}</b> of <Stepper label="races a season" value={plan.races} min={Math.max(rules.min_races, plan.slots.length)} max={rules.max_races} onChange={v => b.change(p => ({ ...p, races: v }))}/> races</p>
    <p className="text-muted text-[14.5px]"><b className="mr-1.5 text-ink text-[34px] font-[250] leading-none tabular-nums tracking-[-.02em]">{km(seasonKm(slots, venues))}</b> {yearsOf(slots).length > 1 ? 'a season on average' : 'travelled'}</p>
    {o ? <div className="ml-auto flex flex-wrap items-center gap-3 text-[14px] upto-1100:ml-0">
        <span>{saved != null && saved < 1 ? (o.proved ? 'Yours is already the shortest order.' : 'No shorter order was found than yours.') : <>{o.kind === 'order' ? 'The best order' : 'The season found'} is <b>{km(o.total_km)}</b>{saved != null ? <>, <b className="text-better">{km(saved)} less</b></> : ''}.</>}</span>
        {saved != null && saved < 1 ? <button type="button" className="b-btn" onClick={() => b.answer(false)}>Good</button> : <><button type="button" className={primary} onClick={() => b.answer(true)}>Use it</button><button type="button" className="b-btn" onClick={() => b.answer(false)}>Keep mine</button></>}</div>
      : <div className="ml-auto flex flex-wrap items-center gap-2 upto-1100:ml-0">
        {broken.filter(x => x !== 'summer').map(x => <span key={x} className={`${chip} ${bad}`}>{x === 'row' ? 'Four races in a row' : x === 'triple' ? 'Too little rest after a triple' : 'A race in snow or frost'}</span>)}
        {too && <span className={`${chip} ${bad}`}>At most {max} shared weekends</span>}
        {n > 0 && !too && !broken.some(x => x !== 'summer') && <span className={`${chip} ${good}`}>✓ No broken rule</span>}
        <span className={`${chip} ${broken.includes('summer') ? bad : last && !inSummer(last) && last > 27 ? good : 'border-line text-muted'}`}>{broken.includes('summer') ? 'Summer break too short' : last > 27 && !inSummer(last) ? '✓ Summer break' : 'Summer break still to keep free'}</span>
        <button type="button" className="b-btn" disabled={n < 2 || !!b.busy} {...tip(n < 2 ? { who: 'Best order', why: 'Place two races first.' } : { who: 'Best order', text: left > 0 ? 'The races placed change places among their weekends so that the season travels least. You see it before you take it.' : 'The shortest season with these circuits that keeps every rule, over every year of the turns. You see it before you take it.' })} onClick={b.bestOrder}>{b.busy === 'order' ? 'Searching…' : 'Best order'}</button>
        {left > 0 ? <button type="button" className="b-btn" disabled={!!b.busy || broken.length > 0} {...tip(broken.length > 0 ? { who: 'Fill the rest', why: 'The races placed break a rule: move one first.' } : { who: 'Fill the rest', text: 'The circuits that raced last, in the shares of the real season. Your races stay where they are.' })} onClick={() => b.fill()}>{b.busy === 'fill' ? 'Searching…' : `Fill the other ${left} for me`}</button>
          : <button type="button" className={primary} onClick={() => b.go(3)}>Check and publish</button>}</div>}
  </section>
}

/** Small letters without accents, so "sao paulo" finds São Paulo. */
const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
type Choice = { v: Venue; add: number }
type Filter = 'Nearest' | Zone | 'Historical'

/** The circuits that can race on the target weekend, the shortest trip first. */
function Where({ b, target, before, after, choices, full, letters, open, add }: { b: Build; target: number | null; before?: Slot; after?: Slot; choices: Choice[]; full: boolean; letters: (ids: string[]) => void; open: (id: string) => void; add: (id: string) => void }) {
  const { venues } = b, [q, setQ] = useState(''), [filter, setFilter] = useState<Filter>('Nearest'), [more, setMore] = useState(false)
  const find = plain(q.trim()), all = find ? [...venues.values()].filter(v => plain(`${v.name} ${v.locality} ${v.country} ${v.code} ${v.id}`).includes(find)) : null
  const list: { v: Venue; add: number | null }[] = all ? all.map(v => choices.find(c => c.v === v) ?? { v, add: null }).sort((x, y) => (x.add == null ? 1 : 0) - (y.add == null ? 1 : 0)) : choices.filter(c => filter === 'Nearest' || (filter === 'Historical' ? !c.v.recent : zone(c.v.country) === filter))
  const top = list.slice(0, more ? 60 : 5), key = list.slice(0, 5).filter(c => c.add != null).map(c => c.v.id).join(' ')
  const [sent, setSent] = useState<string | null>(null)
  if (sent !== key) { setSent(key); queueMicrotask(() => letters(key ? key.split(' ') : [])) }
  const row = inOrder(b.plan.slots), trips = full ? row.slice(1).map((to, k) => ({ from: row[k], to, km: meanLeg(row[k].circuits, to.circuits, venues) })).sort((x, y) => y.km - x.km).slice(0, 6) : []
  const near = before ? short(venues.get(before.circuits[0])) : ''
  return <section className="card flex flex-col gap-3.5 min-h-0">
    <input type="search" className="px-4 py-2.75 rounded-2xl border border-line w-full box-border bg-ink-3 text-ink" placeholder={`Search all ${venues.size} circuits`} value={q} onChange={e => setQ(e.target.value)} aria-label="Search circuits"/>
    {!find && !full && <div className="flex flex-wrap gap-1.5" role="group" aria-label="Show">{(['Nearest', ...ZONES, 'Historical'] as Filter[]).map(f => <button key={f} type="button" aria-pressed={filter === f} onClick={() => { setFilter(f); setMore(false) }} className="px-3 py-1.5 rounded-pill border border-line text-[12.5px] text-muted cursor-pointer hover:text-ink aria-pressed:bg-ink-15 aria-pressed:text-ink">{f === 'Nearest' && !before && !after ? 'Raced last' : f}</button>)}</div>}
    {full && !find ? <><div><b className="text-[19px]">Every race has its weekend</b><p className="mt-1.5 text-muted text-[13.5px] leading-[1.55]">Drag them into another order, let the best order be found, or search a circuit to let it take turns with one of yours. These are the longest trips:</p></div>
      <ol className="grid gap-2">{trips.map((t, k) => <li key={t.to.weekend}><button type="button" onClick={() => open(t.to.circuits[0])} className="w-full rounded-2xl border border-line bg-ink-3 px-4 py-2.5 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 text-left cursor-pointer hover:border-muted">
        <span className="truncate text-[15px]">{t.from.circuits.map(id => short(venues.get(id))).join(' or ')} <span className="text-quiet">to</span> <b>{t.to.circuits.map(id => short(venues.get(id))).join(' or ')}</b></span><b className="tabular-nums text-[14.5px]">{km(t.km)}</b>
        <span className="col-span-2 h-1.5 rounded-full bg-ink-8" aria-hidden="true"><i className="block h-full rounded-full" style={{ width: `${t.km / trips[0].km * 100}%`, background: vColour(venues.get(t.to.circuits[0])), opacity: k ? .75 : 1 }}/></span></button></li>)}</ol></>
      : <p className="text-muted text-[13.5px]">{target == null ? find ? 'A circuit found here can take turns with one of yours.' : 'No weekend is left that keeps every rule. Move a race to make room.' : <>For <b className="text-ink font-[650]">the {weekendLabel(target)}</b>{before && target === before.weekend + 1 ? `, straight after ${near}` : after && target === after.weekend - 1 ? `, straight before ${short(venues.get(after.circuits[0]))}` : before ? `, after ${near}` : ', the opener'} · <span className="text-quiet">or click another weekend below</span></>}</p>}
    {(find || !full) && <ul className={`grid gap-2 content-start ${more ? 'overflow-y-auto max-h-130 pr-1 [scrollbar-width:thin]' : ''}`}>{top.map((c, k) => { const blocked = c.add == null, mine = b.plan.slots.find(s => s.circuits.includes(c.v.id))
      return <li key={c.v.id} className={`rounded-2xl border grid grid-cols-[30px_54px_minmax(0,1fr)_auto] items-center gap-3 pl-3.5 pr-3 py-2 upto-700:grid-cols-[26px_minmax(0,1fr)_auto] ${k === 0 && !blocked ? 'border-(--c) bg-[color-mix(in_srgb,var(--c)_14%,transparent)]' : 'border-line bg-ink-3'}`} style={{ '--c': vColour(c.v) } as CSSProperties}>
        <span className={`size-7 rounded-full grid place-items-center text-[12px] font-bold ${k < 5 && !blocked ? 'bg-ink text-canvas' : 'border border-line text-quiet'}`}>{k < 5 && !blocked ? 'ABCDE'[k] : ''}</span>
        <Drawing id={c.v.drawing} className="[&&]:w-13 [&&]:h-10 upto-700:hidden"/>
        <button type="button" className="text-left cursor-pointer min-w-0" onClick={() => open(c.v.id)}><span className="block truncate"><b className="text-[15.5px]">{short(c.v)}</b> <span className="text-quiet text-[12.5px]">{c.v.recent ? `raced in ${c.v.last_season}` : `last raced ${c.v.last_season}`}</span></span>
          <small className="block truncate upto-700:whitespace-normal text-muted text-[12.5px]">{mine ? `on the ${weekendLabel(mine.weekend)}` : c.v.unavailable ?? (blocked ? target == null ? 'see where it could share' : `${WHY.cold}` : <>{before || after ? `${after ? signed(c.add!) : km(c.add!)} · ` : ''}{weather(c.v, target!)}</>)}</small></button>
        {blocked ? <button type="button" className="b-btn" disabled={!!c.v.unavailable} onClick={() => open(c.v.id)}>Open</button> : <button type="button" className={k === 0 ? primary : 'b-btn'} onClick={() => add(c.v.id)}>Add</button>}
      </li> })}
      {!top.length && <li className="text-muted text-[13.5px] py-6 text-center">{find ? 'No circuit has that name.' : target == null ? '' : 'No circuit here can race on this weekend.'}</li>}</ul>}
    {(find || !full) && list.length > 5 && <button type="button" className="text-muted text-[13.5px] cursor-pointer hover:text-ink justify-self-center" onClick={() => setMore(!more)}>{more ? 'Show five' : `Show more circuits (${list.length - 5})`}</button>}
  </section>
}

/** A circuit's best weekends of its own, and the races it could take turns with; for a weekend of the calendar also its turns. */
function When({ b, circuits, slot, others, answers, full, close, place, join, off, turnUp }: { b: Build; circuits: string[]; slot?: Slot; others: Slot[]; answers: Fit[] | null; full: boolean; close: () => void
  place: (w: number) => void; join: (w: number) => void; off: (id: string) => void; turnUp: (w: number, k: number) => void }) {
  const { plan, venues, rules } = b, v = venues.get(circuits[0])!, now = slot && answers?.[slot.weekend - 1], best = answers ? bestFits(answers, others).filter(f => f.weekend !== slot?.weekend).slice(0, slot ? 2 : 3) : []
  const can = slot ? [] : shares(circuits[0], others, plan.races, venues, rules), [share, setShare] = useState<number | null>(null), take = can.find(s => s.slot.weekend === share) ?? can[0]
  const title = 'mt-1 text-[11.5px] font-bold tracking-[.14em] uppercase text-quiet', box = 'rounded-2xl border border-line bg-ink-3 pl-4 pr-3 py-2.5 grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3.5'
  const beside = (f: { weekend: number; before?: Slot; after?: Slot }) => f.after && f.after.weekend === f.weekend + 1 ? `straight before ${short(venues.get(f.after.circuits[0]))}` : f.before && f.before.weekend === f.weekend - 1 ? `straight after ${short(venues.get(f.before.circuits[0]))}` : f.before && f.after ? `between ${short(venues.get(f.before.circuits[0]))} and ${short(venues.get(f.after.circuits[0]))}` : f.before ? `after ${short(venues.get(f.before.circuits[0]))}` : f.after ? `before ${short(venues.get(f.after.circuits[0]))}` : 'the first race'
  const blocked = v.climate.filter(c => c.status === 'blocked').length
  return <section className="card flex flex-col gap-2.5 relative">
    <button type="button" className="absolute right-5 top-5 size-8 rounded-full text-muted text-[20px] cursor-pointer hover:bg-ink-8 hover:text-ink" aria-label="Close" onClick={close}>×</button>
    <div className="flex items-center gap-5 pr-8 mb-1"><Drawing id={v.drawing} className="[&&]:w-24 [&&]:h-20 upto-700:[&&]:w-16"/><div><h3 className="text-[22px]">{circuits.length > 1 ? 'A shared weekend' : v.name}</h3>
      <p className="mt-1 text-muted text-[13px] leading-[1.5]">{circuits.length > 1 ? `${circuits.length} circuits take turns on the ${weekendLabel(slot!.weekend)}` : `${v.country}${v.length_km ? ` · ${v.length_km.toFixed(3)} km` : ''} · ${v.races} race${v.races === 1 ? '' : 's'}, last in ${v.last_season}`}</p></div></div>
    {slot && circuits.length > 1 && <><p className={title}>Who races when</p>{circuits.map((id, k) => <div key={id} className={box}><p><b>{short(venues.get(id))}</b><small className="block text-muted text-[12.5px]">Year {k + 1}, then every {circuits.length === 2 ? 'second' : 'third'} year</small></p>
      <button type="button" className="b-btn" disabled={!k} aria-label={`${short(venues.get(id))} a year earlier`} {...tip(!k && 'It races first.')} onClick={() => turnUp(slot.weekend, k)}>↑ Earlier</button><button type="button" className="b-btn" onClick={() => off(id)}>Take off</button></div>)}</>}
    {slot && circuits.length === 1 && <div className={box}><p><b>{weekendLabel(slot.weekend).replace(/^./, c => c.toUpperCase())}</b><small className="block text-muted text-[12.5px]">{weather(v, slot.weekend)}</small></p><b className="tabular-nums text-[14px]">{now?.add != null ? signed(now.add) : ''}</b><button type="button" className="b-btn" onClick={() => off(circuits[0])}>Take off</button></div>}
    {best.length > 0 && <><p className={title}>{slot ? 'Move it to' : 'Its own weekend'}</p>{best.map((f, k) => <div key={f.weekend} className={`${box} ${!k && !slot ? '[&&]:border-better [&&]:bg-[color-mix(in_srgb,var(--better)_14%,transparent)]' : ''}`}>
      <p className="min-w-0"><b>{weekendLabel(f.weekend).replace(/^./, c => c.toUpperCase())}</b><small className="block text-muted text-[12.5px]">{beside(f)}{circuits.length === 1 ? ` · ${weather(v, f.weekend)}` : ''}</small></p><b className="tabular-nums text-[14.5px] whitespace-nowrap">{signed(f.add!)}</b><button type="button" className={!k && !slot ? primary : 'b-btn'} onClick={() => place(f.weekend)}>{slot ? 'Move' : 'Place'}</button></div>)}</>}
    {!slot && full && <p className="text-muted text-[13.5px] leading-[1.5]">All {plan.races} races are placed: {plan.races < rules.max_races ? 'allow one more above, or ' : ''}let it take turns with one of them.</p>}
    {!slot && !full && !best.length && <p className="text-muted text-[13.5px] leading-[1.5]">No weekend of its own is left that keeps every rule{blocked ? `; snow or frost closes ${blocked} of the 42 there` : ''}.</p>}
    {take && <><p className={title}>{full ? 'Share a weekend' : 'Or share one'}</p>
      <div className={box}><p className="min-w-0"><b>Take turns with {take.slot.circuits.map(id => short(venues.get(id))).join(' and ')}</b><small className="block text-muted text-[12.5px]">{weekendLabel(take.slot.weekend)}, every {take.slot.circuits.length === 1 ? 'second' : 'third'} year</small></p>
        <b className="text-[13.5px] whitespace-nowrap">{Math.abs(take.add) < 1 ? 'no extra race' : signed(take.add)}</b><button type="button" className="b-btn" onClick={() => join(take.slot.weekend)}>Share</button></div>
      <Turns names={[...take.slot.circuits, circuits[0]].map(id => ({ name: short(venues.get(id)), colour: vColour(venues.get(id)), fresh: id === circuits[0] }))}/>
      {can.length > 1 && <p className="text-muted text-[12.5px] flex flex-wrap gap-x-3 gap-y-1">or with {can.filter(s => s !== take).slice(0, 5).map(s => <button key={s.slot.weekend} type="button" className="text-ink underline decoration-line underline-offset-3 cursor-pointer hover:decoration-ink" onClick={() => setShare(s.slot.weekend)}>{s.slot.circuits.map(id => short(venues.get(id))).join(' and ')}</button>)}</p>}</>}
    {!slot && !take && <p className="text-muted text-[13px]">{sharedCount(others) >= maxShared(plan.races, rules) ? `All ${maxShared(plan.races, rules)} weekends that may be shared are.` : 'No race stands on a weekend it could share.'}</p>}
  </section>
}

/** Who races in the first years of a shared weekend. */
function Turns({ names }: { names: { name: string; colour: string; fresh: boolean }[] }): ReactNode {
  return <div className="grid grid-cols-4 gap-1.5">{[0, 1, 2, 3].map(y => { const n = names[y % names.length]
    return <p key={y} className="rounded-xl px-2 py-1.5 text-center text-white min-w-0" style={{ background: `color-mix(in srgb, ${n.colour} ${n.fresh ? 62 : 32}%, #10131d)` }}><small className="block text-[11px] opacity-75">Year {y + 1}</small><b className="block truncate text-[13px]">{n.name}</b></p> })}</div>
}
