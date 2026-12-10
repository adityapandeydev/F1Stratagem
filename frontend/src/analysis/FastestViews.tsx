import type { CSSProperties } from 'react'
import { getJson } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty } from '../ui/States'
import { Method } from '../ui/Method'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { projector, W, H } from '../components/TrackCard'
import type { CircuitMap } from '../api/types/circuit-map'
import type { EventFastestLaps, FastLapDriver } from '../api/types/event-fastest-laps'
import { Tyre } from './Tyre'

export type Row = FastLapDriver & { step: number }
const lapTime = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(3).padStart(6, '0')}`
const sec = (s: number) => s.toFixed(3)

/** The circuit drawn in three parts, each in the colour of the driver with the session's best time in that sector. Sector lines are not
 *  in the map data: they are placed where the share of lap time along the map's measured speed trace matches each sector's share. */
export function SectorOwners({ data, rows, year }: { data: EventFastestLaps; rows: Row[]; year: number }) {
  const map = useApi(signal => getJson<CircuitMap>(`/api/v1/circuits/${data.event.circuit_id}/map?event=${data.event.event_key}`, signal),
    [data.event.circuit_id, data.event.event_key])
  const b = data.best
  const owner = (k: 's1' | 's2' | 's3') => b[k] == null ? undefined : rows.find(r => r[k] != null && Math.abs(r[k]! - b[k]!) < 1e-6)
  const owners = (['s1', 's2', 's3'] as const).map(k => ({ k, r: owner(k), t: b[k] }))
  return <Card eyebrow="Sectors" title="Who owned each sector" actions={<span className="fx-approx" title="The map has no sector lines: they are placed by each sector's share of the lap time">sector bounds approximate</span>}>
    {map.status === 'loading' ? <div className="fx-map-ph"/> : map.status === 'error' ? <OwnerList owners={owners} year={year}/> : (() => {
      const m = map.data, pts = m.points
      const project = projector(m.rotation, pts.map(p => p[0]), pts.map(p => p[1]))
      const xy = pts.map(([x, y]) => project(x, y))
      // time along the lap from the measured speed trace
      const cum = [0]
      for (let i = 1; i < pts.length; i++) {
        const ds = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]), v = Math.max(30, ((pts[i][2] ?? 200) + (pts[i - 1][2] ?? 200)) / 2)
        cum.push(cum[i - 1] + ds / v)
      }
      const total = cum.at(-1) || 1
      const s1 = b.s1 ?? 1, s2 = b.s2 ?? 1, s3 = b.s3 ?? 1, sum = s1 + s2 + s3
      const cut1 = cum.findIndex(c => c / total >= s1 / sum), cut2 = cum.findIndex(c => c / total >= (s1 + s2) / sum)
      const parts = [[0, cut1], [cut1, cut2], [cut2, xy.length - 1]]
      const path = (a: number, z: number) => xy.slice(a, z + 1).map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ')
      const mid = (a: number, z: number) => xy[Math.floor((a + z) / 2)]
      return <svg viewBox={`0 0 ${W} ${H}`} className="fx-map" role="img" aria-label="The circuit coloured by who set each sector's best time">
        <path d={path(0, xy.length - 1)} className="fx-road"/>
        {parts.map(([a, z], i) => { const o = owners[i]
          return <g key={i} className="tint" style={o.r ? colour(o.r.driver.team.name, year, o.r.step) : undefined}>
            <path d={path(a, z)} className="fx-glow"/><path d={path(a, z)} className="fx-sector"/>
          </g> })}
        <circle cx={xy[0][0]} cy={xy[0][1]} r="5" className="fx-start"><title>Start and finish line</title></circle>
        {parts.map(([a, z], i) => { const o = owners[i], [cx, cy] = mid(a, z), label = `S${i + 1} · ${o.r?.driver.code ?? '–'}${o.t != null ? ' ' + sec(o.t) : ''}`
          return <g key={'l' + i} className="tint" style={o.r ? colour(o.r.driver.team.name, year, o.r.step) : undefined}>
            <rect x={cx - label.length * 3.6 - 10} y={cy - 13} width={label.length * 7.2 + 20} height="26" rx="13" className="fx-label"/>
            <text x={cx} y={cy + 4.5} textAnchor="middle" className="fx-label-t">{label}</text>
          </g> })}
      </svg>
    })()}
    <Method>Each sector in the colour of the driver with the session’s best time in it (from any flying lap). The timing feed gives the
      sector times but not where the sector lines are, so they are placed where the share of lap time along the circuit’s measured speed
      trace matches each sector’s share of the best sectors: close, not exact.</Method>
  </Card>
}

function OwnerList({ owners, year }: { owners: { k: string; r?: Row; t: number | null }[]; year: number }) {
  return <ol className="fx-owners">{owners.map((o, i) => <li key={o.k} className="tint" style={o.r ? colour(o.r.driver.team.name, year, o.r.step) : undefined}>
    <small>Sector {i + 1}</small><b className="pace-team"><i/>{o.r?.driver.code ?? '–'}</b><span className="fl-num">{o.t != null ? sec(o.t) : '–'}</span></li>)}</ol>
}

/** The session's best lap as the headline with four figures under it. */
export function PoleCard({ data, rows, year, qualifying }: { data: EventFastestLaps; rows: Row[]; year: number; qualifying: boolean }) {
  const timed = rows.filter(r => r.best).sort((a, b) => a.best!.time_s - b.best!.time_s)
  const top = timed[0], last = timed.at(-1)
  const trap = rows.filter(r => r.st != null).sort((a, b) => b.st! - a.st!)[0]
  const laps = rows.reduce((a, r) => a + r.laps, 0), deleted = rows.reduce((a, r) => a + r.deleted, 0)
  if (!top) return <Card eyebrow={qualifying ? 'Quickest lap' : 'Fastest lap'}><Empty>No timed laps.</Empty></Card>
  const l = top.best!
  return <Card className="fx-pole tint" eyebrow={qualifying ? 'Quickest lap' : 'Fastest lap'}>
    <div style={colour(top.driver.team.name, year, top.step)} className="tint fx-pole-head">
      <b className="fx-pole-time">{lapTime(l.time_s)}</b>
      <p className="fx-pole-who">{top.driver.code}</p>
      <p className="fx-pole-sub">{teamDisplayName(top.driver.team.name, year)}{l.compound && <Tyre compound={l.compound} used={l.fresh_tyre === false}/>}
        {qualifying && l.part ? ` ${l.part} · ` : ' '}lap {l.lap}{l.st != null ? ` · ${l.st} km/h at the trap` : ''}</p>
    </div>
    <div className="fx-tiles">
      <div><p className="eyebrow">Best sectors</p><b>{data.best.ideal != null ? lapTime(data.best.ideal) : '–'}</b>
        <small>the session’s best three sectors{data.best.ideal != null ? `, ${sec(l.time_s - data.best.ideal)} under the lap` : ''}</small></div>
      <div><p className="eyebrow">Spread</p><b>{last && last !== top ? '+' + sec(last.best!.time_s - l.time_s) : '–'}</b>
        <small>quickest to slowest best lap ({timed.length} drivers)</small></div>
      <div><p className="eyebrow">Top speed</p><b>{trap ? `${trap.st} km/h` : '–'}</b><small>{trap ? `${trap.driver.code} at the speed trap` : 'no readings'}</small></div>
      <div><p className="eyebrow">Laps timed</p><b>{laps}</b><small>{deleted ? `${deleted} deleted (track limits)` : 'none deleted'}</small></div>
    </div>
  </Card>
}

/** Qualifying parts side by side: each part's order with the gap to its quickest; below the line the drivers with no time in the next part
 *  (knocked out, or through but without a lap that stood). */
export function PartColumns({ data, rows, year }: { data: EventFastestLaps; rows: Row[]; year: number }) {
  const parts = data.parts
  const time = (r: Row, p: string) => r.parts.find(x => x.part === p)?.time_s
  return <div className="fx-parts" style={{ '--n': parts.length } as CSSProperties}>{parts.map((p, i) => {
    const list = rows.filter(r => time(r, p) != null).sort((a, b) => time(a, p)! - time(b, p)!)
    const next = parts[i + 1]
    const through = next ? new Set(rows.filter(r => time(r, next) != null).map(r => r.driver.id)) : null
    const best = list[0] ? time(list[0], p)! : 0
    // the cut: drivers who set a time here but none in the next part (shown after the line)
    const ins = through ? list.filter(r => through.has(r.driver.id)) : list, outs = through ? list.filter(r => !through.has(r.driver.id)) : []
    const line = (r: Row, k: number, out = false) => <li key={r.driver.id} className={'tint' + (out ? ' out' : '')} style={colour(r.driver.team.name, year, r.step)}>
      <span className="fl-num pit-n">{k + 1}</span><span className="pace-team"><i/>{r.driver.code}</span>
      <span className={'fl-num' + (k === 0 ? ' fl-best' : '')}>{k === 0 ? lapTime(time(r, p)!) : '+' + sec(time(r, p)! - best)}</span></li>
    return <div key={p} className="fx-part">
      <p className="fx-part-head"><b>{p}</b><small>{list.length} cars</small></p>
      <ol>{ins.map((r, k) => line(r, list.indexOf(r)))}</ol>
      {outs.length > 0 && <><p className="fx-cut">no time in {next}</p><ol>{outs.map(r => line(r, list.indexOf(r), true))}</ol></>}
    </div>
  })}</div>
}

/** Every driver's highest speed-trap reading as a dot on one scale, quickest first. */
export function TrapDots({ data, rows, year }: { data: EventFastestLaps; rows: Row[]; year: number }) {
  const sorted = [...rows].filter(r => r.st != null).sort((a, b) => b.st! - a.st!)
  if (!sorted.length) return <Empty>No speed trap readings for this session.</Empty>
  const lo = Math.floor((sorted.at(-1)!.st! - 3) / 5) * 5, hi = data.best.st ?? sorted[0].st!
  const x = (v: number) => (v - lo) / Math.max(1, hi - lo) * 100
  return <ol className="fx-traps">{sorted.map(r => <li key={r.driver.id} className="tint" style={colour(r.driver.team.name, year, r.step)}>
    <span className="pace-team"><i/>{r.driver.code}</span>
    <span className="fx-trap-lane"><i className="fx-trap-stem" style={{ width: `${x(r.st!)}%` }}/><i className="fx-trap-dot" style={{ left: `${x(r.st!)}%` }}/></span>
    <span className={'fl-num' + (r.st === data.best.st ? ' fl-best' : '')}>{r.st}</span>
  </li>)}</ol>
}
