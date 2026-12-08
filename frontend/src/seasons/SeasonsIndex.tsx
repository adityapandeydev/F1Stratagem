import { Link } from 'react-router'
import { useApi } from '../api/useApi'
import { Loaded } from '../ui/States'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import type { SeasonSummary } from '../api/types/seasons'
import { seasonsList } from './shared'
import './seasons.css'

/** Every season, newest first, grouped by decade; a season opens its page. */
export function SeasonsIndex() {
  const state = useApi(seasonsList, [])
  return <main className="seasons" aria-labelledby="seasons-title">
    <header className="seasons-heading">
      <div><p className="eyebrow">Formula 1 · 1950 to today</p><h1 id="seasons-title">Seasons</h1></div>
    </header>
    <Loaded state={state}>{({ seasons }) => {
      const decades = new Map<number, SeasonSummary[]>()
      for (const s of [...seasons].sort((a, b) => b.season - a.season)) {
        const d = Math.floor(s.season / 10) * 10
        decades.set(d, [...(decades.get(d) ?? []), s])
      }
      return <>
        <nav className="decade-jump" aria-label="Jump to a decade">
          {[...decades.keys()].map(d => <a key={d} href={'#decade-' + d}>{d}s</a>)}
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

function SeasonTile({ s, index }: { s: SeasonSummary; index: number }) {
  const decided = !!s.drivers_champion
  return <Link to={'/seasons/' + s.season} className="season-tile tint" style={{ ...colour(s.constructors_champion?.name, s.season),
    '--j': Math.min(index, 9) } as React.CSSProperties}>
    <span className="season-year">{s.season}{s.has_notes && <sup title="The standings of this season carry a note">?</sup>}</span>
    {decided ? <span className="season-champs">
      <span><small>Drivers</small><strong>{s.drivers_champion!.name}</strong></span>
      <span><small>Constructors</small><strong>{s.constructors_champion ? teamDisplayName(s.constructors_champion.name, s.season) : 'Not held until 1958'}</strong></span>
    </span> : <span className="season-champs"><span><small>Status</small><strong>In progress</strong></span></span>}
    <span className="season-meta">{s.rounds} rounds{s.sprints ? ` · ${s.sprints} sprints` : ''}</span>
  </Link>
}
