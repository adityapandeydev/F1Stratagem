import { useTitle } from '../ui/title'
import { useApi } from '../api/useApi'
import { Loaded } from '../ui/States'
import { Frames } from '../ui/Frames'
import { seasonsList } from './shared'
import { HistoryNav } from '../nav/ViewNav'
import { ChampionsWall } from './ChampionsWall'
import { ClosestGridsCard } from './ClosestGrids'
import { TitlesCard } from './PointsSystems'

/** Every season and its champions, then what other points systems would have made of them and the closest grids. */
export function SeasonsIndex() {
  useTitle('Seasons')
  const state = useApi(seasonsList, [])
  return <main className="seasons gap-[clamp(22px,2vw,32px)] grid" aria-labelledby="seasons-title">
    <header>
      <div><p className="eyebrow">History · 1950 to today</p><h1 className="text-[clamp(44px,5.4vw,86px)] font-[760] tracking-[-.045em] leading-[.95] bg-transparent bg-none text-ink" id="seasons-title">Seasons</h1></div>
    </header>
    <HistoryNav at="seasons"/>
    {state.status === 'loading' ? <Frames of="seasons"/> : <Loaded state={state}>{({ seasons }) => <ChampionsWall seasons={seasons}/>}</Loaded>}
    <TitlesCard/>
    <ClosestGridsCard/>
  </main>
}
