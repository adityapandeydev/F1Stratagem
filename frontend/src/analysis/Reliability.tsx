import { Hold } from '../motion/Hold'
import { Frames } from '../ui/Frames'
import { useState, type CSSProperties } from 'react'
import { Link } from 'react-router'
import { getJson } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Method, type Note } from '../ui/Method'
import { Empty, ErrorState } from '../ui/States'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { reliabilityRace, reliabilitySeason } from '../methods/car'
import { CRASH, GROUPS, h3, h3Small, Legend, percent, RAN, share, Stack, type Group } from './breakdowns'
import { breakdownSeasonsTable, makersTable } from './tables'
import type { ReliabilityCar, ReliabilityCount, ReliabilityMaker, ReliabilityTeam, SeasonReliability } from '../api/types/season-reliability'
import { tip } from '../ui/tip'
import { sheet } from '../share/sheet'

const small = 'text-muted text-[12px] leading-[1.4]'
const stripe = 'flex-none w-1 h-5 rounded-[3px] bg-(color:--series)'
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const broke = (c: ReliabilityCar) => c.outcome === 'broke'
/** "after 41 laps", "before the start" */
const when = (c: ReliabilityCar) => !c.started ? 'before the start' : c.laps ? `after ${plural(c.laps, 'lap')}` : 'on the first lap'

/** How often each car broke down: a season by engine maker, team and part, or one race and the cars it stopped. */
export function Reliability({ year, round }: { year: number; round?: number }) {
  const state = useApi(signal => getJson<SeasonReliability>(`/api/v1/seasons/${year}/reliability`, signal), [year])
  if (state.status === 'loading') return <Frames of="reliability" year={year}/>
  if (state.status === 'error') return <ErrorState message="The breakdowns could not be loaded." retry={() => location.reload()}/>
  const d = state.data
  return <Hold id={`${d.season}-${round ?? 'season'}`}>{round ? <Race d={d} round={round}/> : <><Season d={d}/><WhatBroke d={d}/></>}</Hold>
}

function notesOf(d: SeasonReliability): (Note | false)[] {
  return [
    d.before_start > 0 && ['Broke before the start', `${plural(d.before_start, 'car')} failed before a race began. Each counts as a start and a breakdown.`],
    d.count.no_cause > 0 && ['No cause given', `${plural(d.count.no_cause, 'retirement')} had no cause in the results, so ${d.count.no_cause === 1 ? 'it is' : 'they are'} not counted as a breakdown.`],
    d.makers.some(m => m.teams.some(t => t.rounds.some(r => r.includes(null)))) &&
      ['An empty place in the grid', 'The car did not start for a reason other than a breakdown: a crash before the race, or its driver could not race.'],
  ]
}

function Season({ d }: { d: SeasonReliability }) {
  const rank = !d.rank ? '' : d.rank_since ? `, the ${d.rank} since ${d.rank_since}` : `, ${d.rank === 'most' ? 'more' : 'fewer'} than in any season before`
  return <Card className="champ-full" eyebrow="Reliability" title={`${percent(d.count)} of starts ended in a breakdown${rank}`} table={makersTable(d)}>
    <div className="gap-2.5 grid grid-cols-[repeat(var(--n),minmax(0,1fr))] upto-1000:grid-cols-2 upto-1000:[&>:last-child:nth-child(odd)]:col-span-2" style={{ '--n': d.makers.length } as CSSProperties}>
      {d.makers.map(m => <Maker key={m.engine.id} m={m} year={d.season}/>)}
    </div>
    <Wall d={d}/>
    <Method m={reliabilitySeason} lead="Breakdowns only: crashes are marked but not counted, punctures are left out. Grands Prix, not sprints." notes={notesOf(d)}/>
  </Card>
}

function Maker({ m, year }: { m: ReliabilityMaker; year: number }) {
  const teams = m.teams.map(t => teamDisplayName(t.team.name, year)).sort().join(', '), n = m.count.engine
  return <div className="px-4 pt-3.75 pb-3.5 gap-0.75 grid content-start min-w-0 rounded-2xl border border-line bg-surface">
    <b className="text-[14.5px] font-[650]">{m.engine.name}</b>
    <small className={`${small} truncate`} {...tip({ who: m.engine.name, text: teams })}>{teams}</small>
    <strong className="mt-3 text-[30px] font-light tracking-[-.035em] leading-[1.05] upto-700:text-[24px] [&>small]:text-muted [&>small]:text-[14px] [&>small]:font-[450] [&>small]:tracking-normal">
      {n ? <><small>1 in</small> {Math.round(m.count.starts / n)} <small>starts</small></> : 'None'}</strong>
    <small className={small}>{n ? plural(n, 'engine failure') : 'No engine failure'} in {m.count.starts} starts</small>
    <small className={small}>The whole car: {plural(m.count.broke, 'breakdown')}</small>
  </div>
}

type Pick = { car: ReliabilityCar; team: string; round: number }

/** Every car in every race: a line per car, a square per race. */
function Wall({ d }: { d: SeasonReliability }) {
  const [pick, setPick] = useState<Pick | null>(null)
  const race = pick && d.rounds.find(r => r.round === pick.round)
  return <section className="mt-6.5" aria-label="Every car in every race">
    <h3 className={h3}>Every car in every race<small className={h3Small}>one square per car; choose a coloured one for the driver and the part</small></h3>
    <Legend wall/>
    <p className="mt-3 mb-1 min-h-5 text-[13px] text-muted [&>b]:text-ink [&>b]:font-[650]" aria-live="polite">{pick && race && <>
      <b>{pick.car.driver.name}</b> · {pick.team} · {race.name} · <b>{pick.car.cause}</b> {when(pick.car)} · <Link className="text-ink font-[650] hover:underline" to={`/analysis/${d.season}/reliability?race=${race.round}`}>The race →</Link></>}</p>
    <div style={{ '--r': d.rounds.length } as CSSProperties}>
      <div className={`${line} min-h-6 text-muted text-[10.5px] font-semibold text-center upto-760:pb-0`}>
        <span className="text-left upto-760:hidden">Engine</span><span className="text-left upto-760:hidden">Team</span>
        {d.rounds.map(r => <Link key={r.round} to={`/analysis/${d.season}/reliability?race=${r.round}`} {...tip(r.name)} aria-label={r.name} className="hover:text-ink">
          <span className="upto-760:hidden">{r.code}</span><span className="hidden upto-760:inline text-[9.5px]">{r.round}</span></Link>)}
        <span className="text-right upto-760:hidden">Breakdowns</span>
      </div>
      {d.makers.map(m => m.teams.map((t, i) => <TeamLine key={m.engine.id + t.team.id} d={d} t={t} maker={i ? '' : m.engine.name} pick={pick} choose={setPick}/>))}
    </div>
  </section>
}

const line = 'gap-x-1.25 grid grid-cols-[128px_minmax(0,168px)_repeat(var(--r),minmax(0,1fr))_92px] items-center upto-1000:grid-cols-[92px_minmax(0,110px)_repeat(var(--r),minmax(0,1fr))_80px] upto-1000:gap-x-0.75 upto-760:grid-cols-[repeat(var(--r),minmax(0,1fr))] upto-760:gap-x-0.5 upto-760:gap-y-1.25 upto-760:py-2.25'
const square = 'block w-full h-3.5 rounded-sm upto-760:h-3 upto-760:rounded-[3px]'

function TeamLine({ d, t, maker, pick, choose }: { d: SeasonReliability; t: ReliabilityTeam; maker: string; pick: Pick | null; choose: (p: Pick | null) => void }) {
  const name = teamDisplayName(t.team.name, d.season)
  return <div className={`${line} min-h-11.5 border-t ${maker ? 'border-t-line' : 'border-t-transparent upto-760:border-t-line'}`}>
    <span className="text-muted text-[13px] font-[650] upto-760:hidden">{maker}</span>
    <span className="tint gap-2.25 flex items-center min-w-0 text-[14px] font-[650] upto-760:col-[1/span_12]" style={colour(t.team.name, d.season)}><i className={stripe}/><span className="truncate">{name}</span></span>
    {t.rounds.map((cars, i) => <span key={d.rounds[i].round} className="gap-0.75 grid">{cars.map((c, k) => {
      if (!c) return <i key={k} className={square}/>
      const text = `${c.driver.name}, ${d.rounds[i].name}: ${c.outcome === 'ran' ? 'kept running' : `${c.cause} ${when(c)}`}`
      if (!broke(c)) return <i key={k} {...tip({ who: c.driver.name, side: d.rounds[i].name, text: c.outcome === 'ran' ? 'Kept running.' : `${c.cause}, ${when(c)}.` })} className={`${square} ${c.outcome === 'crash' ? CRASH : RAN}`}/>
      const on = pick?.car === c
      return <button key={k} type="button" {...tip({ who: c.driver.name, side: d.rounds[i].name, big: c.cause ?? 'Breakdown', say: when(c), go: on ? undefined : 'read more' })} aria-label={text} aria-pressed={on} onClick={() => choose(on ? null : { car: c, team: name, round: d.rounds[i].round })}
        className={`${square} p-0 border-0 cursor-pointer transition-[filter] duration-150 hover:brightness-125 ${GROUPS[c.group as Group].fill} aria-pressed:[box-shadow:0_0_0_2px_var(--canvas),0_0_0_3.5px_var(--text)]`}/>
    })}</span>)}
    <span className="text-right text-[15px] font-bold tabular-nums upto-760:row-[1] upto-760:col-[13/-1] upto-760:whitespace-nowrap">{t.count.broke}<small className="block text-muted text-[11px] font-medium upto-760:inline upto-760:ml-1">in {t.count.starts} starts</small></span>
  </div>
}

const two = 'gap-12 grid grid-cols-2 upto-1000:grid-cols-[minmax(0,1fr)] upto-1000:gap-8.5'
const partRow = 'gap-3 grid grid-cols-[112px_minmax(0,1fr)_64px] items-center min-h-7.75 text-[13.5px] upto-700:grid-cols-[88px_minmax(0,1fr)_46px]'

function WhatBroke({ d }: { d: SeasonReliability }) {
  const parts = d.parts.filter(p => p.cars > 1), once = d.parts.filter(p => p.cars === 1), top = Math.max(1, ...d.parts.map(p => p.cars))
  const max = Math.max(...d.seasons.map(s => share(s.count))) / 100 || 1
  return <Card className="champ-full" eyebrow="Reliability" title="What broke, and how often" table={breakdownSeasonsTable(d)}>
    <div className={two}>
      <section>
        <h3 className={h3}>What broke in {d.season}<small className={h3Small}>number of cars stopped by it</small></h3>
        {parts.length > 0 && <div className={`${partRow} text-muted text-[11.5px]`}><span/><span/><span className="text-right">in {d.season - 1}</span></div>}
        <ul>{parts.map(p => <li key={p.part} className={partRow} {...tip(GROUPS[p.group as Group].label)}>
          <span>{p.part}</span>
          <span className="gap-2 flex items-center font-bold tabular-nums"><i className={`h-3 rounded-r-sm ${GROUPS[p.group as Group].fill}`} style={{ width: `${p.cars / top * 84}%` }}/>{p.cars}</span>
          <span className="text-right text-muted text-[12.5px] tabular-nums">{p.before}</span></li>)}
          {once.length > 0 && <li className={partRow}><span>Once each</span><span className="col-span-2 text-muted text-[13px]">{once.map(p => p.part.toLowerCase()).join(', ')}</span></li>}
        </ul>
        {!d.parts.length && <Empty>No car broke down this season.</Empty>}
      </section>
      <section>
        <h3 className={h3}>Season by season<small className={h3Small}>share of starts that ended in a breakdown</small></h3>
        <div className="gap-4 grid grid-cols-[repeat(var(--n),minmax(0,1fr))] h-70 upto-700:gap-1.25" style={{ '--n': d.seasons.length } as CSSProperties}>
          {d.seasons.map(s => <Link key={s.season} to={`/analysis/${s.season}/reliability`} aria-label={`${s.season}: ${percent(s.count)}`} {...tip({ who: String(s.season), big: percent(s.count), say: 'of starts ended in a breakdown', foot: `${s.count.broke} in ${s.count.starts} starts` })}
            aria-current={s.season === d.season ? 'true' : undefined} className="group grid grid-rows-[minmax(0,1fr)_auto] text-muted text-center hover:text-ink aria-[current]:text-ink">
            <Column label={percent(s.count)} count={s.count} of={s.count.starts} max={max}/>
            <span className="mt-2 text-[12px] upto-700:text-[10.5px] group-aria-[current]:font-bold">{s.season}</span>
          </Link>)}
        </div>
        <Legend className="mt-5.5"/>
      </section>
    </div>
  </Card>
}

/** One column with its figure on top of the bars. The box above it keeps room for the figure of the tallest column. */
function Column({ label, count, of, max, className = '' }: { label: string; count: ReliabilityCount; of: number; max: number; className?: string }) {
  const height = (count.broke / of / max) * 100
  return <span className={`mt-6 relative block min-h-0 ${className}`}>
    <span className="inset-0 absolute gap-0.5 flex flex-col justify-end"><Stack count={count} of={of} max={max}/></span>
    <b className="inset-x-0 absolute mb-1 text-[13px] font-bold tabular-nums group-aria-[current]:text-ink group-aria-[current]:text-[15px] upto-700:text-[10px] upto-700:group-aria-[current]:text-[12px]" style={{ bottom: `${height}%` }}>{label}</b>
  </span>
}

const none: ReliabilityCount = { starts: 1, broke: 0, engine: 0, systems: 0, drive: 0, chassis: 0, unnamed: 0, no_cause: 0 }

/** One race: the cars that broke down, and the season's other races beside it. */
function Race({ d, round }: { d: SeasonReliability; round: number }) {
  const at = d.rounds.findIndex(r => r.round === round)
  if (at < 0) return <Card className="champ-full" eyebrow="Reliability" title="No race result yet"><Empty>The breakdowns come with the race result.</Empty></Card>
  const teams = d.makers.flatMap(m => m.teams.map(t => ({ t, engine: m.engine.name })))
  const cars = teams.flatMap(x => x.t.rounds[at].filter(c => c != null).map(c => ({ c, team: x.t.team.name, engine: x.engine })))
  const out = cars.filter(x => broke(x.c)).sort((a, b) => Number(a.c.started) - Number(b.c.started) || a.c.laps - b.c.laps || a.c.driver.name.localeCompare(b.c.driver.name))
  const counts = d.rounds.map((_, i) => teams.flatMap(x => x.t.rounds[i]).reduce<ReliabilityCount>((n, c) => c && broke(c) ? { ...n, broke: n.broke + 1, [c.group]: n[c.group as Group] + 1 } : n, none))
  const top = Math.max(1, ...counts.map(c => c.broke)), early = out.filter(x => !x.c.started).length, unknown = cars.filter(x => x.c.outcome === 'no_cause')
  return <Card className="champ-full" eyebrow="Reliability" title={out.length ? `${out.length} of ${cars.length} cars broke down` : `None of the ${cars.length} cars broke down`} table={out.length > 0 && sheet(out, { Driver: x => x.c.driver.name, Team: x => teamDisplayName(x.team, d.season), Engine: x => x.engine, Cause: x => x.c.cause, Laps: x => x.c.laps, 'Started': x => x.c.started })}>
    <div className={two}>
      <section>
        <h3 className={h3}>What stopped them</h3>
        {out.length ? <ul>{out.map(({ c, team, engine }) => <li key={c.driver.id} className="gap-x-3.5 gap-y-0.5 grid grid-cols-[minmax(0,1.15fr)_minmax(0,.8fr)_minmax(0,.9fr)_104px] items-center min-h-11.5 border-t border-t-line text-[14px] upto-700:grid-cols-[minmax(0,1fr)_auto] upto-700:py-2.25">
          <span className="tint gap-2.25 flex items-center min-w-0 font-[650]" style={colour(team, d.season)}><i className={stripe}/><span className="truncate">{c.driver.name}</span></span>
          <span className="text-muted text-[13px] truncate upto-700:row-[2]" {...tip(`${engine} engine`)}>{teamDisplayName(team, d.season)}</span>
          <span className="gap-2.25 flex items-center font-[650] upto-700:justify-end"><i className={`size-3 flex-none rounded-[3px] ${GROUPS[c.group as Group].fill}`}/>{c.cause}</span>
          <span className="text-right text-muted text-[13px]">{when(c)}</span></li>)}</ul>
          : <p className="text-muted text-[14px]">Every car that stopped did so for another reason.</p>}
      </section>
      <section>
        <h3 className={h3}>Race by race in {d.season}<small className={h3Small}>breakdowns, this race in full colour</small></h3>
        <div className="gap-1.5 grid grid-cols-[repeat(var(--n),minmax(0,1fr))] h-60 upto-700:gap-0.75" style={{ '--n': d.rounds.length } as CSSProperties}>
          {d.rounds.map((r, i) => <Link key={r.round} to={`/analysis/${d.season}/reliability?race=${r.round}`} {...tip({ who: r.name, big: String(counts[i].broke), say: counts[i].broke === 1 ? 'breakdown' : 'breakdowns' })} aria-label={`${r.name}: ${plural(counts[i].broke, 'breakdown')}`}
            aria-current={i === at ? 'true' : undefined} className="group grid grid-rows-[minmax(0,1fr)_auto] text-muted text-center">
            <Column label={counts[i].broke ? String(counts[i].broke) : ''} count={counts[i]} of={1} max={top} className="opacity-45 transition-opacity duration-200 group-hover:opacity-80 group-aria-[current]:opacity-100"/>
            <span className="mt-2 text-[10.5px] group-aria-[current]:text-ink group-aria-[current]:font-bold"><span className="upto-700:hidden">{r.code}</span><span className="hidden upto-700:inline text-[9.5px]">{r.round}</span></span>
          </Link>)}
        </div>
        <Legend className="mt-5.5"/>
      </section>
    </div>
    <Method m={reliabilityRace} lead="Breakdowns only: crashes and punctures are not counted." notes={[
      early > 0 && ['Broke before the start', `${plural(early, 'car')} failed before the race began. Each counts as a start and a breakdown.`],
      unknown.length > 0 && ['No cause given', `${unknown.map(x => x.c.driver.name).join(', ')} retired with no cause in the results, so it is not counted as a breakdown.`],
    ]}/>
  </Card>
}
