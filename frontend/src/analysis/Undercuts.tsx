import type { CSSProperties } from 'react'
import { Method } from '../ui/Method'
import { undercuts } from '../methods/race'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, Loading } from '../ui/States'
import { colour } from '../championship/standings'
import { eventKey } from '../seasons/shared'
import type { UndercutSummary, UndercutPair } from '../api/types/event-undercuts'
import { Tyre, count } from './Tyre'
import { tip } from '../ui/tip'
import { sheet } from '../share/sheet'
import { Road, ShareBar, Works, type Try } from './StopRoad'

export const seconds = (v: number) => v.toFixed(1) + ' s'
export const signed = (v: number) => (Math.abs(v) < .05 ? '' : v > 0 ? '+' : '−') + Math.abs(v).toFixed(1) + ' s'
export const of = (k: number, n: number) => n ? `${k} of ${n}` : '–'

/** One race's undercuts and overcuts, drawn as the season's: the cars on the road, what stopping first is worth at this circuit, every pair. */
export function RaceUndercuts({ year, round, session }: { year: number; round: number; session: 'race' | 'sprint' }) {
  const state = useApi(signal => api.undercuts(eventKey(year, round), session, signal), [year, round, session])
  const d = state.status === 'ok' ? state.data : null, left = d && d.with_penalty > 0 && ['Pairs left out', `${count(d.with_penalty, 'pair')} in which a car served a penalty at its stop: the penalty decides it, not the undercut.`] as const
  return <Card className="champ-full" eyebrow={`Undercut and overcut · this ${session}`} title="Stop first, or stay out?" table={!!d?.pairs.length && pairsTable(d.pairs)}
    actions={d && d.pairs.length > 0 && <Works first={d.race.undercuts ? `${d.race.undercuts_worked} of ${d.race.undercuts}` : '–'} stay={d.race.overcuts ? `${d.race.overcuts_worked} of ${d.race.overcuts}` : '–'}/>}>
    {state.status === 'loading' ? <Loading shape="lanes" rows={8}/>
      : !d ? <Empty>{year < 2018 ? 'Undercuts are measured from 2018, when full lap data starts.' : 'Not measured for this session.'}</Empty>
      : <>
        {d.pairs.length > 0 ? <Road tries={d.pairs.map((p, i) => tryOf(p, i, year))}/> : <Empty>No two cars within 3 s stopped a few laps apart under green in this {session}.</Empty>}
        <div className={`mt-5 grid gap-11 upto-1000:gap-8 ${session === 'race' && d.pairs.length ? 'grid-cols-[minmax(0,.58fr)_minmax(0,1fr)] upto-1000:grid-cols-[minmax(0,1fr)]' : ''}`}>
          {session === 'race' && <Here u={d.circuit}/>}
          {d.pairs.length > 0 && <section><div className={`${pairRow} pb-2 text-[12px] text-muted items-end`}><h3 className="text-[15px] font-bold text-ink">Every pair<small className="ml-2 text-[12px] font-normal text-muted">stopped first</small></h3><span>stopped later</span><span {...tip({ who: 'Gap before and after', text: 'How far the first to stop was behind (+) or ahead (−) of the other car, before the first stop and after the second.' })}>gap before → after</span><span className="text-right" {...tip({ who: 'Made up', text: 'The seconds the first stop made up.' })}>made up</span></div>
            <ol>{d.pairs.map((p, i) => <Row key={i} p={p} year={year} i={i}/>)}</ol>
            <p className="mt-3 text-[12.5px] text-muted">Made up by stopping first in this {session}: <b className="font-[650] text-ink">{d.race.gain_s != null ? signed(d.race.gain_s) : '–'}</b>, the middle of {count(d.race.pairs, 'pair')}.</p></section>}
        </div>
      </>}
    <Method m={undercuts} lead={d?.pairs.length ? 'Each car stands where it was behind the other when the first of the two stopped; a pale one did not come out ahead.' : undefined} notes={[left]}/>
  </Card>
}

const isUndercut = (p: UndercutPair) => p.kind === 'undercut'
/** The car behind and the car ahead of a pair. */
const sides = (p: UndercutPair) => isUndercut(p) ? [p.first, p.second] as const : [p.second, p.first] as const
const result = (p: UndercutPair) => `${isUndercut(p) ? 'Undercut' : 'Overcut'} ${p.worked ? 'worked' : 'failed'}`

function tryOf(p: UndercutPair, key: number, year: number): Try {
  const [behind, ahead] = sides(p), gap = Math.abs(p.gap_before_s)
  return { key, code: behind.code, ahead: ahead.code, gap, worked: p.worked, style: colour(behind.team.name, year),
    about: { who: `${behind.code}, ${gap.toFixed(1)} s behind ${ahead.code}`, side: isUndercut(p) ? 'stopped first' : 'stayed out', big: result(p), rows: [[`${p.first.code} stopped`, `lap ${p.first_lap}`], [`${p.second.code} stopped`, `lap ${p.second_lap}`], ['Made up by stopping first', signed(p.gain_s)]] } }
}

/** What both choices were worth at this circuit since 2018. */
function Here({ u }: { u: UndercutSummary }) {
  return <section><h3 className="mb-4 text-[15px] font-bold">At this circuit since 2018</h3>
    {!u.pairs ? <Empty>No pairs measured here yet.</Empty> : <><ol className="grid gap-3.5"><ShareBar wide label="Stopped first" s={{ k: u.undercuts_worked, n: u.undercuts }}/><ShareBar wide label="Stayed out" s={{ k: u.overcuts_worked, n: u.overcuts }}/></ol>
      <p className="mt-3.5 text-[12.5px] text-muted">How often each worked; the line marks half. Made up by stopping first: <b className="font-[650] text-ink">{u.gain_s != null ? signed(u.gain_s) : '–'}</b>, the middle of {count(u.pairs, 'pair')} in {count(u.races, 'race')}.</p></>}
  </section>
}

const pairRow = 'grid items-center gap-x-4 grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.15fr)_64px] upto-560:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] upto-560:gap-y-1'

function Car({ d, lap, compound, fresh, year }: { d: UndercutPair['first']; lap: number; compound?: string | null; fresh?: boolean | null; year: number }) {
  return <span className="gap-2 flex items-center"><span className="pace-team tint" style={colour(d.team.name, year)}><i/>{d.code}</span><Tyre compound={compound} used={fresh === false}/><small className="text-[12px] text-muted whitespace-nowrap">lap {lap}</small></span>
}

function Row({ p, year, i }: { p: UndercutPair; year: number; i: number }) {
  const [behind] = sides(p)
  return <li className={`${pairRow} min-h-12 py-1.5 border-t border-line text-[13px] tabular-nums`} style={{ '--i': Math.min(i, 24) } as CSSProperties}>
    <Car d={p.first} lap={p.first_lap} compound={p.first_compound} fresh={p.first_fresh} year={year}/><Car d={p.second} lap={p.second_lap} compound={p.second_compound} fresh={p.second_fresh} year={year}/>
    <span className="tint flex items-center gap-2.5" style={colour(behind.team.name, year)}><i className={`flex-none size-2.75 rounded-circle ${p.worked ? 'bg-(--series)' : 'border-[1.5px] border-quiet'}`}/><span>{signed(p.gap_before_s)} → {signed(p.gap_after_s)}<small className="block text-[12px] text-muted">{result(p)} · {behind.code} was behind</small></span></span>
    <b className="text-right">{signed(p.gain_s)}</b></li>
}

const pairsTable = (pairs: UndercutPair[]) => sheet(pairs, { 'Stopped first': p => p.first.code, Lap: p => p.first_lap, 'New tyres': p => p.first_compound, 'Stopped later': p => p.second.code, 'Later lap': p => p.second_lap, 'Later new tyres': p => p.second_compound,
  'Gap before (s, + = first stopper behind)': p => p.gap_before_s, 'Gap after (s)': p => p.gap_after_s, 'Made up by stopping first (s)': p => p.gain_s, Result: result })
