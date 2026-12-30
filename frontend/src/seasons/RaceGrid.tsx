import { useApi } from '../api/useApi'
import type { Weekend } from '../api/types/season-calendar'
import { raceByRace } from '../methods/history'
import { sheet } from '../share/sheet'
import { teamDisplayName } from '../theme/teamColours'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { Empty, ErrorState, Loading } from '../ui/States'
import { seasonCalendar } from '../weekend/calendar'
import { ComingTile, RaceTile, WinsBar } from './RaceTiles'
import { seasonRaces } from './shared'

/** Who won how many, then a tile for every race; the weekends still to run follow. */
export function RaceGrid({ year }: { year: number }) {
  const races = useApi(signal => seasonRaces(year, signal), [year])
  const calendar = useApi(signal => seasonCalendar(year, signal), [year])
  const ran = races.status === 'ok' ? races.data.races : []
  // weekends of the calendar without published results: still to run, or run with results still to come
  const upcoming: Weekend[] = calendar.status === 'ok' && calendar.data ?
    calendar.data.weekends.filter(w => w.status !== 'cancelled' && w.round && !ran.some(r => r.event.round === w.round)) : []
  const named = (x?: { driver: { given_name: string; family_name: string } } | null) => x && `${x.driver.given_name} ${x.driver.family_name}`
  return <Card className="champ-full race-section" eyebrow="Races" title={`${year}, race by race`} table={sheet(ran, { Round: r => r.event.round, 'Grand Prix': r => r.event.name, Date: r => r.event.date, Winner: r => named(r.podium[0]), Team: r => r.podium[0] && teamDisplayName(r.podium[0].constructor.name, year), Second: r => named(r.podium[1]), Third: r => named(r.podium[2]), Pole: r => named(r.pole), 'Fastest lap': r => named(r.fastest_lap), Time: r => r.fastest_lap?.time })}>
    {races.status === 'loading' ? <Loading shape="cards" rows={24}/>
      : races.status === 'error' && races.error.status !== 404 ? <ErrorState message="The races could not be loaded." retry={() => location.reload()}/>
      : !ran.length && !upcoming.length ? <Empty>No races of {year} have results yet.</Empty>
      : <>
        {ran.length > 0 && <WinsBar races={ran} year={year}/>}
        <ol className="gap-2 grid grid-cols-[repeat(auto-fill,minmax(148px,1fr))]">
          {ran.map((r, i) => <RaceTile key={r.event.event_key} race={r} year={year} index={i}/>)}
          {upcoming.map((w, i) => <ComingTile key={w.date + w.circuit.id} w={w} index={ran.length + i}/>)}
        </ol>
        <Method m={raceByRace} lead={`${ran.some(r => r.event.has_sprint) ? 'S: a sprint weekend. ' : ''}Click a race to open its results.`}/>
      </>}
  </Card>
}
