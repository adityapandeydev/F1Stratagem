import { useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { getJson } from '../api/client'
import { useApi } from '../api/useApi'
import type { RatingsSeason as RatingsSeasonResponse } from '../api/types/ratings-season'
import type { RatingsRace as RatingsRaceResponse } from '../api/types/ratings-race'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { Empty, ErrorState, Loading } from '../ui/States'
import { ChampionshipPicker } from '../championship/ChampionshipPicker'
import { Segments } from '../championship/Segments'
import { Anatomy, CardKey, CATS, DriverCard, FieldTable, median, place, scoresOf, SeasonChart, two, type CardStats, type Drive, type FieldRow, type Scores } from './RatingsViews'
import { HeadToHead, RaceHeadToHead, type Side } from './HeadToHead'
import './ratings.css'

const rtPodium = 'mt-1.5 gap-4.5 grid grid-cols-3 items-end [&&]:upto-1000:grid-cols-[1fr]'

const SEASON = 2026
/** Driver ratings of 2026: the season (mean of the rated Grands Prix) or one Grand Prix. */
export function RatingsPage() {
  const { round } = useParams()
  const navigate = useNavigate()
  const r = round ? Number(round) : null
  const season = useApi(signal => getJson<RatingsSeasonResponse>(`/api/v1/ratings/${SEASON}`, signal), [])
  const races = season.status === 'ok' ? season.data.races : []
  const options = [{ id: 'season', label: `Season ${SEASON}` }, ...[...races].reverse().map(x => ({ id: String(x.round), label: x.name, short: `R${x.round}` }))]
  const shown = r ? races.find(x => x.round === r) : null
  return <main className="championship ratings [--chip:#6f78ff] [--weak:#ff9f0a] light:[--chip:#4f58e6] light:[--weak:#d97706]" aria-labelledby="ratings-title">
    <header className="champ-heading">
      <div><p className="eyebrow">{SEASON} · {shown ? `round ${shown.round} · ${shown.name}` : `${races.length} Grands Prix rated${races.length ? ' · after the ' + races[races.length - 1].name : ''}`}</p>
        <h1 id="ratings-title">Ratings</h1>
        <p className="mt-2 max-w-[640px] text-muted text-[15px] leading-[1.5]">What each driver did with the car he had: seven categories out of 100, an overall out of 10. 100 is the most the car allowed.</p></div>
      <div className="champ-actions analysis-pickers gap-2 flex items-center justify-end relative z-3 [&&]:upto-1080:justify-start">
        <ChampionshipPicker docked={false} label="Grand Prix" caption={shown ? shown.name : `Season ${SEASON}`} value={r ? String(r) : 'season'}
          options={options} onChange={k => navigate(k === 'season' ? '/ratings' : `/ratings/${k}`)}/>
      </div>
    </header>
    {season.status === 'loading' ? <Loading/>
      : season.status === 'error' ? <ErrorState message="The ratings could not be loaded." retry={() => location.reload()}/>
      : r ? <RaceRatings round={r} season={season.data}/> : <SeasonRatings data={season.data}/>}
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

const mean = (xs: number[]) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null
const mediansOf = (rows: Scores[]): Scores => Object.fromEntries(CATS.map(([k]) => [k, median(rows.map(r => r[k]).filter((v): v is number => v != null))]))
const SORTS = ['Overall', ...CATS.map(c => c[1])] as const

/** The season: the top three as cards, every driver in one table with the form round by round, then one driver's season and one drive. */
function SeasonRatings({ data }: { data: RatingsSeasonResponse }) {
  const [min, setMin] = useState(true)
  const [sort, setSort] = useState<string>('Overall')
  const [picked, setPicked] = useState<{ id: string; round: number | null } | null>(null)
  const detail = useApi(signal => Promise.all(data.races.map(x => getJson<RatingsRaceResponse>(`/api/v1/ratings/${data.season}/${x.round}`, signal))), [data.season, data.races.length])
  const most = Math.max(0, ...data.drivers.map(d => d.races))
  const shown = data.drivers.filter(d => !min || d.races >= Math.ceil(most / 2))
  if (!shown.length) return <Card eyebrow={`Season ${data.season}`} title="Season ratings"><Empty>No driver rated yet.</Empty></Card>
  const byRound = new Map(detail.status === 'ok' ? detail.data.map(x => [x.race.round, x]) : [])
  const driveOf = (id: string, round: number) => byRound.get(round)?.drivers.find(x => x.driver.id === id)
  const drives = (id: string): Drive[] => data.races.map(x => ({ round: x.round, name: x.name, d: driveOf(id, x.round),
    field: (byRound.get(x.round)?.drivers ?? []).map(y => y.overall).filter((v): v is number => v != null) }))
  const medians = mediansOf(shown.map(d => d.scores))
  const stats = (id: string, races: number): CardStats => {
    const rated = drives(id).filter(x => x.d?.overall != null)
    const best = rated.reduce<Drive | null>((a, b) => !a || b.d!.overall! > a.d!.overall! ? b : a, null)
    const last5 = mean(rated.slice(-5).map(x => x.d!.overall!))
    return [{ value: String(races), label: 'GPs rated' }, { value: best ? two(best.d!.overall!) : '–', label: best ? `best · ${place(best.name)}` : 'best' },
      { value: last5 == null ? '–' : two(last5), label: `last ${Math.min(5, rated.length)} GPs` }]
  }
  const top = shown.slice(0, 3)
  const rows: FieldRow[] = shown.map(d => ({ id: d.driver.id, name: d.driver.name, team: d.team.name, overall: d.scores.overall, races: d.races, scores: d.scores,
    form: detail.status === 'ok' ? data.races.map(x => { const v = driveOf(d.driver.id, x.round)
      return { round: x.round, name: x.name, v: v?.overall ?? null, why: v ? (v.status ? `did not finish (${v.status.toLowerCase()})` : v.rated ? '' : 'not rated') : '' } }) : undefined }))
  const sel = shown.find(d => d.driver.id === picked?.id) ?? shown[0]
  const mine = drives(sel.driver.id)
  const bestRound = mine.filter(x => x.d?.overall != null).reduce<Drive | null>((a, b) => !a || b.d!.overall! > a.d!.overall! ? b : a, null)?.round ?? null
  const round = picked?.id === sel.driver.id && picked.round != null ? picked.round : bestRound
  const ranks = CATS.map(([k, label]) => { const v = sel.scores[k]
    return { label, rank: v == null ? null : 1 + shown.filter(d => (d.scores[k] ?? -1) > v).length, diff: v == null || medians[k] == null ? null : v - medians[k]! } })
  const anat = round != null ? driveOf(sel.driver.id, round) : undefined
  // the head to head offers every rated driver; only those with half the races have a place
  const regular = data.drivers.filter(d => d.races >= Math.ceil(most / 2))
  const sides: Side[] = data.drivers.filter(d => d.races > 0).map(d => ({ id: d.driver.id, name: d.driver.name, team: d.team.name, races: d.races, scores: d.scores,
    rank: regular.indexOf(d) + 1 || null, drives: new Map(data.races.flatMap(x => { const v = driveOf(d.driver.id, x.round); return v ? [[x.round, v] as const] : [] })) }))
  return <>
    <div className={rtPodium}>{[top[1], top[0], top[2]].filter(Boolean).map(d => <DriverCard key={d.driver.id} name={d.driver.name} team={d.team.name} year={data.season}
      overall={d.scores.overall} rank={shown.indexOf(d) + 1} of={shown.length} stats={stats(d.driver.id, d.races)} scores={d.scores} medians={medians}
      featured={d === top[0]} eyebrow={`Driver card · ${data.season}`}/>)}</div>
    <CardKey/>
    <Card eyebrow="The whole field" title={`Seven categories, ${data.races.length} Grands Prix`}
      actions={<div className="gap-x-4 gap-y-2.5 flex flex-wrap items-center justify-end"><Segments label="Sort by" options={SORTS} value={sort} change={setSort}/>
        <label className="gap-2 inline-flex items-center text-muted text-[13px] whitespace-nowrap"><input type="checkbox" checked={min} onChange={e => setMin(e.target.checked)}/> Half the races or more</label></div>}>
      <FieldTable rows={rows} year={data.season} sort={sort} selected={sel.driver.id} select={id => setPicked({ id, round: null })}
        rounds={detail.status === 'ok' ? data.races.length : undefined}
        note={<>Showing {shown.length} of {data.drivers.length}. The season is the mean of the Grands Prix he finished. Form: each Grand Prix's overall, shaded
          from the lowest to the highest; dashed: not rated that weekend (did not finish), empty: not entered.
          {detail.status === 'loading' && ' Loading the form round by round…'}{detail.status === 'error' && ' The form round by round could not be loaded.'}</>}/>
    </Card>
    {detail.status === 'ok' && <HeadToHead sides={sides} races={data.races} year={data.season}/>}
    {detail.status === 'ok' ? <div className="gap-4.5 grid grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] items-start [&&]:upto-1200:grid-cols-[1fr]">
      <SeasonChart name={sel.driver.name} drives={mine} round={round} pick={r => setPicked({ id: sel.driver.id, round: r })} ranks={ranks}/>
      {anat && round != null ? <Anatomy d={anat} race={data.races.find(x => x.round === round)!} eyebrow={`Anatomy of a drive · round ${round}`}/>
        : <Card eyebrow="Anatomy of a drive" title={sel.driver.name}><Empty>No rated drive yet.</Empty></Card>}
    </div> : detail.status === 'loading' ? <Loading/> : null}
  </>
}

/** One Grand Prix: the top three of the weekend as cards, every driver in one table, the picked drive taken apart. */
function RaceRatings({ round, season }: { round: number; season: RatingsSeasonResponse }) {
  const state = useApi(signal => getJson<RatingsRaceResponse>(`/api/v1/ratings/${SEASON}/${round}`, signal), [round])
  const [sort, setSort] = useState<string>('Overall')
  const [open, setOpen] = useState<string | null>(null)
  if (state.status === 'loading') return <Loading/>
  if (state.status === 'error') return state.error.status === 404 ? <Empty>{state.error.message}</Empty> : <ErrorState message="This Grand Prix's ratings could not be loaded." retry={() => location.reload()}/>
  const d = state.data
  const rated = d.drivers.filter(x => x.rated && x.overall != null)
  const medians = mediansOf(rated.map(x => scoresOf(x.categories)))
  const seasonOf = (id: string) => season.drivers.find(x => x.driver.id === id)?.scores.overall
  const rows: FieldRow[] = d.drivers.map(x => ({ id: x.driver.id, name: x.driver.name, team: x.team.name, overall: x.overall, status: x.status,
    scores: scoresOf(x.categories), carried: new Set(x.categories.filter(c => c.basis === 'carried').map(c => c.key)),
    tips: Object.fromEntries(x.categories.map(c => [c.key, c.basis === 'carried' ? 'No evidence this race: carried from his earlier races this season' : c.basis === 'none' ? `Not rated: ${c.detail}` : c.detail])) }))
  const sel = d.drivers.find(x => x.driver.id === open) ?? rated[0] ?? d.drivers[0]
  const top = rated.slice(0, 3)
  const date = new Date(d.race.date + 'T12:00:00Z').toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })
  return <>
    {top.length > 0 && <><div className={rtPodium}>{[top[1], top[0], top[2]].filter(Boolean).map(x => { const s = seasonOf(x.driver.id), measured = x.categories.filter(c => c.basis === 'measured').length
      return <DriverCard key={x.driver.id} name={x.driver.name} team={x.team.name} year={d.season} overall={x.overall} rank={rated.indexOf(x) + 1} of={rated.length}
        scores={scoresOf(x.categories)} medians={medians} featured={x === top[0]} eyebrow={`Round ${d.race.round} · ${place(d.race.name)}`}
        stats={[{ value: `${measured}/7`, label: 'measured' }, { value: s == null ? '–' : two(s), label: 'season' },
          { value: s == null || x.overall == null ? '–' : `${x.overall >= s ? '+' : '−'}${Math.abs(x.overall - s).toFixed(2)}`, label: 'on his season' }]}/> })}</div>
      <CardKey/></>}
    <Card eyebrow={`Round ${d.race.round} · ${date}`} title={d.race.name}
      actions={<Segments label="Sort by" options={SORTS} value={sort} change={setSort}/>}>
      <FieldTable rows={rows} year={d.season} sort={sort} selected={sel.driver.id} select={setOpen}
        note="Click a driver for what each score rests on. A dash: nothing to measure, its weight shared by the other categories; faded: no evidence this race, carried from his earlier races. A driver who did not finish is not rated."/>
    </Card>
    <Anatomy d={sel} race={d.race} eyebrow={`Anatomy of a drive · ${sel.driver.name}`}/>
    <RaceHeadToHead key={round} drivers={rated} race={d.race} year={d.season}/>
  </>
}
