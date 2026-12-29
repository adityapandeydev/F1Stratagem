import { Link } from 'react-router'
import { openAccount, useAccount } from '../account/account'
import { TEAM_TONE } from '../analysis/picked'
import { useApi } from '../api/useApi'
import type { CalendarListItem } from '../api/types/calendar-list'
import { colour } from '../championship/standings'
import { Empty, Loaded } from '../ui/States'
import { calendarApi } from './builderApi'
import { primary } from './Stepper'

const day = (s: string) => new Date(s).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })

/** Who would be champion most often in a calendar's first year, with the cars of today. */
export function ChampionLine({ c }: { c: CalendarListItem }) {
  const x = c.champion
  if (!x) return <small className="text-quiet text-[12px]">Simulated once its first year is complete</small>
  return <small className={`${TEAM_TONE} flex items-center gap-2 text-[12.5px] text-muted`} style={colour(x.team, x.season)}><i className="h-4 w-1 rounded-[2px] bg-(--c)"/><span><b className="text-ink text-[13px]">{x.driver}</b> most often champion, {Math.round(x.chance * 100)} %</span></small>
}

/** A list of saved calendars: author, shape, season simulation, and (status) whether each is a draft or published. */
function CalendarList({ items, empty, href, status = false }: { items: CalendarListItem[]; empty: string; href: (c: CalendarListItem) => string; status?: boolean }) {
  if (!items.length) return <Empty>{empty}</Empty>
  return <ul className="fan-list gap-2 grid">{items.map(c => <li key={c.id}><Link className="px-3 py-3 gap-0.5 rounded-xl border border-line grid text-ink no-underline hover:border-muted" to={href(c)}>
    <b className="gap-2 flex items-baseline">{c.title}{status && <em className={'fan-status px-2 py-0.5 ml-auto rounded-pill border border-line not-italic text-[11px] font-[650] text-muted ' + c.status}>{c.status === 'published' ? 'published' : 'draft'}</em>}</b>
    <span className="text-muted text-[13px]">by {c.author}{c.featured ? ' · featured' : ''}</span>
    <small className="text-muted text-[13px]">{c.races} races a season · {c.venues} circuits{c.rotations ? ` · ${c.rotations} shared weekend${c.rotations > 1 ? 's' : ''}` : ''} · updated {day(c.updated)}</small>
    <ChampionLine c={c}/>
  </Link></li>)}</ul>
}

/** The signed-in reader's saved calendars: `calendars`, drafts first, each opens in the builder; `simulations`, those raced with today's
 *  cars, each opens at who would win it. */
export function SavedCalendars({ of }: { of: 'calendars' | 'simulations' }) {
  const account = useAccount(), raced = of === 'simulations'
  const mine = useApi(signal => account.status === 'in' ? calendarApi.mine(signal) : Promise.resolve(null), [account.status])
  if (account.status !== 'in') return <div className="gap-3 grid justify-items-start"><p className="text-muted">Sign in to see the calendars you saved.</p>
    <button type="button" className={primary} onClick={() => openAccount({ reason: 'Sign in to see the calendars you saved.' })}>Sign in</button></div>
  return <Loaded state={mine}>{m => {
    const all = m?.calendars ?? []
    return raced ? <CalendarList items={all.filter(c => c.champion)} empty="No simulation yet: a saved calendar is raced once its first year is complete." href={c => `/community/calendars/${c.id}#simulation`} status/>
      : <CalendarList items={[...all].sort((a, b) => (a.status === 'draft' ? 0 : 1) - (b.status === 'draft' ? 0 : 1))} empty="No calendar saved yet: build one and save it." href={c => `/calendar/build/${c.id}`} status/>
  }}</Loaded>
}
