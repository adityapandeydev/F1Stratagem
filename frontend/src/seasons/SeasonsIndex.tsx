import { Link } from 'react-router'
import type { MouseEvent } from 'react'
import { useApi } from '../api/useApi'
import { Loaded } from '../ui/States'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import type { SeasonSummary } from '../api/types/seasons'
import { seasonsList } from './shared'
import { HistoryNav } from '../history/HistoryNav'
import { ClosestGridsCard } from './ClosestGrids'
import { TitlesCard } from './PointsSystems'
import { tip } from '../ui/tip'
import './seasons.css'

const smallStyle = 'text-muted text-[11px] font-semibold tracking-[.06em] uppercase'
const champName = 'gap-2 text-[14px] font-[650] whitespace-nowrap flex items-center min-w-0'
const champNameI = 'rounded-[3px] flex-none w-1 h-4.25 bg-(color:--series)'
const champNameSpan = 'overflow-hidden grid text-ellipsis'

/** Every season, newest first, grouped by decade; a season opens its page. */
export function SeasonsIndex() {
  const state = useApi(seasonsList, [])
  return <main className="seasons gap-[clamp(22px,2vw,32px)] grid" aria-labelledby="seasons-title">
    <HistoryNav/>
    <header>
      <div><p className="eyebrow">History · 1950 to today</p><h1 className="text-[clamp(44px,5.4vw,86px)] font-[760] tracking-[-.045em] leading-[.95] bg-transparent bg-none text-ink" id="seasons-title">Seasons</h1></div>
    </header>
    <TitlesCard/>
    <ClosestGridsCard/>
    <Loaded state={state}>{({ seasons }) => {
      const decades = new Map<number, SeasonSummary[]>()
      for (const s of [...seasons].sort((a, b) => b.season - a.season)) {
        const d = Math.floor(s.season / 10) * 10
        decades.set(d, [...(decades.get(d) ?? []), s])
      }
      return <>
        <nav className="gap-1.5 flex flex-wrap" aria-label="Jump to a decade">
          {[...decades.keys()].map(d => <a className="px-3 py-1.5 rounded-[99px] border border-line bg-surface text-muted text-[13px] font-semibold transition-[color,background] duration-200 hover:bg-pressed hover:text-ink" key={d} href={'#decade-' + d} onClick={glide}>{d}s</a>)}
        </nav>
        {[...decades].map(([decade, list], i) => <section key={decade} id={'decade-' + decade} className="scroll-mt-22.5 animate-[section-enter_640ms_cubic-bezier(.18,.82,.22,1)_calc(var(--i)_*_70ms)_backwards] [&&]:motion-reduce:animate-none"
          style={{ '--i': Math.min(i, 4) } as React.CSSProperties}>
          <h2 className="mb-3 text-muted text-[13px] font-bold tracking-[.14em] uppercase">{decade}s</h2>
          <div className="gap-3 grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))]">{list.map((s, j) => <SeasonTile key={s.season} s={s} index={j}/>)}</div>
        </section>)}
      </>
    }}</Loaded>
  </main>
}

/** Glide to a decade instead of jumping (the browser jumps straight to a hash link). */
function glide(e: MouseEvent<HTMLAnchorElement>) {
  const id = e.currentTarget.hash.slice(1)
  const target = document.getElementById(id)
  if (!target) return
  e.preventDefault()
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  target.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' })
  history.replaceState(history.state, '', '#' + id)
}

/** A season: its champions, or while it runs its leaders, each with a bar in their team's colour. */
function SeasonTile({ s, index }: { s: SeasonSummary; index: number }) {
  const decided = !!s.drivers_champion
  const driver = s.drivers_champion ?? s.drivers_leader
  // the champion's team: the leader after the final round is the champion
  const driverTeam = s.drivers_leader && s.drivers_leader.id === driver?.id ? s.drivers_leader.constructor.name : undefined
  const constructor = decided ? s.constructors_champion : s.constructors_leader
  const constructorText = constructor ? teamDisplayName(constructor.name, s.season)
    : s.season < 1958 ? 'Not held until 1958' : '–'
  return <Link to={'/history/seasons/' + s.season} className="pr-4.5 pl-5.5 pt-4.5 pb-4 gap-3 overflow-hidden rounded-[20px] border border-line relative grid bg-transparent bg-(image:--glass) shadow-(--card-shadow) [transition:transform_.25s_cubic-bezier(.2,.8,.2,1),border-color_.25s] animate-[tile-enter_520ms_cubic-bezier(.2,.8,.2,1)_calc(var(--i,0)_*_70ms_+_var(--j)_*_35ms)_backwards] hover:border-[color-mix(in_srgb,var(--text)_18%,var(--line))] hover:transform-[translateY(-3px)] [&&]:motion-reduce:animate-none" style={{ '--j': Math.min(index, 9) } as React.CSSProperties}>
    <span className="text-[30px] font-[760] tracking-[-.03em] leading-none">{s.season}{s.has_notes && <sup className="ml-1 text-muted text-[13px]" {...tip({ who: 'Notes on this season', text: 'About its standings: see the season page.' })}>?</sup>}</span>
    <span className="gap-1.5 grid">
      <span className="grid"><small className={smallStyle}>{decided ? 'Drivers' : 'Leading driver'}</small>
        <strong className={`tint ${champName}`} style={driverTeam ? colour(driverTeam, s.season) : undefined}><i className={champNameI}/><span className={champNameSpan}>{driver?.name ?? '–'}</span></strong></span>
      <span className="grid"><small className={smallStyle}>{decided ? 'Constructors' : 'Leading constructor'}</small>
        <strong className={`tint ${champName}`} style={constructor ? colour(constructor.name, s.season) : undefined}>{constructor && <i className={champNameI}/>}<span className={champNameSpan}>{constructorText}</span></strong></span>
    </span>
    <span className={smallStyle}>{decided ? '' : 'In progress · '}{s.rounds} rounds{s.sprints ? ` · ${s.sprints} sprints` : ''}</span>
  </Link>
}
