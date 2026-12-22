import { Frames } from '../ui/Frames'
import { useState } from 'react'
import { Method } from '../ui/Method'
import { mates } from '../methods/drivers'
import { getJson } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, ErrorState } from '../ui/States'
import { Segments } from '../championship/Segments'
import type { RaceSummary } from '../api/types/season-races'
import type { PairGap, SeasonTeammates } from '../api/types/season-teammates'
import { MateRaces } from './MateRaces'
import { MateSessions } from './MateSessions'
import { DuelCard, racesNeeded, ShortPairs, TugOfWar, type Unit } from './TeammatesViews'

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
    {!round && <>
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
    {round ? <MateSessions year={year} pairs={pairs} noPair={state.data.no_pair} round={round} unit={unit} keep={keep} controls={<>
        <Segments label="Unit" options={['Percent', 'Seconds'] as const} value={unit} change={setUnit}/><Segments label="Conditions" options={['All sessions', 'Dry only'] as const} value={cond} change={setCond}/></>}/>
      : <MateRaces year={year} pairs={pairs} rounds={rounds} races={races} unit={unit} how={how} keep={keep} controls={<>
        <Segments label="Unit" options={['Percent', 'Seconds'] as const} value={unit} change={setUnit}/><Segments label="Average" options={['Median', 'Mean'] as const} value={how} change={setHow}/>
        <Segments label="Conditions" options={['All sessions', 'Dry only'] as const} value={cond} change={setCond}/></>}/>}
  </>
}
