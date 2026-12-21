import { colour } from '../championship/standings'
import { Frame, by, type Picture } from '../share/Picture'
import type { EventRaceSummary } from '../api/types/event-race-summary'
import type { Driver } from './RaceStoryViews'
import { surname } from './picked'

const ORDER = ['pole', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth']
const onGrid = (n: number) => n === 1 ? 'pole' : `${ORDER[n - 1] ?? n + 'th'} on the grid`
const plural = (n: number, one: string) => [String(n), n === 1 ? one : one + 's'] as const

/** A race in one picture: the winner, the podium and everyone's place lap by lap. */
export function storyPicture({ drivers, names, summary, when, year, session }: {
  drivers: Driver[]; names: Map<string, string>; summary: EventRaceSummary | null; when: string[]; year: number; session: 'race' | 'sprint' }): Picture | undefined {
  const winner = drivers[0], laps = Math.max(1, ...drivers.map(d => d.laps.at(-1)?.lap ?? 0))
  if (!winner || laps < 2) return undefined
  const name = (d: Driver) => names.get(d.id) ?? d.code
  const leads = Array.from({ length: laps }, (_, i) => drivers.find(d => d.byLap.get(i + 1)?.position === 1)?.id)
  const changes = leads.filter((id, i) => i > 0 && id && leads[i - 1] && id !== leads[i - 1]).length
  const grid = summary?.podium.find(p => p.driver.id === winner.id)
  const behind = (d: Driver) => d === winner ? `${laps} laps` : d.behind != null ? `+${d.behind.toFixed(1)} s` : ''
  const from = grid?.pit_lane_start ? ', from the pit lane' : grid?.grid ? `, from ${onGrid(grid.grid)}` : ''
  const facts = [plural(changes, 'lead change'), ...(summary ? [plural(summary.stops, 'pit stop'), plural(summary.sc, 'safety car')] : [])]
  // in colour: those who finished in the first ten, as far as their names fit at the end of the lines
  const shown = drivers.slice(0, 10)
  return { title: `${surname(name(winner))} wins`, draw: shape => {
    const W = by(shape, 704, 968, 936), H = by(shape, 400, 520, 590), fs = by(shape, 17, 21, 30), R = fs * 3.2, n = drivers.length
    const x = (l: number) => 10 + (l - 1) / (laps - 1) * (W - R - 22), y = (p: number) => 12 + (p - 1) / Math.max(1, n - 1) * (H - fs * 2.6)
    const path = (d: Driver) => d.laps.reduce((s, l, i) => l.position == null ? s : s + `${!s || d.laps[i - 1]?.position == null ? 'M' : 'L'}${x(l.lap).toFixed(1)},${y(l.position).toFixed(1)}`, '')
    // the names stand at the end of their lines, pushed apart where they would touch
    const ends: { d: Driver; at: number }[] = []
    const onRoad = (d: Driver) => d.laps.findLast(l => l.position != null)?.position
    for (const d of [...shown].sort((a, b) => (onRoad(a) ?? 99) - (onRoad(b) ?? 99))) { const p = onRoad(d); if (p) ends.push({ d, at: Math.max(y(p) + fs * .36, (ends.at(-1)?.at ?? -99) + fs * .98) }) }
    const chart = <svg viewBox={`0 0 ${W} ${H}`} style={{ width: W, height: H }} className="self-end">
      {[1, 5, 10, 15, 20].filter(p => p <= n).map(p => <line key={p} x1="0" x2={W - R} y1={y(p)} y2={y(p)} stroke="var(--line)"/>)}
      {drivers.slice(10).map(d => <path key={d.id} d={path(d)} fill="none" stroke="var(--quiet)" strokeOpacity=".3" strokeWidth={fs / 10}/>)}
      {[...ends].reverse().map(({ d, at }) => <g key={d.id} className="tint" style={colour(d.team, year, d.step)}>
        <path d={path(d)} fill="none" style={{ stroke: 'var(--series)' }} strokeWidth={d === winner ? fs / 2.8 : fs / 5} strokeLinejoin="round" strokeLinecap="round"/>
        <text x={W - R + fs * .5} y={at} style={{ fontSize: fs, fontWeight: 700, fill: 'var(--text)' }}>{d.code}</text></g>)}
      {Array.from({ length: Math.floor(laps / 20) + 1 }, (_, i) => i ? i * 20 : 1).map(l => <text key={l} x={x(l)} y={H - 3} textAnchor={l > 1 ? 'middle' : 'start'} style={{ fontSize: fs * .82, fill: 'var(--muted)' }}>{l === 1 ? 'Lap 1' : l}</text>)}
    </svg>
    const head = <div><div className="sp-sub [&&]:mt-0 [&&]:mb-[.25em]">{session === 'sprint' ? 'Sprint winner' : 'Winner'}{from}</div><div className="sp-title">{name(winner).slice(0, -surname(name(winner)).length)}<br/>{surname(name(winner))}</div></div>
    const podium = <div className="grid" style={{ gap: by(shape, 10, 10, 18), fontSize: by(shape, 20, 25, 35) }}>{drivers.slice(0, 3).map((d, i) =>
      <div key={d.id} className="tint flex items-center gap-[.6em]" style={colour(d.team, year, d.step)}><span className="w-[.8em] text-quiet">{i + 1}</span><i className="w-[.22em] h-[1.1em] rounded-[3px] bg-(color:--series)"/>
        <b className="font-[650]">{surname(name(d))}</b><span className="ml-auto text-muted">{behind(d)}</span></div>)}</div>
    const tiles = <div className="sp-facts">{facts.slice(0, shape === 'Wide' ? 2 : 3).map(([v, what]) => <span key={what}><b>{v}</b>{what}</span>)}</div>
    return <Frame shape={shape} team={colour(winner.team, year, winner.step)} when={when} line="Places lap by lap, start to flag."
      mid={by(shape, 'grid-cols-[356px_minmax(0,1fr)]', 'grid-rows-[auto_minmax(0,1fr)]', 'grid-rows-[auto_auto_minmax(0,1fr)_auto]')}>
      {shape === 'Wide' ? <><div className="grid content-between">{head}{podium}{tiles}</div>{chart}</>
        : shape === 'Square' ? <><div className="grid grid-cols-[1fr_430px] gap-12.5 items-end">{head}{podium}</div>{chart}</> : <>{head}{podium}{chart}{tiles}</>}
    </Frame>
  } }
}
