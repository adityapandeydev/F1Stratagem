import { useState, type CSSProperties } from 'react'
import { Link } from 'react-router'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, Loaded } from '../ui/States'
import { WEEKENDS, calendarApi, type Venue } from '../calendar/builderApi'
import { vColour } from '../calendar/names'
import type { CalendarListItem } from '../api/types/calendar-list'
import type { CalendarSaved } from '../api/types/calendar-saved'
import { ChampionLine } from '../calendar/SavedCalendars'
import { tip } from '../ui/tip'

type Sort = 'Newest' | 'Fewest km' | 'Most races' | 'Most rotation'
const SORTS: Sort[] = ['Newest', 'Fewest km', 'Most races', 'Most rotation']
const sortButton = 'rounded-pill border border-line px-[13px] py-1.5 text-[12.5px] font-semibold text-muted aria-pressed:border-(--tab-ink) aria-pressed:bg-(image:--tab-ink) aria-pressed:text-tab-ink-text disabled:cursor-default disabled:border-dashed disabled:text-quiet'
const day = (s: string) => new Date(s).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
const firstKm = (c: CalendarSaved | undefined) => { const s = c?.check.seasons[0]; return s?.user?.total_km ?? null }

/** Every published fan calendar as an equal card (no calendar is featured over the others): its Year 1 as a strip of
 *  weekends coloured by region, races, kilometres and venues; sorted by the reader. */
export function FanCalendars() {
  const pub = useApi(signal => calendarApi.published(signal), [])
  const [sort, setSort] = useState<Sort>('Newest')
  const has = pub.status === 'ok' && pub.data.calendars.length > 0
  // the venues (for the regions) and each calendar's saved check (for its route), only once there is a calendar to show
  const venues = useApi(signal => has ? calendarApi.venues(signal) : Promise.resolve(null), [has])
  const ids = pub.status === 'ok' ? pub.data.calendars.map(c => c.id).join(',') : ''
  const full = useApi(signal => ids ? Promise.all(ids.split(',').map(id => calendarApi.get(Number(id), signal))) : Promise.resolve([]), [ids])
  const byId = new Map((full.status === 'ok' ? full.data : []).map(c => [c.id, c]))
  const map = new Map((venues.status === 'ok' && venues.data ? venues.data.venues : []).map(v => [v.id, v]))
  return <Card eyebrow="Browse" title="Fan calendars"
    actions={<div className="flex flex-wrap gap-2" role="group" aria-label="Sort">
      {SORTS.map(s => <button key={s} type="button" className={sortButton} aria-pressed={s === sort} onClick={() => setSort(s)}>{s}</button>)}
      <button type="button" className={sortButton} disabled {...tip({ who: 'Coming later', why: 'Likes are coming.' })}>Most liked · soon</button>
    </div>}>
    <Loaded state={pub}>{p => {
      if (!p.calendars.length) return <Empty>No calendar published yet: build one and publish it.</Empty>
      const key = (c: CalendarListItem) => sort === 'Fewest km' ? firstKm(byId.get(c.id)) ?? Infinity : sort === 'Most races' ? -c.races : sort === 'Most rotation' ? -c.rotations : -Date.parse(c.updated)
      const items = [...p.calendars].sort((a, b) => key(a) - key(b) || b.id - a.id)
      return <ul className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-3">{items.map(c => <li key={c.id}><FanCard c={c} full={byId.get(c.id)} venues={map}/></li>)}</ul>
    }}</Loaded>
    <p className="mt-4 text-[12px] text-quiet">Likes and comments on fan calendars are coming. The season as it is raced: <Link className="font-semibold text-muted hover:text-ink" to="/calendar">the real calendar →</Link></p>
  </Card>
}

function FanCard({ c, full, venues }: { c: CalendarListItem; full?: CalendarSaved; venues: Map<string, Venue> }) {
  const s = full?.check.seasons[0], route = s?.user
  const races = full?.document.seasons.find(x => x.year === s?.year)?.races ?? route?.races ?? []
  const at = new Map(races.map(r => [r.weekend, r.circuit]))
  const km = route?.total_km
  return <Link className="grid gap-1 rounded-2xl border border-line bg-ink-2 px-4 py-4 text-ink no-underline transition-[border-color,transform] hover:transform-[translateY(-1px)] hover:border-muted" to={`/community/calendars/${c.id}`}>
    <b className="text-[18px] tracking-[-.01em]">{c.title}</b>
    <small className="text-[12.5px] text-quiet">by {c.author} · updated {day(c.updated)}</small>
    <span className="mt-3 mb-3 grid h-10 grid-cols-[repeat(var(--n),1fr)] items-end gap-0.5" style={{ '--n': WEEKENDS.length } as CSSProperties} aria-hidden="true">
      {WEEKENDS.map(w => { const id = at.get(w); return <i key={w} className={id ? 'h-full rounded-[3px]' : 'h-[30%] rounded-[2px] bg-ink-8'} style={id ? { background: vColour(venues.get(id)) } : undefined}/> })}</span>
    <span className="grid grid-cols-3 gap-2 text-[11.5px] text-quiet">
      <span className="grid"><em className="text-[20px] font-light text-ink not-italic">{c.races}</em>races</span>
      <span className="grid"><em className="text-[20px] font-light text-ink not-italic">{km != null ? `${Math.round(km / 1000)}k` : '–'}</em>km in Year 1</span>
      <span className="grid"><em className="text-[20px] font-light text-ink not-italic">{c.venues}</em>venues{c.rotations ? ` · ${c.rotations} slot${c.rotations > 1 ? 's' : ''}` : ''}</span>
    </span>
    <span className="mt-2"><ChampionLine c={c}/></span>
  </Link>
}
