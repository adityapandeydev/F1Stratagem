import { useState, type CSSProperties } from 'react'
import { Method } from '../ui/Method'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, Loading } from '../ui/States'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { eventKey } from '../seasons/shared'
import type { RaceSummary } from '../api/types/season-races'
import type { StintWear } from '../api/types/event-tyre-wear'
import type { SeasonWear } from '../api/types/season-tyre-wear'
import { PickRace, SessionSwitch } from './RaceStory'
import { Tyre, count } from './Tyre'
import { Segments } from '../championship/Segments'
import { CompoundCards, RaceGrid, StintDots } from './TyresViews'

const tgBar = 'inset-y-px rounded-sm absolute bg-(color:--series)'
const wearWhisker = 'top-[50%] border-t-[1.5px] border-t-ink absolute h-0 opacity-55'
const tyEndsSpan = 'first:text-[#2f9e57] [&&]:last:text-[#d9822b]'

/** 80 % interval: 1.28 standard errors either side. */
const Z = 1.2816
const rate = (v: number) => v.toFixed(3) + ' s'
const signed = (v: number) => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(3) + ' s'

const METHOD = 'Each stint’s clean laps (green flag, 2 s clear of the car ahead, no pit laps) with the race’s lap-by-lap effect taken off: ' +
  'the fuel burning off and the track rubbering in, the same for every car on the same lap. What is left grows with tyre age; its slope is ' +
  'the time lost per lap of tyre age. A race whose cars all stopped at about the same time cannot tell tyre wear from fuel, and is not measured.'

/** Tyre degradation: a season's teams and drivers against each race's rate, or one race's every stint. */
export function Tyres({ year, round, races }: { year: number; round?: number; races: RaceSummary[] }) {
  const [session, setSession] = useState<'Race' | 'Sprint'>('Race')
  if (!round) return <><SeasonTyres year={year}/><PickRace year={year} view="tyres" races={races}/></>
  return <RaceTyres key={round + session} year={year} round={round} session={session === 'Race' ? 'race' : 'sprint'}
    switcher={<SessionSwitch race={races.find(r => r.event.round === round)} session={session} set={setSession}/>}/>
}

function RaceTyres({ year, round, session, switcher }: { year: number; round: number; session: 'race' | 'sprint'; switcher: React.ReactNode }) {
  const [view, setView] = useState<'Chart' | 'List'>('Chart')
  const state = useApi(signal => api.tyreWear(eventKey(year, round), session, signal), [year, round, session])
  if (state.status === 'loading') return <Loading/>
  if (state.status === 'error') return <Card className="champ-full" title="Tyre degradation" actions={switcher}><Empty>{year < 2018
    ? 'Tyre degradation is measured from 2018, when full lap data starts.' : 'No tyre degradation for this session.'}</Empty></Card>
  const d = state.data
  if (d.reason) return <Card className="champ-full" title="Tyre degradation" actions={switcher}><Empty>Not measured: {d.reason}.</Empty>
    <Method>{METHOD}</Method></Card>
  const lo = Math.min(0, ...d.stints.map(s => s.rate_s - Z * s.se_s))
  const hi = Math.max(.05, ...d.stints.map(s => s.rate_s + Z * s.se_s))
  const x = (v: number) => (v - lo) / (hi - lo) * 100
  const by = d.compounds.map(c => ({ c, stints: d.stints.filter(s => s.compound === c.compound) })).filter(g => g.stints.length)
  return <>
    <Card className="champ-full" eyebrow="Tyre degradation" title="Time lost per lap of tyre age" actions={switcher}>
      <CompoundCards compounds={d.compounds} stints={d.stints} year={year}/>
      <Method>{METHOD} Each compound’s figure comes from all its laps together. Number: the compound’s rate for the race; white line: that rate;
        thin lines: each stint measured on its own, from its first lap of tyre age (seconds slower than at that point), in the team’s colour.
        Each card has its own vertical scale (a wet race can move one compound by tens of seconds and another by a fraction): compare the numbers.</Method>
    </Card>
    <Card className="champ-full" eyebrow="Stints" title="Every stint on its own" actions={by.length > 0 && <Segments label="View" options={['Chart', 'List'] as const} value={view} change={setView}/>}>
      {by.length > 0 && view === 'Chart' ? <>
        <p className="pace-legend">{d.compounds.map(c => <span key={c.compound}><Tyre compound={c.compound}/> race rate {rate(c.rate_s)}</span>)}
          <span className="pit-n">dot size: clean laps in the stint · paler dot: a used set · whisker: 80 % interval · dashed line: the race rate · drivers easiest on the tyres first, figure on the right: against the race rate, laps weighted</span></p>
        <StintDots stints={d.stints} compounds={d.compounds} year={year}/>
      </> : !by.length ? <Empty>No stint had {6} clean laps over at least 5 laps of tyre age, so none is measured on its own.</Empty>
        : by.map(g => <section key={g.c.compound} className="wear-group">
          <h3 className="mb-2 gap-2.5 flex items-center text-[14px]"><Tyre compound={g.c.compound}/> <small className="text-muted font-medium text-[12px]">race rate {rate(g.c.rate_s)} per lap</small></h3>
          <ol className="wear-list gap-1.25 grid">{g.stints.map((s, i) => <StintRow key={s.driver.id + s.stint} s={s} year={year} x={x} zero={x(g.c.rate_s)} i={i}/>)}</ol>
        </section>)}
      <Method>Bar: seconds lost per lap of tyre age; whisker: 80 % interval; line: the race’s rate on that compound. Stints need 6 clean
        laps over at least 5 laps of tyre age. A hatched label is a used set. Below zero: the car got quicker as the tyre aged (a drying track,
        or a driver who was saving the tyres early in the stint).</Method>
    </Card>
  </>
}

function StintRow({ s, year, x, zero, i }: { s: StintWear; year: number; x: (v: number) => number; zero: number; i: number }) {
  const a = x(Math.min(0, s.rate_s)), b = x(Math.max(0, s.rate_s))
  return <li className="tint" style={{ ...colour(s.driver.team.name, year), '--i': Math.min(i, 24) } as CSSProperties}>
    <span className="pace-team"><i/>{s.driver.code}<small>{teamDisplayName(s.driver.team.name, year)}</small></span>
    <Tyre compound={s.compound} used={s.fresh_tyre === false}/>
    <small className="wear-laps">laps {s.first_lap}–{s.last_lap} · age {s.age_from}–{s.age_to} · {s.laps} clean</small>
    <span className="rounded-[5px] relative h-2.5 bg-[color-mix(in_srgb,var(--line)_45%,transparent)]" title={`${rate(s.rate_s)} per lap, 80 % interval ${rate(s.rate_s - Z * s.se_s)} to ${rate(s.rate_s + Z * s.se_s)}`}>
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
  if (state.status === 'loading') return <Loading/>
  if (state.status === 'error') return <Card className="champ-full" title="Tyre degradation"><Empty>{year < 2018
    ? 'Tyre degradation is measured from 2018, when full lap data starts.' : 'No tyre degradation of this season measured yet.'}</Empty></Card>
  const d = state.data
  const span = Math.max(.005, ...[...d.teams, ...d.drivers].map(w => Math.abs(w.vs_s) + Z * w.se_s))
  return <>
    <div className="pace-pair">
      <Card eyebrow="Teams" title="Easier or harder on the tyres"><WearBars rows={d.teams} year={year} span={span}/><EasierHarder/></Card>
      <Card eyebrow="Drivers" title="Easiest and hardest"><WearBars rows={d.drivers} year={year} span={span}/><EasierHarder/></Card>
    </div>
    <p className="dir-foot wear-foot">Each stint’s time lost per lap of tyre age against the race’s rate on the same compound, stints pooled over the
      season (longer stints count more). Left of the line: easier on the tyres. Whisker: 80 % interval from how much the stints scatter.
      Dry tyres only; races that could not separate tyre wear from fuel are left out. {METHOD}</p>
    <Card className="champ-full" eyebrow="Races" title="Tyre wear race by race">
      <RaceGrid races={d.races}/>
      <Method>Seconds lost per lap of tyre age, each race and compound measured from all its stints together. {METHOD}</Method>
    </Card>
  </>
}

function WearBars({ rows, year, span }: { rows: SeasonWear[]; year: number; span: number }) {
  const x = (v: number) => 50 + v / span * 50
  return <ol className="pit-crews gap-1.5 grid">{rows.map(w => <li key={w.driver?.id ?? w.team.id} className="tint gap-3 grid grid-cols-[minmax(150px,1fr)_minmax(120px,1.4fr)_70px_90px] items-center text-[13px]" style={colour(w.team.name, year)}>
    <span className="pace-team"><i/>{w.driver ? w.driver.code : teamDisplayName(w.team.name, year)}{w.driver && <small>{teamDisplayName(w.team.name, year)}</small>}</span>
    <span className="overflow-visible rounded-[5px] relative h-2.5 bg-[color-mix(in_srgb,var(--line)_45%,transparent)] after:left-[50%] after:-inset-y-0.5 after:absolute after:bg-muted after:content-[''] after:w-px after:opacity-60" title={`80 % interval ${signed(w.vs_s - Z * w.se_s)} to ${signed(w.vs_s + Z * w.se_s)} per lap`}>
      <span className={tgBar} style={{ [w.vs_s < 0 ? 'right' : 'left']: '50%', width: `${Math.abs(w.vs_s) / span * 50}%` } as CSSProperties}/>
      <span className={wearWhisker} style={{ left: `${x(w.vs_s - Z * w.se_s)}%`, width: `${(2 * Z * w.se_s) / span * 50}%` }}/>
    </span>
    <span className="fl-num">{signed(w.vs_s)}</span>
    <small>{count(w.stints, 'stint')} · {count(w.races, 'race')}</small>
  </li>)}</ol>
}

const EasierHarder = () => <p className="mt-2.5 flex justify-between text-[11.5px] font-semibold"><span className={tyEndsSpan}>← easier on the tyres</span><span className={tyEndsSpan}>harder →</span></p>
