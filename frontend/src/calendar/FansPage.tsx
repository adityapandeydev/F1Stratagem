import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, Loaded } from '../ui/States'
import { Globe, type GlobeVenue } from './Globe'
import { SeasonLine } from './SeasonLine'
import { calendarApi } from './builderApi'
import { useAccount } from '../account/account'
import type { CalendarListItem } from '../api/types/calendar-list'
import './calendar.css'
import './builder.css'

const day = (s: string) => new Date(s).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })

function List({ items, empty }: { items: CalendarListItem[]; empty: string }) {
  if (!items.length) return <Empty>{empty}</Empty>
  return <ul className="fan-list">{items.map(c => <li key={c.id}><Link to={`/calendar/fans/${c.id}`}>
    <b>{c.title}</b>
    <span>{c.author}{c.featured ? ' · featured' : ''}{c.status === 'draft' ? ' · draft' : ''}</span>
    <small>{c.races} races a season · {c.venues} venues{c.rotations ? ` · ${c.rotations} rotation${c.rotations > 1 ? 's' : ''}` : ''} · from {c.first_season} · updated {day(c.updated)}</small>
  </Link></li>)}</ul>
}

/** Published fan calendars, and the signed-in user's own. */
export function FansPage() {
  const account = useAccount()
  const pub = useApi(signal => calendarApi.published(signal), [])
  const mine = useApi(signal => account.status === 'in' ? calendarApi.mine(signal) : Promise.resolve(null), [account.status])
  return <main className="championship builder" aria-labelledby="fans-title">
    <header className="champ-heading builder-head">
      <div><p className="eyebrow"><Link to="/calendar">Calendar</Link> · fan calendars</p><h1 id="fans-title">Fan calendars</h1></div>
      <div className="builder-actions"><Link className="b-btn primary" to="/calendar/build">Build your own ✦</Link></div>
    </header>
    {account.status === 'in' && <Card eyebrow="Yours" title="Your calendars"><Loaded state={mine}>{m => <List items={m?.calendars ?? []} empty="No calendar saved yet."/>}</Loaded></Card>}
    <Card eyebrow="Published" title="Calendars by fans"><Loaded state={pub}>{p => <List items={p.calendars} empty="No calendar published yet: build one and publish it."/>}</Loaded></Card>
  </main>
}

/** A saved calendar, read only: its season lines as checked when saved, its route on the globe, the author's reasoning. */
export function FanCalendarPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const cal = useApi(signal => calendarApi.get(Number(id), signal), [id])
  const venues = useApi(signal => calendarApi.venues(signal), [])
  const [line, setLine] = useState<number | null>(null)
  const copy = (doc: object) => { localStorage.setItem('f1s.calendar.draft', JSON.stringify({ ...doc, title: '' })); navigate('/calendar/build') }
  return <main className="championship builder">
    <Loaded state={cal}>{c => <Loaded state={venues}>{v => {
      const map = new Map(v.venues.map(x => [x.id, x]))
      const seasons = c.check.seasons
      const shown = seasons.find(s => s.season === line) ?? seasons[0]
      const races = (y: number) => c.document.seasons.find(s => s.season === y)?.races ?? []
      const chosen = new Set([...c.document.permanent, ...c.document.rotations.flat()])
      const globe: GlobeVenue[] = v.venues.filter(x => chosen.has(x.id) && x.latitude != null).map(x => ({ id: x.id, name: x.name, country: x.country, lon: x.longitude!, lat: x.latitude!,
        code: x.code, recent: x.recent, last: x.last_season, role: c.document.permanent.includes(x.id) ? 'permanent' : 'rotation',
        slot: c.document.rotations.findIndex(r => r.includes(x.id)) + 1 }))
      const route = shown ? races(shown.season).map(r => map.get(r.circuit)).filter(x => x?.latitude != null).map(x => [x!.longitude!, x!.latitude!] as [number, number]) : []
      return <>
        <header className="champ-heading builder-head">
          <div><p className="eyebrow"><Link to="/calendar/fans">Fan calendars</Link> · by {c.author} · {c.status === 'published' ? 'published' : 'draft'} · revision {c.revision}</p><h1>{c.document.title}</h1></div>
          <div className="builder-actions">
            {c.mine && <Link className="b-btn primary" to={`/calendar/build/${c.id}`}>Edit</Link>}
            <button type="button" className="b-btn" onClick={() => copy(c.document)}>Open a copy in the builder</button>
          </div>
        </header>
        <div className="builder-top">
          <Card className="globe-card" eyebrow="Route" title={shown ? `${shown.season}` : 'Venues'}><Globe venues={globe} route={route} picked={null} focus={null} onPick={() => {}}/></Card>
          <Card eyebrow="Why this calendar" title={`${c.document.permanent.length + c.document.rotations.length} races a season`}>
            {c.document.philosophy ? <p className="fan-why">{c.document.philosophy}</p> : <p className="muted">The author gave no reasoning.</p>}
          </Card>
        </div>
        <Card eyebrow="Season lines" title={seasons.map(s => s.season).join(' · ')}>
          {seasons.map(s => <SeasonLine key={s.season} year={s.season} races={races(s.season)} venues={map} built={s} editable={false} suggested={false}
            selected={s.season === shown?.season} onSelect={() => setLine(s.season)}/>)}
        </Card>
      </>
    }}</Loaded>}</Loaded>
  </main>
}
