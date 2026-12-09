import { Fragment, useState, type KeyboardEvent } from 'react'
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
const two = (x: number) => x.toFixed(2)
const whole = (x: number | null | undefined) => x == null ? '–' : Math.round(x).toString()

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
      <Method lead="Every Grand Prix rates what each driver did with that car that weekend: seven categories out of 100, where 100 is the most the car allowed, and an overall out of 10. The season is the mean of the Grands Prix he finished.">
        <p>Every Grand Prix is rated on its own, from that weekend alone, against what the car allowed. The car's potential place
          is one plus the drivers in quicker cars, from the car's pace that weekend with its drivers taken out. <b>A win scores 100,
          finishing at the car's potential 90</b>, in between in proportion; below the potential down to 30 for last place.</p>
        <p><b>Qualifying</b> (14 %): his place by the time he set (never the grid) against the car's potential; from the sixth race
          the car's pace is half this weekend and half its last five races, so two drivers both going out early still count against
          them. <b>Result</b> (14 %): his finish among the classified against the potential halfway between his starting grid and the
          car's place, so a recovery from a grid penalty earns credit and a faster car's retirement does not. <b>Race pace</b> (14 %):
          his rank on clean laps against the car's; a leader of at least half the race scores at least 90, a winner up to 100 for his
          margin. <b>Racecraft</b> (15 %): the start and every restart scored the same way from where he began them, less 10 for each
          penalty that was his doing. <b>Consistency</b> (15 %): the scatter of his laps at racing speed (not the start, in- and out-laps or laps under the safety car), with each run's drift from fuel and tyres taken out, against the field's. <b>Overtaking</b> (14 %): 75 and 6
          for each pass on track (more for a quicker car, less for a slower one), less for battles without a pass. <b>Defending</b>
          (14 %): 75 and more for every lap with a car within a second behind, a close finish held, less 8 for each pass lost.</p>
        <p>A category with nothing to measure (no qualifying time, a wet race, never in a battle) shows a dash and its weight is
          shared by the others. A driver who did not finish is not rated and the race does not count in his season. The season is
          the plain mean of his rated races. Fixed arithmetic: the same data always give the same score. It assumes a driver's skill
          carries over between cars.</p>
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
        <td className="num rt-overall"><b>{two(d.scores.overall)}</b><Bar value={d.scores.overall}/></td>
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
        {/* a driver who did not finish has nothing to open: the row says DNF and why */}
        <tr {...(x.rated ? { className: 'rt-row' + (open === x.driver.id ? ' open' : ''), onClick: () => setOpen(open === x.driver.id ? null : x.driver.id),
          'aria-expanded': open === x.driver.id, tabIndex: 0,
          onKeyDown: (e: KeyboardEvent<HTMLTableRowElement>) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen(open === x.driver.id ? null : x.driver.id) } } } : {})}>
          <td className="num">{i + 1}</td><td><b>{x.driver.name}</b></td><td><TeamCell name={x.team.name} season={d.season}/></td>
          <td className="num rt-overall">{x.overall == null ? <span className="rt-dnf">{x.status ? `DNF · ${x.status.toLowerCase()}` : 'not rated'}</span>
            : <><b>{one(x.overall)}</b><Bar value={x.overall}/></>}</td>
          {cats.map(([k]) => { const c = x.categories.find(c => c.key === k)
            const tip = !c ? 'Not rated' : c.basis === 'carried' ? 'No evidence this race: carried from his earlier races this season' : c.basis === 'none' ? `Not rated: ${c.detail}` : c.detail
            return <td key={k} className={'num cat' + (c?.basis === 'carried' ? ' carried' : '')} title={tip}>
              {whole(c?.score)}{c?.basis === 'carried' && <i className="rt-dot" aria-label="carried forward"/>}</td> })}
        </tr>
        {open === x.driver.id && x.rated && <tr className="rt-detail"><td/><td colSpan={3 + cats.length}>
          {<ul>{x.categories.map(c => <li key={c.key}><b>{cats.find(k => k[0] === c.key)?.[1]}</b> {whole(c.score)}
            <span>{c.basis === 'measured' ? c.detail : c.basis === 'carried' ? `no evidence this race (${c.detail}): carried from his earlier races this season`
              : `not rated (${c.detail}): its weight went to the other categories`}</span></li>)}</ul>}
        </td></tr>}
      </Fragment>)}</tbody>
    </table></div>
    <p className="rt-note">Click a driver for what each score rests on. A dash: nothing to measure, its weight shared by the other categories. A driver who did not finish is not rated.</p>
  </Card>
}
