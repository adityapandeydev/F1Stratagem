import type { ReactNode } from 'react'
import { Link } from 'react-router'
import type { SeasonRaces } from '../api/types/season-races'
import { colour } from '../championship/standings'
import { raceCode } from '../championship/season'
import { analysisGroups, type Stay } from '../nav/places'
import { scrolls, useInView, ViewNav } from '../nav/ViewNav'
import { shortName } from '../seasons/shared'
import { tip } from '../ui/tip'

/** The view each group opens on the first time. */
const OPENS = { Car: 'race-pace', Race: 'race-story', Drivers: 'teammates' }

/** The way through the analysis: the group and its views, with the season picker (`children`) at the end of the line. Every view
 *  keeps the season and race. */
export const AnalysisMenu = ({ at, stay, children }: { at: string; stay?: Stay | null; children?: ReactNode }) =>
  <ViewNav label="Analysis views" groups={analysisGroups(stay)} at={at} opens={OPENS}>{children}</ViewNav>

/** The season's races in one row, each with its winner's team colour; the first box is the whole season. */
export function RaceRibbon({ year, races, round, to }: { year: number; races: SeasonRaces['races']; round?: number; to: (round?: number) => string }) {
  const row = useInView<HTMLElement>(`${year} ${round ?? 0} ${races.length}`)
  const box = 'h-10.5 rounded-lg border border-transparent grid place-items-center content-center gap-0.5 bg-surface-2 text-muted text-[11.5px] font-bold transition-colors duration-150 hover:text-ink hover:bg-surface-hover aria-[current=page]:text-ink [&&]:aria-[current=page]:border-line [&&]:aria-[current=page]:bg-pressed'
  return <nav ref={row} className={`gap-1 grid grid-flow-col auto-cols-[minmax(42px,1fr)] grid-cols-[minmax(104px,2.4fr)] ${scrolls}`} aria-label={`Races of ${year}`}>
    <Link to={to()} className={box} aria-current={round ? undefined : 'page'}>Whole season</Link>
    {races.map(({ event: e }) => <Link key={e.round} to={to(e.round)} className={box} aria-label={`${shortName(e.name)}, round ${e.round}`} aria-current={e.round === round ? 'page' : undefined}
      {...tip({ who: e.name, side: `Round ${e.round}`, rows: e.winners.map(w => ['Winner', w.driver.name] as const) })}>
      {raceCode(e)}
      <i className="championship tint rounded-[2px] block w-4 h-0.75 bg-(--series)" style={e.winners[0] && colour(e.winners[0].constructor.name, year)}/>
    </Link>)}
  </nav>
}
