import { useTitle } from '../ui/title'
import { Link } from 'react-router'
import { Card } from '../ui/Card'
import { CarUpdates } from './WeekendUpdates'
import { FanCalendars } from './FanCalendars'

const jumpButton = 'rounded-pill px-3.5 py-[7px] text-[13px] font-semibold text-muted hover:bg-ink-6 hover:text-ink'
const section = 'grid scroll-mt-[90px] gap-4.5'
const lede = 'mt-2.5 max-w-[680px] text-[15px] leading-normal text-muted'

const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })

/** The community: every weekend's car updates first, then the news (coming), then the calendars fans published, all equal. */
export function CommunityPage() {
  useTitle('Community')
  return <main className="championship" aria-labelledby="community-title">
    <header className="champ-heading">
      <div><p className="eyebrow">Community</p><h1 id="community-title" className="tracking-[-.045em]">Community</h1>
        <p className={lede}>The parts each team brought to every weekend, the F1 news worth reading, and seasons built by fans.</p></div>
      <div className="flex flex-wrap items-center justify-end gap-2.5">
        <span className="inline-flex gap-0.5 rounded-pill border border-line p-1" role="group" aria-label="Go to">
          <button type="button" className={jumpButton} onClick={() => jump('co-updates')}>Car updates</button>
          <button type="button" className={jumpButton} onClick={() => jump('co-news')}>News · soon</button>
          <button type="button" className={jumpButton} onClick={() => jump('co-fans')}>Fan calendars</button>
        </span>
        <Link className="rounded-pill bg-(image:--tab-ink) px-4.5 py-2.5 text-[14px] font-[650] text-tab-ink-text no-underline shadow-(--tab-ink-shadow)" to="/calendar/build">Publish yours</Link>
      </div>
    </header>
    <section id="co-updates" className={section}><CarUpdates/></section>
    <section id="co-news" className={section}>
      <Card share={false}>
        <div className="grid grid-cols-[auto_1fr_auto] items-center gap-6 upto-760:grid-cols-1">
          <span className="grid size-16 place-items-center rounded-2xl border border-line bg-ink-4 text-muted upto-760:hidden" aria-hidden="true"><svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.6">
            <rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 8h10M7 12h4M7 16h4M14 12h3v4h-3z"/></svg></span>
          <div><p className="eyebrow m-0">News · coming</p><h2 className="mt-1 text-[clamp(22px,2.6vw,32px)] tracking-[-.02em]">The F1 news worth reading, every hour</h2>
            <p className={lede}>Driver and team principal moves, fines and penalties, races added or cancelled: headlines with a link to the source, never copied, and a thread under each one to talk it over.</p></div>
          <span className="rounded-pill border border-dashed border-line px-4.5 py-2.5 text-[14px] whitespace-nowrap text-quiet upto-760:justify-self-start">Coming soon</span>
        </div>
      </Card>
    </section>
    <section id="co-fans" className={section}><FanCalendars/></section>
  </main>
}
