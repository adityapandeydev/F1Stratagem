import type { CSSProperties } from 'react'
import { Method } from '../ui/Method'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, Loading } from '../ui/States'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { eventKey } from '../seasons/shared'
import type { UndercutSummary, UndercutPair } from '../api/types/event-undercuts'
import { Tyre, count } from './Tyre'

const pitMedians = 'mb-3.5 gap-x-7 gap-y-3 flex flex-wrap'

const signed = (v: number) => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(1) + ' s'
const of = (k: number, n: number) => n ? `${k} of ${n}` : '–'

const RULE = 'A pair: two cars within 3 s of each other on the lap before the first one stops, the other stopping 1 to 5 laps later, ' +
  'every lap green, no long stops, neither stopping again. Undercut: the car behind stops first. Overcut: the car ahead stops first and the ' +
  'car behind stays out. It worked when the car that was behind came out ahead once both had stopped. Gain: seconds the first stop made up.'

function Summary({ u, label }: { u: UndercutSummary; label: string }) {
  return <div className="gap-0.5 grid">
    <span className="text-muted text-[10.5px] font-bold tracking-[.12em] uppercase">{label}</span>
    <strong className="text-[22px] tabular-nums">{u.gain_s != null ? signed(u.gain_s) : '–'}</strong>
    <small className="text-muted text-[12px]">{u.pairs ? <>to the first stopper · undercuts worked {of(u.undercuts_worked, u.undercuts)} · overcuts {of(u.overcuts_worked, u.overcuts)}
      {u.races > 1 ? ` · ${count(u.races, 'race')}` : ''}</> : 'no pairs'}</small>
  </div>
}

/** One race's undercuts and overcuts, with what an early stop gained at this circuit over the years. */
export function RaceUndercuts({ year, round, session }: { year: number; round: number; session: 'race' | 'sprint' }) {
  const state = useApi(signal => api.undercuts(eventKey(year, round), session, signal), [year, round, session])
  return <Card className="champ-full" eyebrow="Undercuts and overcuts" title="Who gained by stopping first">
    {state.status === 'loading' ? <Loading/>
      : state.status === 'error' ? <Empty>{year < 2018 ? 'Undercuts are measured from 2018, when full lap data starts.' : 'Not measured for this session.'}</Empty>
      : <>
        <div className={pitMedians}>
          <Summary u={state.data.race} label="This race"/>
          {session === 'race' && <Summary u={state.data.circuit} label="This circuit since 2018"/>}
        </div>
        {!state.data.pairs.length ? <Empty>No two cars within 3 s stopped a few laps apart under green in this {session}.</Empty>
          : <div className="tg-table-wrap"><table className="tg-table pit-table">
            <thead><tr><th>First · later</th><th>Laps</th><th>Gap before → after</th><th>Gain</th><th>Result</th></tr></thead>
            <tbody>{state.data.pairs.map((p, i) => <Row key={i} p={p} year={year} i={i}/>)}</tbody>
          </table></div>}
      </>}
    <Method>{RULE} Before and after: how far the first stopper was behind (+) or ahead (−) of the other car.</Method>
  </Card>
}

function Car({ d, compound, fresh, year }: { d: UndercutPair['first']; compound?: string | null; fresh?: boolean | null; year: number }) {
  return <span className="uc-car gap-2 flex items-center"><span className="pace-team tint" style={colour(d.team.name, year)}><i/>{d.code}</span><Tyre compound={compound} used={fresh === false}/></span>
}

function Row({ p, year, i }: { p: UndercutPair; year: number; i: number }) {
  const behind = p.kind === 'undercut' ? p.first.code : p.second.code
  return <tr style={{ '--i': Math.min(i, 24) } as CSSProperties}>
    <td className="uc-cars"><Car d={p.first} compound={p.first_compound} fresh={p.first_fresh} year={year}/>
      <Car d={p.second} compound={p.second_compound} fresh={p.second_fresh} year={year}/></td>
    <td className="fl-num">{p.first_lap} · {p.second_lap}</td>
    <td className="fl-num">{signed(p.gap_before_s)} → {signed(p.gap_after_s)}</td>
    <td className="fl-num">{signed(p.gain_s)}</td>
    <td><span className={'px-2 py-0.5 rounded-pill border border-line inline-block text-[11.5px] text-muted [&.uc-worked]:border-ink [&.uc-worked]:text-ink [&.uc-worked]:font-bold' + (p.worked ? ' uc-worked' : '')}>{p.kind === 'undercut' ? 'Undercut' : 'Overcut'} {p.worked ? 'worked' : 'failed'}</span>
      <small className="pit-note">{behind} was behind</small></td>
  </tr>
}

/** A season: each team's undercuts and overcuts, and what an early stop gained race by race. */
export function SeasonUndercuts({ year }: { year: number }) {
  const state = useApi(signal => api.seasonUndercuts(year, signal), [year])
  if (state.status === 'loading') return <Loading/>
  if (state.status === 'error') return null
  const d = state.data
  return <div className="pace-pair mt-(--section-gap)">
    <Card eyebrow="Undercuts and overcuts" title="By team">
      <div className={pitMedians}><Summary u={d.all} label={`${year} season`}/></div>
      <div className="tg-table-wrap"><table className="tg-table">
        <thead><tr><th>Team</th><th>Undercuts worked</th><th>Overcuts worked</th><th>Gain when first</th></tr></thead>
        <tbody>{d.teams.map(t => <tr key={t.team.id}>
          <td><span className="pace-team tint" style={colour(t.team.name, year)}><i/>{teamDisplayName(t.team.name, year)}</span></td>
          <td className="fl-num">{of(t.undercuts_worked, t.undercuts)}</td>
          <td className="fl-num">{of(t.overcuts_worked, t.overcuts)}</td>
          <td className="fl-num">{t.gain_s != null ? signed(t.gain_s) : '–'}<small className="pit-n"> · {count(t.first_stops, 'pair')}</small></td>
        </tr>)}</tbody>
      </table></div>
      <Method>{RULE} Gain when first: the team’s median over the pairs where its car stopped first (and how many).</Method>
    </Card>
    <Card eyebrow="Tracks" title="What stopping first gained, race by race">
      <div className="tg-table-wrap"><table className="tg-table">
        <thead><tr><th>Round</th><th>Pairs</th><th>Undercuts worked</th><th>Overcuts worked</th><th>Gain</th></tr></thead>
        <tbody>{d.races.map(r => <tr key={r.event_key}>
          <td className="fl-num">R{r.round}</td>
          <td className="fl-num">{r.summary.pairs || '–'}</td>
          <td className="fl-num">{of(r.summary.undercuts_worked, r.summary.undercuts)}</td>
          <td className="fl-num">{of(r.summary.overcuts_worked, r.summary.overcuts)}</td>
          <td className="fl-num">{r.summary.gain_s != null ? signed(r.summary.gain_s) : '–'}</td>
        </tr>)}</tbody>
      </table></div>
      <Method>Median seconds the first stop made up at each race. A dash: no two cars within 3 s stopped a few laps apart under green.</Method>
    </Card>
  </div>
}
