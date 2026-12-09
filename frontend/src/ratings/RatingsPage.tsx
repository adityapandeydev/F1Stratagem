import { Fragment, useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { getJson } from '../api/client'
import { useApi } from '../api/useApi'
import type { RatingsSeason as RatingsSeasonResponse } from '../api/types/ratings-season'
import type { RatingsRace as RatingsRaceResponse } from '../api/types/ratings-race'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { Empty, ErrorState, Loading } from '../ui/States'
import { ChampionshipPicker } from '../championship/ChampionshipPicker'
import { teamColourByName, teamDisplayName } from '../theme/teamColours'
import './ratings.css'

const SEASON = 2026
const cats = [
  ['qualifying', 'Qualifying'], ['race_pace', 'Race pace'], ['racecraft', 'Racecraft'], ['consistency', 'Consistency'],
  ['result', 'Result'], ['overtaking', 'Overtaking'], ['defending', 'Defending'],
] as const
type Cat = typeof cats[number][0]
const one = (x: number) => x.toFixed(1)
const whole = (x: number) => Math.round(x).toString()

/** Driver ratings of 2026: the season (mean of the rated Grands Prix) or one Grand Prix. */
export function RatingsPage() {
  const { round } = useParams()
  const navigate = useNavigate()
  const r = round ? Number(round) : null
  const season = useApi(signal => getJson<RatingsSeasonResponse>(`/api/v1/ratings/${SEASON}`, signal), [])
  const races = season.status === 'ok' ? season.data.races : []
  const options = [{ id: 'season', label: `Season ${SEASON}` }, ...[...races].reverse().map(x => ({ id: String(x.round), label: x.name, short: `R${x.round}` }))]
  const shown = r ? races.find(x => x.round === r) : null
  return <main className="championship ratings" aria-labelledby="ratings-title">
    <header className="champ-heading">
      <div><p className="eyebrow">{SEASON} · {shown ? `round ${shown.round}` : `${races.length} Grands Prix rated`}</p><h1 id="ratings-title">Ratings</h1></div>
      <div className="champ-actions analysis-pickers">
        <ChampionshipPicker docked={false} label="Grand Prix" caption={shown ? shown.name : `Season ${SEASON}`} value={r ? String(r) : 'season'}
          options={options} onChange={k => navigate(k === 'season' ? '/ratings' : `/ratings/${k}`)}/>
      </div>
    </header>
    {season.status === 'loading' ? <Loading/>
      : season.status === 'error' ? <ErrorState message="The ratings could not be loaded." retry={() => location.reload()}/>
      : r ? <RaceRatings round={r}/> : <SeasonRatings data={season.data}/>}
    <Card eyebrow="Method" title="How a drive is rated">
      <Method lead="Every Grand Prix rates what each driver did with the chances he had: seven categories out of 100, where 75 is what a typical Formula One driver would have done in that car, and an overall out of 10. The season is the mean of his rated Grands Prix.">
        <p><b>Qualifying</b> (14 %) and <b>race pace</b> (14 %): his lap against the car's pace, the car measured from his teammate
          that weekend with the teammate's own level taken out. <b>Racecraft</b> (18 %): the start and restarts against what his grid
          slot and car usually gain, and penalties that were his doing. <b>Consistency</b> (18 %): how little his laps scattered around
          their expected time, against the field that race. <b>Result</b> (14 %): the finish against the place his grid slot and car
          made likely among the cars that finished; a team's slow stop moves the expectation, a mechanical retirement is no evidence.
          <b> Overtaking</b> and <b>defending</b> (11 % each): every battle within a second of the car ahead, each with its chance
          of a pass from the pace and tyre gap, so a hard pass or a hold against a quicker car counts the most.</p>
        <p>A race only moves a category as far as its evidence goes. With no evidence (a leader who never had to pass, a wet race
          with no comparable laps) the category carries his rating from earlier races, marked with a dot. Earlier seasons are used
          only to start each driver's rating; the numbers come from fixed formulas and the same data always give the same score.
          It assumes a driver's skill carries over between cars.</p>
      </Method>
    </Card>
  </main>
}

function TeamCell({ name, season }: { name: string; season: number }) {
  return <span className="rt-team"><i style={{ background: teamColourByName(name, season, 'dark') }}/>{teamDisplayName(name, season)}</span>
}

function Bar({ value }: { value: number }) {
  // the overall on 0-10, the bar from 5 to 10 (where every rating sits)
  return <span className="rt-bar" aria-hidden="true"><i style={{ width: `${Math.max(0, Math.min(1, (value - 5) / 5)) * 100}%` }}/></span>
}

function SeasonRatings({ data }: { data: RatingsSeasonResponse }) {
  const [min, setMin] = useState(true)
  const most = Math.max(...data.drivers.map(d => d.races))
  const shown = data.drivers.filter(d => !min || d.races >= Math.ceil(most / 2))
  return <Card eyebrow={`Season ${data.season} · after round ${data.races.length ? data.races[data.races.length - 1].round : 0}`} title="Season ratings"
    actions={<label className="rt-check"><input type="checkbox" checked={min} onChange={e => setMin(e.target.checked)}/> Half the races or more</label>}>
    {!shown.length ? <Empty>No driver rated yet.</Empty> : <div className="tg-table-wrap"><table className="tg-table rt-table">
      <thead><tr><th>#</th><th>Driver</th><th>Team</th><th className="num">Races</th><th className="num">Rating</th>
        {cats.map(([k, l]) => <th key={k} className="num cat">{l}</th>)}</tr></thead>
      <tbody>{shown.map((d, i) => <tr key={d.driver.id}>
        <td className="num">{i + 1}</td><td><b>{d.driver.name}</b></td><td><TeamCell name={d.team.name} season={data.season}/></td>
        <td className="num">{d.races}</td>
        <td className="num rt-overall"><b>{one(d.scores.overall)}</b><Bar value={d.scores.overall}/></td>
        {cats.map(([k]) => <td key={k} className="num cat">{whole(d.scores[k as Cat])}</td>)}
      </tr>)}</tbody>
    </table></div>}
  </Card>
}

function RaceRatings({ round }: { round: number }) {
  const state = useApi(signal => getJson<RatingsRaceResponse>(`/api/v1/ratings/${SEASON}/${round}`, signal), [round])
  const [open, setOpen] = useState<string | null>(null)
  if (state.status === 'loading') return <Loading/>
  if (state.status === 'error') return state.error.status === 404 ? <Empty>{state.error.message}</Empty> : <ErrorState message="This Grand Prix's ratings could not be loaded." retry={() => location.reload()}/>
  const d = state.data
  return <Card eyebrow={`Round ${d.race.round} · ${new Date(d.race.date + 'T12:00:00Z').toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}`}
    title={d.race.name}>
    <div className="tg-table-wrap"><table className="tg-table rt-table">
      <thead><tr><th>#</th><th>Driver</th><th>Team</th><th className="num">Rating</th>{cats.map(([k, l]) => <th key={k} className="num cat">{l}</th>)}</tr></thead>
      <tbody>{d.drivers.map((x, i) => <Fragment key={x.driver.id}>
        <tr className={'rt-row' + (open === x.driver.id ? ' open' : '')} onClick={() => setOpen(open === x.driver.id ? null : x.driver.id)}
          aria-expanded={open === x.driver.id} tabIndex={0} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen(open === x.driver.id ? null : x.driver.id) } }}>
          <td className="num">{i + 1}</td><td><b>{x.driver.name}</b></td><td><TeamCell name={x.team.name} season={d.season}/></td>
          <td className="num rt-overall"><b>{one(x.overall)}</b><Bar value={x.overall}/></td>
          {cats.map(([k]) => { const c = x.categories.find(c => c.key === k)
            return <td key={k} className={'num cat' + (c && !c.evidence ? ' carried' : '')} title={c?.evidence ? c.detail : 'No evidence this race: carried from his earlier races'}>
              {c ? whole(c.score) : '–'}{c && !c.evidence && <i className="rt-dot" aria-label="carried forward"/>}</td> })}
        </tr>
        {open === x.driver.id && <tr className="rt-detail"><td/><td colSpan={3 + cats.length}>
          <ul>{x.categories.map(c => <li key={c.key}><b>{cats.find(k => k[0] === c.key)?.[1]}</b> {whole(c.score)}
            <span>{c.evidence ? c.detail : `no evidence this race (${c.detail}): carried from his earlier races`}</span></li>)}</ul>
        </td></tr>}
      </Fragment>)}</tbody>
    </table></div>
    <p className="rt-note">Click a driver for what each score rests on. A dot: no evidence in this race, the rating carried from his earlier races.</p>
  </Card>
}
