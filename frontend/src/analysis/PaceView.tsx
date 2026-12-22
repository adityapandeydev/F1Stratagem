import { CardKit } from '../share/Tools'
import { pacePicture } from '../share/PacePicture'
import { sheet } from '../share/sheet'
import { Method, type Note } from '../ui/Method'
import { paceCarQuali, paceCarRace, paceSkill, paceSplit, paceTeamQuali, paceTeamRace } from '../methods/car'
import { useState, type CSSProperties } from 'react'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, ErrorState, Loading } from '../ui/States'
import { BoardKey, PaceBoard, cellValue, fmtGap, type BoardRow, type Shows, type Unit } from './PaceBoard'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { teamColourByName, teamDisplayName } from '../theme/teamColours'
import { eventKey, shortName } from '../seasons/shared'
import type { PaceSeasonRow } from '../api/types/analysis-pace-season'
import { tip } from '../ui/tip'

const paceChip = 'px-3.5 py-1.75 ml-auto rounded-[99px] border border-line text-muted text-[12.5px] whitespace-nowrap'
const paceWhat = 'max-w-[110ch] text-muted text-[13.5px] leading-[1.55]'
const methodStepsLi = 'py-3 gap-3.5 border-t border-t-line flex text-[13.5px] text-muted'
const methodStepsB = 'size-6.5 rounded-circle border border-line flex-none grid items-center justify-items-center text-ink text-[12px]'

type Session = 'race' | 'qualifying'

const measures = (session: Session) => session === 'race'
  ? { team: 'team-race-pace', car: 'car-race-pace', skill: 'driver-race-skill' }
  : { team: 'team-qualifying-pace', car: 'car-qualifying-pace', skill: 'driver-qualifying-skill' }

/** Race or qualifying pace for a season or one race: the race's gaps with their ranges (or the season average) beside
 *  every race at a glance, the gap race by race under them, how the drivers moved the order, and the car with the drivers taken out. */
export function PaceView({ session, year, round, codes }: { session: Session; year: number; round?: number; codes: Map<string, string> }) {
  const m = measures(session)
  const [view, setView] = useState<'Team pace' | 'Car only'>('Team pace')
  const [average, setAverage] = useState<'Mean' | 'Median' | 'Last 5'>('Mean')
  const [unit, setUnit] = useState<Unit>('Percent')
  const [scale, setScale] = useState<'As measured' | 'Rebased to 0'>('As measured')
  const [races, setRaces] = useState<'All races' | 'Common races'>('All races')
  const [shows, setShows] = useState<Shows>('Gap to the fastest')
  const measure = view === 'Car only' ? m.car : m.team
  const key = round ? eventKey(year, round) : undefined
  const event = useApi(signal => key ? api.paceEvent(measure, key, signal) : Promise.resolve(null), [measure, key])
  const season = useApi(signal => api.paceSeason(measure, year, key, signal), [measure, year, key])
  const events = useApi(signal => api.paceSeasonEvents(measure, year, signal), [measure, year])
  const catalog = useApi(signal => api.catalog(signal), [])

  const seasonRows: PaceSeasonRow[] = season.status === 'ok'
    ? season.data.views.find(v => v.view === (races === 'All races' ? 'all events' : 'common events'))?.rows ?? [] : []
  // form: each team's plain average over its last five measured races (up to the race picked)
  const last5 = new Map<string, number>(), last5n = new Map<string, number>()
  if (events.status === 'ok') {
    const upTo = events.data.events.filter(e => !round || e.event.round <= round)
    const ids = new Set(upTo.flatMap(e => e.rows.map(r => r.team.id)))
    for (const id of ids) {
      const vs = upTo.map(e => cellValue(e.rows.find(x => x.team.id === id), unit)).filter((v): v is number => v != null).slice(-5)
      if (vs.length >= 3) { last5.set(id, vs.reduce((a, b) => a + b, 0) / vs.length); last5n.set(id, vs.length) }
    }
  }
  const seasonValue = (r: PaceSeasonRow) => {
    if (average === 'Last 5') return last5.get(r.team.id) ?? null
    const reb = scale === 'Rebased to 0'
    const v = unit === 'Percent'
      ? (average === 'Mean' ? (reb ? r.rebased_mean_pct : r.mean_pct) : (reb ? r.rebased_median_pct : r.median_pct))
      : (average === 'Mean' ? (reb ? r.rebased_mean_s : r.mean_s) : (reb ? r.rebased_median_s : r.median_s))
    return v ?? null
  }
  /** the races a team was measured at, of those the average is over */
  const measured = (r: PaceSeasonRow) => Math.min(r.events, r.events_in_view)
  const order = [...seasonRows].sort((a, b) => (seasonValue(a) ?? 99) - (seasonValue(b) ?? 99)).map(r => r.team.id)
  const noun = session === 'race' ? 'race' : 'qualifying'

  // the board: one line for each team, in the order of the race picked, else of the season
  const names = new Map(events.status === 'ok' ? events.data.events.flatMap(e => e.rows.map(r => [r.team.id, r.team.name] as const)) : [])
  const here = round && event.status === 'ok' ? event.data?.rows ?? [] : []
  // seconds for one percent of the lap at this race, for the ranges in seconds
  const ratios = here.flatMap(r => r.gap_pct && r.gap_s != null ? [r.gap_s / r.gap_pct] : []).sort((a, b) => a - b), perPct = ratios[Math.floor(ratios.length / 2)] ?? 0
  const conv = (pct: number) => unit === 'Percent' ? pct : pct * perPct
  const reasons = event.status === 'ok' ? event.data?.reasons ?? [] : []
  const absent = event.status === 'error' && event.error.status === 404 ? 'Not measured at this race.' : event.status === 'error' ? 'The figures could not be loaded.' : 'No figure for this team at this race.'
  const board = [...names].map(([id, name]): BoardRow => {
    if (round) {
      const r = here.find(x => x.team.id === id), v = r?.gap_pct != null ? r.gap_s == null || unit === 'Percent' ? conv(r.gap_pct) : r.gap_s : null
      return { id, name, value: v, faint: r && !r.counted, why: r?.flags.join(', ') || absent, range: r?.lo80_pct != null && r.hi80_pct != null ? [conv(r.lo80_pct), conv(r.hi80_pct)] : undefined,
        foot: r && [r.drivers.length > 0 && `from ${r.drivers.map(d => d.name).join(', ')}`, r.flags.join(', ')].filter(Boolean).join(' · ') || undefined }
    }
    const r = seasonRows.find(x => x.team.id === id), n = average === 'Last 5' ? last5n.get(id) : r && measured(r)
    return { id, name, value: r ? seasonValue(r) : null, under: n ? `${n} ${n === 1 ? 'race' : 'races'}` : undefined, why: average === 'Last 5' ? 'Fewer than 3 of the last 5 races measured.' : 'Too few races measured for a season figure.' }
  }).sort((a, b) => (a.value ?? 99) - (b.value ?? 99))
  const missing = round && here.length ? board.filter(r => r.value == null) : []
  const ranges = board.some(r => r.range)
  const head = round ? `gap at this ${session === 'race' ? 'race' : 'qualifying'}${ranges ? ' · 80 % range' : ''}` : average === 'Last 5' ? 'average gap, last 5 races' : `${average.toLowerCase()} gap to the fastest`
  const notes: Note[] = [...(round && !here.length && event.status === 'error' ? [['This race', absent] as const] : []),
    ...(missing.length ? [['Not measured', missing.map(r => teamDisplayName(r.name, year) + (r.why && r.why !== absent ? ` (${r.why})` : '')).join(' · ') + '.'] as const] : []),
    ...(reasons.length ? [['At this race', reasons.map(x => x.text.join(' ')).join(' ')] as const] : [])]

  // the picture: the race's gaps, or the season's average, as bars
  const raceRows = event.status === 'ok' ? event.data?.rows.filter(r => r.gap_pct != null && (unit === 'Percent' || r.gap_s != null)).map(r => ({ team: r.team.name, value: unit === 'Percent' ? r.gap_pct! : r.gap_s! })) : undefined
  const bars = round ? raceRows ?? [] : seasonRows.flatMap(r => { const v = seasonValue(r); return v == null ? [] : [{ team: r.team.name, value: v }] })
  const picture = pacePicture({ title: `${session === 'race' ? 'Race pace' : 'One-lap pace'}, team by team`, year, rows: bars, show: v => fmtGap(v, unit),
    when: [round ? `${year} · Round ${round}` : `${year} season`, round && event.status === 'ok' && event.data ? event.data.event.name : session === 'race' ? 'Race pace' : 'Qualifying pace'],
    sub: [round ? 'Gap to the fastest car' : average === 'Last 5' ? 'Average gap over the last five races' : `${average} gap to the fastest car`, round ? view : `${view} · ${races.toLowerCase()}`],
    line: view === 'Car only' ? "An estimate, with the drivers' part taken out." : session === 'race' ? 'From clean laps, the quicker driver of each team.' : "Each team's quickest lap." })
  const table = round ? event.status === 'ok' && event.data ? sheet(event.data.rows, { Team: r => teamDisplayName(r.team.name, year), 'Gap (%)': r => r.gap_pct, 'Gap (s)': r => r.gap_s, '80 % range from (%)': r => r.lo80_pct, 'to (%)': r => r.hi80_pct }) : false
    : sheet(order.flatMap(id => seasonRows.find(r => r.team.id === id) ?? []), { Team: r => teamDisplayName(r.team.name, year), 'Races measured': measured, 'Mean gap (%)': r => r.mean_pct, 'Median gap (%)': r => r.median_pct,
      'Mean gap (s)': r => r.mean_s, 'Median gap (s)': r => r.median_s, 'Mean gap, rebased to 0 (%)': r => r.rebased_mean_pct, [`Average of the last 5 races (${unit === 'Percent' ? '%' : 's'})`]: r => last5.get(r.team.id) ?? null })

  return <>
    <CardKit share={picture} table={table}>{tools => <section className="card champ-full pace-board gap-4.5 grid">
      <header className="card-head pace-board-head"><div><p className="eyebrow">{round ? 'This race' : `${year} season`} · {noun} · each team against the fastest</p>
        <h2>{session === 'race' ? 'Race pace' : 'One-lap pace'}, team by team</h2></div>
        {season.status === 'ok' && season.data.publication && <span className={paceChip} {...tip({ who: 'When a team is published', text: season.data.publication.rule })}>
          {season.data.publication.published_team_events} team {session === 'race' ? 'races' : 'sessions'} measured · {season.data.publication.teams_published} teams</span>}</header>
      <div className="pace-controls gap-x-3 gap-y-3 flex flex-wrap items-end">
        <label><span>View</span><Segments label="View" options={['Team pace', 'Car only'] as const} value={view} change={setView}/></label>
        <label><span>Average</span><Segments label="Average" options={['Mean', 'Median', 'Last 5'] as const} value={average} change={setAverage}/></label>
        <label><span>Unit</span><Segments label="Unit" options={['Percent', 'Seconds'] as const} value={unit} change={setUnit}/></label>
        <label><span>Scale</span><Segments label="Scale" options={['As measured', 'Rebased to 0'] as const} value={scale} change={setScale}/></label>
        <label><span>Races</span><Segments label="Races" options={['All races', 'Common races'] as const} value={races} change={setRaces}/></label>
        <label><span>Colours show</span><Segments label="Colours show" options={['Gap to the fastest', 'Against their own average'] as const} value={shows} change={setShows}/></label>
      </div>
      {(round ? event : season).status === 'loading' || events.status === 'loading' ? <Loading shape="matrix"/> : events.status === 'error' ? <Empty>No {noun} pace measured for {year}.</Empty>
        : <PaceBoard rows={board} events={events.data.events} unit={unit} year={year} codes={codes} selected={key} shows={shows} head={head}/>}
      <Method m={session === 'race' ? (view === 'Car only' ? paceCarRace : paceTeamRace) : (view === 'Car only' ? paceCarQuali : paceTeamQuali)} lead={events.status === 'ok' && <BoardKey shows={shows} uncounted={events.data.events.some(e => e.rows.some(r => !r.counted && r.gap_pct != null))}/>} notes={notes}/>
      {tools}
    </section>}</CardKit>
    <div className="pace-pair mt-(--section-gap)">
      <OrderShift m={m} year={year} asOf={key} races={races} />
      <CarOnly m={m} year={year} event={key} noun={noun} catalogText={catalog.status === 'ok' ? catalog.data.measures.find(x => x.key === m.car)?.text?.what : undefined}/>
    </div>
  </>
}

/** Team pace against car only for the season: lines rise where the car is better than its drivers made it look. */
function OrderShift({ m, year, asOf, races }: { m: ReturnType<typeof measures>; year: number; asOf?: string; races: string }) {
  const team = useApi(signal => api.paceSeason(m.team, year, asOf, signal), [m.team, year, asOf])
  const car = useApi(signal => api.paceSeason(m.car, year, asOf, signal), [m.car, year, asOf])
  const pick = (s: typeof team) => s.status === 'ok' ? s.data.views.find(v => v.view === (races === 'All races' ? 'all events' : 'common events'))?.rows ?? [] : []
  const rank = (rows: PaceSeasonRow[]) => rows.filter(r => r.mean_pct != null).sort((a, b) => a.mean_pct! - b.mean_pct!)
  const left = rank(pick(team)), right = rank(pick(car))
  const both = left.filter(r => right.some(x => x.team.id === r.team.id))
  const lOrder = both.map(r => r.team.id), rOrder = right.filter(r => lOrder.includes(r.team.id)).map(r => r.team.id)
  const H = 44, Wd = 560, top = 30
  return <Card className="pace-shift" eyebrow="Team pace vs car only" title="How much the drivers moved the order" table={sheet(both, { Team: r => teamDisplayName(r.team.name, year), 'Place, team pace': r => lOrder.indexOf(r.team.id) + 1, 'Place, car only': r => rOrder.indexOf(r.team.id) + 1, 'Team pace (%)': r => r.mean_pct, 'Car only (%)': r => right.find(x => x.team.id === r.team.id)?.mean_pct })} actions={<span className={paceChip}>{year}{asOf ? ' · to this race' : ''}</span>}>
    {team.status === 'loading' || car.status === 'loading' ? <Loading shape="lines"/>
      : !both.length ? <Empty>{car.status === 'error' || !right.length ? `No car-only figures for ${year}: the driver-removed view is published from 2021 (2020 in part).` : `No figures for ${year}.`}</Empty>
      : <svg viewBox={`0 0 ${Wd} ${top + lOrder.length * H}`} className="bump w-full h-auto" role="img" aria-label="Team order against car-only order">
        <text x={150} y={14} textAnchor="end" className="axis">TEAM PACE</text><text x={Wd - 150} y={14} className="axis">CAR ONLY</text>
        {lOrder.map((id, i) => {
          const j = rOrder.indexOf(id), name = both[i].team.name, c = teamColourByName(name, year, 'dark')
          const y1 = top + i * H + H / 2, y2 = top + j * H + H / 2, moved = i - j
          return <g key={id} {...tip({ who: teamDisplayName(name, year), side: moved ? `${Math.abs(moved)} ${Math.abs(moved) === 1 ? 'place' : 'places'} ${moved > 0 ? 'higher' : 'lower'} without the drivers` : 'the same place', steps: [[`P${i + 1}`, 'team pace'], [`P${j + 1}`, 'car only']], tone: c })}>
            <path d={`M170,${y1} C${Wd / 2},${y1} ${Wd / 2},${y2} ${Wd - 170},${y2}`} fill="none" stroke={c} strokeWidth={moved ? 2 : 1} opacity={moved ? .95 : .35}/>
            <circle cx={170} cy={y1} r="5" fill={c}/><circle cx={Wd - 170} cy={y2} r="5" fill={c}/>
            <text x={158} y={y1 + 4} textAnchor="end" className="bump-label">{i + 1} {teamDisplayName(name, year)}</text>
            <text x={Wd - 158} y={y2 + 4} className="bump-label">{j + 1} {teamDisplayName(name, year)}
              {moved !== 0 && <tspan className={`[&.up]:fill-better [&.up]:text-[11px] [&.down]:text-[11px] [&&]:[&.down]:fill-worse ${moved > 0 ? 'up' : 'down'}`} dx="8">{moved > 0 ? '▲' : '▼'}{Math.abs(moved)}</tspan>}</text>
          </g>
        })}
      </svg>}
    <Method m={paceSplit} c={{ all: races === 'All races' }}/>
  </Card>
}

/** The car with the driver taken out: how it is measured, and the biggest driver effects. */
function CarOnly({ m, year, event, noun, catalogText }: { m: ReturnType<typeof measures>; year: number; event?: string; noun: string; catalogText?: string }) {
  const events = useApi(signal => api.paceSeasonEvents(m.team, year, signal), [m.team, year])
  // the skills before the race picked, else before the season's latest measured race
  const latest = events.status === 'ok' ? events.data.events.at(-1)?.event.event_key : undefined
  const at = event ?? latest
  const skills = useApi(signal => at ? api.skillsEvent(m.skill, at, signal) : Promise.resolve(null), [m.skill, at])
  const rows = skills.status === 'ok' && skills.data ? skills.data.rows.filter(r => r.seen && r.skill_pct != null) : []
  const sorted = [...rows].sort((a, b) => a.skill_pct! - b.skill_pct!)
  const shown = sorted.length > 6 ? [...sorted.slice(0, 3), ...sorted.slice(-3)] : sorted
  const max = Math.max(...shown.map(r => Math.abs(r.skill_pct!)), .1)
  return <Card className="pace-car" eyebrow="Car only" title="The car with the driver taken out" table={sheet(sorted, { Driver: r => r.driver.name, Team: r => r.team && teamDisplayName(r.team.name, year), 'Against the average driver (%)': r => r.skill_pct, 'Give or take, one standard error (%)': r => r.skill_sd_pct, 'Comparisons with teammates': r => r.comparisons })}>
    <p className={paceWhat}>{catalogText ?? 'Every driver is measured against every teammate they have had, across seasons. That network separates what the driver adds from what the car gives, so cars can be compared as if the same driver sat in each.'}</p>
    <ol className="mt-1.5 mb-4 gap-0 grid">
      <li className={methodStepsLi}><b className={methodStepsB}>1</b><span><strong className="text-ink">Teammate network.</strong> Every driver pairing links every team to every other.</span></li>
      <li className={methodStepsLi}><b className={methodStepsB}>2</b><span><strong className="text-ink">Leave one race out.</strong> A race's figure never uses that race's own driver estimate.</span></li>
      <li className={methodStepsLi}><b className={methodStepsB}>3</b><span><strong className="text-ink">Dry and wet apart.</strong> A driver's wet skill is estimated on its own.</span></li>
      <li className={methodStepsLi}><b className={methodStepsB}>*</b><span><strong className="text-ink">Rookies are marked.</strong> With few teammate races their split is less certain.</span></li>
    </ol>
    <h4 className="mt-1 mb-2 text-muted text-[11px] font-bold tracking-[.14em] uppercase">Biggest driver effects · {noun} · before {skills.status === 'ok' && skills.data ? shortName(skills.data.event.name) : year}</h4>
    {skills.status === 'loading' ? <Loading shape="bars" rows={6}/> : skills.status === 'error' && skills.error.status !== 404 ? <ErrorState message="The driver estimates could not be loaded." retry={() => location.reload()}/> : !shown.length ? <Empty>No driver estimates for {year}.</Empty>
      : <ul className="gap-0.5 grid">{shown.map(r => <li key={r.driver.id} className="tint py-2 gap-3 grid grid-cols-[minmax(0,1.4fr)_1fr_70px] items-center text-[13.5px]" style={colour(r.team?.name, year)}
        {...tip({ who: r.driver.name, side: `${r.comparisons} comparisons`, big: `${Math.abs(r.skill_pct!).toFixed(2)} %`, say: `of lap time ${r.skill_pct! < 0 ? 'quicker' : 'slower'} than the average driver`, foot: `give or take ${(r.skill_sd_pct ?? 0).toFixed(2)} %` })}>
        <span className="pace-team"><i/>{r.driver.name}<small>{r.team ? teamDisplayName(r.team.name, year) : ""}</small></span>
        <span className="rounded-sm relative h-2 bg-line after:left-[50%] after:-inset-y-0.75 after:absolute after:bg-muted after:content-[''] after:w-px"><span className={'inset-y-0 rounded-sm absolute [&.good]:text-(color:--personal) [&.good]:bg-better [&&]:[&.bad]:text-error [&&]:[&.bad]:bg-worse ' + (r.skill_pct! < 0 ? 'good' : 'bad')}
          style={{ width: `${Math.abs(r.skill_pct!) / max * 50}%`, [r.skill_pct! < 0 ? 'left' : 'right']: '50%' } as CSSProperties}/></span>
        <b className="text-right tabular-nums">{r.skill_pct! < 0 ? '−' : '+'}{Math.abs(r.skill_pct!).toFixed(2)} %</b>
      </li>)}</ul>}
    <Method m={paceSkill}/>
  </Card>
}
