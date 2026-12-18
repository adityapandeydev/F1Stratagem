import { Frames } from '../ui/Frames'
import { Method } from '../ui/Method'
import { satSunRace, satSunSeason } from '../methods/car'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty } from '../ui/States'
import { teamDisplayName } from '../theme/teamColours'
import { eventKey } from '../seasons/shared'
import { TwoSided } from './TwoSided'
import { count } from './Tyre'
import { shiftTable } from './tables'

const pct = (v: number) => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(2) + ' %'


type Row = { key: string; team: string; quali: number; race: number; shift: number; detail?: string }

/** Each car's shift from Saturday to Sunday as a bar from the line in the middle, its figure at the tip. */
function Shifts({ rows, year, pair }: { rows: Row[]; year: number; pair?: boolean }) {
  return <TwoSided year={year} pair={pair} left="Better on Sunday" right="Better on Saturday" heads={['Saturday', 'Sunday']} least={.2}
    rows={rows.map(r => { const name = teamDisplayName(r.team, year)
      return { key: r.key, team: r.team, name, small: pair ? undefined : r.detail, tip: !!pair && !!r.detail && { who: name, text: `The middle of ${r.detail}.` },
        value: r.shift, label: pct(r.shift), figures: [pct(r.quali), pct(r.race)] } })}/>
}

/** Saturday vs Sunday: each car's qualifying pace against its race pace, for one race and for the season so far. */
export function SaturdaySunday({ year, round }: { year: number; round?: number }) {
  const asOf = round ? eventKey(year, round) : undefined
  const state = useApi(signal => api.saturdaySunday(year, asOf, signal), [year, asOf])
  if (state.status === 'loading') return <Frames of="saturday-sunday" year={year}/>
  if (state.status === 'error') return <Card className="champ-full" eyebrow="Saturday vs Sunday" title="Qualifying pace against race pace">
    <Empty>{year < 2018 ? 'Race pace is measured from 2018, when full lap data starts, so there is no Sunday to compare with.'
      : state.error.status === 404 ? 'No race of this season has both a dry qualifying and a measured race yet.' : 'Could not be loaded.'}</Empty></Card>
  const d = state.data
  const race = round ? d.races.find(r => r.round === round) : undefined
  const season = <Card className={round ? undefined : 'champ-full'} eyebrow="Saturday vs Sunday" title={round ? 'The season to this race' : `${year}: qualifying pace against race pace`} table={shiftTable(d.teams, year)}>
    <Shifts year={year} pair={!!round} rows={d.teams.map(t => ({ key: t.team.id, team: t.team.name, quali: t.quali_pct, race: t.race_pct, shift: t.shift_pct,
      detail: count(t.races, 'race') }))}/>
    <Method m={satSunSeason}/>
  </Card>
  if (!round) return season
  return <div className="pace-pair mt-(--section-gap)">
    <Card eyebrow="Saturday vs Sunday" title="This race" table={race && shiftTable(race.teams, year)}>
      {race ? <Shifts year={year} pair rows={race.teams.map(t => ({ key: t.team.id, team: t.team.name, quali: t.quali_pct, race: t.race_pct, shift: t.shift_pct }))}/>
        : <Empty>Not compared here: this race needs a dry qualifying and a measured race.</Empty>}
      <Method m={satSunRace}/>
    </Card>
    {season}
  </div>
}
