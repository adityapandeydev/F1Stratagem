import { useState } from 'react'
import type { BuiltSeason, BuiltRace } from '../api/types/calendar-build'
import type { Venue } from './builderApi'
import { climateWeek, seasonSundays, weekLabel } from './builderApi'

export type Race = { circuit: string; date: string }

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const km = (x: number) => Math.round(x).toLocaleString('en-GB') + ' km'

/** Runs of consecutive race weeks (indices into the season's Sundays), and the free July-August runs of 4 or more. */
function shape(weeks: number[], sundays: string[]) {
  const runs: number[][] = []
  for (const w of [...weeks].sort((a, b) => a - b)) {
    const last = runs[runs.length - 1]
    if (last && w === last[last.length - 1] + 1) last.push(w); else runs.push([w])
  }
  const taken = new Set(weeks), breaks: number[][] = []
  let cur: number[] = []
  sundays.forEach((d, k) => {
    const summer = d.slice(5, 7) === '07' || d.slice(5, 7) === '08'
    if (summer && !taken.has(k)) cur.push(k)
    else { if (cur.length >= 4) breaks.push(cur); cur = [] }
  })
  if (cur.length >= 4) breaks.push(cur)
  return { runs, breaks }
}

/** One season of the calendar as a strip of its Sundays: rounds placed by week, blocks and the summer break marked. When
 * editable, a round moves by dragging it, or by clicking it and then a free week; weeks its climate blocks are hatched. */
/** What the season lines' colours and marks mean (one legend above them). */
export function SeasonLegend() {
  return <p className="sl-legend" aria-label="Legend">
    <span><i className="sl-key"/>Permanent venue</span>
    <span><i className="sl-key rotation"/>Rotation venue (this season's turn)</span>
    <span><i className="sl-key-dot"/>Climate caution: hover the round for why</span>
    <span><b>double · triple</b> races on consecutive weekends</span>
  </p>
}

export function SeasonLine({ year, races, venues, built, editable, suggested, selected, onSelect, onChange, rotation }: {
  /** the venues of the rotation slots (their chips are drawn as rotation venues) */
  rotation?: Set<string>
  year: number; races: Race[]; venues: Map<string, Venue>; built: BuiltSeason | null; editable: boolean; suggested: boolean
  selected: boolean; onSelect: () => void; onChange?: (races: Race[]) => void
}) {
  const sundays = seasonSundays(year)
  const [moving, setMoving] = useState<string | null>(null)
  const at = new Map(races.map(r => [r.date, r.circuit]))
  const weeks = races.map(r => sundays.indexOf(r.date)).filter(k => k >= 0)
  const { runs, breaks } = shape(weeks, sundays)
  const route = suggested ? built?.best : built?.user ?? null
  const info = new Map<string, BuiltRace>((route?.races ?? []).map(r => [r.circuit, r]))
  const unplaced = (built?.venues ?? []).filter(id => !races.some(r => r.circuit === id))
  const blockedFor = (id: string | null, k: number) => {
    const c = id ? venues.get(id)?.climate : undefined
    const w = c?.[climateWeek(sundays[k]) - 1]
    return w?.status === 'blocked' ? w.why[0] : null
  }
  const place = (id: string, k: number) => {
    if (!editable || !onChange || at.has(sundays[k]) || blockedFor(id, k)) return
    onChange([...races.filter(r => r.circuit !== id), { circuit: id, date: sundays[k] }].sort((a, b) => a.date.localeCompare(b.date)))
    setMoving(null)
  }
  const unplace = (id: string) => { onChange?.(races.filter(r => r.circuit !== id)); setMoving(null) }
  const months: { m: string; n: number }[] = []
  for (const d of sundays) {
    const m = MON[Number(d.slice(5, 7)) - 1]
    if (months.length && months[months.length - 1].m === m) months[months.length - 1].n++; else months.push({ m, n: 1 })
  }
  const broken = built?.broken ?? []
  const chip = (id: string, k: number | null) => {
    const v = venues.get(id), r = info.get(id)
    const rot = rotation?.has(id) ?? false
    const tip = [`${v?.name ?? id} · ${rot ? 'rotation venue' : 'permanent venue'}`, k != null ? `${weekLabel(sundays[k])} (${sundays[k]})` : 'no date yet',
      r && r.leg_km ? `${km(r.leg_km)} from the previous race` : '', ...(r?.warnings ?? [])].filter(Boolean).join('\n')
    return <button type="button" key={id} className="sl-chip" data-role={rot ? 'rotation' : undefined} data-warn={r?.warnings.length ? '' : undefined}
      data-moving={moving === id ? '' : undefined} title={tip} draggable={editable}
      onDragStart={e => { e.dataTransfer.setData('text/plain', id); setMoving(id) }} onDragEnd={() => setMoving(null)}
      onClick={e => { e.stopPropagation(); if (editable) setMoving(moving === id ? null : id) }}>{v?.code ?? id.slice(0, 3).toUpperCase()}</button>
  }
  const verdict = built == null ? null
    : built.infeasible ? <span className="bad">{built.infeasible}</span>
    : suggested ? built.best && <span>{km(built.best.total_km)} · {built.proved ? 'the shortest order that keeps every rule' : `best order found, at most ${km(built.gap_km)} above the shortest possible`}</span>
    : built.user && <span>{km(built.user.total_km)}{built.more_km != null && (built.more_km > 0.5 ? ` · ${km(built.more_km)} more than the best order` : ' · as short as the best order')}</span>
  return <section className="sl" data-selected={selected ? '' : undefined} onClick={onSelect} aria-label={`Season ${year}`}>
    <header>
      <h3>{year}</h3>
      <p>{races.length} races{verdict && <> · {verdict}</>}</p>
      {suggested && editable && <em className="sl-tag">Suggested</em>}
    </header>
    <div className="sl-strip" style={{ ['--n' as string]: sundays.length }}>
      {months.map((m, i) => <span key={i} className="sl-month" style={{ gridColumn: `span ${m.n}` }}>{m.m}</span>)}
      {sundays.map((d, k) => {
        const id = at.get(d), blocked = !id && moving ? blockedFor(moving, k) : null
        const brk = breaks.some(b => b.includes(k))
        return <div key={d} className="sl-cell" data-break={brk ? '' : undefined} data-blocked={blocked ? '' : undefined}
          data-open={!id && moving && !blocked ? '' : undefined} title={blocked ? `${venues.get(moving!)?.name}: ${blocked}` : `${d}`}
          onDragOver={e => { if (!id && editable) e.preventDefault() }}
          onDrop={e => { e.preventDefault(); place(e.dataTransfer.getData('text/plain'), k) }}
          onClick={e => { if (moving && !id) { e.stopPropagation(); place(moving, k) } }}>
          {id ? chip(id, k) : null}
        </div>
      })}
      {runs.filter(r => r.length > 1).map(r => <span key={r[0]} className="sl-run" style={{ gridColumn: `${r[0] + 1} / span ${r.length}` }}>{r.length === 3 ? 'triple' : 'double'}</span>)}
      {breaks.map(b => <span key={b[0]} className="sl-break" style={{ gridColumn: `${b[0] + 1} / span ${b.length}` }}>summer break · {b.length} weeks</span>)}
    </div>
    {editable && (unplaced.length > 0 || moving) && <div className="sl-tray">
      {unplaced.length > 0 && <><small>No date yet:</small>{unplaced.map(id => chip(id, null))}</>}
      {moving && <span className="sl-hint">{venues.get(moving)?.name}: click a free week or drag it there{races.some(r => r.circuit === moving) && <> · <button type="button" className="link" onClick={e => { e.stopPropagation(); unplace(moving) }}>take its date away</button></>}</span>}
    </div>}
    {broken.length > 0 && !suggested && <ul className="sl-broken">{broken.map((b, i) => <li key={i}>{b}</li>)}</ul>}
  </section>
}
