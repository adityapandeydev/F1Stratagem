import type { CSSProperties } from 'react'
import { Method } from '../ui/Method'
import { Card } from '../ui/Card'
import { Empty } from '../ui/States'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { Tyre, count } from './Tyre'
import type { EventRaceEvents, Neutralisation as RaceNeutral } from '../api/types/event-race-events'

/** One lap of one driver. */
export type Lap = { lap: number; time: number | null; end: number | null; position: number | null; stint: number | null; compound: string | null
  age: number | null; pitIn: boolean; pitOut: boolean; clean: boolean; track: string | null; fresh: boolean | null }
/** One driver's race: laps by lap number, final place, team and shade among teammates. */
export type Driver = { id: string; code: string; team: string; step: number; laps: Lap[]; byLap: Map<number, Lap>; finish: number }

export const fmtLap = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(3).padStart(6, '0')}`
const WET = new Set(['INTERMEDIATE', 'WET'])
const NEUTRAL_NAME: Record<string, string> = { sc: 'Safety car', vsc: 'Virtual safety car', red: 'Red flag' }

/** The neutralised periods as shaded bands behind a lap chart. */
export function Bands({ neutral, x, top, bottom }: { neutral: RaceNeutral[]; x: (lap: number) => number; top: number; bottom: number }) {
  return <>{neutral.filter(n => n.from_lap != null).map((n, k) => {
    const a = x(n.from_lap! - .5), b = x((n.to_lap ?? n.from_lap!) + .5)
    return <rect key={k} x={a} y={top} width={Math.max(2, b - a)} height={bottom - top} className={'rs-band rs-' + n.kind}>
      <title>{`${NEUTRAL_NAME[n.kind] ?? n.kind}: lap ${n.from_lap}${n.to_lap && n.to_lap !== n.from_lap ? '–' + n.to_lap : ''}`}</title></rect>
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
  const stops = lapsN.map(n => drivers.filter(d => d.byLap.get(n)?.pitIn).length)
  const leader = lapsN.map(n => drivers.find(d => d.byLap.get(n)?.position === 1)?.id)
  const changes = leader.filter((id, i) => i > 0 && id && leader[i - 1] && id !== leader[i - 1]).length
  const winner = drivers[0], second = drivers[1]
  const wl = winner?.laps.at(-1), sl = wl ? second?.byLap.get(wl.lap) : undefined
  const margin = wl?.end != null && sl?.end != null ? sl.end - wl.end : null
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
    actions={<p className="pace-legend rs-legend">{[['green', 'Green'], ['yellow', 'Yellow'], ['vsc', 'Virtual safety car'], ['sc', 'Safety car'], ['red', 'Red flag']]
      .filter(([k]) => k === 'green' || (st as string[]).includes(k)).map(([k, n]) => <span key={k}><i className={'rs-k rs-' + k}/>{n}</span>)}
      {maxRain > 0 && <span><i className="rs-k rs-rain"/>share on wet-weather tyres</span>}</p>}>
    <div className="rs-tiles">{tiles.map(t => <div key={t.label} className={'rs-tile' + (t.tint ? ' tint lead' : '')} style={t.tint}>
      <p className="eyebrow">{t.label}</p><b>{t.value}</b><small>{t.detail}</small></div>)}</div>
    <div className="rs-time" style={{ '--n': laps } as CSSProperties} role="img" aria-label="Rain, track status and pit stops lap by lap">
      {maxRain > 0 && <><span className="rs-row-name">Rain</span>
        <span className="rs-row rs-rain-row">{rain.map((r, i) => <i key={i} style={{ height: `${r * 100}%` }} title={`Lap ${i + 1}: ${Math.round(r * 100)} % on wet-weather tyres`}/>)}</span></>}
      <span className="rs-row-name">Track</span>
      <span className="rs-row rs-track-row">{st.map((s, i) => {
        const gone = out.filter(r => r.laps! + 1 === i + 1)
        return <i key={i} className={'rs-' + s} title={`Lap ${i + 1}: ${s === 'green' ? 'green' : s === 'yellow' ? 'yellow flag' : NEUTRAL_NAME[s]}${gone.length ? ` · out: ${gone.map(r => r.driver.code).join(', ')}` : ''}`}>
          {gone.length > 0 && <b className="rs-out">{gone.map(r => <span key={r.driver.code} className="tint" style={colour(team(r.driver.code), year)}>× {r.driver.code}</span>)}</b>}</i>
      })}</span>
      <span className="rs-row-name">Stops</span>
      <span className="rs-row rs-stop-row">{stops.map((n, i) => <i key={i} style={{ height: `${n / maxStops * 100}%` }} title={`Lap ${i + 1}: ${count(n, 'car')} pitted`}/>)}</span>
      <span/>
      <span className="rs-row rs-axis">{lapsN.map(n => <small key={n}>{n === 1 || n % tick === 0 ? n : ''}</small>)}</span>
    </div>
    <Method>Track: each lap's status: the safety car, virtual safety car and red flag periods from race control; yellow where any car's lap
      had a yellow flag. Rain: the share of the cars running that lap on intermediates or wets. Stops: cars entering the pit lane on that lap.
      Winner's margin: the gap to second at the line. × a car out of the race on that lap.</Method>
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
      <span><i className="rs-key-box"/>middle half</span><span><i className="rs-key-med"/>median</span><span className="pit-n">quickest median first · laps slower than the scale (wet or slowed laps) drawn at the right edge</span></p>
    <ol>{rows.map((r, i) => <li key={r.d.id} className={'tint' + (focus && focus !== r.d.id ? ' dim' : '')} style={colour(r.d.team, year, r.d.step)}
      title={`${r.d.code}: median ${fmtLap(r.median!)}, mean ${fmtLap(r.mean!)}, ${count(r.laps.length, 'clean lap')}`}>
      <span className="pace-team"><i/>{r.d.code}<small>{teamDisplayName(r.d.team, year)}</small></span>
      <span className="rs-lane">
        {ticks.map(t => <i key={t} className="rs-grid" style={{ left: `${x(t)}%` }}/>)}
        <i className="rs-box" style={{ left: `${x(r.q1!)}%`, width: `${Math.max(.4, x(r.q3!) - x(r.q1!))}%` }}/>
        {r.laps.map((l, j) => <i key={l.lap} className={'rs-dot c-' + (l.compound ?? 'unknown').toLowerCase() + (l.time! > hi ? ' off' : '')} style={{ left: `${x(l.time!)}%`, top: `${50 + ((j % 3) - 1) * 24}%` }}
          title={`${r.d.code} lap ${l.lap}: ${fmtLap(l.time!)}${l.age != null ? `, tyres ${l.age} laps old` : ''}`}/>)}
        <i className="rs-med" style={{ left: `${x(r.median!)}%` }}/>
      </span>
      <span className={'fl-num' + (i === 0 ? ' fl-best' : '')}>{i === 0 ? fmtLap(r.median!) : '+' + (r.median! - rows[0].median!).toFixed(2)}</span>
      <span className="fl-num pit-n">{r.laps.length} laps · best {fmtLap(r.best!)}</span>
    </li>)}</ol>
    <div className="rs-laps-axis"><span/><span className="rs-lane">{ticks.map(t => <small key={t} style={{ left: `${x(t)}%` }}>{fmtTick(t)}</small>)}</span><span/><span/></div>
  </div>
}
