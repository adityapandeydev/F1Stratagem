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
import { catName, CATS, DriveCard, DriverCard, FieldTable, lineOf, place, reach, said, scoresOf, SeasonDrives, shades, spanOf, two, whole, type Cat, type Drive, type FieldRow, type Form } from './RatingsViews'
import { HeadToHead, RaceHeadToHead, type Side } from './HeadToHead'
import { AllTime, AllTimeSwitches, useAllTime, useCareerList } from './AllTime'
import { fieldPicture } from './pictures'
import { sheet } from '../share/sheet'
import { drawnView, readyView } from '../analysis/views'

const rtPodium = 'mt-2 gap-4 grid grid-cols-[1fr_1.14fr_1fr] items-end [&&]:upto-1000:grid-cols-[1fr]'

/** The first season with lap data, so with ratings. */
const FIRST = 2018
export { readyView }

/** The pages beside the seasons. */
const PAGES = { 'all-time': 'All time', 'best-drives': 'Best drives' } as const
type Beside = keyof typeof PAGES
/** Driver ratings of a season: the season itself or one Grand Prix. /ratings is the newest season, /ratings/latest its latest race,
 *  /ratings/all-time the rating of whole careers, /ratings/best-drives the best races of every season. */
export function RatingsPage() {
  const { season: asked, round } = useParams()
  const seasons = useApi(seasonsList, []), beside = asked && asked in PAGES ? asked as Beside : null, last = useRef<number | null>(null)
  if (seasons.status === 'loading') return <main className="championship ratings"><Frames of="ratings"/></main>
  const latest = seasons.status === 'ok' ? Math.max(...seasons.data.seasons.map(s => s.season)) : new Date().getFullYear()
  const n = Number(asked)
  // an address from before the seasons: /ratings/7 was round 7 of 2026
  if (asked && n > 0 && n < 100) return <Navigate replace to={`/ratings/2026/${n}`}/>
  if (asked === 'latest') return <LatestRace year={latest}/>
  // the pages beside the seasons keep the season the reader came from in the pickers
  const year = beside ? last.current ?? latest : asked ? n : latest
  if (!beside) last.current = year
  return <SeasonPage year={year} beside={beside} round={!beside && round ? Number(round) : null} years={Array.from({ length: latest - FIRST + 1 }, (_, i) => latest - i)}/>
}

/** The latest rated race has its own address. */
function LatestRace({ year }: { year: number }) {
  const season = useApi(signal => getJson<RatingsSeasonResponse>(`/api/v1/ratings/${year}`, signal), [year])
  if (season.status === 'loading') return <main className="championship ratings"><Frames of="ratings"/></main>
  const race = season.status === 'ok' ? season.data.races.at(-1) : undefined
  return <Navigate replace to={race ? `/ratings/${year}/${race.round}` : '/ratings'}/>
}

function SeasonPage({ year, beside, round: r, years }: { year: number; beside: Beside | null; round: number | null; years: number[] }) {
  const career = beside === 'all-time', best = beside === 'best-drives'
  const navigate = useNavigate(), all = useAllTime(career), list = useCareerList()
  const season = useApi(signal => getJson<RatingsSeasonResponse>(`/api/v1/ratings/${year}`, signal), [year])
  const here = season.status === 'ok' && season.data.season === year
  const races = here ? season.data.races : []
  // what is on the page stays until the season asked for has arrived
  const view = useRef<Beside | { data: RatingsSeasonResponse; round: number | null } | null>(null)
  if (beside) view.current = beside
  else if (here) view.current = { data: season.data, round: r }
  const on = view.current
  const options = [{ id: 'season', label: `Season ${year}` }, ...[...races].reverse().map(x => ({ id: String(x.round), label: x.name, short: `R${x.round}` }))]
  const shown = r ? races.find(x => x.round === r) : null
  useTitle(beside ? PAGES[beside] : shown ? `${shortName(shown.name)} ${year}` : String(year), 'Ratings')
  const other = (id: Beside) => <Link to={`/ratings/${id}`} onPointerEnter={id === 'best-drives' ? () => { readyView(id).catch(() => {}) } : undefined} aria-current={beside === id ? 'page' : undefined} className={`px-3 py-2 min-h-10 rounded-xl border flex items-center text-[13px] font-semibold whitespace-nowrap transition-colors duration-150 ${beside === id ? 'bg-ink text-canvas border-transparent' : 'bg-surface text-ink border-line hover:bg-surface-hover'}`}>{PAGES[id]}</Link>
  return <main className="championship ratings" aria-labelledby="ratings-title">
    <header className="champ-heading">
      <div><p className="eyebrow">{best ? `Every season since ${FIRST}` : career ? `All time · 1950 to ${all.status === 'ok' && all.data ? `the ${all.data.race} ${all.data.season}` : 'today'}` : <>{year} · {shown ? `round ${shown.round} · ${shown.name}` : !here && season.status !== 'error' ? 'season' : `${races.length} Grands Prix rated${races.length ? ' · after the ' + races[races.length - 1].name : ''}`}</>}</p>
        <h1 id="ratings-title">{best ? 'Best drives' : 'Ratings'}</h1>
        <p className={`mt-2 ${career ? 'max-w-[500px]' : 'max-w-[640px]'} text-muted text-[15px] leading-[1.5]`}>{best ? 'The best rated race of every season, and what made it one.' : career ? 'One rating for a whole career, from every race since 1950. 1500 is the average driver on the grid, once settled in.'
          : 'What each driver did with the car they had, out of 10. The line is an average drive in that car: blades above it are better, below it worse.'}</p></div>
      <div className={`champ-actions analysis-pickers gap-2 flex flex-wrap items-center justify-end relative z-3 [&&]:upto-1080:justify-start ${career ? '' : 'min-[1081px]:flex-nowrap min-[1081px]:flex-none'}`}>
        {career && all.status === 'ok' && all.data && <AllTimeSwitches data={all.data} list={list}/>}
        {other('all-time')}{other('best-drives')}
        <ChampionshipPicker docked={false} label="Season" caption={String(year)} value={beside ? undefined : String(year)}
          options={years.map(y => ({ id: String(y), label: String(y) }))} onChange={y => navigate(`/ratings/${y}`)}/>
        <ChampionshipPicker docked={false} label="Grand Prix" caption={shown ? shown.name : 'Whole season'} value={beside ? undefined : r ? String(r) : 'season'}
          options={options} onChange={k => navigate(k === 'season' ? `/ratings/${year}` : `/ratings/${year}/${k}`)}/>
      </div>
    </header>
    {!on && season.status === 'loading' ? <Frames of="ratings"/>
      : !beside && season.status === 'error' ? season.error.status === 404 ? <Card><Empty>{season.error.message}</Empty></Card> : <ErrorState message="The ratings could not be loaded." retry={() => location.reload()}/>
      : on && <Hold id={typeof on === 'string' ? on : `${on.data.season}/${on.round ?? 'season'}`}>
        {on === 'all-time' ? <AllTime state={all} list={list}/> : on === 'best-drives' ? drawnView(on)?.({ year, races: [] }) : on.round ? <RaceRatings round={on.round} season={on.data}/> : <SeasonRatings data={on.data}/>}</Hold>}
  </main>
}

const mean = (xs: number[]) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null
/** Why a score does not come from the drive itself: the reason in words. */
const REASON: Record<string, string> = { car_failure: 'The car failed', stopped_by_others: 'Stopped by someone else', nothing_to_gain: 'Nothing to gain', own_mistake: "The driver's own mistake" }
/** What was reviewed in this race, for the ! of its card: a custom score first and marked, then the reasons, then what the rules made neutral. */
function reviewNotes(d: RatingsRaceResponse): Note[] {
  const all = d.drivers.flatMap(x => x.categories.map(c => ({ x, c })))
  const custom = all.filter(({ c }) => c.review?.reason === 'custom'), seen = new Set<string>()
  return [
    ...custom.filter(({ x, c }) => { const k = x.driver.id + c.review!.note; return !seen.has(k) && !!seen.add(k) }).map(({ x, c }): Note => [`${x.driver.name}: set by hand`,
      <span className="block mt-1 px-3 py-2 rounded-lg border border-[rgb(242_169_0/55%)] bg-[rgb(242_169_0/12%)] text-ink">{c.detail ? `${catName(c.key)} ${whole(c.score)}. ` : 'The race rating. '}{c.review!.note}</span>]),
    ...all.filter(({ c }) => c.review && c.review.reason !== 'custom').map(({ x, c }): Note => [`${x.driver.name}: ${catName(c.key).toLowerCase()} ${whole(c.score)}`,
      <>{c.review!.note || REASON[c.review!.reason]} {c.review!.reason === 'own_mistake' ? 'It counts as a mistake of the driver.' : 'It counts as the average drive, neither for nor against.'}</>]),
    ...all.filter(({ c }) => c.basis === 'neutral').map(({ x, c }): Note => [`${x.driver.name}: ${catName(c.key).toLowerCase()} ${whole(c.score)}`,
      <>{c.detail.slice(0, 1).toUpperCase() + c.detail.slice(1)}. It counts as the average drive, neither for nor against.</>]),
  ]
}
const fieldTable = (rows: FieldRow[], season: boolean) => sheet(rows, { Place: (r, i) => r.overall == null ? null : i + 1, Driver: r => r.name, Team: r => r.team, ...(season ? { 'Races rated': (r: FieldRow) => r.races } : {}), Overall: r => r.overall, ...Object.fromEntries(CATS.map(([k, label]) => [label, (r: FieldRow) => r.scores[k]])), ...(season ? {} : { 'Did not finish because': (r: FieldRow) => r.status || null }) })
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
  const line = lineOf(data.rules)
  const drives = (id: string): Drive[] => data.races.map(x => ({ round: x.round, code: x.circuit_code, name: x.name, d: driveOf(id, x.round),
    field: (byRound.get(x.round)?.drivers ?? []).map(y => y.overall).filter((v): v is number => v != null) }))
  const lately = (id: string) => { const rated = drives(id).filter(x => x.d?.overall != null)
    return { best: rated.reduce<Drive | null>((a, b) => !a || b.d!.overall! > a.d!.overall! ? b : a, null), last: mean(rated.slice(-5).map(x => x.d!.overall!)), n: Math.min(5, rated.length) } }
  const top = shown.slice(0, 3)
  const formOf = (id: string): Form[] => data.races.map(x => { const v = driveOf(id, x.round)
    return { round: x.round, code: x.circuit_code, name: x.name, v: v?.overall ?? null, why: v ? v.status && !v.rated ? `Did not finish: ${v.status.toLowerCase()}.` : v.rated ? '' : 'Not rated.' : '' } })
  const rows: FieldRow[] = shown.map(d => ({ id: d.driver.id, name: d.driver.name, team: d.team.name, overall: d.scores.overall, races: d.races, scores: d.scores, form: detail.status === 'ok' ? formOf(d.driver.id) : undefined }))
  const span = detail.status === 'ok' ? spanOf(rows.map(r => r.form)) : undefined, to = reach(top.map(d => d.scores), line)
  const sel = shown.find(d => d.driver.id === picked?.id) ?? shown[0]
  const mine = drives(sel.driver.id)
  const bestRound = mine.filter(x => x.d?.overall != null).reduce<Drive | null>((a, b) => !a || b.d!.overall! > a.d!.overall! ? b : a, null)?.round ?? null
  const round = picked?.id === sel.driver.id && picked.round != null ? picked.round : bestRound
  const places = Object.fromEntries(CATS.map(([k]) => { const v = sel.scores[k]
    return [k, { score: v, rank: v == null ? null : 1 + shown.filter(d => (d.scores[k] ?? -1) > v).length }] })) as Record<Cat, { rank: number | null; score: number | null }>
  const toDrives = (id: string) => { setPicked({ id, round: null }); document.getElementById('drives')?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }) }
  // the head to head offers every rated driver; only those with half the races have a place
  const regular = data.drivers.filter(d => d.races >= Math.ceil(most / 2))
  const sides: Side[] = data.drivers.filter(d => d.races > 0).map(d => ({ id: d.driver.id, name: d.driver.name, team: d.team.name, races: d.races, scores: d.scores,
    rank: regular.indexOf(d) + 1 || null, drives: new Map(data.races.flatMap(x => { const v = driveOf(d.driver.id, x.round); return v ? [[x.round, v] as const] : [] })) }))
  return <>
    <div className={rtPodium}>{[top[1], top[0], top[2]].filter(Boolean).map(d => { const { best, last, n } = lately(d.driver.id)
      return <DriverCard key={d.driver.id} name={d.driver.name} team={d.team.name} year={data.season} overall={d.scores.overall} rank={shown.indexOf(d) + 1} of={shown.length} scores={d.scores} line={line} to={to}
        form={detail.status === 'ok' ? formOf(d.driver.id) : undefined} span={span} when={[`${data.season} season`, 'Driver ratings']} said={best ? [`best ${two(best.d!.overall!)}, ${place(best.name)} GP`, `last ${n === 5 ? 'five' : n} ${two(last!)}`] : [`${d.races} races rated`]}
        stats={[{ value: String(d.races), label: 'GPs rated' }, { value: best ? two(best.d!.overall!) : '–', label: best ? `best · ${place(best.name)}` : 'best' }, { value: last == null ? '–' : two(last), label: `last ${n} GPs` }]}/> })}</div>
    <Card eyebrow="The whole field" title="Everyone, category by category"
      table={fieldTable(rows, true)} share={fieldPicture({ rows, year: data.season, when: [`${data.season} season`, `After ${data.races.length} Grands Prix`], range: shades(rows) })}
      actions={<div className="gap-x-3 gap-y-2 flex flex-wrap items-center justify-end"><Segments label="Sort by" options={SORTS} value={sort} change={setSort}/>
        <button type="button" aria-pressed={min} onClick={() => setMin(!min)} className={CHIP}>Half the races or more</button></div>}>
      <FieldTable rows={rows} year={data.season} sort={sort} selected={picked?.id ?? null} select={toDrives} line={line} span={span ?? { lo: 7, hi: 10 }} hint={`${shown.length} of ${data.drivers.length} drivers · click one to see every drive`}/>
      <Method m={ratingsDrive} c={{ rules: data.rules, season: true, best: sel, year: data.season }} lead={detail.status === 'loading' ? 'Loading every drive…' : detail.status === 'error' ? 'The single drives could not be loaded.' : 'Every race counts in full; the season is worked out again after each race. An outline: not rated that weekend.'}/>
    </Card>
    {detail.status === 'ok' ? <>
      <div id="drives" className="scroll-mt-20 min-w-0"><SeasonDrives driver={sel.driver} team={sel.team.name} year={data.season} others={shown.map(d => d.driver)} choose={id => setPicked({ id, round: null })} drives={mine} round={round} race={data.races.find(x => x.round === round)} pick={r => setPicked({ id: sel.driver.id, round: r })} line={line} places={places} method={ratingsDrive}/></div>
      <div id="head-to-head" className="min-w-0"><HeadToHead sides={sides} races={data.races} year={data.season} line={line}/></div>
    </> : detail.status === 'loading' ? <Frames of="drive"/> : null}
  </>
}
const CHIP = 'px-3 min-h-9 rounded-pill border border-line text-muted text-[12.5px] font-semibold whitespace-nowrap cursor-pointer transition-colors duration-150 hover:bg-surface-hover aria-pressed:bg-pressed aria-pressed:text-ink'

/** One Grand Prix: the top three of the weekend as cards, every driver in one table, the picked drive taken apart. */
function RaceRatings({ round, season }: { round: number; season: RatingsSeasonResponse }) {
  const state = useApi(signal => getJson<RatingsRaceResponse>(`/api/v1/ratings/${season.season}/${round}`, signal), [season.season, round])
  const [sort, setSort] = useState<string>('Overall')
  const [open, setOpen] = useState<string | null>(null)
  if (state.status === 'loading') return <Frames of="ratings-race"/>
  if (state.status === 'error') return state.error.status === 404 ? <Empty>{state.error.message}</Empty> : <ErrorState message="This Grand Prix's ratings could not be loaded." retry={() => location.reload()}/>
  const d = state.data
  const rated = d.drivers.filter(x => x.rated && x.overall != null)
  const line = lineOf(d.rules)
  const seasonOf = (id: string) => season.drivers.find(x => x.driver.id === id)?.scores.overall
  const rows: FieldRow[] = d.drivers.map(x => ({ id: x.driver.id, name: x.driver.name, team: x.team.name, overall: x.overall, status: x.status,
    scores: scoresOf(x.categories), soft: new Set(x.categories.filter(c => c.basis === 'neutral' || c.basis === 'reviewed').map(c => c.key)),
    tips: Object.fromEntries(x.categories.map(c => [c.key, said(c)])) }))
  const sel = d.drivers.find(x => x.driver.id === open) ?? rated[0] ?? d.drivers[0]
  const to = reach(rated.slice(0, 3).map(x => scoresOf(x.categories)), line)
  const toDrive = (id: string) => { setOpen(id); document.getElementById('drive')?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }) }
  const top = rated.slice(0, 3), when = [`${d.season} · Round ${d.race.round}`, d.race.name]
  const date = new Date(d.race.date + 'T12:00:00Z').toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })
  return <>
    {top.length > 0 && <div className={rtPodium}>{[top[1], top[0], top[2]].filter(Boolean).map(x => { const s = seasonOf(x.driver.id), about = x.categories.find(c => c.key === 'result')?.detail.split(';')[0]
      return <DriverCard key={x.driver.id} name={x.driver.name} team={x.team.name} year={d.season} overall={x.overall} rank={rated.indexOf(x) + 1} of={rated.length} scores={scoresOf(x.categories)} line={line} to={to} when={when}
        said={[about || `No. ${rated.indexOf(x) + 1} of ${rated.length}`, s == null ? 'no season rating' : `season so far ${two(s)}`]}
        stats={[{ value: `${x.categories.filter(c => c.basis === 'measured').length}/${CATS.length}`, label: 'measured' }, { value: s == null ? '–' : two(s), label: 'season' },
          { value: s == null || x.overall == null ? '–' : `${x.overall >= s ? '+' : '−'}${Math.abs(x.overall - s).toFixed(2)}`, label: 'on the season' }]}/> })}</div>}
    <Card eyebrow={`${d.race.name} · ${date}`} title="What everyone did with their car" table={fieldTable(rows, false)} share={fieldPicture({ rows, year: d.season, when, range: shades(rows) })}
      actions={<Segments label="Sort by" options={SORTS} value={sort} change={setSort}/>}>
      <FieldTable rows={rows} year={d.season} sort={sort} selected={open} select={toDrive} line={line} hint="Click a driver to see the drive step by step"/>
      <Method m={ratingsDrive} c={{ rules: d.rules, race: rated[0], year: d.season }} notes={reviewNotes(d)} lead="A dash: nothing to measure, its weight shared by the others. A dashed edge: not from the drive itself, the reason is under the !."/>
    </Card>
    <DriveCard d={sel} race={d.race} line={line} year={d.season} pickers={<span className="analysis-pickers inline-flex"><ChampionshipPicker docked={false} label="Driver" caption={sel.driver.name} value={sel.driver.id} options={d.drivers.map(x => ({ id: x.driver.id, label: x.driver.name }))} onChange={setOpen}/></span>}
      method={<Method m={ratingsDrive} c={{ rules: d.rules, race: sel, year: d.season }}/>}/>
    <RaceHeadToHead key={round} drivers={rated} year={d.season} line={line}/>
  </>
}
