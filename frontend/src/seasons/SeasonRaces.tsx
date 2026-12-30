import { useDefaultSeason } from '../championship/defaultSeason'
import { Hold } from '../motion/Hold'
import { Frames } from '../ui/Frames'
import { useTitle } from '../ui/title'
import { RaceGrid } from './RaceGrid'

/** The season under way, race by race: what has been raced and what is still to come. */
export function SeasonRacesPage() {
  const year = useDefaultSeason()
  useTitle(year != null && `${year} race by race`)
  if (year === null) return <main className="championship"><Frames of="championship"/></main>
  return <main className="championship" aria-labelledby="races-title">
    <header className="champ-heading"><div><p className="eyebrow">{year} season</p><h1 id="races-title">Race by race</h1></div></header>
    <Hold id={String(year)}><RaceGrid year={year}/></Hold>
  </main>
}
