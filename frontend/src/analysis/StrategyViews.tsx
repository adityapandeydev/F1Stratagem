import type { CSSProperties } from 'react'
import { Card } from '../ui/Card'
import { Empty } from '../ui/States'
import { Method } from '../ui/Method'
import { pitRace } from '../methods/race'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import type { EventRaceEvents } from '../api/types/event-race-events'
import type { PitStop } from '../api/types/event-pit-stops'
import type { Driver, Lap } from './RaceStoryViews'
import { Tyre, TYRE_CODES, TYRE_NAMES, count } from './Tyre'
import { tip } from '../ui/tip'

const sxBand = '-inset-y-0.5 absolute pointer-events-none [&.sx-sc]:bg-[rgb(255_214_10/16%)] [&&]:[&.sx-vsc]:bg-[rgb(255_159_10/14%)] [&&&]:[&.sx-red]:bg-[rgb(229_72_77/18%)]'
const sxAxisSpan = 'upto-900:[&:nth-child(4)]:hidden'
const smallStyle = 'absolute transform-[translateX(-50%)] text-muted text-[10.5px]'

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
  return <div>
    <ol className="gap-1 grid">{drivers.map((d, i) => {
      const st = stintsOf(d), out = cause.get(d.code), last = d.laps.at(-1)?.lap ?? 0
      return <li key={d.id} className="tint gap-2.5 grid grid-cols-[34px_minmax(110px,170px)_minmax(0,1fr)_auto_56px] items-center text-[13px] [&&]:upto-900:grid-cols-[34px_56px_minmax(0,1fr)_48px]" style={{ ...colour(d.team, year, d.step), '--i': Math.min(i, 20) } as CSSProperties}>
        <span className="text-muted text-[11px] font-bold">{out ? (out.cause_group === 'dsq' ? 'DSQ' : 'DNF') : 'P' + (i + 1)}</span>
        <span className="pace-team"><i className="bg-(color:--series)"/>{d.code}<small className="upto-900:hidden">{teamDisplayName(d.team, year)}</small></span>
        <span className="rounded-md relative h-5.5 bg-[color-mix(in_srgb,var(--line)_35%,transparent)]">
          {(ev?.neutral ?? []).filter(n => n.from_lap != null).map((n, k) => <i key={'n' + k} className={`${sxBand} sx-` + n.kind}
            style={{ left: `${x(n.from_lap!)}%`, width: `${((n.to_lap ?? n.from_lap!) - n.from_lap! + 1) / laps * 100}%` }}/>)}
          {st.map(s => { const n = s.length, c = s[0].compound
            return <span key={s[0].lap} className={'stint inset-y-0 rounded-[5px] border-2 border-surface bg-none absolute box-border bg-[color-mix(in_srgb,var(--compound)_78%,transparent)] text-[#0b0d12] text-[10px] font-bold grid items-center justify-items-center tracking-[.03em] [&.used]:bg-[repeating-linear-gradient(135deg,rgba(11,13,18,.42)_0_2px,transparent_2px_6px)] ' + cls(c) + (s[0].fresh === false ? ' used' : '')}
              style={{ left: `${x(s[0].lap)}%`, width: `${(s.at(-1)!.lap - s[0].lap + 1) / laps * 100}%` }}
              {...tip({ who: d.code, side: count(n, 'lap'), big: n > 1 ? `Laps ${s[0].lap}–${s.at(-1)!.lap}` : `Lap ${s[0].lap}`, tyre: { compound: c, used: s[0].fresh === false, text: `${TYRE_NAMES[c ?? ''] ?? 'Unknown tyre'}${s[0].fresh === false ? ', a used set' : s[0].fresh ? ', a new set' : ''}` } })}>
              {n >= 4 && <em className="px-1 rounded-[3px] relative z-1 not-italic leading-[14px] [.stint.used_&]:bg-(color:--compound)">{n >= 9 ? `${TYRE_CODES[c ?? ''] ?? '?'} · ${n}` : n}</em>}</span> })}
          {out && out.cause_group !== 'dns' && <span className="ml-1 top-[50%] absolute transform-[translateY(-50%)] text-[#e5484d] text-[11px] font-bold whitespace-nowrap" style={{ left: `${x(last + 1)}%` }} {...tip({ who: d.code, side: out.cause_group === 'dsq' ? 'disqualified' : 'retired', big: `Lap ${last + 1}`, say: out.cause ?? undefined })}>× {out.cause_group === 'dsq' ? 'disqualified' : 'retired'}</span>}
        </span>
        <span className="sx-seq gap-0.75 flex flex-wrap justify-end max-w-47.5 [&&]:upto-900:hidden">{st.map(s => <Tyre key={s[0].lap} compound={s[0].compound} used={s[0].fresh === false}/>)}</span>
        <b className="text-muted text-[11.5px] font-semibold text-right whitespace-nowrap">{count(st.length - 1, 'stop')}</b>
      </li>
    })}</ol>
    <div className="mt-1 gap-2.5 grid grid-cols-[34px_minmax(110px,170px)_minmax(0,1fr)_auto_56px] items-center text-[13px] [&&]:upto-900:grid-cols-[34px_56px_minmax(0,1fr)_48px]"><span className={sxAxisSpan}/><span className={sxAxisSpan}/><span className="relative h-3.5 upto-900:[&:nth-child(4)]:hidden">{Array.from({ length: Math.floor(laps / step) + 1 }, (_, k) => Math.max(1, k * step)).map(l =>
      <small className={smallStyle} key={l} style={{ left: `${x(l)}%` }}>{l}</small>)}</span><span className={sxAxisSpan}/><span className={sxAxisSpan}/></div>
  </div>
}

export const StintLegend = ({ ev }: { ev: EventRaceEvents | null }) => <p className="pace-legend">
  {Object.keys(TYRE_NAMES).map(k => <span key={k}><Tyre compound={k}/></span>)}<span><Tyre compound="MEDIUM" used/> used set</span>
  {(['sc', 'vsc', 'red'] as const).filter(k => ev?.neutral.some(n => n.kind === k)).map(k => <span key={k}><i className={'rounded-[3px] w-3.5 h-2.5 [&.sx-sc]:bg-[rgb(255_214_10/16%)] [&&]:[&.sx-vsc]:bg-[rgb(255_159_10/14%)] [&&&]:[&.sx-red]:bg-[rgb(229_72_77/18%)] sx-' + k}/>{NEUTRAL[k]}</span>)}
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
    <div className="mt-2 relative h-[calc(var(--rows)_*_14px_+_4px)]" style={{ '--rows': Math.max(tall, 4) } as CSSProperties}>
      {(ev?.neutral ?? []).filter(n => n.from_lap != null).map((n, k) => <i key={k} className={`${sxBand} sx-` + n.kind}
        style={{ left: `${x(n.from_lap!)}%`, width: `${((n.to_lap ?? n.from_lap!) - n.from_lap! + 1) / laps * 100}%` }}/>)}
      {[...by].map(([lap, list]) => <span key={lap} className="bottom-0 gap-0.5 absolute flex flex-col-reverse items-center" style={{ left: `${x(lap)}%`, width: `${100 / laps}%` }}>
        {list.map(s => <i key={s.driver.id + s.stop} className={'rounded-[2px] block w-[min(12px,90%)] aspect-[1] bg-[color-mix(in_srgb,var(--muted)_75%,transparent)] relative [&.cheap]:bg-[#ffd60a]' + (s.condition !== 'green' ? ' cheap' : '')}
          {...tip({ who: `Lap ${lap}`, side: `${s.driver.code} · stop ${s.stop}`, tyre: s.compound_to ? { compound: s.compound_to, text: `onto ${TYRE_NAMES[s.compound_to]?.toLowerCase() ?? s.compound_to}` } : undefined, flag: s.condition !== 'green' ? NEUTRAL[s.condition] ?? s.condition : undefined })}>
          <span className="tint inset-x-0 top-auto bottom-0 rounded-t-none rounded-b-[2px] absolute h-0.5 bg-(color:--series)" style={colour(s.driver.team.name, year)}/></i>)}</span>)}
    </div>
    <div className="mt-1 relative h-4">{Array.from({ length: Math.floor(laps / step) + 1 }, (_, k) => Math.max(1, k * step)).map(l =>
      <small className={smallStyle} key={l} style={{ left: `${x(l)}%` }}>{l}</small>)}</div>
    <p className="pace-legend"><span><i className="cheap size-2.25 rounded-[2px] bg-[#ffd60a]"/>under a safety car, VSC or red flag</span><span><i className="size-2.25 rounded-[2px] bg-[color-mix(in_srgb,var(--muted)_75%,transparent)]"/>green flag</span>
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
  return <ol className="gap-x-7 gap-y-0 grid grid-cols-[repeat(auto-fill,minmax(min(100%,420px),1fr))]">{list.map(g => { const best = [...g.cars].sort((a, b) => a.pos - b.pos)[0]
    return <li className="py-1.5 gap-2.5 border-t border-t-[color-mix(in_srgb,var(--line)_50%,transparent)] grid grid-cols-[minmax(0,1fr)_54px_auto] items-center text-[12.5px]" key={g.seq.join('>')} {...tip({ who: count(g.cars.length, 'car'), side: 'on this plan', rows: g.cars.map(c => [c.d.code, Number.isFinite(c.pos) ? `P${c.pos}` : 'DNF'] as const) })}>
      <span className="sx-fam-seq gap-0.75 flex flex-wrap items-center">{g.seq.map((c, k) => <span className="gap-0.75 inline-flex items-center" key={k}>{k > 0 && <i className="text-muted not-italic text-[11px]">→</i>}<Tyre compound={c}/></span>)}</span>
      <small className="text-muted">{count(g.cars.length, 'car')}</small>
      <span className="tint text-muted whitespace-nowrap" style={colour(best.d.team, year, best.d.step)}>best <b className="text-ink">{Number.isFinite(best.pos) ? 'P' + best.pos : 'DNF'}</b> · {best.d.code}</span>
    </li> })}</ol>
}

/** Each team's typical time lost per green-flag stop at this race, quickest crew first. */
export function CrewLoss({ stops, year }: { stops: PitStop[]; year: number }) {
  const by = new Map<string, { team: string; losses: number[] }>()
  for (const s of stops) if (s.condition === 'green' && !s.long && !s.penalty && s.loss_s != null) {
    const g = by.get(s.driver.team.id) ?? { team: s.driver.team.name, losses: [] }
    g.losses.push(s.loss_s); by.set(s.driver.team.id, g)
  }
  const med = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2 }
  const rows = [...by.values()].map(g => ({ team: g.team, v: med(g.losses), n: g.losses.length })).sort((a, b) => a.v - b.v)
  return <Card eyebrow="Pit crews" title="Time lost per stop">
    {!rows.length ? <Empty>No green-flag stops with a measured loss.</Empty> : <ol className="pit-crews sx-crews gap-1.5 grid">{rows.map((r, i) =>
      <li key={r.team} className="tint gap-3 grid grid-cols-[minmax(150px,1fr)_minmax(120px,1.4fr)_70px_90px] upto-700:grid-cols-[minmax(0,1.3fr)_minmax(0,.7fr)_50px_46px] [&_i]:flex-none upto-700:gap-2 items-center text-[13px]" style={colour(r.team, year)}>
        <span className="pace-team"><i/>{teamDisplayName(r.team, year)}</span>
        <span className="rounded-[5px] relative h-2.5 bg-[color-mix(in_srgb,var(--line)_45%,transparent)] after:left-[50%] after:-inset-y-0.5 after:absolute after:bg-muted after:content-[''] after:w-px after:opacity-60"><span className="inset-y-px rounded-sm absolute bg-(color:--series)" style={{ left: 0, width: `${r.v / rows.at(-1)!.v * 100}%` }}/></span>
        <span className={'fl-num' + (i === 0 ? ' fl-best' : '')}>{i === 0 ? r.v.toFixed(1) + ' s' : '+' + (r.v - rows[0].v).toFixed(1) + ' s'}</span>
        <small>{count(r.n, 'stop')}</small>
      </li>)}</ol>}
    <Method m={pitRace}/>
  </Card>
}
