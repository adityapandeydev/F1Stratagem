import { Link } from 'react-router'
import type { MouseEvent } from 'react'
import { useApi } from '../api/useApi'
import { Loaded } from '../ui/States'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import type { SeasonSummary } from '../api/types/seasons'
import { seasonsList } from './shared'
import { HistoryNav } from '../history/HistoryNav'
import './seasons.css'

/** Every season, newest first, grouped by decade; a season opens its page. */
export function SeasonsIndex() {
  const state = useApi(seasonsList, [])
  return <main className="seasons" aria-labelledby="seasons-title">
    <HistoryNav/>
    <header className="seasons-heading">
      <div><p className="eyebrow">History · 1950 to today</p><h1 id="seasons-title">Seasons</h1></div>
    </header>
    <Loaded state={state}>{({ seasons }) => {
      const decades = new Map<number, SeasonSummary[]>()
      for (const s of [...seasons].sort((a, b) => b.season - a.season)) {
        const d = Math.floor(s.season / 10) * 10
        decades.set(d, [...(decades.get(d) ?? []), s])
      }
      return <>
        <nav className="decade-jump" aria-label="Jump to a decade">
          {[...decades.keys()].map(d => <a key={d} href={'#decade-' + d} onClick={glide}>{d}s</a>)}
        </nav>
        {[...decades].map(([decade, list], i) => <section key={decade} id={'decade-' + decade} className="decade"
          style={{ '--i': Math.min(i, 4) } as React.CSSProperties}>
          <h2>{decade}s</h2>
          <div className="season-grid">{list.map((s, j) => <SeasonTile key={s.season} s={s} index={j}/>)}</div>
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
  return <Link to={'/history/seasons/' + s.season} className="season-tile" style={{ '--j': Math.min(index, 9) } as React.CSSProperties}>
    <span className="season-year">{s.season}{s.has_notes && <sup title="This season has notes on its standings: see the season page">?</sup>}</span>
    <span className="season-champs">
      <span><small>{decided ? 'Drivers' : 'Leading driver'}</small>
        <strong className="champ-name tint" style={driverTeam ? colour(driverTeam, s.season) : undefined}><i/><span>{driver?.name ?? '–'}</span></strong></span>
      <span><small>{decided ? 'Constructors' : 'Leading constructor'}</small>
        <strong className="champ-name tint" style={constructor ? colour(constructor.name, s.season) : undefined}>{constructor && <i/>}<span>{constructorText}</span></strong></span>
    </span>
    <span className="season-meta">{decided ? '' : 'In progress · '}{s.rounds} rounds{s.sprints ? ` · ${s.sprints} sprints` : ''}</span>
  </Link>
}
