import { Link } from 'react-router'
import { Card } from '../ui/Card'
import { CarUpdates } from './WeekendUpdates'
import { FanCalendars } from './FanCalendars'
import './community.css'

const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })

/** The community: every weekend's car updates first, then the news (coming), then the calendars fans published, all equal. */
export function CommunityPage() {
  return <main className="championship community" aria-labelledby="community-title">
    <header className="champ-heading co-head">
      <div><p className="eyebrow">Community</p><h1 id="community-title">Community</h1>
        <p className="co-lede">The parts each team brought to every weekend, the F1 news worth reading, and seasons built by fans.</p></div>
      <div className="co-actions">
        <span className="co-jump" role="group" aria-label="Go to">
          <button type="button" onClick={() => jump('co-updates')}>Car updates</button>
          <button type="button" onClick={() => jump('co-news')}>News · soon</button>
          <button type="button" onClick={() => jump('co-fans')}>Fan calendars</button>
        </span>
        <Link className="co-btn" to="/calendar/build">Publish yours</Link>
      </div>
    </header>
    <section id="co-updates" className="co-section"><CarUpdates/></section>
    <section id="co-news" className="co-section">
      <Card className="co-news">
        <div className="co-news-row">
          <span className="co-news-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.6">
            <rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 8h10M7 12h4M7 16h4M14 12h3v4h-3z"/></svg></span>
          <div><p className="eyebrow">News · coming</p><h2>The F1 news worth reading, every hour</h2>
            <p className="co-lede">Driver and team principal moves, fines and penalties, races added or cancelled: headlines with a link to the source, never copied, and a thread under each one to talk it over.</p></div>
          <span className="co-soon">Coming soon</span>
        </div>
      </Card>
    </section>
    <section id="co-fans" className="co-section"><FanCalendars/></section>
  </main>
}
