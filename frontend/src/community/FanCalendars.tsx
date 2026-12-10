import { useState, type CSSProperties } from 'react'
import { Link } from 'react-router'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, Loaded } from '../ui/States'
import { calendarApi, seasonSundays, type Venue } from '../calendar/builderApi'
import { vColour } from '../calendar/BuilderViews'
import type { CalendarListItem } from '../api/types/calendar-list'
import type { CalendarSaved } from '../api/types/calendar-saved'

type Sort = 'Newest' | 'Fewest km' | 'Most races' | 'Most rotation'
const SORTS: Sort[] = ['Newest', 'Fewest km', 'Most races', 'Most rotation']
const day = (s: string) => new Date(s).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
const firstKm = (c: CalendarSaved | undefined) => { const s = c?.check.seasons[0]; return s ? (s.user ?? s.best)?.total_km ?? null : null }

/** Every published fan calendar as an equal card (no calendar is featured over the others): its first season as a strip of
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
  return <Card className="fc-card" eyebrow="Browse" title="Fan calendars"
    actions={<div className="fc-sorts" role="group" aria-label="Sort">
      {SORTS.map(s => <button key={s} type="button" aria-pressed={s === sort} onClick={() => setSort(s)}>{s}</button>)}
      <button type="button" disabled title="Likes are coming">Most liked · soon</button>
    </div>}>
    <Loaded state={pub}>{p => {
      if (!p.calendars.length) return <Empty>No calendar published yet: build one in the Calendar tab and publish it.</Empty>
      const key = (c: CalendarListItem) => sort === 'Fewest km' ? firstKm(byId.get(c.id)) ?? Infinity : sort === 'Most races' ? -c.races : sort === 'Most rotation' ? -c.rotations : -Date.parse(c.updated)
      const items = [...p.calendars].sort((a, b) => key(a) - key(b) || b.id - a.id)
      return <ul className="fc-grid">{items.map(c => <li key={c.id}><FanCard c={c} full={byId.get(c.id)} venues={map}/></li>)}</ul>
    }}</Loaded>
    <p className="updates-note">Likes and comments on fan calendars are coming.</p>
  </Card>
}

function FanCard({ c, full, venues }: { c: CalendarListItem; full?: CalendarSaved; venues: Map<string, Venue> }) {
  const s = full?.check.seasons[0], route = s ? s.user ?? s.best : null
  const races = full?.document.seasons.find(x => x.season === s?.season)?.races ?? route?.races ?? []
  const sundays = seasonSundays(c.first_season), at = new Map(races.map(r => [r.date, r.circuit]))
  const km = route?.total_km
  return <Link className="fc-item" to={`/community/calendars/${c.id}`}>
    <b>{c.title}</b>
    <small>by {c.author} · updated {day(c.updated)} · from {c.first_season}</small>
    <span className="fc-strip" style={{ '--n': sundays.length } as CSSProperties} aria-hidden="true">
      {sundays.map(d => { const id = at.get(d); return <i key={d} className={id ? 'on' : ''} style={id ? { background: vColour(venues.get(id)) } : undefined}/> })}</span>
    <span className="fc-figs">
      <span><em>{c.races}</em>races</span>
      <span><em>{km != null ? `${Math.round(km / 1000)}k` : '–'}</em>km in {c.first_season}</span>
      <span><em>{c.venues}</em>venues{c.rotations ? ` · ${c.rotations} slot${c.rotations > 1 ? 's' : ''}` : ''}</span>
    </span>
  </Link>
}
