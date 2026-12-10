import type { CSSProperties } from 'react'
import { Card } from '../ui/Card'
import { Empty } from '../ui/States'
import { Method } from '../ui/Method'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import type { EventRaceEvents } from '../api/types/event-race-events'
import type { PitStop } from '../api/types/event-pit-stops'
import type { Driver, Lap } from './RaceStoryViews'
import { Tyre, TYRE_CODES, TYRE_NAMES, count } from './Tyre'

const cls = (c: string | null) => 'c-' + (c && c in TYRE_CODES ? c.toLowerCase() : 'unknown')
const NEUTRAL: Record<string, string> = { sc: 'Safety car', vsc: 'Virtual safety car', red: 'Red flag' }

/** A driver's stints: runs of laps on one stint number. */
export const stintsOf = (d: Driver): Lap[][] =>
  [...new Set(d.laps.map(l => l.stint))].filter((s): s is number => s != null).map(s => d.laps.filter(l => l.stint === s))

/** Every driver's race as bars of stints across the laps: compound and laps written in, used sets hatched, neutralised laps shaded,
 *  the finishing place on the left, the tyre sequence and stop count on the right. */
export function StintChart({ drivers, ev, year }: { drivers: Driver[]; ev: EventRaceEvents | null; year: number }) {
  const laps = Math.max(1, ev?.laps ?? 0, ...drivers.map(d => d.laps.at(-1)?.lap ?? 0))
  const x = (l: number) => (l - 1) / laps * 100
  const cause = new Map((ev?.drivers ?? []).filter(r => r.cause).map(r => [r.driver.code, r]))
  const step = laps > 40 ? 10 : 5
  return <div className="sx-chart">
    <ol>{drivers.map((d, i) => {
      const st = stintsOf(d), out = cause.get(d.code), last = d.laps.at(-1)?.lap ?? 0
      return <li key={d.id} className="tint" style={{ ...colour(d.team, year, d.step), '--i': Math.min(i, 20) } as CSSProperties}>
        <span className="sx-pos">{out ? (out.cause_group === 'dsq' ? 'DSQ' : 'DNF') : 'P' + (i + 1)}</span>
        <span className="pace-team"><i/>{d.code}<small>{teamDisplayName(d.team, year)}</small></span>
        <span className="sx-row">
          {(ev?.neutral ?? []).filter(n => n.from_lap != null).map((n, k) => <i key={'n' + k} className={'sx-band sx-' + n.kind}
            style={{ left: `${x(n.from_lap!)}%`, width: `${((n.to_lap ?? n.from_lap!) - n.from_lap! + 1) / laps * 100}%` }}/>)}
          {st.map(s => { const n = s.length, c = s[0].compound
            return <span key={s[0].lap} className={'stint sx-stint ' + cls(c) + (s[0].fresh === false ? ' used' : '')}
              style={{ left: `${x(s[0].lap)}%`, width: `${(s.at(-1)!.lap - s[0].lap + 1) / laps * 100}%` }}
              title={`${d.code}: ${TYRE_NAMES[c ?? ''] ?? 'unknown tyre'}${s[0].fresh === false ? ' (used set)' : s[0].fresh ? ' (new set)' : ''}, laps ${s[0].lap}–${s.at(-1)!.lap} (${count(n, 'lap')})`}>
              {n >= 4 && <em className="stint-n">{n >= 9 ? `${TYRE_CODES[c ?? ''] ?? '?'} · ${n}` : n}</em>}</span> })}
          {out && out.cause_group !== 'dns' && <span className="sx-out" style={{ left: `${x(last + 1)}%` }} title={`${d.code} out on lap ${last + 1}: ${out.cause}`}>× {out.cause_group === 'dsq' ? 'disqualified' : 'retired'}</span>}
        </span>
        <span className="sx-seq">{st.map(s => <Tyre key={s[0].lap} compound={s[0].compound} used={s[0].fresh === false}/>)}</span>
        <b className="sx-nstops">{count(st.length - 1, 'stop')}</b>
      </li>
    })}</ol>
    <div className="sx-axis"><span/><span/><span className="sx-row-axis">{Array.from({ length: Math.floor(laps / step) + 1 }, (_, k) => Math.max(1, k * step)).map(l =>
      <small key={l} style={{ left: `${x(l)}%` }}>{l}</small>)}</span><span/><span/></div>
  </div>
}

export const StintLegend = ({ ev }: { ev: EventRaceEvents | null }) => <p className="pace-legend">
  {Object.keys(TYRE_NAMES).map(k => <span key={k}><Tyre compound={k}/></span>)}<span><Tyre compound="MEDIUM" used/> used set</span>
  {(['sc', 'vsc', 'red'] as const).filter(k => ev?.neutral.some(n => n.kind === k)).map(k => <span key={k}><i className={'sx-key sx-' + k}/>{NEUTRAL[k]}</span>)}
  <span className="pit-n">bar length: laps on that set · finishing order</span></p>

/** Every stop as a square stacked on its lap, amber when the field was neutralised (the cheap stops). */
export function StopTimeline({ stops, ev, laps, year }: { stops: PitStop[]; ev: EventRaceEvents | null; laps: number; year: number }) {
  if (!stops.length) return <Empty>No pit stops in this session.</Empty>
  const by = new Map<number, PitStop[]>()
  for (const s of stops) by.set(s.lap, [...(by.get(s.lap) ?? []), s])
  const tall = Math.max(...[...by.values()].map(v => v.length))
  const neutral = stops.filter(s => s.condition !== 'green').length
  const x = (l: number) => (l - 1) / laps * 100
  const step = laps > 40 ? 10 : 5
  return <>
    <div className="sx-stops" style={{ '--rows': Math.max(tall, 4) } as CSSProperties}>
      {(ev?.neutral ?? []).filter(n => n.from_lap != null).map((n, k) => <i key={k} className={'sx-band sx-' + n.kind}
        style={{ left: `${x(n.from_lap!)}%`, width: `${((n.to_lap ?? n.from_lap!) - n.from_lap! + 1) / laps * 100}%` }}/>)}
      {[...by].map(([lap, list]) => <span key={lap} className="sx-col" style={{ left: `${x(lap)}%`, width: `${100 / laps}%` }}>
        {list.map(s => <i key={s.driver.id + s.stop} className={'sx-sq' + (s.condition !== 'green' ? ' cheap' : '')}
          title={`Lap ${lap}: ${s.driver.code}, stop ${s.stop}${s.compound_to ? ` onto ${TYRE_NAMES[s.compound_to]?.toLowerCase() ?? s.compound_to}` : ''}${s.condition !== 'green' ? ` (${NEUTRAL[s.condition] ?? s.condition})` : ''}`}>
          <span className="tint" style={colour(s.driver.team.name, year)}/></i>)}</span>)}
    </div>
    <div className="sx-stops-axis">{Array.from({ length: Math.floor(laps / step) + 1 }, (_, k) => Math.max(1, k * step)).map(l =>
      <small key={l} style={{ left: `${x(l)}%` }}>{l}</small>)}</div>
    <p className="pace-legend"><span><i className="sx-sq-key cheap"/>under a safety car, VSC or red flag</span><span><i className="sx-sq-key"/>green flag</span>
      <span className="pit-n">{neutral} of {stops.length} stops made while the field was neutralised</span></p>
  </>
}

/** Drivers grouped by the order of compounds they ran: how many cars and the best finish on each plan. */
export function Families({ drivers, ev, year }: { drivers: Driver[]; ev: EventRaceEvents | null; year: number }) {
  const out = new Set((ev?.drivers ?? []).filter(r => r.cause).map(r => r.driver.code))
  const groups = new Map<string, { seq: (string | null)[]; cars: { d: Driver; pos: number }[] }>()
  drivers.forEach((d, i) => {
    const seq = stintsOf(d).map(s => s[0].compound), k = seq.join('>')
    if (!seq.length) return
    const g = groups.get(k) ?? { seq, cars: [] }
    g.cars.push({ d, pos: out.has(d.code) ? Infinity : i + 1 })
    groups.set(k, g)
  })
  const list = [...groups.values()].sort((a, b) => b.cars.length - a.cars.length || Math.min(...a.cars.map(c => c.pos)) - Math.min(...b.cars.map(c => c.pos)))
  return <ol className="sx-fam">{list.map(g => { const best = [...g.cars].sort((a, b) => a.pos - b.pos)[0]
    return <li key={g.seq.join('>')} title={g.cars.map(c => c.d.code + (Number.isFinite(c.pos) ? ` P${c.pos}` : ' DNF')).join(', ')}>
      <span className="sx-fam-seq">{g.seq.map((c, k) => <span key={k}>{k > 0 && <i>→</i>}<Tyre compound={c}/></span>)}</span>
      <small>{count(g.cars.length, 'car')}</small>
      <span className="sx-fam-best tint" style={colour(best.d.team, year, best.d.step)}>best <b>{Number.isFinite(best.pos) ? 'P' + best.pos : 'DNF'}</b> · {best.d.code}</span>
    </li> })}</ol>
}

/** Each team's typical time lost per green-flag stop at this race, quickest crew first. */
export function CrewLoss({ stops, year }: { stops: PitStop[]; year: number }) {
  const by = new Map<string, { team: string; losses: number[] }>()
  for (const s of stops) if (s.condition === 'green' && !s.long && s.loss_s != null) {
    const g = by.get(s.driver.team.id) ?? { team: s.driver.team.name, losses: [] }
    g.losses.push(s.loss_s); by.set(s.driver.team.id, g)
  }
  const med = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2 }
  const rows = [...by.values()].map(g => ({ team: g.team, v: med(g.losses), n: g.losses.length })).sort((a, b) => a.v - b.v)
  return <Card eyebrow="Pit crews" title="Time lost per stop">
    {!rows.length ? <Empty>No green-flag stops with a measured loss.</Empty> : <ol className="pit-crews sx-crews">{rows.map((r, i) =>
      <li key={r.team} className="tint" style={colour(r.team, year)}>
        <span className="pace-team"><i/>{teamDisplayName(r.team, year)}</span>
        <span className="tg-track"><span className="tg-bar" style={{ left: 0, width: `${r.v / rows.at(-1)!.v * 100}%` }}/></span>
        <span className={'fl-num' + (i === 0 ? ' fl-best' : '')}>{i === 0 ? r.v.toFixed(1) + ' s' : '+' + (r.v - rows[0].v).toFixed(1) + ' s'}</span>
        <small>{count(r.n, 'stop')}</small>
      </li>)}</ol>}
    <Method>Each team’s median time lost per green-flag stop at this race (the in-lap and out-lap against the cars that did not stop; long
      stops left out). First row: the time lost; the rest: seconds more than the quickest crew.</Method>
  </Card>
}
