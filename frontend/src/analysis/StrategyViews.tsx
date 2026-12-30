import type { CSSProperties } from 'react'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import type { EventRaceEvents } from '../api/types/event-race-events'
import type { Driver, Lap } from './RaceStoryViews'
import { Tyre, TYRE_CODES, TYRE_NAMES, count } from './Tyre'
import { tip } from '../ui/tip'
import { NEUTRAL } from './LapTape'

const sxBand = '-inset-y-0.5 absolute pointer-events-none [&.sx-sc]:bg-[rgb(255_214_10/16%)] [&&]:[&.sx-vsc]:bg-[rgb(255_159_10/14%)] [&&&]:[&.sx-red]:bg-[rgb(229_72_77/18%)]'
const sxAxisSpan = 'upto-900:[&:nth-child(4)]:hidden'
const smallStyle = 'absolute transform-[translateX(-50%)] text-muted text-[10.5px]'

const cls = (c: string | null) => 'c-' + (c && c in TYRE_CODES ? c.toLowerCase() : 'unknown')

/** A driver's stints: runs of laps on one stint number. */
const stintsOf = (d: Driver): Lap[][] =>
  [...new Set(d.laps.map(l => l.stint))].filter((s): s is number => s != null).map(s => d.laps.filter(l => l.stint === s))

/** Every driver's race as bars of stints across the laps: compound and laps written in, used sets hatched, neutralised laps shaded,
 *  the finishing place on the left, the tyre sequence and stop count on the right. */
export function StintChart({ drivers, ev, year }: { drivers: Driver[]; ev: EventRaceEvents | null; year: number }) {
  const laps = Math.max(1, ev?.laps ?? 0, ...drivers.map(d => d.laps.at(-1)?.lap ?? 0))
  const x = (l: number) => (l - 1) / laps * 100
  const cause = new Map((ev?.drivers ?? []).filter(r => r.cause).map(r => [r.driver.code, r]))
  const step = laps > 40 ? 10 : 5
  // one width for every row's tyres, so that the laps of all rows and the axis line up
  const tyres = Math.min(190, 37 * Math.max(1, ...drivers.map(d => stintsOf(d).length)))
  return <div style={{ '--tyres': `${tyres}px` } as CSSProperties}>
    <ol data-least="760" className="gap-1 grid">{drivers.map((d, i) => {
      const st = stintsOf(d), out = cause.get(d.code), last = d.laps.at(-1)?.lap ?? 0
      const why = out && { who: d.code, side: out.cause_group === 'dsq' ? 'disqualified' : 'retired', big: `Lap ${Math.min(last + 1, laps)}`, say: out.cause ?? undefined }
      return <li key={d.id} data-driver={d.id} data-cells className="tint gap-2 grid grid-cols-[34px_minmax(110px,170px)_minmax(0,1fr)_var(--tyres)_56px] items-center text-[13px] [&&]:upto-900:grid-cols-[34px_56px_minmax(0,1fr)_48px]" style={{ ...colour(d.team, year, d.step), '--i': Math.min(i, 20) } as CSSProperties}>
        <span className="text-muted text-[11px] font-bold" {...tip(why)}>{out ? (out.cause_group === 'dsq' ? 'DSQ' : 'DNF') : 'P' + (d.place ?? i + 1)}</span>
        <span className="pace-team"><i className="bg-(color:--series)"/>{d.code}<small className="upto-900:hidden">{teamDisplayName(d.team, year)}</small></span>
        <span className="rounded-md relative h-5.5 bg-[color-mix(in_srgb,var(--line)_35%,transparent)]">
          {(ev?.neutral ?? []).filter(n => n.from_lap != null).map((n, k) => <i key={'n' + k} className={`${sxBand} sx-` + n.kind}
            style={{ left: `${x(n.from_lap!)}%`, width: `${((n.to_lap ?? n.from_lap!) - n.from_lap! + 1) / laps * 100}%` }}/>)}
          {st.map(s => { const n = s.length, c = s[0].compound
            return <span key={s[0].lap} className={'stint inset-y-0 rounded-[5px] border-2 border-surface bg-none absolute box-border bg-[color-mix(in_srgb,var(--compound)_78%,transparent)] text-[#0b0d12] text-[10px] font-bold grid items-center justify-items-center tracking-[.03em] [&.used]:bg-[repeating-linear-gradient(135deg,rgba(11,13,18,.42)_0_2px,transparent_2px_6px)] ' + cls(c) + (s[0].fresh === false ? ' used' : '')}
              style={{ left: `${x(s[0].lap)}%`, width: `${(s.at(-1)!.lap - s[0].lap + 1) / laps * 100}%` }}
              {...tip({ who: d.code, side: count(n, 'lap'), big: n > 1 ? `Laps ${s[0].lap}–${s.at(-1)!.lap}` : `Lap ${s[0].lap}`, tyre: { compound: c, used: s[0].fresh === false, text: `${TYRE_NAMES[c ?? ''] ?? 'Unknown tyre'}${s[0].fresh === false ? ', a used set' : s[0].fresh ? ', a new set' : ''}` } })}>
              {n >= 4 && <em className="px-1 rounded-[3px] relative z-1 not-italic leading-[14px] [.stint.used_&]:bg-(color:--compound)">{n >= 9 ? `${TYRE_CODES[c ?? ''] ?? '?'} · ${n}` : n}</em>}</span> })}
          {/* a car out near the end has no room for the words: its DNF or DSQ says why */}
          {why && out.cause_group !== 'dns' && last / laps < .88 && <span className="ml-1 top-[50%] absolute transform-[translateY(-50%)] text-[#e5484d] text-[11px] font-bold whitespace-nowrap" style={{ left: `${x(last + 1)}%` }} {...tip(why)}>× {out.cause_group === 'dsq' ? 'disqualified' : 'retired'}</span>}
        </span>
        <span className="sx-seq gap-0.75 flex flex-wrap justify-end max-w-47.5 [&&]:upto-900:hidden">{st.map(s => <Tyre key={s[0].lap} compound={s[0].compound} used={s[0].fresh === false}/>)}</span>
        <b className="text-muted text-[11.5px] font-semibold text-right whitespace-nowrap">{count(st.length - 1, 'stop')}</b>
      </li>
    })}</ol>
    <div className="mt-1 gap-2 grid grid-cols-[34px_minmax(110px,170px)_minmax(0,1fr)_var(--tyres)_56px] items-center text-[13px] [&&]:upto-900:grid-cols-[34px_56px_minmax(0,1fr)_48px]"><span className={sxAxisSpan}/><span className={sxAxisSpan}/><span className="relative h-3.5 upto-900:[&:nth-child(4)]:hidden">{Array.from({ length: Math.floor(laps / step) + 1 }, (_, k) => Math.max(1, k * step)).map(l =>
      <small className={smallStyle} key={l} style={{ left: `${x(l)}%` }}>{l}</small>)}</span><span className={sxAxisSpan}/><span className={sxAxisSpan}/></div>
  </div>
}

export const StintLegend = ({ ev }: { ev: EventRaceEvents | null }) => <p className="pace-legend">
  {Object.keys(TYRE_NAMES).map(k => <span key={k}><Tyre compound={k}/></span>)}<span><Tyre compound="MEDIUM" used/> used set</span>
  {(['sc', 'vsc', 'red'] as const).filter(k => ev?.neutral.some(n => n.kind === k)).map(k => <span key={k}><i className={'rounded-[3px] w-3.5 h-2.5 [&.sx-sc]:bg-[rgb(255_214_10/16%)] [&&]:[&.sx-vsc]:bg-[rgb(255_159_10/14%)] [&&&]:[&.sx-red]:bg-[rgb(229_72_77/18%)] sx-' + k}/>{NEUTRAL[k]}</span>)}
  <span className="pit-n">bar length: laps on that set · finishing order</span></p>
