import { Frames } from '../ui/Frames'
import type { CSSProperties, ReactNode } from 'react'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { colour } from '../championship/standings'
import { raceDetails } from '../methods/race'
import type { EventRaceSummary, LapDriver, RaceEventDriver, SummaryLine, SummaryPenalty } from '../api/types/event-race-summary'
import { eventKey } from '../seasons/shared'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { Empty } from '../ui/States'
import { tip } from '../ui/tip'
import { barLeft, barRight } from './bar'
import { NEUTRAL, TONES } from './LapTape'
import { fmtLap } from './RaceStoryViews'
import { count, ordinal, TYRE_NAMES } from './Tyre'

const panel = 'min-w-0 px-5 py-4.5 rounded-[20px] border border-line bg-surface-2'
const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase()
const gap = (digits: number) => (l: SummaryLine, i: number) => l.value == null ? '' : i ? `+${l.value.toFixed(digits)}` : digits === 3 ? fmtLap(l.value) : `${l.value.toFixed(digits)} s`
const up = (l: SummaryLine) => <><span className="mr-1 text-[.8em]">▲</span>{l.value}</>

/** A driver in a list: the stick in the colour of their car, then their code. */
function Who({ d, year, small }: { d: LapDriver; year: number; small?: boolean }) {
  return <span className={`tint inline-flex items-center ${small ? 'gap-1.5' : 'gap-2.25'}`} style={colour(d.team.name || undefined, year)}><i className={`flex-none w-0.75 rounded-[2px] bg-(color:--series) ${small ? 'h-2.5' : 'h-3.75'}`}/>{d.code}</span>
}

/** The first three at something: the best large, the next two below it. */
function First({ label, lines, show, year, empty, note }: { label: string; lines: SummaryLine[]; show: (l: SummaryLine, i: number) => ReactNode; year: number; empty: string; note?: (l: SummaryLine) => string | undefined }) {
  const about = (l: SummaryLine) => { const foot = note?.(l); return foot ? tip({ who: l.driver.code, foot }) : {} }
  return <div className="tint min-w-0 px-3.75 py-3.25 rounded-[16px] border border-line bg-[radial-gradient(ellipse_120%_110%_at_100%_0,color-mix(in_srgb,var(--series)_17%,transparent),transparent_62%)] bg-surface-2" style={colour(lines[0]?.driver.team.name, year)}>
    <small className="block text-[10.5px] font-bold tracking-[.1em] uppercase text-muted">{label}</small>
    {!lines.length ? <p className="mt-2 text-[13px] text-muted">{empty}</p> : lines.map((l, i) => i === 0
      ? <p key={i} className="mt-1 mb-1.75 gap-2 flex items-baseline text-[21px] font-[750]" {...about(l)}><Who d={l.driver} year={year}/><span className="ml-auto text-[13px] font-medium text-muted text-right tabular-nums">{show(l, i)}</span></p>
      : <p key={i} className="py-0.5 gap-2 flex items-center text-[12.5px]" {...about(l)}><Who d={l.driver} year={year} small/><span className="ml-auto text-muted text-right tabular-nums">{show(l, i)}</span></p>)}
  </div>
}

const STEP = { 1: 'h-61.5 order-2', 2: 'h-46.5 order-1', 3: 'h-37.5 order-3' } as const
function Step({ d, year }: { d: RaceEventDriver; year: number }) {
  const n = d.finish as 1 | 2 | 3
  return <li className={`tint relative pt-3.75 gap-px grid content-start justify-items-center rounded-t-[16px] border border-b-0 border-line bg-[linear-gradient(180deg,color-mix(in_srgb,var(--series)_34%,transparent),transparent)] before:content-[''] before:absolute before:inset-x-4.5 before:top-0 before:h-0.75 before:rounded-b-[3px] before:bg-(color:--series) ${STEP[n]}`} style={colour(d.driver.team.name, year)}>
    <span className="text-[44px] font-extralight tracking-[-.04em] leading-[1.05]">{n}</span><b className="text-[19px]">{d.driver.code}</b>
    <small className="px-1 text-[12px] text-center text-muted">{d.pit_lane_start ? 'from the pit lane' : d.grid ? `started ${ordinal(d.grid)}` : ''}</small></li>
}

const penalty = (p: SummaryPenalty): [badge: string, words: string] => {
  switch (p.kind) {
    case 'time': return [p.seconds ? `+${p.seconds} s` : 'time', 'Time penalty']
    case 'drive_through': return ['drive', 'Drive-through']
    case 'stop_go': return [p.seconds ? `${p.seconds} s stop` : 'stop', 'Stop-and-go']
    case 'black_flag': return ['black flag', 'Disqualified']
    case 'damage_flag': return ['repairs', 'Black and orange flag, a damaged car']
    case 'reprimand': return ['reprimand', 'Reprimand']
    case 'grid': return [p.places ? count(p.places, 'place') : 'grid', 'Grid penalty']
    case 'back_of_grid': return ['last row', 'Started from the back of the grid']
    case 'pit_lane_start': return ['pit lane', 'Started from the pit lane']
  }
  return [p.kind.replaceAll('_', ' '), '']
}

/** One race or sprint in figures: the podium, who was first at what, the start, who did not finish and the penalties. */
export function RaceSummaryCard({ year, round, session }: { year: number; round: number; session: 'race' | 'sprint' }) {
  const state = useApi(signal => api.raceSummary(eventKey(year, round), session, signal), [year, round, session])
  if (state.status === 'loading') return <Frames of="race-details" year={year}/>
  if (state.status === 'error') return <Card className="champ-full" eyebrow="Race summary" title="The details"><Empty>Not measured for this {session}.</Empty></Card>
  const d = state.data, laps = Math.max(1, d.laps ?? 0)
  const counts: [number, string][] = [[d.starters, 'started'], [d.finished, 'finished'], [d.passes, d.passes === 1 ? 'pass on track' : 'passes on track'], [d.stops, d.stops === 1 ? 'pit stop' : 'pit stops'], [d.penalties.length, d.penalties.length === 1 ? 'penalty' : 'penalties']]
  const pole = d.pole?.kind ?? 'pole'
  const laps1 = (l: SummaryLine) => l.lap == null ? undefined : `on lap ${l.lap}`
  return <Card className={`champ-full ${TONES}`} eyebrow="Race summary" title="The details">
    <div className="gap-5.5 grid grid-cols-[minmax(0,330px)_minmax(0,1fr)] items-end upto-1100:grid-cols-1">
      {d.podium.length ? <ol className="gap-2.5 grid grid-cols-[1fr_1.12fr_1fr] items-end upto-1100:order-2 upto-1100:w-full upto-1100:max-w-105 upto-1100:mx-auto" aria-label="Podium">{d.podium.map(r => <Step key={r.driver.id} d={r} year={year}/>)}</ol> : <Empty>No classification yet.</Empty>}
      <div className="mb-4.5 gap-2.5 grid grid-cols-4 upto-900:grid-cols-2 upto-1100:mb-0">
        <First label={pole === 'grid' ? 'First on the grid' : 'Pole'} lines={d.pole?.lines ?? []} year={year} empty="No qualifying result." note={l => pole === 'started first' && l.value != null ? 'moved back on the grid by a penalty' : undefined}
          show={(l, i) => pole === 'pole' ? gap(3)(l, i) || (l.place ? `P${l.place}` : '') : pole === 'grid' ? ordinal(l.place ?? 0) : i ? `${l.value == null ? 'quickest' : fmtLap(l.value)}, moved back` : `${ordinal(l.place ?? 0)} quickest`}/>
        <First label="Fastest lap" lines={d.fastest} year={year} empty="No timed laps." show={gap(3)} note={laps1}/>
        <First label="Most laps led" lines={d.led} year={year} empty="No lap positions." show={(l, i) => i ? l.value : count(l.value ?? 0, 'lap')}/>
        <First label="Longest stint" lines={d.stints} year={year} empty="No tyre data." show={(l, i) => i ? l.value : count(l.value ?? 0, 'lap')} note={l => l.compound ? `on ${(TYRE_NAMES[l.compound] ?? l.compound).toLowerCase()}s` : undefined}/>
        <First label="Grid to finish" lines={d.moved} year={year} empty="Nobody gained a place." show={up} note={l => l.place ? `finished ${ordinal(l.place)}` : undefined}/>
        <First label="Passes on track" lines={d.passers} year={year} empty="No passes on track." show={l => l.value}/>
        <First label="Quickest pit lane" lines={d.pit_lane} year={year} empty="No pit stops." show={gap(2)} note={laps1}/>
        <div className="min-w-0 px-3.75 py-3.25 rounded-[16px] border border-line bg-[radial-gradient(ellipse_120%_110%_at_100%_0,color-mix(in_srgb,var(--sc)_17%,transparent),transparent_62%)] bg-surface-2">
          <small className="block text-[10.5px] font-bold tracking-[.1em] uppercase text-muted">Interruptions</small>
          <ul className="mt-2.25 gap-1.75 grid text-[13px]">{(['sc', 'vsc', 'red'] as const).map(k => <li key={k} className={`gap-2.25 flex items-center ${d[k] ? '' : 'text-muted'}`}><i className={`flex-none size-3.75 rounded-[4px] ${d[k] ? '' : 'opacity-35'}`} style={{ background: `var(--${k})` }}/>{NEUTRAL[k]}<b className="ml-auto">{d[k]}</b></li>)}</ul>
        </div>
      </div>
    </div>
    <dl className="mb-4.5 flex flex-wrap rounded-b-[16px] border border-line bg-surface-2 upto-1100:order-3 upto-700:grid upto-700:grid-cols-2">{counts.map(([n, what], i) => <div key={what} className={`flex-1 px-4.5 py-3 flex flex-row-reverse justify-end items-baseline gap-1.75 whitespace-nowrap ${i ? 'border-l border-line upto-700:odd:border-l-0' : ''}`}>
      <dt className="text-[12.5px] text-muted">{what}</dt><dd className="text-[22px] font-light tracking-[-.02em] tabular-nums">{n}</dd></div>)}</dl>
    <div className="gap-3.5 grid grid-cols-[1.05fr_1fr_1.1fr] items-start *:h-full upto-1000:grid-cols-1">
      <StartPanel d={d} year={year}/><OutPanel d={d} year={year} laps={laps}/>
      <section className={panel}><Heading title="Penalties" say={d.penalties.length || undefined}/>
        {!d.penalties.length ? <Empty>No penalties.</Empty> : <ol>{d.penalties.map((p, i) => { const [badge, words] = penalty(p)
          return <li key={i} className="py-1.75 gap-3 grid grid-cols-[54px_74px_minmax(0,1fr)] items-center min-h-12.5 border-t border-line first:border-t-0 text-[13px]">
            <b><Who d={p.driver} year={year}/></b><span className="px-1 py-1.5 rounded-[9px] text-center text-[12px] font-[750] whitespace-nowrap text-(color:--worse) bg-[color-mix(in_srgb,var(--worse)_15%,transparent)]">{badge}</span>
            <span>{[words, p.lap != null && `lap ${p.lap}`].filter(Boolean).join(', ')}{p.reason && <small className="block text-[12px] text-muted">{sentence(p.reason)}</small>}</span></li> })}</ol>}
      </section>
    </div>
    <Method m={raceDetails} c={{ session, warnings: d.warnings }}/>
  </Card>
}

const Heading = ({ title, say }: { title: string; say?: ReactNode }) => <h3 className="mb-3 gap-3 flex items-baseline justify-between text-[15px] font-bold">{title}{say != null && <small className="text-[12px] font-medium text-muted text-right">{say}</small>}</h3>

function StartPanel({ d, year }: { d: EventRaceSummary; year: number }) {
  const most = Math.max(1, ...d.start.map(s => Math.abs(s.gained)))
  return <section className={panel}><Heading title="The start" say="places won and lost on lap 1"/>
    {!d.start.length ? <Empty>Nobody won or lost a place.</Empty> : <ol>{d.start.map(s => { const won = s.gained > 0
      return <li key={s.driver.id} className="gap-2.5 grid grid-cols-[54px_72px_minmax(0,1fr)_40px] items-center h-8.5 text-[13px] font-[650]">
        <Who d={s.driver} year={year}/><small className="text-[12px] font-medium whitespace-nowrap text-muted tabular-nums">{s.pit_lane ? 'pit lane' : s.grid ?? '–'} → {s.lap1}</small>
        <span className="relative self-stretch" style={{ '--series': `var(--${won ? 'better' : 'worse'})` } as CSSProperties}><i className="absolute inset-y-0 left-1/2 border-l-[1.5px] border-quiet opacity-75"/>
          <span className={`${won ? barRight : barLeft} h-2.75`} style={{ [won ? 'left' : 'right']: '50%', width: `${Math.abs(s.gained) / most * 48}%` }}/></span>
        <span className={`text-right tabular-nums ${won ? 'text-(color:--better)' : 'text-(color:--worse)'}`}><span className="mr-1 text-[10px]">{won ? '▲' : '▼'}</span>{Math.abs(s.gained)}</span></li> })}</ol>}
  </section>
}

/** How far every car that stopped got, a dash for each stretch of the race it missed. */
function OutPanel({ d, year, laps }: { d: EventRaceSummary; year: number; laps: number }) {
  const stopped = d.out.filter(r => r.cause_group !== 'dns').length
  return <section className={panel}><Heading title="Out of the race" say={stopped ? `${stopped} of ${d.starters}` : undefined}/>
    {!d.out.length ? <Empty>Every starter finished.</Empty> : <><ol>{d.out.map(r => { const done = r.laps ?? 0
      const where = r.cause_group === 'dns' ? 'did not start' : r.cause_group === 'dsq' ? 'disqualified' : `lap ${Math.min(done + 1, laps)}`
      return <li key={r.driver.id} className="tint py-2.5 first:pt-0 border-t border-line first:border-t-0 text-[13px]" style={colour(r.driver.team.name, year)}>
        <p className="gap-3 flex items-baseline justify-between"><b><Who d={r.driver} year={year}/></b><span className="text-right">{r.cause && r.cause.toLowerCase() !== where && <b className="mr-1.5 font-[650]">{r.cause}</b>}<span className="text-muted">{where}</span></span></p>
        <div className="relative mt-2 mb-0.5 h-3 rounded-[5px] bg-[repeating-linear-gradient(90deg,var(--line)_0_5px,transparent_5px_10px)]"><i className="absolute inset-y-0 left-0 rounded-[5px] bg-[linear-gradient(90deg,color-mix(in_srgb,var(--series)_28%,transparent),var(--series))]" style={{ width: `${Math.min(1, done / laps) * 100}%` }}/></div></li> })}</ol>
      <p className="mt-2 flex justify-between text-[12px] text-muted"><span>lap 1</span><span>the flag, lap {laps}</span></p></>}
  </section>
}
