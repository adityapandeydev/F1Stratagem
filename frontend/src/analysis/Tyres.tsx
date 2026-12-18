import { Hold } from '../motion/Hold'
import { Frames } from '../ui/Frames'
import { useState, type CSSProperties } from 'react'
import { Method } from '../ui/Method'
import { tyresRace, tyresRaces, tyresSeason, tyresStints } from '../methods/race'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty } from '../ui/States'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { eventKey } from '../seasons/shared'
import type { RaceSummary } from '../api/types/season-races'
import type { StintWear } from '../api/types/event-tyre-wear'
import { PickRace, SessionSwitch } from './RaceStory'
import { Tyre } from './Tyre'
import { Segments } from '../championship/Segments'
import { CompoundCards, RaceGrid, StintDots } from './TyresViews'
import { TyreWho } from './TyreWho'
import { compoundTable, stintWearTable } from './tables'
import { tip } from '../ui/tip'

const tgBar = 'inset-y-px rounded-sm absolute bg-(color:--series)'
const wearWhisker = 'top-[50%] border-t-[1.5px] border-t-ink absolute h-0 opacity-55'

/** 80 % interval: 1.28 standard errors either side. */
const Z = 1.2816
const rate = (v: number) => v.toFixed(3) + ' s'
const signed = (v: number) => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(3) + ' s'

/** Tyre degradation: a season's teams and drivers against each race's rate, or one race's every stint. */
export function Tyres({ year, round, races }: { year: number; round?: number; races: RaceSummary[] }) {
  const [session, setSession] = useState<'Race' | 'Sprint'>('Race')
  return <Hold id={!round ? 'season' : `${year}-${round}-${session}`}>{!round
    ? <><SeasonTyres year={year}/><PickRace year={year} view="tyres" races={races}/></>
    : <RaceTyres year={year} round={round} session={session === 'Race' ? 'race' : 'sprint'}
    switcher={<SessionSwitch race={races.find(r => r.event.round === round)} session={session} set={setSession}/>}/>}</Hold>
}

function RaceTyres({ year, round, session, switcher }: { year: number; round: number; session: 'race' | 'sprint'; switcher: React.ReactNode }) {
  const [view, setView] = useState<'Chart' | 'List'>('Chart')
  const state = useApi(signal => api.tyreWear(eventKey(year, round), session, signal), [year, round, session])
  if (state.status === 'loading') return <Frames of="tyres-race" year={year}/>
  if (state.status === 'error') return <Card className="champ-full" title="Tyre degradation" actions={switcher}><Empty>{year < 2018
    ? 'Tyre degradation is measured from 2018, when full lap data starts.' : 'No tyre degradation for this session.'}</Empty></Card>
  const d = state.data
  if (d.reason) return <Card className="champ-full" title="Tyre degradation" actions={switcher}><Empty>Not measured: {d.reason}.</Empty>
    <Method m={tyresSeason}/></Card>
  const lo = Math.min(0, ...d.stints.map(s => s.rate_s - Z * s.se_s))
  const hi = Math.max(.05, ...d.stints.map(s => s.rate_s + Z * s.se_s))
  const x = (v: number) => (v - lo) / (hi - lo) * 100
  const by = d.compounds.map(c => ({ c, stints: d.stints.filter(s => s.compound === c.compound) })).filter(g => g.stints.length)
  return <>
    <Card className="champ-full" eyebrow="Tyre degradation" title="Time lost per lap of tyre age" table={compoundTable(d)} actions={switcher}>
      <CompoundCards compounds={d.compounds} stints={d.stints} year={year}/>
      <Method m={tyresRace}/>
    </Card>
    <Card className="champ-full" eyebrow="Stints" title="Every stint on its own" table={view === 'Chart' ? stintWearTable(d) : undefined} actions={by.length > 0 && <Segments label="View" options={['Chart', 'List'] as const} value={view} change={setView}/>}>
      {by.length > 0 && view === 'Chart' ? <>
        <p className="pace-legend">{d.compounds.map(c => <span key={c.compound}><Tyre compound={c.compound}/> race rate {rate(c.rate_s)}</span>)}
          <span className="pit-n">dot size: clean laps in the stint · paler dot: a used set · whisker: 80 % interval · dashed line: the race rate · drivers easiest on the tyres first, figure on the right: against the race rate, laps weighted</span></p>
        <StintDots stints={d.stints} compounds={d.compounds} year={year}/>
      </> : !by.length ? <Empty>No stint had {6} clean laps over at least 5 laps of tyre age, so none is measured on its own.</Empty>
        : by.map(g => <section key={g.c.compound} className="wear-group">
          <h3 className="mb-2 gap-2.5 flex items-center text-[14px]"><Tyre compound={g.c.compound}/> <small className="text-muted font-medium text-[12px]">race rate {rate(g.c.rate_s)} per lap</small></h3>
          <ol className="wear-list gap-1.25 grid">{g.stints.map((s, i) => <StintRow key={s.driver.id + s.stint} s={s} year={year} x={x} zero={x(g.c.rate_s)} i={i}/>)}</ol>
        </section>)}
      <Method m={tyresStints}/>
    </Card>
  </>
}

function StintRow({ s, year, x, zero, i }: { s: StintWear; year: number; x: (v: number) => number; zero: number; i: number }) {
  const a = x(Math.min(0, s.rate_s)), b = x(Math.max(0, s.rate_s))
  return <li className="tint" style={{ ...colour(s.driver.team.name, year), '--i': Math.min(i, 24) } as CSSProperties}>
    <span className="pace-team"><i/>{s.driver.code}<small>{teamDisplayName(s.driver.team.name, year)}</small></span>
    <Tyre compound={s.compound} used={s.fresh_tyre === false}/>
    <small className="wear-laps">laps {s.first_lap}–{s.last_lap} · age {s.age_from}–{s.age_to} · {s.laps} clean</small>
    <span className="rounded-[5px] relative h-2.5 bg-[color-mix(in_srgb,var(--line)_45%,transparent)]" {...tip({ who: s.driver.code, side: `laps ${s.first_lap}–${s.last_lap}`, big: rate(s.rate_s), say: 'a lap', range: { at: s.rate_s, lo: s.rate_s - Z * s.se_s, hi: s.rate_s + Z * s.se_s }, foot: `80 % range: ${rate(s.rate_s - Z * s.se_s)} to ${rate(s.rate_s + Z * s.se_s)}` })}>
      <span className={tgBar} style={{ left: `${a}%`, width: `${b - a}%` }}/>
      <span className={wearWhisker} style={{ left: `${x(s.rate_s - Z * s.se_s)}%`, width: `${x(s.rate_s + Z * s.se_s) - x(s.rate_s - Z * s.se_s)}%` }}/>
      <span className="-inset-y-0.75 absolute w-[1.5px] bg-muted" style={{ left: `${zero}%` }}/>
    </span>
    <span className="fl-num">{rate(s.rate_s)}</span>
    <small className="fl-num">{signed(s.vs_compound_s)}</small>
  </li>
}

function SeasonTyres({ year }: { year: number }) {
  const state = useApi(signal => api.seasonTyreWear(year, signal), [year])
  if (state.status === 'loading') return <Frames of="tyres" year={year}/>
  if (state.status === 'error') return <Card className="champ-full" title="Tyre degradation"><Empty>{year < 2018
    ? 'Tyre degradation is measured from 2018, when full lap data starts.' : 'No tyre degradation of this season measured yet.'}</Empty></Card>
  const d = state.data
  const span = Math.max(.005, ...[...d.teams, ...d.drivers].map(w => Math.abs(w.vs_s) + Z * w.se_s))
  return <>
    <div className="pace-pair mb-(--section-gap)">
      <TyreWho eyebrow="Teams" title="Easier or harder on the tyres" rows={d.teams} year={year} span={span}/>
      <TyreWho eyebrow="Drivers" title="Easiest and hardest" rows={d.drivers} year={year} span={span}/>
    </div>
    <Card className="champ-full" eyebrow="Races" title="Tyre wear race by race">
      <RaceGrid races={d.races}/>
      <Method m={tyresRaces}/>
    </Card>
  </>
}

