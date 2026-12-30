import type { CSSProperties } from 'react'
import { Method } from '../ui/Method'
import { storySummary } from '../methods/race'
import { Card } from '../ui/Card'
import { Empty } from '../ui/States'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { Tyre, count } from './Tyre'
import type { EventRaceEvents, Neutralisation as RaceNeutral } from '../api/types/event-race-events'
import { tip } from '../ui/tip'

const rsRowName = 'text-muted text-[10.5px] font-bold tracking-[.12em] uppercase'
const rsRow = 'gap-0.5 grid grid-cols-[repeat(var(--n),minmax(0,1fr))] min-w-[calc(var(--n)_*_9px)] h-8.5 items-end'

/** One lap of one driver. */
export type Lap = { lap: number; time: number | null; end: number | null; position: number | null; stint: number | null; compound: string | null
  age: number | null; pitIn: boolean; pitOut: boolean; clean: boolean; track: string | null; fresh: boolean | null
  /** a racing lap against the middle of the field's clean laps on the same lap (s, minus is quicker) */ vsField: number | null }
/** One driver's race: laps by lap number, team and shade among teammates, the official place and time behind the winner (both after
 *  penalties; null when there is none), and the middle of the laps' `vsField`. */
export type Driver = { id: string; code: string; team: string; step: number; laps: Lap[]; byLap: Map<number, Lap>; place: number | null; behind: number | null; vsField: number | null }

/** The driver first across the line when the official winner is another one: a penalty or a disqualification decided the race. */
function firstOnRoad(drivers: Driver[]): Driver | undefined {
  const winner = drivers[0], last = winner?.laps.at(-1)?.lap
  const first = drivers.find(d => d.laps.at(-1)?.lap === last && d.laps.at(-1)?.position === 1)
  return first && first !== winner ? first : undefined
}

export const fmtLap = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(3).padStart(6, '0')}`
const WET = new Set(['INTERMEDIATE', 'WET'])
const NEUTRAL_NAME: Record<string, string> = { sc: 'Safety car', vsc: 'Virtual safety car', red: 'Red flag' }

/** The neutralised periods as shaded bands behind a lap chart. */
export function Bands({ neutral, x, top, bottom }: { neutral: RaceNeutral[]; x: (lap: number) => number; top: number; bottom: number }) {
  return <>{neutral.filter(n => n.from_lap != null).map((n, k) => {
    const a = x(n.from_lap! - .5), b = x((n.to_lap ?? n.from_lap!) + .5)
    return <rect key={k} x={a} y={top} width={Math.max(2, b - a)} height={bottom - top} className={'rs-band [&.rs-sc]:fill-[rgb(255_214_10/10%)] [&&]:[&.rs-vsc]:fill-[rgb(255_159_10/9%)] rs-' + n.kind} {...tip({ who: NEUTRAL_NAME[n.kind] ?? n.kind, big: n.to_lap && n.to_lap !== n.from_lap ? `Laps ${n.from_lap}–${n.to_lap}` : `Lap ${n.from_lap}`, say: n.to_lap && n.to_lap !== n.from_lap ? count(n.to_lap - n.from_lap! + 1, 'lap') : undefined })}/>
  })}</>
}

/** The race at a glance: six headline figures, then every lap's weather, track status and stops on one timeline. */
export function WhatHappened({ drivers, ev, year }: { drivers: Driver[]; ev: EventRaceEvents | null; year: number }) {
  const laps = Math.max(...drivers.map(d => d.laps.at(-1)?.lap ?? 0), ev?.laps ?? 0, 1)
  const lapsN = Array.from({ length: laps }, (_, i) => i + 1)
  const neutral = ev?.neutral ?? []
  const status = (n: number) => {
    const z = neutral.filter(p => p.from_lap != null && n >= p.from_lap && n <= (p.to_lap ?? p.from_lap))
    if (z.some(p => p.kind === 'red')) return 'red'
    if (z.some(p => p.kind === 'sc')) return 'sc'
    if (z.some(p => p.kind === 'vsc')) return 'vsc'
    return drivers.some(d => d.byLap.get(n)?.track?.includes('2')) ? 'yellow' : 'green'
  }
  const st = lapsN.map(status)
  const running = lapsN.map(n => drivers.filter(d => d.byLap.has(n)))
  const rain = lapsN.map((n, i) => running[i].length ? running[i].filter(d => WET.has(d.byLap.get(n)!.compound ?? '')).length / running[i].length : 0)
  const stops = lapsN.map(n => drivers.filter(d => d.byLap.get(n)?.pitIn && d.byLap.has(n + 1)).length) // in to retire is no stop
  const leader = lapsN.map(n => drivers.find(d => d.byLap.get(n)?.position === 1)?.id)
  const changes = leader.filter((id, i) => i > 0 && id && leader[i - 1] && id !== leader[i - 1]).length
  const winner = drivers[0], second = drivers[1]
  const margin = second?.behind ?? null, road = firstOnRoad(drivers)
  const nLaps = (k: string) => neutral.filter(p => p.kind === k && p.from_lap != null).reduce((a, p) => a + (p.to_lap ?? p.from_lap!) - p.from_lap! + 1, 0)
  const out = (ev?.drivers ?? []).filter(r => r.cause && r.cause_group !== 'dns' && r.laps != null).sort((a, b) => a.laps! - b.laps!)
  const maxRain = Math.max(...rain), wetLaps = rain.filter(r => r > 0).length
  const busiest = Math.max(...stops)
  const maxStops = Math.max(busiest, 1)
  const team = (code: string) => drivers.find(d => d.code === code)?.team ?? ev?.drivers.find(r => r.driver.code === code)?.driver.team.name
  const tiles: { label: string; value: string; detail: string; tint?: CSSProperties }[] = [
    { label: 'Winner', value: winner?.code ?? '–', detail: winner ? `${teamDisplayName(winner.team, year)}${margin != null && margin > 0 ? ` · by ${margin.toFixed(3)} s` : ''}` : 'no classification', tint: winner ? colour(winner.team, year, winner.step) : undefined },
    { label: 'Laps', value: String(laps), detail: changes ? `${count(changes, 'change')} of the lead` : 'led from start to finish' },
    { label: 'Neutralised', value: count(nLaps('sc') + nLaps('vsc') + nLaps('red'), 'lap'), detail: neutral.length
      ? [nLaps('sc') && `${nLaps('sc')} behind the safety car`, nLaps('vsc') && `${nLaps('vsc')} under the VSC`, nLaps('red') && `${nLaps('red')} red-flagged`].filter(Boolean).join(', ') : 'no safety car, VSC or red flag' },
    { label: 'Rain', value: maxRain > 0 ? `${Math.round(maxRain * 100)} %` : 'Dry', detail: maxRain > 0 ? `most cars on wet-weather tyres at once · ${count(wetLaps, 'lap')} with any` : 'nobody ran intermediates or wets' },
    { label: 'Pit stops', value: String(stops.reduce((a, b) => a + b, 0)), detail: busiest ? `${count(busiest, 'car')} on the busiest lap (${stops.indexOf(busiest) + 1})` : 'no stops' },
    { label: 'Did not finish', value: String(out.length), detail: out.length ? out.map(r => `${r.driver.code} L${r.laps! + 1}`).join(' · ') : 'every starter finished' },
  ]
  const tick = laps > 40 ? 5 : laps > 20 ? 5 : 2
  return <Card className="champ-full" eyebrow="Race summary" title="What happened"
    actions={<p className="pace-legend justify-end">{[['green', 'Green'], ['yellow', 'Yellow'], ['vsc', 'Virtual safety car'], ['sc', 'Safety car'], ['red', 'Red flag']]
      .filter(([k]) => k === 'green' || (st as string[]).includes(k)).map(([k, n]) => <span key={k}><i className={'rs-k rounded-[3px] [&.rs-green]:bg-[#2f9e57] [&&&]:[&.rs-vsc]:bg-[#ff9f0a] [&&&&]:[&.rs-sc]:bg-[#ffd60a] [&&]:[&.rs-yellow]:bg-[color-mix(in_srgb,#ffd60a_60%,#2f9e57)] rs-' + k}/>{n}</span>)}
      {maxRain > 0 && <span><i className="rs-k rounded-[3px] bg-(color:--c-wet)"/>share on wet-weather tyres</span>}</p>}>
    <div className="mb-6 gap-2 grid grid-cols-6 [&&]:upto-1100:grid-cols-3 [&&&]:upto-600:grid-cols-2">{tiles.map(t => <div key={t.label} className={'px-4 py-3 gap-1 rounded-2xl border border-line grid content-start bg-surface bg-none [&.lead]:border-[color-mix(in_srgb,var(--series)_55%,transparent)] [&.lead]:bg-transparent [&.lead]:bg-[linear-gradient(140deg,color-mix(in_srgb,var(--series)_28%,transparent),color-mix(in_srgb,var(--series)_6%,transparent))]' + (t.tint ? ' tint lead' : '')} style={t.tint}>
      <p className="eyebrow">{t.label}</p><b className="text-[clamp(22px,2.2vw,30px)] font-light tracking-[-.03em] tabular-nums">{t.value}</b><small className="text-muted text-[12px] leading-[1.4]">{t.detail}</small></div>)}</div>
    <div className="gap-x-2 gap-y-2 overflow-x-auto grid grid-cols-[54px_minmax(0,1fr)] items-center" style={{ '--n': laps } as CSSProperties} role="img" aria-label="Rain, track status and pit stops lap by lap">
      {maxRain > 0 && <><span className={rsRowName}>Rain</span>
        <span className={rsRow}>{rain.map((r, i) => <i className="rounded-t-[2px] rounded-b-none block bg-[color-mix(in_srgb,var(--c-wet)_70%,transparent)]" key={i} style={{ height: `${r * 100}%` }} {...tip({ who: `Lap ${i + 1}`, big: `${Math.round(r * 100)} %`, say: 'of the cars on wet-weather tyres' })}/>)}</span></>}
      <span className={rsRowName}>Track</span>
      <span className="mt-3 gap-0.5 grid grid-cols-[repeat(var(--n),minmax(0,1fr))] min-w-[calc(var(--n)_*_9px)] h-5.5">{st.map((s, i) => {
        const gone = out.filter(r => r.laps! + 1 === i + 1)
        return <i key={i} className={'rounded-[3px] relative block h-full rs-' + s} {...tip({ who: `Lap ${i + 1}`, flag: s === 'green' ? undefined : s === 'yellow' ? 'Yellow flag' : NEUTRAL_NAME[s], text: s === 'green' ? 'Green flag' : undefined, foot: gone.length ? `Out: ${gone.map(r => r.driver.code).join(', ')}` : undefined })}>
          {gone.length > 0 && <b className="left-[50%] bottom-[calc(100%_+_2px)] gap-px absolute transform-[translateX(-50%)] grid text-[9.5px] font-extrabold whitespace-nowrap text-center">{gone.map(r => <span key={r.driver.code} className="tint text-ink" style={colour(team(r.driver.code), year)}>× {r.driver.code}</span>)}</b>}</i>
      })}</span>
      <span className={rsRowName}>Stops</span>
      <span className={rsRow}>{stops.map((n, i) => <i className="rounded-t-[2px] rounded-b-none block min-h-0 bg-[color-mix(in_srgb,var(--muted)_70%,transparent)]" key={i} style={{ height: `${n / maxStops * 100}%` }} {...tip({ who: `Lap ${i + 1}`, big: String(n), say: `${n === 1 ? 'car' : 'cars'} pitted` })}/>)}</span>
      <span/>
      <span className="gap-0.5 grid grid-cols-[repeat(var(--n),minmax(0,1fr))] min-w-[calc(var(--n)_*_9px)]">{lapsN.map(n => <small className="text-muted text-[10px] text-center" key={n}>{n === 1 || n % tick === 0 ? n : ''}</small>)}</span>
    </div>
    <Method m={storySummary} notes={[road && [`${road.code} crossed the line first`, `${ev?.drivers.find(r => r.driver.code === road.code)?.cause_group === 'dsq' ? `${road.code} was disqualified after the race` : 'A time penalty changed the order'}: the official result has ${winner.code} first. The charts below show the order on the road.`]]}/>
  </Card>
}

/** Every clean lap: one row per driver on a shared scale, dots in the tyre's colour, the middle half as a box and the median as a tick. */
export function LapRows({ drivers, year, focus }: { drivers: Driver[]; year: number; focus: string | null }) {
  const rows = drivers.map(d => {
    const t = d.laps.filter(l => l.clean && l.time != null)
    const s = t.map(l => l.time!).sort((a, b) => a - b)
    const q = (p: number) => s[Math.min(s.length - 1, Math.floor(p * (s.length - 1)))]
    return { d, laps: t, median: s.length ? q(.5) : null, q1: s.length ? q(.25) : null, q3: s.length ? q(.75) : null,
      best: s[0] ?? null, mean: s.length ? s.reduce((a, b) => a + b, 0) / s.length : null }
  }).filter(r => r.median != null).sort((a, b) => a.median! - b.median!)
  if (!rows.length) return <Empty>No clean laps in this session.</Empty>
  const all = rows.flatMap(r => r.laps.map(l => l.time!)).sort((a, b) => a - b)
  // the scale ends just past the slowest middle half of a driver with 5+ clean laps (or the 98th percentile, if sooner): slower laps sit at the right edge
  const lo = Math.floor(all[0] * 2) / 2, hi = Math.ceil(Math.min(all[Math.floor(all.length * .98)], Math.max(...(rows.some(r => r.laps.length >= 5) ? rows.filter(r => r.laps.length >= 5) : rows).map(r => r.q3!)) + 2) * 2) / 2
  const x = (v: number) => Math.max(0, Math.min(100, (v - lo) / Math.max(.3, hi - lo) * 100))
  const step = hi - lo > 12 ? 2 : hi - lo > 5 ? 1 : .5
  const ticks: number[] = []; for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) ticks.push(+v.toFixed(2))
  const compounds = [...new Set(rows.flatMap(r => r.laps.map(l => l.compound ?? 'UNKNOWN')))]
  const fmtTick = (v: number) => `${Math.floor(v / 60)}:${(v % 60).toFixed(step < 1 ? 1 : 0).padStart(step < 1 ? 4 : 2, '0')}`
  return <div className="rs-laps">
    <p className="pace-legend">{compounds.map(c => <span key={c}><Tyre compound={c === 'UNKNOWN' ? null : c}/></span>)}
      <span><i className="rounded-[3px] border border-muted w-3.5 h-2.25 bg-ink-15"/>middle half</span><span><i className="w-0.75 h-3 bg-ink"/>median</span><span className="pit-n">quickest median first · laps slower than the scale (wet or slowed laps) drawn at the right edge</span></p>
    <ol>{rows.map((r, i) => <li key={r.d.id} data-driver={r.d.id} className={'tint gap-3 border-t border-t-[color-mix(in_srgb,var(--line)_50%,transparent)] grid grid-cols-[minmax(110px,160px)_minmax(0,1fr)_76px_150px] items-center min-h-8 transition-[opacity] duration-200 [&.dim]:opacity-30 [&&]:upto-700:grid-cols-[70px_minmax(0,1fr)_60px]' + (focus && focus !== r.d.id ? ' dim' : '')} style={colour(r.d.team, year, r.d.step)}
      {...tip({ who: r.d.code, side: count(r.laps.length, 'clean lap'), rows: [['Median', fmtLap(r.median!)], ['Mean', fmtLap(r.mean!)]] })}>
      <span className="pace-team upto-700:last:hidden"><i className="bg-(color:--series)"/>{r.d.code}<small className="upto-700:hidden">{teamDisplayName(r.d.team, year)}</small></span>
      <span className="relative h-7 upto-700:last:hidden">
        {ticks.map(t => <i key={t} className="inset-y-0 absolute w-px bg-line opacity-50" style={{ left: `${x(t)}%` }}/>)}
        <i className="inset-y-1.25 rounded-[5px] border border-[color-mix(in_srgb,var(--series)_55%,transparent)] absolute bg-[color-mix(in_srgb,var(--series)_18%,transparent)]" style={{ left: `${x(r.q1!)}%`, width: `${Math.max(.4, x(r.q3!) - x(r.q1!))}%` }}/>
        {r.laps.map((l, j) => <i key={l.lap} className={'ml-[-3.5px] mt-[-3.5px] size-1.75 rounded-circle absolute bg-(color:--compound) [box-shadow:0_0_0_1px_var(--canvas)] [&.off]:-ml-1.25 [&.off]:rounded-[2px] [&.off]:w-1.25 c-' + (l.compound ?? 'unknown').toLowerCase() + (l.time! > hi ? ' off' : '')} style={{ left: `${x(l.time!)}%`, top: `${50 + ((j % 3) - 1) * 24}%` }}
          {...tip({ who: `Lap ${l.lap}`, side: r.d.code, big: fmtLap(l.time!), tyre: { compound: l.compound, text: l.age != null ? `${l.age} laps old` : undefined } })}/>)}
        <i className="ml-[-1.5px] inset-y-0.5 rounded-[2px] absolute w-0.75 bg-(color:--series)" style={{ left: `${x(r.median!)}%` }}/>
      </span>
      <span className={'fl-num upto-700:last:hidden' + (i === 0 ? ' fl-best' : '')}>{i === 0 ? fmtLap(r.median!) : '+' + (r.median! - rows[0].median!).toFixed(2)}</span>
      <span className="fl-num pit-n upto-700:last:hidden">{r.laps.length} laps · best {fmtLap(r.best!)}</span>
    </li>)}</ol>
    <div className="gap-3 grid grid-cols-[minmax(110px,160px)_minmax(0,1fr)_76px_150px] items-center [&&]:upto-700:grid-cols-[70px_minmax(0,1fr)_60px]"><span className="upto-700:last:hidden"/><span className="relative h-4.5 upto-700:last:hidden">{ticks.map(t => <small className="absolute transform-[translateX(-50%)] text-muted text-[10.5px] whitespace-nowrap" key={t} style={{ left: `${x(t)}%` }}>{fmtTick(t)}</small>)}</span><span className="upto-700:last:hidden"/><span className="upto-700:last:hidden"/></div>
  </div>
}
