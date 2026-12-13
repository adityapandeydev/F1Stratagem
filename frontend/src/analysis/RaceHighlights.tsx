import { seasonRaces } from '../seasons/shared'
import type { CSSProperties, ReactNode } from 'react'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { colour } from '../championship/standings'
import type { EventRaceEvents } from '../api/types/event-race-events'

const rhCodes = 'gap-x-2 gap-y-1 flex flex-wrap basis-full text-[12px]'

const clock = (s: number) => { const m = Math.floor(s / 60), r = s - m * 60; return m ? `${m}:${r.toFixed(3).padStart(6, '0')}` : r.toFixed(3) }
const parse = (t: string | null) => { if (!t) return null; const [m, s] = t.includes(':') ? t.split(':') : ['0', t]; const v = +m * 60 + +s; return isFinite(v) ? v : null }
const plus = (v: number) => '+' + v.toFixed(3)

type Who = { code: string; team: string }
type Line = { who: Who; value: string }
type Tile = { label: string; note?: string; lead?: Line; rest?: Line[]; big?: ReactNode; wide?: boolean; empty?: string }

/** The race at a glance: one fact per tile, one big figure, the next two below it. */
export function RaceHighlights({ d, year, session }: { d: EventRaceEvents; year: number; session: 'race' | 'sprint' }) {
  const key = d.event.event_key
  const fast = useApi(signal => api.fastestLaps(key, session, signal), [key, session])
  const pits = useApi(signal => api.pitStops(key, session, signal), [key, session])
  const laps = useApi(signal => api.laps(key, session, [], signal), [key, session])
  const races = useApi(signal => seasonRaces(year, signal), [year])
  const quali = useApi(signal => session === 'race' ? api.qualifying(key, signal) : Promise.reject(new Error('sprint')), [key, session])
  const who = (code: string): Who => ({ code, team: d.drivers.find(r => r.driver.code === code)?.driver.team.name ?? '' })
  const top = <T,>(xs: T[], score: (x: T) => number | null, code: (x: T) => string, show: (v: number, lead: number) => string, take = 3) => {
    const s = xs.map(x => ({ x, v: score(x) })).filter((y): y is { x: T; v: number } => y.v != null).sort((a, b) => b.v - a.v).slice(0, take)
    return s.map(y => ({ who: who(code(y.x)), value: show(y.v, s[0].v) }))
  }
  const tiles: Tile[] = []
  // winner and podium
  const fin = d.drivers.filter(r => r.finish != null).sort((a, b) => a.finish! - b.finish!)
  const w = fin[0]
  tiles.push(w ? { label: 'Winner', wide: true, lead: { who: who(w.driver.code), value: w.pit_lane_start ? 'from the pit lane' : `from P${w.grid}` },
    rest: fin.slice(1, 3).map(r => ({ who: who(r.driver.code), value: `P${r.finish} · from ${r.pit_lane_start ? 'pit lane' : 'P' + r.grid}` })) }
    : { label: 'Winner', wide: true, empty: 'No classification yet.' })
  // pole (race) or first on the grid (sprint)
  if (session === 'race' && quali.status === 'ok' && races.status === 'ok') {
    const q = quali.data.results.map(r => ({ code: r.driver.code ?? '', t: parse(r.q3), pos: r.position })).filter(r => r.pos != null).sort((a, b) => a.pos! - b.pos!)
    // pole = the driver credited with it (the car that started first); the fastest qualifier when a grid penalty moved them back
    const credited = races.data.races.find(r => r.event.round === d.event.round)?.pole?.driver.code ?? null
    const p = q.find(r => r.code === credited) ?? (credited ? { code: credited, t: null, pos: null } : null), fastest = q[0]
    if (p && fastest && p.code !== fastest.code) tiles.push({ label: 'Pole', note: 'started first', lead: { who: who(p.code), value: p.pos != null ? `P${p.pos} in qualifying` : '' },
      rest: [{ who: who(fastest.code), value: `fastest in qualifying${fastest.t != null ? ' · ' + clock(fastest.t) : ''}, moved back on the grid` }] })
    else if (p) tiles.push({ label: 'Pole', lead: { who: who(p.code), value: p.t != null ? clock(p.t) : '' },
      rest: q.filter(r => r.code !== p.code).slice(0, 2).map(r => ({ who: who(r.code), value: r.t != null && p.t != null ? plus(r.t - p.t) : `P${r.pos}` })) })
  } else if (session === 'sprint') {
    const g = d.drivers.filter(r => r.grid != null && r.grid > 0).sort((a, b) => a.grid! - b.grid!)
    if (g[0]) tiles.push({ label: 'First on the grid', lead: { who: who(g[0].driver.code), value: 'P1' }, rest: g.slice(1, 3).map(r => ({ who: who(r.driver.code), value: `P${r.grid}` })) })
  }
  // fastest lap
  if (fast.status === 'ok') {
    const f = fast.data.drivers.filter(r => r.best).sort((a, b) => a.best!.time_s - b.best!.time_s)
    tiles.push(f[0] ? { label: 'Fastest lap', lead: { who: who(f[0].driver.code), value: `${clock(f[0].best!.time_s)} · lap ${f[0].best!.lap}` },
      rest: f.slice(1, 3).map(r => ({ who: who(r.driver.code), value: plus(r.best!.time_s - f[0].best!.time_s) })) } : { label: 'Fastest lap', empty: 'No timed laps.' })
  }
  // laps led and longest stint, from the lap table
  if (laps.status === 'ok') {
    const c = laps.data.columns, led = new Map<string, number>(), stints = new Map<string, number>()
    const codeOf = new Map(laps.data.drivers.map(x => [x.id, x.code]))
    c.lap.forEach((_, i) => {
      const code = codeOf.get(c.driver[i]) ?? c.driver[i]
      if (c.position[i] === 1) led.set(code, (led.get(code) ?? 0) + 1)
      if (c.stint[i] != null) { const k = code + '|' + c.stint[i] + '|' + (c.compound[i] ?? ''); stints.set(k, (stints.get(k) ?? 0) + 1) }
    })
    const l = top([...led], x => x[1], x => x[0], v => `${v} lap${v === 1 ? '' : 's'}`)
    tiles.push(l.length ? { label: 'Most laps led', lead: l[0], rest: l.slice(1) } : { label: 'Most laps led', empty: 'No lap positions.' })
    const s = [...stints].map(([k, n]) => ({ code: k.split('|')[0], tyre: k.split('|')[2], n })).sort((a, b) => b.n - a.n).slice(0, 3)
    tiles.push(s.length ? { label: 'Longest stint', lead: { who: who(s[0].code), value: `${s[0].n} laps${s[0].tyre ? ' · ' + s[0].tyre.toLowerCase() : ''}` },
      rest: s.slice(1).map(x => ({ who: who(x.code), value: `${x.n} laps${x.tyre ? ' · ' + x.tyre.toLowerCase() : ''}` })) } : { label: 'Longest stint', empty: 'No stints.' })
  }
  // the start, movers, passes
  const gain = d.drivers.filter(r => r.lap1 != null && r.cause_group !== 'dns')
  const g1 = top(gain, r => (r.grid ?? d.starters) - r.lap1!, r => r.driver.code, v => (v > 0 ? '+' : '') + v + ' places')
  tiles.push(g1.length && parseInt(g1[0].value) > 0 ? { label: 'Lap 1', note: 'places gained', lead: g1[0], rest: g1.slice(1) } : { label: 'Lap 1', note: 'places gained', empty: 'Nobody gained a place.' })
  const mv = top(d.drivers.filter(r => r.finish != null), r => (r.grid || d.starters) - r.finish!, r => r.driver.code, v => (v > 0 ? '+' : '') + v + ' places')
  tiles.push(mv.length && parseInt(mv[0].value) > 0 ? { label: 'Biggest mover', note: 'grid to finish', lead: mv[0], rest: mv.slice(1) } : { label: 'Biggest mover', note: 'grid to finish', empty: 'Nobody gained a place.' })
  const ps = top(d.drivers, r => r.passes_made || null, r => r.driver.code, v => `${v} pass${v === 1 ? '' : 'es'}`)
  tiles.push(ps.length ? { label: 'Most passes on track', lead: ps[0], rest: ps.slice(1) } : { label: 'Most passes on track', empty: 'No passes on track.' })
  // pit stops
  if (pits.status === 'ok') {
    const st = pits.data.stops.filter(x => x.pit_lane_s != null && !x.long).sort((a, b) => a.pit_lane_s! - b.pit_lane_s!)
    tiles.push(st.length ? { label: 'Quickest pit lane', note: 'entry to exit', lead: { who: who(st[0].driver.code), value: `${st[0].pit_lane_s!.toFixed(2)} s · lap ${st[0].lap}` },
      rest: st.slice(1, 3).map(x => ({ who: who(x.driver.code), value: `+${(x.pit_lane_s! - st[0].pit_lane_s!).toFixed(2)} s` })) } : { label: 'Quickest pit lane', empty: 'No pit stops.' })
  }
  // interruptions, retirements, penalties
  const n = (k: string) => d.neutral.filter(x => x.kind === k).length
  tiles.push({ label: 'Interruptions', big: <><b className="text-[24px] text-ink">{n('sc')}</b> SC <b className="text-[24px] text-ink">{n('vsc')}</b> VSC <b className="text-[24px] text-ink">{n('red')}</b> red</> })
  const out = d.drivers.filter(r => r.cause)
  tiles.push({ label: 'Out of the race', big: <><b className="text-[24px] text-ink">{out.length}</b>{out.length > 0 && <span className={rhCodes}>{out.map(r => <Chip key={r.driver.code} w={who(r.driver.code)} year={year}/>)}</span>}</> })
  const pens = d.penalties.filter(p => p.kind !== 'warning')
  tiles.push({ label: 'Penalties', big: <><b className="text-[24px] text-ink">{pens.length}</b>{pens.length > 0 && <span className={rhCodes}>{[...new Set(pens.map(p => p.code))].map(c => <Chip key={c} w={who(c)} year={year}/>)}</span>}</> })
  return <div className="mb-4.5 gap-2.5 grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))]">{tiles.map(t => <div key={t.label} className={'rh-tile px-3.5 py-3 gap-1.5 rounded-[14px] border border-line grid content-start [&.wide]:row-span-2' + (t.wide ? ' wide' : '')}>
    <p className="text-[12px] font-semibold text-muted">{t.label}{t.note && <small className="font-normal"> ({t.note})</small>}</p>
    {t.empty ? <p className="text-muted text-[13px]">{t.empty}</p>
      : t.big ? <p className="gap-1.5 flex flex-wrap items-baseline text-muted text-[13px]">{t.big}</p>
      : t.lead && <>
        <p className="tint gap-2 flex items-baseline flex-wrap" style={colour(t.lead.who.team, year) as CSSProperties}><i className="rounded-[2px] self-center w-1 h-5 bg-(color:--series)"/><b className="text-[24px] leading-[1.1] [.rh-tile.wide_&]:text-[34px]">{t.lead.who.code}</b><span className="text-muted text-[13px] tabular-nums">{t.lead.value}</span></p>
        {t.rest && t.rest.length > 0 && <ol className="gap-0.75 grid text-[12.5px]">{t.rest.map(r => <li key={r.who.code} className="tint gap-1.5 flex items-center" style={colour(r.who.team, year)}><i className="rounded-[1.5px] w-0.75 h-2.75 bg-(color:--series)"/>{r.who.code}<span className="ml-auto text-muted tabular-nums">{r.value}</span></li>)}</ol>}
      </>}
  </div>)}</div>
}

function Chip({ w, year }: { w: Who; year: number }) {
  return <span className="pace-team tint" style={colour(w.team, year)}><i/>{w.code}</span>
}
