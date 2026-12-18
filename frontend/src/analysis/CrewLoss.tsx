import type { CSSProperties } from 'react'
import { colour } from '../championship/standings'
import { pitRace } from '../methods/race'
import { teamDisplayName } from '../theme/teamColours'
import type { CrewLoss as Crew, EventPitStops } from '../api/types/event-pit-stops'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { Empty } from '../ui/States'
import { tip } from '../ui/tip'
import { barRight } from './bar'
import { crewLossTable } from './tables'

const s1 = (v: number) => v.toFixed(1) + ' s'
const at = (r: number, turn: number) => { const a = turn * 2 * Math.PI; return `${(100 + r * Math.sin(a)).toFixed(2)},${(100 - r * Math.cos(a)).toFixed(2)}` }
const PARTS = 40

/** The time lost on a stopwatch, one turn 30 s (more where the pit lane is long); the hand's way fades in like the site's bars. */
function Stopwatch({ seconds }: { seconds: number }) {
  const full = Math.max(30, Math.ceil(seconds / 10) * 10), end = seconds / full
  return <svg viewBox="0 0 200 200" className="w-46 block" role="img" aria-label={`${seconds.toFixed(1)} seconds`}>
    {Array.from({ length: full }, (_, i) => <path key={i} d={`M${at(94, i / full)}L${at(i % 10 ? 88 : 83, i / full)}`} className={i % 10 ? 'stroke-line' : 'stroke-quiet'} strokeWidth={i % 10 ? 1.5 : 2}/>)}
    <circle cx="100" cy="100" r="74" fill="none" className="stroke-surface" strokeWidth="10"/>
    {Array.from({ length: PARTS }, (_, i) => <path key={i} fill="none" strokeWidth="10" d={`M${at(74, end * i / PARTS)}A74,74 0 0 1 ${at(74, Math.min(end, end * (i + 1.15) / PARTS))}`}
      style={{ stroke: `color-mix(in srgb, var(--series) ${25 + 75 * i / PARTS}%, var(--dial))` }}/>)}
    {Array.from({ length: full / 10 }, (_, i) => { const [x, y] = at(58, (i + 1) * 10 / full).split(','); return <text key={i} x={x} y={+y + 4} textAnchor="middle" className="fill-muted text-[10px]">{(i + 1) * 10}</text> })}
    <text x="100" y="107" textAnchor="middle" className="fill-(--fastest) text-[38px] font-light tracking-[-.04em]">{seconds.toFixed(1)}</text>
    <text x="100" y="125" textAnchor="middle" className="fill-muted text-[11px]">seconds</text>
  </svg>
}

const row = 'grid items-center gap-x-3.5 px-2.5 -mx-2.5 rounded-[12px] grid-cols-[minmax(0,128px)_minmax(0,1fr)_40px] upto-560:grid-cols-[minmax(0,114px)_minmax(0,1fr)_32px] upto-560:gap-x-2'

/** Each team's typical time lost per stop at this race: the quickest crew on the stopwatch, the others by the seconds more they took. */
export function CrewLoss({ crews, year }: { crews: EventPitStops['crews']; year: number }) {
  const [first, ...rest] = crews.teams
  const out = [[crews.neutral, 'under a safety car, virtual safety car or red flag'], [crews.long, crews.long === 1 ? 'long stop' : 'long stops'], [crews.penalties, 'with a penalty served'], [crews.unmeasured, 'without a measured loss']] as const
  const left = out.filter(([n]) => n > 0).map(([n, what]) => `${n} ${what}`).join(', ')
  const name = (c: Crew) => teamDisplayName(c.team.name, year)
  const max = Math.max(rest.at(-1)?.more_s ?? 0, .5), step = [.2, .5, 1, 2, 5, 10, 20].find(s => max / s <= 4) ?? 50
  const x = (v: number) => `calc(${v / max} * (100% - 62px))`
  return <Card eyebrow="Pit crews" title="Time lost per stop" table={crewLossTable(crews, year)}>
    {!first ? <Empty>No green-flag stops with a measured loss.</Empty> : <div className="grid grid-cols-[226px_minmax(0,1fr)] gap-7.5 upto-700:grid-cols-[minmax(0,1fr)]">
      <section className="tint p-4.5 rounded-[22px] border border-line flex flex-col items-center justify-center text-center [--dial:#1b1714] light:[--dial:#fbf3ec] bg-[radial-gradient(ellipse_100%_190px_at_50%_0,color-mix(in_srgb,var(--series)_24%,transparent),transparent)] bg-surface-2" style={colour(first.team.name, year)}>
        <Stopwatch seconds={first.loss_s}/>
        <p className="pace-team mt-2 [&&]:text-[17px] [&&]:font-bold"><i/>{name(first)}</p><small className="mt-0.5 text-[11.5px] text-quiet">quickest crew here</small>
        <ul className="w-full mt-3.5 pt-2 border-t border-line text-[12.5px] text-muted">{first.stops.map(s => <li key={s.driver + s.lap} className="flex justify-between px-1 py-0.75">{s.driver}, lap {s.lap}<b className="text-ink tabular-nums">{s1(s.loss_s)}</b></li>)}</ul>
      </section>
      <div className="flex flex-col">
        {rest.length > 0 && <ol className="flex flex-1 flex-col">
          <li className={`${row} h-6.5 text-[11.5px] text-quiet`} aria-hidden="true"><span/><span className="relative h-4 tabular-nums">{Array.from({ length: Math.floor(max / step + 1e-9) + 1 }, (_, i) => i * step).map(v => <span key={v} className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: x(v) }}>{v ? `+${+v.toFixed(1)} s` : '0'}</span>)}</span><span className="text-right">Stops</span></li>
          {rest.map((c, i) => <li key={c.team.name} className={`tint ${row} flex-1 min-h-10.5 [&&]:items-stretch *:self-center transition-colors hover:bg-surface`} style={{ ...colour(c.team.name, year), '--i': i } as CSSProperties}
            {...tip({ who: name(c), side: `${s1(c.loss_s)} a stop`, rows: c.stops.map(s => [`${s.driver}, lap ${s.lap}`, s1(s.loss_s)] as const) })}>
            <span className="pace-team min-w-0 [&&]:font-bold"><i className="flex-none"/><span className="truncate">{name(c)}</span></span>
            <span className="relative [&&]:self-stretch">{Array.from({ length: Math.floor(max / step + 1e-9) }, (_, k) => (k + 1) * step).map(v => <span key={v} className="absolute inset-y-0 w-px bg-line" style={{ left: x(v) }}/>)}
              <span className="absolute inset-y-0 left-0 w-0.5 bg-quiet opacity-55"/>
              <span className={`${barRight} left-0 h-3`} style={{ width: x(c.more_s) }}/>
              <b className="absolute top-1/2 -translate-y-1/2 text-[13.5px] whitespace-nowrap tabular-nums" style={{ left: `calc(${x(c.more_s)} + 11px)` }}>+{s1(c.more_s)}</b></span>
            <span className="text-[13px] text-muted text-right tabular-nums">{c.stops.length}</span>
          </li>)}</ol>}
        {left && <p className="mt-3 px-3.5 py-2.5 rounded-[14px] border border-dashed border-line text-[12.5px] leading-normal text-muted"><b className="font-[650] text-ink">Not counted:</b> {left}.</p>}
      </div>
    </div>}
    <Method m={pitRace}/>
  </Card>
}
