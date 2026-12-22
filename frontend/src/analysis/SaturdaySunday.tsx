import { useState } from 'react'
import { Segments } from '../championship/Segments'
import { lapSaid, perLap, signOf, UNITS, type Unit } from './unit'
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

const said = (v: number, unit: Unit) => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(2) + ' ' + signOf(unit)

type Row = { key: string; team: string; quali: number; race: number; shift: number; detail?: string }
type Figures = { quali_pct: number; race_pct: number; shift_pct: number }
/** Figures in the unit asked for, on a lap of `lap` seconds. */
const on = <T extends Figures>(rows: T[], unit: Unit, lap: number) => rows.map(t => { const f = perLap(unit, lap); return { ...t, quali_pct: t.quali_pct * f, race_pct: t.race_pct * f, shift_pct: t.shift_pct * f } })

/** Each car's shift from Saturday to Sunday as a bar from the line in the middle, its figure at the tip. */
function Shifts({ rows, year, pair, unit }: { rows: Row[]; year: number; pair?: boolean; unit: Unit }) {
  return <TwoSided year={year} pair={pair} left="Better on Sunday" right="Better on Saturday" heads={['Saturday', 'Sunday']} least={.2}
    rows={rows.map(r => { const name = teamDisplayName(r.team, year)
      return { key: r.key, team: r.team, name, small: pair ? undefined : r.detail, tip: !!pair && !!r.detail && { who: name, text: `The middle of ${r.detail}.` },
        value: r.shift, label: said(r.shift, unit), figures: [said(r.quali, unit), said(r.race, unit)] } })}/>
}

/** Saturday vs Sunday: each car's qualifying pace against its race pace, for one race and for the season so far. */
export function SaturdaySunday({ year, round }: { year: number; round?: number }) {
  const asOf = round ? eventKey(year, round) : undefined
  const [unit, setUnit] = useState<Unit>('Percent')
  const state = useApi(signal => api.saturdaySunday(year, asOf, signal), [year, asOf])
  if (state.status === 'loading') return <Frames of="saturday-sunday" year={year}/>
  if (state.status === 'error') return <Card className="champ-full" eyebrow="Saturday vs Sunday" title="Qualifying pace against race pace">
    <Empty>{year < 2018 ? 'Race pace is measured from 2018, when full lap data starts, so there is no Sunday to compare with.'
      : state.error.status === 404 ? 'No race of this season has both a dry qualifying and a measured race yet.' : 'Could not be loaded.'}</Empty></Card>
  const d = state.data
  const race = round ? d.races.find(r => r.round === round) : undefined
  const units = <Segments label="Unit" options={UNITS} value={unit} change={setUnit}/>
  const teams = on(d.teams, unit, d.lap_s), here = race && on(race.teams, unit, race.lap_s)
  const season = <Card className={round ? undefined : 'champ-full'} eyebrow="Saturday vs Sunday" title={round ? 'The season to this race' : `${year}: qualifying pace against race pace`} table={shiftTable(teams, year, signOf(unit))} actions={round ? undefined : units}>
    <Shifts year={year} unit={unit} pair={!!round} rows={teams.map(t => ({ key: t.team.id, team: t.team.name, quali: t.quali_pct, race: t.race_pct, shift: t.shift_pct,
      detail: count(t.races, 'race') }))}/>
    <Method m={satSunSeason} lead={unit === 'Seconds' ? `Seconds on the average lap of these races, ${lapSaid(d.lap_s)}.` : undefined}/>
  </Card>
  if (!round) return season
  return <div className="pace-pair mt-(--section-gap)">
    <Card eyebrow="Saturday vs Sunday" title="This race" table={here && shiftTable(here, year, signOf(unit))} actions={units}>
      {here ? <Shifts year={year} unit={unit} pair rows={here.map(t => ({ key: t.team.id, team: t.team.name, quali: t.quali_pct, race: t.race_pct, shift: t.shift_pct }))}/>
        : <Empty>Not compared here: this race needs a dry qualifying and a measured race.</Empty>}
      <Method m={satSunRace} lead={unit === 'Seconds' && race ? `Seconds on this race's lap, ${lapSaid(race.lap_s)}, on both days.` : undefined}/>
    </Card>
    {season}
  </div>
}
