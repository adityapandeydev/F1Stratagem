import { Link, useParams } from 'react-router'
import { ChampionshipPage } from '../pages/ChampionshipPage'
import { NotFound } from '../pages/NotFound'
import { SeasonPoints } from './PointsSystems'
import { RaceGrid } from './RaceGrid'
import { SeasonNotes } from './SeasonNotes'

/** A season's overview: its championship as of any round (standings first), then a card for every race. Its analysis
 *  is in the Analysis tab. */
export function SeasonPage() {
  const year = Number(useParams().season)
  if (!Number.isInteger(year) || year < 1950 || year > 2100) return <NotFound />
  return <ChampionshipPage year={year} title={String(year)} links={<SeasonLinks year={year}/>}>
    <SeasonNotes year={year}/>
    <SeasonPoints year={year}/>
    <RaceGrid year={year}/>
  </ChampionshipPage>
}

/** Back to every season, and across to the season in the Analysis tab. */
function SeasonLinks({ year }: { year: number }) {
  return <>
    <Link className="mb-0 inline-block text-muted text-[13px] font-semibold hover:text-ink" to="/history/seasons">← All seasons</Link>
    <Link className="px-3 py-1.5 rounded-[99px] border border-line bg-surface text-ink text-[13px] font-bold transition-[border-color,background] duration-200 hover:border-muted" to={`/analysis/${year}`}>{year} analysis →</Link>
  </>
}
