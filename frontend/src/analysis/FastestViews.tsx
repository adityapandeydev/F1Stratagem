import { useMemo, type CSSProperties } from 'react'
import { getJson } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty } from '../ui/States'
import { Method } from '../ui/Method'
import { fastestOwners } from '../methods/race'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { Track } from '../components/Track'
import type { CircuitMap } from '../api/types/circuit-map'
import type { EventFastestLaps, FastLapDriver } from '../api/types/event-fastest-laps'
import { Tyre } from './Tyre'
import { tip } from '../ui/tip'

const fxTilesDiv = 'px-3.5 py-3 gap-0.75 rounded-[14px] border border-line grid bg-surface'
const fxTilesB = 'text-[24px] font-light tracking-[-.02em] tabular-nums'
const fxTilesSmall = 'text-muted text-[11.5px] leading-[1.35]'

export type Row = FastLapDriver & { step: number }
const lapTime = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(3).padStart(6, '0')}`
const sec = (s: number) => s.toFixed(3)

/** The circuit cut into its three sectors. Sector lines are not in the map data: they are placed where the share of lap time along the map's
 *  measured speed trace matches each sector's share. Null where there is no map. */
export function useSectorMap(event?: EventFastestLaps['event'], best?: EventFastestLaps['best']) {
  const map = useApi(signal => event ? getJson<CircuitMap>(`/api/v1/circuits/${event.circuit_id}/map?event=${event.event_key}`, signal) : Promise.resolve(null),
    [event?.circuit_id, event?.event_key])
  return useMemo(() => {
    if (map.status === 'loading' || (map.status === 'ok' && !map.data)) return 'loading' as const
    if (map.status === 'error' || !map.data) return null
    const m = map.data, pts = m.points
    // time along the lap from the measured speed trace
    const cum = [0]
    for (let i = 1; i < pts.length; i++) {
      const ds = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]), v = Math.max(30, ((pts[i][2] ?? 200) + (pts[i - 1][2] ?? 200)) / 2)
      cum.push(cum[i - 1] + ds / v)
    }
    const total = cum.at(-1) || 1
    const s1 = best?.s1 ?? 1, s2 = best?.s2 ?? 1, s3 = best?.s3 ?? 1, sum = s1 + s2 + s3
    const line = (share: number) => Math.max(0, cum.findIndex(c => c / total >= share)) / pts.length
    return { map: m, cuts: [0, line(s1 / sum), line((s1 + s2) / sum), 1] }
  }, [map, best])
}
export type SectorMap = ReturnType<typeof useSectorMap>

/** The circuit drawn in three parts, each in the colour of the driver with the session's best time in that sector. */
export function SectorOwners({ data, rows, year, map }: { data: EventFastestLaps; rows: Row[]; year: number; map: SectorMap }) {
  const b = data.best
  const owner = (k: 's1' | 's2' | 's3') => b[k] == null ? undefined : rows.find(r => r[k] != null && Math.abs(r[k]! - b[k]!) < 1e-6)
  const owners = (['s1', 's2', 's3'] as const).map(k => ({ k, r: owner(k), t: b[k] }))
  const look = (r?: Row) => r ? { style: colour(r.driver.team.name, year, r.step) } : { tone: 'var(--track-road)' }
  return <Card eyebrow="Sectors" title="Who owned each sector" actions={<span className="px-2.5 py-1 rounded-pill border border-[color-mix(in_srgb,#ffd60a_50%,transparent)] text-[#d9a91a] text-[11px] font-[650] whitespace-nowrap" {...tip({ who: 'Approximate', text: "The map has no sector lines: they are placed by each sector's share of the lap time." })}>sector bounds approximate</span>}>
    {map === 'loading' ? <div className="aspect-[878/475]"/> : !map ? <OwnerList owners={owners} year={year}/> :
      <Track map={map.map} label="The circuit coloured by who set each sector's best time" cuts={map.cuts.slice(1, 3)}
        stretches={owners.map(({ r }, i) => ({ id: i, from: map.cuts[i], to: map.cuts[i + 1], ...look(r) }))}
        flags={owners.map(({ r, t }, i) => ({ at: (map.cuts[i] + map.cuts[i + 1]) / 2, label: `S${i + 1} ${r?.driver.code ?? '–'}${t != null ? ' ' + sec(t) : ''}`, ...look(r) }))}/>}
    <Method m={fastestOwners}/>
  </Card>
}

/** One sector lit on the small circuit. */
export function SectorPlace({ map, n }: { map: SectorMap; n: number }) {
  if (!map || map === 'loading') return <span/>
  return <Track map={map.map} small label={`Sector ${n + 1}`} stretches={[{ id: n, from: map.cuts[n], to: map.cuts[n + 1], tone: 'var(--fastest)' }]}/>
}

function OwnerList({ owners, year }: { owners: { k: string; r?: Row; t: number | null }[]; year: number }) {
  return <ol className="gap-2.5 grid">{owners.map((o, i) => <li key={o.k} className="tint grid grid-cols-[80px_1fr_auto] items-center" style={o.r ? colour(o.r.driver.team.name, year, o.r.step) : undefined}>
    <small>Sector {i + 1}</small><b className="pace-team"><i className="bg-(color:--series)"/>{o.r?.driver.code ?? '–'}</b><span className="fl-num">{o.t != null ? sec(o.t) : '–'}</span></li>)}</ol>
}

/** The session's best lap as the headline with four figures under it. */
export function PoleCard({ data, rows, year, qualifying }: { data: EventFastestLaps; rows: Row[]; year: number; qualifying: boolean }) {
  const timed = rows.filter(r => r.best).sort((a, b) => a.best!.time_s - b.best!.time_s)
  const top = timed[0], last = timed.at(-1)
  const trap = rows.filter(r => r.st != null).sort((a, b) => b.st! - a.st!)[0]
  const laps = rows.reduce((a, r) => a + r.laps, 0), deleted = rows.reduce((a, r) => a + r.deleted, 0)
  if (!top) return <Card eyebrow={qualifying ? 'Quickest lap' : 'Fastest lap'}><Empty>No timed laps.</Empty></Card>
  const l = top.best!
  return <Card className="tint flex flex-col" eyebrow={qualifying ? 'Quickest lap' : 'Fastest lap'}>
    <div style={colour(top.driver.team.name, year, top.step)} className="tint mb-4">
      <b className="block text-[clamp(40px,4vw,60px)] font-bold tracking-[-.03em] text-(color:--fastest) tabular-nums leading-[1.05]">{lapTime(l.time_s)}</b>
      <p className="mt-1.5 text-[26px] font-[750] text-(color:--series)">{top.driver.code}</p>
      <p className="mt-1 gap-1.5 flex items-center flex-wrap text-muted text-[13px]">{teamDisplayName(top.driver.team.name, year)}{l.compound && <Tyre compound={l.compound} used={l.fresh_tyre === false}/>}
        {qualifying && l.part ? ` ${l.part} · ` : ' '}lap {l.lap}{l.st != null ? ` · ${l.st} km/h at the trap` : ''}</p>
    </div>
    <div className="mt-auto gap-2.5 grid grid-cols-[1fr_1fr]">
      <div className={fxTilesDiv}><p className="eyebrow">Best sectors</p><b className={fxTilesB}>{data.best.ideal != null ? lapTime(data.best.ideal) : '–'}</b>
        <small className={fxTilesSmall}>the session’s best three sectors{data.best.ideal != null ? `, ${sec(l.time_s - data.best.ideal)} under the lap` : ''}</small></div>
      <div className={fxTilesDiv}><p className="eyebrow">Spread</p><b className={fxTilesB}>{last && last !== top ? '+' + sec(last.best!.time_s - l.time_s) : '–'}</b>
        <small className={fxTilesSmall}>quickest to slowest best lap ({timed.length} drivers)</small></div>
      <div className={fxTilesDiv}><p className="eyebrow">Top speed</p><b className={fxTilesB}>{trap ? `${trap.st} km/h` : '–'}</b><small className={fxTilesSmall}>{trap ? `${trap.driver.code} at the speed trap` : 'no readings'}</small></div>
      <div className={fxTilesDiv}><p className="eyebrow">Laps timed</p><b className={fxTilesB}>{laps}</b><small className={fxTilesSmall}>{deleted ? `${deleted} deleted (track limits)` : 'none deleted'}</small></div>
    </div>
  </Card>
}

/** Qualifying parts side by side: each part's order with the gap to its quickest; below the line the drivers with no time in the next part
 *  (knocked out, or through but without a lap that stood). */
export function PartColumns({ data, rows, year }: { data: EventFastestLaps; rows: Row[]; year: number }) {
  const parts = data.parts
  const time = (r: Row, p: string) => r.parts.find(x => x.part === p)?.time_s
  return <div className="gap-2.5 grid grid-cols-[repeat(var(--n),minmax(0,1fr))] [&&]:upto-700:grid-cols-[1fr]" style={{ '--n': parts.length } as CSSProperties}>{parts.map((p, i) => {
    const list = rows.filter(r => time(r, p) != null).sort((a, b) => time(a, p)! - time(b, p)!)
    const next = parts[i + 1]
    const through = next ? new Set(rows.filter(r => time(r, next) != null).map(r => r.driver.id)) : null
    const best = list[0] ? time(list[0], p)! : 0
    // the cut: drivers who set a time here but none in the next part (shown after the line)
    const ins = through ? list.filter(r => through.has(r.driver.id)) : list, outs = through ? list.filter(r => !through.has(r.driver.id)) : []
    const line = (r: Row, k: number, out = false) => <li key={r.driver.id} className={'tint gap-1.5 grid grid-cols-[20px_1fr_auto] items-center min-h-6 text-[12.5px] [&.out]:opacity-50' + (out ? ' out' : '')} style={colour(r.driver.team.name, year, r.step)}>
      <span className="fl-num pit-n">{k + 1}</span><span className="pace-team"><i className="bg-(color:--series)"/>{r.driver.code}</span>
      <span className={'fl-num' + (k === 0 ? ' fl-best' : '')}>{k === 0 ? lapTime(time(r, p)!) : '+' + sec(time(r, p)! - best)}</span></li>
    return <div key={p} className="px-3 pt-3 pb-2 rounded-[14px] border border-line bg-surface">
      <p className="mb-1.5 flex justify-between items-baseline"><b>{p}</b><small className="text-muted text-[11.5px]">{list.length} cars</small></p>
      <ol>{ins.map(r => line(r, list.indexOf(r)))}</ol>
      {outs.length > 0 && <><p className="pt-0.5 mt-1 mb-0.5 border-t-[1.5px] border-t-[#e5484d] border-dashed text-[#e5484d] text-[10px] font-bold tracking-[.08em] uppercase text-right">no time in {next}</p><ol>{outs.map(r => line(r, list.indexOf(r), true))}</ol></>}
    </div>
  })}</div>
}
