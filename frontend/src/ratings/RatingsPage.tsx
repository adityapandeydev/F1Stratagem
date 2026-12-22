import { median } from '../analysis/picked'
import { useTitle } from '../ui/title'
import { Hold } from '../motion/Hold'
import { Frames } from '../ui/Frames'
import { useRef, useState } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router'
import { getJson } from '../api/client'
import { useApi } from '../api/useApi'
import type { RatingsSeason as RatingsSeasonResponse } from '../api/types/ratings-season'
import type { RatingsRace as RatingsRaceResponse } from '../api/types/ratings-race'
import { Card } from '../ui/Card'
import { Method, type Note } from '../ui/Method'
import { ratingsDrive } from '../methods/ratings'
import { seasonsList, shortName } from '../seasons/shared'
import { Empty, ErrorState } from '../ui/States'
import { ChampionshipPicker } from '../championship/ChampionshipPicker'
import { Segments } from '../championship/Segments'
import { Anatomy, CardKey, catName, CATS, DriverCard, FieldTable, place, said, scoresOf, shades, SeasonChart, two, whole, type CardStats, type Drive, type FieldRow, type Scores } from './RatingsViews'
import { HeadToHead, RaceHeadToHead, type Side } from './HeadToHead'
import { AllTime, useAllTime } from './AllTime'
import { fieldPicture } from './pictures'

const rtPodium = 'mt-1.5 gap-4.5 grid grid-cols-3 items-end [&&]:upto-1000:grid-cols-[1fr]'

/** The first season with lap data, so with ratings. */
const FIRST = 2018
/** Driver ratings of a season: the season itself or one Grand Prix. /ratings is the newest season, /ratings/all-time the rating of
 *  whole careers. */
export function RatingsPage() {
  const { season: asked, round } = useParams()
  const seasons = useApi(seasonsList, []), career = asked === 'all-time', last = useRef<number | null>(null)
  if (seasons.status === 'loading') return <main className="championship ratings"><Frames of="ratings"/></main>
  const latest = seasons.status === 'ok' ? Math.max(...seasons.data.seasons.map(s => s.season)) : new Date().getFullYear()
  const n = Number(asked)
  // an address from before the seasons: /ratings/7 was round 7 of 2026
  if (asked && n > 0 && n < 100) return <Navigate replace to={`/ratings/2026/${n}`}/>
  // all time keeps the season the reader came from in the pickers
  const year = career ? last.current ?? latest : asked ? n : latest
  if (!career) last.current = year
  return <SeasonPage year={year} career={career} round={!career && round ? Number(round) : null} years={Array.from({ length: latest - FIRST + 1 }, (_, i) => latest - i)}/>
}

function SeasonPage({ year, career, round: r, years }: { year: number; career: boolean; round: number | null; years: number[] }) {
  const navigate = useNavigate(), all = useAllTime(career)
  const season = useApi(signal => getJson<RatingsSeasonResponse>(`/api/v1/ratings/${year}`, signal), [year])
  const here = season.status === 'ok' && season.data.season === year
  const races = here ? season.data.races : []
  // what is on the page stays until the season asked for has arrived
  const view = useRef<'all-time' | { data: RatingsSeasonResponse; round: number | null } | null>(null)
  if (career) view.current = 'all-time'
  else if (here) view.current = { data: season.data, round: r }
  const on = view.current
  const options = [{ id: 'season', label: `Season ${year}` }, ...[...races].reverse().map(x => ({ id: String(x.round), label: x.name, short: `R${x.round}` }))]
  const shown = r ? races.find(x => x.round === r) : null
  useTitle(career ? 'All time' : shown ? `${shortName(shown.name)} ${year}` : String(year), 'Ratings')
  return <main className="championship ratings [--chip:#6f78ff] [--weak:#ff9f0a] light:[--chip:#4f58e6] light:[--weak:#d97706]" aria-labelledby="ratings-title">
    <header className="champ-heading">
      <div><p className="eyebrow">{career ? `All time · 1950 to ${all.status === 'ok' && all.data ? `the ${all.data.race} ${all.data.season}` : 'today'}` : <>{year} · {shown ? `round ${shown.round} · ${shown.name}` : !here && season.status !== 'error' ? 'season' : `${races.length} Grands Prix rated${races.length ? ' · after the ' + races[races.length - 1].name : ''}`}</>}</p>
        <h1 id="ratings-title">Ratings</h1>
        <p className="mt-2 max-w-[640px] text-muted text-[15px] leading-[1.5]">{career ? 'One rating for a whole career, from every race since 1950. 1500 is the average driver on the grid.'
          : 'What each driver did with the car he had, in seven categories and a rating out of 10. 90 is what that car was good for; more is beyond it.'}</p></div>
      <div className="champ-actions analysis-pickers gap-2 flex items-center justify-end relative z-3 [&&]:upto-1080:justify-start">
        <Link to="/ratings/all-time" aria-current={career ? 'page' : undefined} className={`px-3.5 py-2 min-h-10 rounded-[13px] border flex items-center text-[13px] font-semibold whitespace-nowrap transition-colors duration-150 ${career ? 'bg-ink text-canvas border-transparent' : 'bg-surface text-ink border-line hover:bg-surface-hover'}`}>All time</Link>
        <ChampionshipPicker docked={false} label="Season" caption={String(year)} value={career ? undefined : String(year)}
          options={years.map(y => ({ id: String(y), label: String(y) }))} onChange={y => navigate(`/ratings/${y}`)}/>
        <ChampionshipPicker docked={false} label="Grand Prix" caption={shown ? shown.name : 'Whole season'} value={career ? undefined : r ? String(r) : 'season'}
          options={options} onChange={k => navigate(k === 'season' ? `/ratings/${year}` : `/ratings/${year}/${k}`)}/>
      </div>
    </header>
    {!on && season.status === 'loading' ? <Frames of="ratings"/>
      : !career && season.status === 'error' ? season.error.status === 404 ? <Card><Empty>{season.error.message}</Empty></Card> : <ErrorState message="The ratings could not be loaded." retry={() => location.reload()}/>
      : on && <Hold id={on === 'all-time' ? on : `${on.data.season}/${on.round ?? 'season'}`}>
        {on === 'all-time' ? <AllTime state={all}/> : on.round ? <RaceRatings round={on.round} season={on.data}/> : <SeasonRatings data={on.data}/>}</Hold>}
  </main>
}

const mean = (xs: number[]) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null
const mediansOf = (rows: Scores[]): Scores => Object.fromEntries(CATS.map(([k]) => [k, median(rows.map(r => r[k]).filter((v): v is number => v != null))]))
/** Why a score does not come from the drive itself: the reason in words. */
const REASON: Record<string, string> = { car_failure: 'The car failed', stopped_by_others: 'Stopped by someone else', nothing_to_gain: 'Nothing to gain', own_mistake: "The driver's own mistake" }
/** What was reviewed in this race, for the ! of its card: a custom score first and marked, then the reasons, then what the rules made neutral. */
function reviewNotes(d: RatingsRaceResponse): Note[] {
  const all = d.drivers.flatMap(x => x.categories.map(c => ({ x, c })))
  const custom = all.filter(({ c }) => c.review?.reason === 'custom'), seen = new Set<string>()
  return [
    ...custom.filter(({ x, c }) => { const k = x.driver.id + c.review!.note; return !seen.has(k) && !!seen.add(k) }).map(({ x, c }): Note => [`${x.driver.name}: set by hand`,
      <span className="block mt-1 px-3 py-2 rounded-[10px] border border-[rgb(242_169_0/55%)] bg-[rgb(242_169_0/12%)] text-ink">{c.detail ? `${catName(c.key)} ${whole(c.score)}. ` : 'The race rating. '}{c.review!.note}</span>]),
    ...all.filter(({ c }) => c.review && c.review.reason !== 'custom').map(({ x, c }): Note => [`${x.driver.name}: ${catName(c.key).toLowerCase()} ${whole(c.score)}`,
      <>{c.review!.note || REASON[c.review!.reason]} {c.review!.reason === 'own_mistake' ? 'It counts as last place.' : 'It counts as the average drive, neither for nor against.'}</>]),
    ...all.filter(({ c }) => c.basis === 'neutral').map(({ x, c }): Note => [`${x.driver.name}: ${catName(c.key).toLowerCase()} ${whole(c.score)}`,
      <>{c.detail.slice(0, 1).toUpperCase() + c.detail.slice(1)}. It counts as the average drive, neither for nor against.</>]),
  ]
}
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
      featured={d === top[0]} eyebrow={`Driver card · ${data.season}`} when={[`${data.season} season`, 'Driver ratings']}/>)}</div>
    <CardKey/>
    <Card eyebrow="The whole field" title={`Seven categories, ${data.races.length} Grands Prix`}
      share={fieldPicture({ rows, year: data.season, when: [`${data.season} season`, `After ${data.races.length} Grands Prix`], range: shades(rows) })}
      actions={<div className="gap-x-4 gap-y-2.5 flex flex-wrap items-center justify-end"><Segments label="Sort by" options={SORTS} value={sort} change={setSort}/>
        <label className="gap-2 inline-flex items-center text-muted text-[13px] whitespace-nowrap"><input type="checkbox" checked={min} onChange={e => setMin(e.target.checked)}/> Half the races or more</label></div>}>
      <FieldTable rows={rows} year={data.season} sort={sort} selected={sel.driver.id} select={id => setPicked({ id, round: null })}
        rounds={detail.status === 'ok' ? data.races.length : undefined}
        note={<>Showing {shown.length} of {data.drivers.length}. Form: each Grand Prix's rating, shaded
          from the lowest to the highest; dashed: not rated that weekend (did not finish), empty: not entered.
          {detail.status === 'loading' && ' Loading the form round by round…'}{detail.status === 'error' && ' The form round by round could not be loaded.'}</>}/>
      <Method m={ratingsDrive} c={{ rules: data.rules, season: true, best: sel, year: data.season }} lead="Every race counts in full, also what is beyond 100; the season is worked out again after each race."/>
    </Card>
    {detail.status === 'ok' && <HeadToHead sides={sides} races={data.races} year={data.season}/>}
    {detail.status === 'ok' ? <div className="gap-4.5 grid grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] items-start [&&]:upto-1200:grid-cols-[1fr]">
      <SeasonChart name={sel.driver.name} drives={mine} round={round} pick={r => setPicked({ id: sel.driver.id, round: r })} ranks={ranks}/>
      {anat && round != null ? <Anatomy d={anat} race={data.races.find(x => x.round === round)!} eyebrow={`Anatomy of a drive · round ${round}`}/>
        : <Card eyebrow="Anatomy of a drive" title={sel.driver.name}><Empty>No rated drive yet.</Empty></Card>}
    </div> : detail.status === 'loading' ? <Frames of="drive"/> : null}
  </>
}

/** One Grand Prix: the top three of the weekend as cards, every driver in one table, the picked drive taken apart. */
function RaceRatings({ round, season }: { round: number; season: RatingsSeasonResponse }) {
  const state = useApi(signal => getJson<RatingsRaceResponse>(`/api/v1/ratings/${season.season}/${round}`, signal), [season.season, round])
  const [sort, setSort] = useState<string>('Overall')
  const [open, setOpen] = useState<string | null>(null)
  if (state.status === 'loading') return <Frames of="ratings-race"/>
  if (state.status === 'error') return state.error.status === 404 ? <Empty>{state.error.message}</Empty> : <ErrorState message="This Grand Prix's ratings could not be loaded." retry={() => location.reload()}/>
  const d = state.data
  const rated = d.drivers.filter(x => x.rated && x.overall != null)
  const medians = mediansOf(rated.map(x => scoresOf(x.categories)))
  const seasonOf = (id: string) => season.drivers.find(x => x.driver.id === id)?.scores.overall
  const rows: FieldRow[] = d.drivers.map(x => ({ id: x.driver.id, name: x.driver.name, team: x.team.name, overall: x.overall, status: x.status,
    scores: scoresOf(x.categories), soft: new Set(x.categories.filter(c => c.basis === 'neutral' || c.basis === 'reviewed').map(c => c.key)),
    tips: Object.fromEntries(x.categories.map(c => [c.key, said(c)])) }))
  const sel = d.drivers.find(x => x.driver.id === open) ?? rated[0] ?? d.drivers[0]
  const top = rated.slice(0, 3), when = [`${d.season} · Round ${d.race.round}`, d.race.name]
  const date = new Date(d.race.date + 'T12:00:00Z').toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })
  return <>
    {top.length > 0 && <><div className={rtPodium}>{[top[1], top[0], top[2]].filter(Boolean).map(x => { const s = seasonOf(x.driver.id), measured = x.categories.filter(c => c.basis === 'measured').length
      return <DriverCard key={x.driver.id} name={x.driver.name} team={x.team.name} year={d.season} overall={x.overall} rank={rated.indexOf(x) + 1} of={rated.length}
        scores={scoresOf(x.categories)} medians={medians} featured={x === top[0]} when={when} eyebrow={`Round ${d.race.round} · ${place(d.race.name)}`}
        stats={[{ value: `${measured}/7`, label: 'measured' }, { value: s == null ? '–' : two(s), label: 'season' },
          { value: s == null || x.overall == null ? '–' : `${x.overall >= s ? '+' : '−'}${Math.abs(x.overall - s).toFixed(2)}`, label: 'on the season' }]}/> })}</div>
      <CardKey/></>}
    <Card eyebrow={`Round ${d.race.round} · ${date}`} title={d.race.name} share={fieldPicture({ rows, year: d.season, when, range: shades(rows) })}
      actions={<Segments label="Sort by" options={SORTS} value={sort} change={setSort}/>}>
      <FieldTable rows={rows} year={d.season} sort={sort} selected={sel.driver.id} select={setOpen}
        note="Click a driver for what each score rests on. A dash: nothing to measure, its weight shared by the other categories; dashed edge: not from the drive itself, the reason is under the !. A driver who did not finish is not rated."/>
      <Method m={ratingsDrive} c={{ rules: d.rules, race: rated[0], year: d.season }} notes={reviewNotes(d)} lead="90 is what this car was good for from that place; more is beyond it and counts in full."/>
    </Card>
    <Anatomy d={sel} race={d.race} eyebrow={`Anatomy of a drive · ${sel.driver.name}`}/>
    <RaceHeadToHead key={round} drivers={rated} race={d.race} year={d.season}/>
  </>
}
