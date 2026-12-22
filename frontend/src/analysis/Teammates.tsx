import { Frames } from '../ui/Frames'
import { useState, type CSSProperties } from 'react'
import { Method } from '../ui/Method'
import { mateGaps, mates } from '../methods/drivers'
import { getJson } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, ErrorState } from '../ui/States'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { Segments } from '../championship/Segments'
import type { RaceSummary } from '../api/types/season-races'
import type { NoPair, PairGap, PairRace, SeasonTeammates, TeammatePair } from '../api/types/season-teammates'
import { MateRaces } from './MateRaces'
import { raceMissing, reason, sessionsFor } from './mateNotes'
import { DuelCard, fmt, noPairNote, racesNeeded, ShortPairs, TugOfWar, value, type Unit } from './TeammatesViews'
import { tip } from '../ui/tip'
import { surname } from './picked'

const tgCell = 'gap-1 text-center grid min-w-29.5 text-muted'


/** The Teammates view: every pair on one line, a duel card per pair, then the measured gaps session by session (season or one race). */
export function TeammatesView({ year, asOf, round, races }: { year: number; asOf?: string; round?: number; races: RaceSummary[] }) {
  const state = useApi(signal => getJson<SeasonTeammates>(`/api/v1/seasons/${year}/teammates${asOf ? '?as_of=' + asOf : ''}`, signal), [year, asOf])
  const [unit, setUnit] = useState<Unit>('Percent')
  const [how, setHow] = useState<'Median' | 'Mean'>('Median')
  const [cond, setCond] = useState<'All sessions' | 'Dry only'>('All sessions')
  const keep = (g: PairGap) => cond === 'All sessions' || g.condition === 'dry'
  if (state.status === 'loading') return <Frames of="teammates" year={year}/>
  if (state.status === 'error') return <Card className="champ-full" eyebrow="Teammates" title="Head to head">{state.error.status === 404
    ? <Empty>No races of {year} have results yet.</Empty> : <ErrorState message="The head-to-heads could not be loaded." retry={() => location.reload()}/>}</Card>
  const pairs = state.data.pairs
  if (!pairs.length) return <Card className="champ-full" eyebrow="Teammates" title="Head to head"><Empty>No teammates raced together in {year} yet.</Empty></Card>
  const rounds = [...new Set(pairs.flatMap(p => p.races.map(r => r.round)))].sort((a, b) => a - b)
  const need = racesNeeded(rounds.length)
  const regular = pairs.filter(p => p.races.length >= need), short = pairs.filter(p => p.races.length < need)
  return <>
    <TugOfWar pairs={pairs} noPair={state.data.no_pair} need={need} year={year} unit={unit} how={how} keep={keep}/>
    {round ? <div className="story-bar pace-controls">
        <label><span>Unit</span><Segments label="Unit" options={['Percent', 'Seconds'] as const} value={unit} change={setUnit}/></label>
        <label><span>Conditions</span><Segments label="Conditions" options={['All sessions', 'Dry only'] as const} value={cond} change={setCond}/></label>
      </div> : <>
    <div className="mt-(--section-gap) mb-2 gap-3 flex justify-between items-end flex-wrap">
        <div><p className="eyebrow">Duels</p><h2 className="text-[26px] font-bold tracking-[-.02em]">Round by round</h2></div>
        <div className="pace-controls gap-x-4.5 gap-y-3 flex flex-wrap items-end">
          <label><span>Unit</span><Segments label="Unit" options={['Percent', 'Seconds'] as const} value={unit} change={setUnit}/></label>
          <label><span>Average</span><Segments label="Average" options={['Median', 'Mean'] as const} value={how} change={setHow}/></label>
          <label><span>Conditions</span><Segments label="Conditions" options={['All sessions', 'Dry only'] as const} value={cond} change={setCond}/></label>
        </div>
      </div>
      <p className="pace-legend mb-3"><span><i className="rounded-[1.5px] w-1.5 h-3 bg-muted"/>qualifying gap (the deepest part both reached)</span><span><i className="size-2 rounded-circle border-[1.6px] border-ink bg-transparent"/>race-pace gap</span>
        <span>💧 a wet or mixed session</span><span><i className="rounded-[1.5px] w-2.5 h-1.25 bg-muted"/>who was ahead: qualifying row, race row (outlined: undecided)</span><span><i className="rounded-[3px] w-4.5 h-2.25 bg-transparent bg-[repeating-linear-gradient(135deg,color-mix(in_srgb,var(--muted)_70%,transparent)_0_2px,transparent_2px_5px)]"/>tally: undecided</span></p>
      <div className="gap-(--section-gap) grid grid-cols-[repeat(auto-fill,minmax(min(100%,420px),1fr))]">{regular.map(p => <DuelCard key={p.constructor.id + p.a.id + p.b.id} p={p} year={year} rounds={rounds} unit={unit} how={how} keep={keep}/>)}
        {short.length > 0 && <ShortPairs pairs={short} need={need} year={year}/>}</div>
      <Method m={mates}/>
    </>}
    {round ? <ThisRace year={year} pairs={pairs} noPair={state.data.no_pair} round={round} unit={unit} keep={keep}/>
      : <MateRaces year={year} pairs={pairs} rounds={rounds} races={races} unit={unit} how={how} keep={keep} controls={<>
        <Segments label="Unit" options={['Percent', 'Seconds'] as const} value={unit} change={setUnit}/><Segments label="Average" options={['Median', 'Mean'] as const} value={how} change={setHow}/>
        <Segments label="Conditions" options={['All sessions', 'Dry only'] as const} value={cond} change={setCond}/></>}/>}
  </>
}

// ---- pace gaps -------------------------------------------------------------------------

/** One race: every pair's gap in each session of the weekend. */
function ThisRace({ year, pairs, noPair, round, unit, keep }: { year: number; pairs: TeammatePair[]; noPair: NoPair[]; round: number; unit: Unit; keep: (g: PairGap) => boolean }) {
  return <Card className="champ-full pace-board gap-4.5 grid" eyebrow="Session detail" title="Pace gap to the teammate, this race">
    <p className="card-sub">Each pair in every session of the race weekend · unit and conditions as set above</p>
    <RaceGaps year={year} pairs={pairs} round={round} unit={unit} keep={keep}/>
    <Method m={mateGaps} notes={[...raceMissing(year, pairs, round, unit, keep), noPairNote(noPair.filter(n => n.round === round), year)]}/>
  </Card>
}

const surnames = (p: TeammatePair) => [surname(p.a.name), surname(p.b.name)] as const

/** A driver beside the sessions, with the shade their bars use. */
function DriverCell({ p, year, side, name }: { p: TeammatePair; year: number; side: 'a' | 'b'; name: string }) {
  return <td className={'whitespace-nowrap tg-driver-' + side}><span className="pace-team tint" style={colour(p.constructor.name, year, side === 'a' ? 0 : 1)}>
    {side === 'a' ? <>{name}<i/></> : <><i/>{name}</>}</span></td>
}

/** A bar from the middle towards the quicker driver, in that driver's shade. */
function GapBar({ v, scale, p, year, label, title }: { v: number | null; scale: number; p: TeammatePair; year: number; label?: string; title?: string }) {
  if (v == null) return <span className={`tg-cell tg-none ${tgCell}`} {...tip(title && { why: title })}>–</span>
  const [a, b] = surnames(p), aQuicker = v > 0
  const w = Math.min(50, Math.abs(v) / scale * 50)
  return <span className={'tg-cell gap-1 grid min-w-29.5 ' + (aQuicker ? 'to-a' : 'to-b')} {...tip({ duel: { a, b, to: v / scale, tones: [colour(p.constructor.name, year, 0), colour(p.constructor.name, year, 1)] }, say: `${aQuicker ? a : b} quicker by ${label}`, foot: title || undefined })}>
    <span className="rounded-[5px] relative h-2.5 bg-[color-mix(in_srgb,var(--line)_45%,transparent)] after:left-[50%] after:-inset-y-0.5 after:absolute after:bg-muted after:content-[''] after:w-px after:opacity-60"><span className="tint inset-y-px rounded-sm absolute bg-(color:--series)" style={{ ...colour(p.constructor.name, year, aQuicker ? 0 : 1),
      [aQuicker ? 'right' : 'left']: '50%', width: `${w}%` } as CSSProperties}/></span>
    <span className="tg-value text-[12px] text-muted [.tg-cell.to-a_&]:text-left [&&]:[.tg-cell.to-b_&]:text-right">{label}</span>
  </span>
}

/** One race: every pair's gap in each session, or why there is none. */
function RaceGaps({ year, pairs, round, unit, keep }: { year: number; pairs: TeammatePair[]; round: number; unit: Unit; keep: (g: PairGap) => boolean }) {
  const here = pairs.map(p => ({ p, r: p.races.find(r => r.round === round) })).filter((x): x is { p: TeammatePair; r: PairRace } => !!x.r)
  if (!here.length) return <Empty>No teammates raced together at this race.</Empty>
  const sessions = sessionsFor(here.flatMap(({ r }) => r.gaps))
  const scale = Math.max(...here.flatMap(({ r }) => r.gaps.filter(keep).map(g => Math.abs(value(g, unit) ?? 0))), unit === 'Percent' ? .3 : .2)
  return <div className="tg-table-wrap"><table className="tg-table">
    <thead><tr><th>Team</th><th className="tg-driver-a">Driver</th>{sessions.map(s => <th key={s.id} className="tg-session">{s.label}</th>)}<th>Teammate</th></tr></thead>
    <tbody>{here.map(({ p, r }) => { const [a, b] = surnames(p)
      return <tr key={p.constructor.id + p.a.id + p.b.id}>
        <td><span className="pace-team tint" style={colour(p.constructor.name, year)}><i/>{teamDisplayName(p.constructor.name, year)}</span></td>
        <DriverCell p={p} year={year} side="a" name={a}/>
        {sessions.map(s => { const g = r.gaps.find(x => x.session === s.id), v = g && keep(g) ? value(g, unit) : null
          return <td key={s.id}>{g && v != null
            ? <GapBar v={v} scale={scale} p={p} year={year} label={fmt(v, unit) + (g.segment ? ` · ${g.segment}` : '') + (g.condition !== 'dry' ? ' · wet' : '')}
              title={[g.condition !== 'dry' ? g.condition : '', g.laps_a != null ? `${g.laps_a} and ${g.laps_b} laps` : '', g.note].filter(Boolean).join(' · ')}/>
            : <span className={`tg-cell tg-none ${tgCell}`} {...tip({ who: g ? 'Hidden' : undefined, why: g ? 'A wet or mixed session: hidden by Dry only.' : reason(r, s.id) })}>{g ? 'wet' : '–'}</span>}</td> })}
        <DriverCell p={p} year={year} side="b" name={b}/>
      </tr> })}</tbody>
  </table>
  </div>
}
