import { useState, type CSSProperties } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, Loaded } from '../ui/States'
import { Globe, type GlobeVenue } from './Globe'
import { LineStrip, StripKey, ViewSwitch, letter, nameVenues, short, vColour, type Race, type View } from './BuilderViews'
import { ZONES, ZONE_COLOUR, zone } from './CalendarViews'
import { Segments } from '../championship/Segments'
import { calendarApi, turn, weekendLabel, type Venue } from './builderApi'
import type { CalendarListItem } from '../api/types/calendar-list'
import './calendar.css'
import './builder.css'

const day = (s: string) => new Date(s).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })

/** A list of saved calendars: author, shape, season simulation, and (status) whether each is a draft or published. */
export function CalendarList({ items, empty, href, status = false }: { items: CalendarListItem[]; empty: string; href: (c: CalendarListItem) => string; status?: boolean }) {
  if (!items.length) return <Empty>{empty}</Empty>
  return <ul className="fan-list">{items.map(c => <li key={c.id}><Link to={href(c)}>
    <b>{c.title}{status && <em className={'fan-status ' + c.status}>{c.status === 'published' ? 'published' : 'draft'}</em>}</b>
    <span>by {c.author}{c.featured ? ' · featured' : ''}</span>
    <small>{c.races} races a season · {c.venues} venues{c.rotations ? ` · ${c.rotations} rotation${c.rotations > 1 ? 's' : ''}` : ''} · updated {day(c.updated)}</small>
    <small className="fan-sim">Season predictions: not simulated yet</small>
  </Link></li>)}</ul>
}

/** A published calendar, read only: the route on the globe with the season's figures and rotation slots, the season weekend
 *  by weekend, the author's reasoning when there is one. */
export function FanCalendarPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const cal = useApi(signal => calendarApi.get(Number(id), signal), [id])
  const venues = useApi(signal => calendarApi.venues(signal), [])
  const [line, setLine] = useState<number | null>(null)
  const [view, setView] = useState<View>('Region')
  const copy = (doc: object) => { localStorage.setItem('f1s.calendar.draft', JSON.stringify({ ...doc, title: '' })); navigate('/calendar/build') }
  return <main className="championship builder fan">
    <Loaded state={cal}>{c => <Loaded state={venues}>{v => {
      nameVenues(v.venues)
      const map = new Map(v.venues.map(x => [x.id, x]))
      const doc = c.document, seasons = c.check.seasons
      const shown = seasons.find(s => s.year === line) ?? seasons[0]
      const year = shown?.year ?? 1
      const route = shown ? shown.user ?? shown.best : null
      const races: Race[] = doc.seasons.find(s => s.year === year)?.races ?? (route?.races ?? []).map(r => ({ circuit: r.circuit, weekend: r.weekend }))
      const order = [...races].sort((a, b) => a.weekend - b.weekend)
      const slotOf = (cid: string) => { const s = doc.rotations.findIndex(r => r.includes(cid)); return s >= 0 ? s : null }
      const stops = order.map(r => map.get(r.circuit)).filter((x): x is Venue => !!x && x.latitude != null)
      const globe: GlobeVenue[] = stops.map((x, k) => ({ id: x.id, name: x.name, country: x.country, lon: x.longitude!, lat: x.latitude!, code: x.code, recent: x.recent,
        last: x.last_season, role: 'none', mark: { colour: vColour(x), label: String(k + 1), tip: [`Round ${k + 1} · ${weekendLabel(order[k].weekend)}${slotOf(x.id) != null ? ` · slot ${letter(slotOf(x.id)!)}` : ''}`,
          k ? `from ${short(stops[k - 1])}` : 'the opener'] as [string, string] } }))
      const broken = shown?.broken ?? []
      const initials = c.author.split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase()
      const cycle = c.check.cycle_years
      return <>
        <header className="champ-heading builder-head">
          <div>
            <p className="eyebrow"><Link to="/community">Community</Link> · fan calendar · {c.status === 'published' ? 'published' : 'draft'}</p>
            <h1>{doc.title}</h1>
            <p className="fan-by"><span className="fan-avatar" aria-hidden="true">{initials}</span>{c.author} · updated {day(c.updated)} · revision {c.revision} · {c.check.publishable
              ? <span className="fan-ok">passes every builder rule</span> : <span className="bad">breaks a builder rule</span>}</p>
          </div>
          <div className="builder-actions">
            {c.mine && <Link className="b-btn" to={`/calendar/build/${c.id}`}>Edit</Link>}
            <button type="button" className="b-btn ghost" disabled title="Championship simulations of fan calendars are being built">Simulate · coming</button>
            <button type="button" className="b-btn primary" onClick={() => copy(doc)}>Copy to my builder</button>
          </div>
        </header>
        {doc.philosophy.trim() && <blockquote className="fan-quote"><p>{doc.philosophy}</p><footer>{c.author}, on this calendar</footer></blockquote>}

        <Card className="fan-hero" eyebrow={`Year ${year}`} title="The route, round by round"
          actions={seasons.length > 1 ? <Segments label="Year" options={seasons.map(s => `Year ${s.year}`)} value={`Year ${year}`} change={y => setLine(Number(y.slice(5)))}/> : null}>
          <div className="fan-hero-grid">
            <div className="bd-globe">
              <Globe glow venues={globe} route={stops.map(x => [x.longitude!, x.latitude!])} legColours={stops.slice(1).map(x => vColour(x))} picked={null} focus={null} onPick={() => {}}
                label={`The Year ${year} route of ${doc.title} on a globe, every round numbered`}/>
              <p className="cs-zones fan-zones">{ZONES.filter(z => stops.some(x => zone(x.country) === z)).map(z => <span key={z}><i style={{ background: ZONE_COLOUR[z] }}/>{z}</span>)}</p>
            </div>
            <div className="fan-side">
              <div className="cs-tiles">
                <p><small>Races</small><b>{doc.permanent.length + doc.rotations.length}</b><span>a season</span></p>
                <p><small>Venues</small><b>{doc.permanent.length + doc.rotations.reduce((a, r) => a + r.length, 0)}</b><span>{doc.permanent.length} permanent + {doc.rotations.length} slot{doc.rotations.length === 1 ? '' : 's'}</span></p>
                <p><small>Travel in Year {year}</small><b>{route ? `${Math.round(route.total_km / 1000)}k km` : '–'}</b><span>great circle, race to race</span></p>
                <p><small>Repeats</small><b>{doc.rotations.length ? `every ${cycle} yr${cycle > 1 ? 's' : ''}` : 'yearly'}</b><span>{doc.rotations.length ? 'the rotation pattern' : 'no rotation slots'}</span></p>
              </div>
              {doc.rotations.length > 0 && <>
                <h4 className="fan-sub">Rotation slots · Year {year}</h4>
                <ul className="fan-slots">{doc.rotations.map((r, s) => { const now = r[turn(year, r.length)]
                  return <li key={s}><b>{letter(s)}</b><span>{r.map(cid => <i key={cid} className={cid === now ? 'on' : ''} style={{ '--c': vColour(map.get(cid)) } as CSSProperties}>{short(map.get(cid), cid)}</i>)}</span></li> })}</ul>
              </>}
            </div>
          </div>
        </Card>

        <Card eyebrow="The season, weekend by weekend" title={order.length ? `Year ${year}: ${weekendLabel(order[0].weekend)} – ${weekendLabel(order[order.length - 1].weekend)}` : `Year ${year}`}
          actions={<ViewSwitch view={view} setView={setView}/>}>
          {order.length ? <>
            <LineStrip races={races} venues={map} built={shown ?? null} editable={false} slotOf={slotOf} view={view} moving={null} setMoving={() => {}} rules={v.rules} toPlace={[]}/>
            <StripKey view={view} venues={stops}/>
          </> : <p className="muted">This year has no races placed.</p>}
          {broken.length > 0 && <ul className="sl-broken">{broken.map((b, i) => <li key={i}>{b}</li>)}</ul>}
        </Card>

        <div className="builder-bottom">
          <Card eyebrow="Predictions" title="Season simulations">
            <Empty>Each race of this calendar will be simulated for its venue and weekend, and every year's points added up race by
              race. The simulations are being built: they appear here once they run.</Empty>
          </Card>
          <Card eyebrow="Fans" title="Likes and comments">
            <Empty>Coming: like the calendars you would race, and talk each one over with its author.</Empty>
          </Card>
        </div>
      </>
    }}</Loaded>}</Loaded>
  </main>
}
