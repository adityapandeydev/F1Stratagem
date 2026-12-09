import { Link } from 'react-router'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, Loaded } from '../ui/States'
import { calendarApi } from '../calendar/builderApi'
import { CalendarList } from '../calendar/FansPage'
import { WeekendUpdates } from './WeekendUpdates'
import '../calendar/builder.css'
import './community.css'

/** The community: every weekend's car updates, the calendars fans published, and (later) the news. */
export function CommunityPage() {
  const pub = useApi(signal => calendarApi.published(signal), [])
  return <main className="championship community" aria-labelledby="community-title">
    <header className="champ-heading">
      <div><p className="eyebrow">Updates, fan calendars and news</p><h1 id="community-title">Community</h1></div>
      <div className="champ-actions"><Link className="cal-build primary" to="/calendar/build">Build your own calendar ✦</Link></div>
    </header>
    <WeekendUpdates/>
    <div className="community-grid">
      <Card eyebrow="Fan calendars" title="Calendars by fans">
        <Loaded state={pub}>{p => <CalendarList items={p.calendars} href={c => `/community/calendars/${c.id}`}
          empty="No calendar published yet: build one in the Calendar tab and publish it."/>}</Loaded>
      </Card>
      <Card eyebrow="News" title="Formula One news">
        <Empty>Under development: driver and team principal moves, fines and penalties, races added or cancelled, and the rest of
          the day's news, each linked to its source.</Empty>
      </Card>
    </div>
  </main>
}
