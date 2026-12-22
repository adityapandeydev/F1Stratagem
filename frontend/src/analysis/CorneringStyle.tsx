import { Hold } from '../motion/Hold'
import { Frames } from '../ui/Frames'
import { useState, type CSSProperties } from 'react'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, Loading } from '../ui/States'
import { Segments } from '../championship/Segments'
import { ChampionshipPicker } from '../championship/ChampionshipPicker'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { eventKey } from '../seasons/shared'
import type { RaceSummary } from '../api/types/season-races'
import type { EventCorneringStyle, LapDriver, StyleSection } from '../api/types/event-cornering-style'
import type { SeasonCorneringStyle } from '../api/types/season-cornering-style'
import { usePhone } from '../ui/phone'
import { LEVEL_M, ThroughCorner, steps, type StylePair, type StyleRow } from './ThroughCorner'

const cstCard = 'gap-3.5 grid content-start'
const cstLabel = 'text-[12px] font-bold fill-(color:--series)'

type Session = 'qualifying' | 'sprint_qualifying'
/** A driver needs this many sessions to be drawn on the season chart. */
const MIN_SESSIONS = 3
const sectionLabel = (s: StyleSection) => s.turns.length ? 'T' + s.turns[0] + (s.turns.length > 1 ? '–' + s.turns[s.turns.length - 1] : '') : 'Section ' + (s.index + 1)

type SessionLabel = 'Qualifying' | 'Sprint qualifying'
export function CorneringStyle({ year, round, races }: { year: number; round?: number; races: RaceSummary[] }) {
  const [chosen, setSession] = useState<SessionLabel>('Qualifying')
  return <Hold id={`${year}-${round ?? 'season'}`}><Cards year={year} round={round} races={races} chosen={chosen} setSession={setSession}/></Hold>
}

function Cards({ year, round, races, chosen, setSession }: { year: number; round?: number; races: RaceSummary[]; chosen: SessionLabel; setSession: (s: SessionLabel) => void }) {
  const [view, setView] = useState<'Season' | 'This race'>('This race')
  const season = useApi(signal => api.seasonCorneringStyle(year, signal), [year])
  const race = races.find(r => r.event.round === round)
  const sessionLabel = race?.event.has_sprint ? chosen : 'Qualifying'
  const session: Session = sessionLabel === 'Qualifying' ? 'qualifying' : 'sprint_qualifying'
  const event = useApi(signal => round != null ? api.corneringStyle(eventKey(year, round), session, signal) : Promise.resolve(null), [year, round, session])
  if (season.status === 'loading' || event.status === 'loading') return <Frames of="cornering-style" year={year}/>
  if (season.status === 'error') return <Card className="champ-full" eyebrow="Cornering style" title={`${year} season`}>
    <Empty>{year < 2018 ? 'Car telemetry starts in 2018.' : 'No dry qualifying telemetry measured for this season yet.'}</Empty></Card>
  const s = season.data
  const switcher = race?.event.has_sprint
    ? <div className="story-bar"><Segments label="Session" options={['Qualifying', 'Sprint qualifying'] as const} value={sessionLabel} change={setSession}/></div> : null
  const ev = round != null && event.status === 'ok' ? event.data : null
  const notMeasured = round != null && (!ev || !ev.measured)
  const measured = view === 'This race' && ev?.measured ? ev : null, shown = measured ? raceStyle(measured) : seasonStyle(s)
  const why = event.status === 'ok' && event.data && !event.data.measured ? `Not measured: ${event.data.reason}.` : 'Not measured for this session.'
  return <>
    {switcher}
    <ThroughCorner {...shown} year={year} eyebrow={`${measured ? `This race · ${sessionLabel.toLowerCase()}` : `${year} season · qualifying`} · every slow and medium corner`}
      actions={ev?.measured ? <Segments label="Show" options={['Season', 'This race'] as const} value={view} change={setView}/> : undefined}/>
    {notMeasured && <Card className="champ-full" eyebrow={`This race · ${sessionLabel.toLowerCase()}`} title="Every slow and medium corner"><Empty>{why}</Empty></Card>}
    {ev?.measured && <CloseUp d={ev} year={year} session={session}/>}
  </>
}

/** The two drivers of a team with the most comparisons (a team with a stand-in has three). */
function pairsOf<T extends { driver: LapDriver }>(rows: T[], weight: (r: T) => number): [T, T][] {
  const teams = new Map<string, T[]>()
  rows.forEach(r => teams.set(r.driver.team.id, [...(teams.get(r.driver.team.id) ?? []), r]))
  return [...teams.values()].filter(l => l.length >= 2).map(l => {
    const two = [...l].sort((p, q) => weight(q) - weight(p)).slice(0, 2).sort((p, q) => p.driver.code.localeCompare(q.driver.code))
    return [two[0], two[1]] as [T, T]
  })
}

/** The season: every dry qualifying session of a driver against the field. */
function seasonStyle(d: SeasonCorneringStyle) {
  const rows: StyleRow[] = d.drivers.map(x => ({ driver: x.driver, f: x.vs_field, n: x.sessions, few: x.sessions < MIN_SESSIONS }))
  const pairs = pairsOf(d.drivers, r => r.sessions).map(([a, b]): StylePair => {
    const theirs = new Map(b.each.map(e => [e.event_key + e.session, e]))
    const both = a.each.flatMap(e => { const o = theirs.get(e.event_key + e.session); return o ? [[e, o] as const] : [] })
    return { a: a.driver, b: b.driver, min: both.map(([x, y]) => x.min - y.min), gain: both.map(([x, y]) => x.gain - y.gain),
      back: both.flatMap(([x, y]) => x.back_m != null && y.back_m != null ? [y.back_m - x.back_m] : []) }
  })
  return { rows, pairs, unit: 'session' as const, tol: 5, fewest: MIN_SESSIONS }
}

/** One session: every slow and medium corner of a driver against the field. */
function raceStyle(d: EventCorneringStyle) {
  const rows: StyleRow[] = d.drivers.flatMap(x => x.vs_field ? [{ driver: x.driver, f: x.vs_field, n: x.vs_field.sections }] : [])
  const pairs = pairsOf(d.drivers, r => r.values.filter(Boolean).length).map(([a, b]): StylePair => {
    const both = a.values.flatMap((x, k) => { const y = b.values[k]; return x && y ? [[x, y] as const] : [] })
    return { a: a.driver, b: b.driver, min: both.map(([x, y]) => x.min - y.min), gain: both.map(([x, y]) => (x.exit - x.min) - (y.exit - y.min)),
      back: both.flatMap(([x, y]) => x.back_m != null && y.back_m != null ? [y.back_m - x.back_m] : []) }
  })
  return { rows, pairs, unit: 'corner' as const, tol: LEVEL_M }
}

/** Card 3 (race): one corner section, two teammates: speed, the slowest point, the return to full throttle, the throttle below. */
function CloseUp({ d, year, session }: { d: EventCorneringStyle; year: number; session: Session }) {
  const pairs = pairsOf(d.drivers.filter(x => x.vs_field), r => r.values.filter(Boolean).length)
  const [team, setTeam] = useState(pairs[0]?.[0].driver.team.id ?? '')
  const [at, setAt] = useState(0), phone = usePhone()
  const pair = pairs.find(([a]) => a.driver.team.id === team) ?? pairs[0]
  const codes = pair ? pair.map(p => p.driver.code.toLowerCase()) : []
  const traces = useApi(signal => codes.length ? api.lapTraces(d.event.event_key, session, codes, signal) : Promise.resolve(null), [d.event.event_key, session, codes.join(',')])
  if (!pair) return null
  const shade = steps(pair.map(p => p.driver))
  const sec = d.sections[Math.min(at, d.sections.length - 1)]
  const labels = d.sections.map(sectionLabel)
  const head = <div className="cst-closeup-bar gap-2.5 flex flex-wrap items-center">
    <div className="analysis-pickers"><ChampionshipPicker docked={false} label="Team" caption={teamDisplayName(pair[0].driver.team.name, year)} value={pair[0].driver.team.id}
      options={pairs.map(([a, b]) => ({ id: a.driver.team.id, label: teamDisplayName(a.driver.team.name, year), detail: `${a.driver.code} · ${b.driver.code}` }))} onChange={setTeam}/></div>
    <Segments label="Corner" options={labels} value={labels[d.sections.indexOf(sec)]} change={v => setAt(labels.indexOf(v))}/>
  </div>
  const title = 'One corner, two drivers'
  const eyebrow = `This race · ${pair[0].driver.code} and ${pair[1].driver.code}`
  if (traces.status !== 'ok' || !traces.data) return <Card className={'champ-full ' + cstCard} eyebrow={eyebrow} title={title}>{head}{traces.status === 'loading' ? <Loading shape="lines"/> : <Empty>No lap traces for these drivers.</Empty>}</Card>
  const tr = pair.map(p => traces.data!.traces.find(t => t.driver.code === p.driver.code)).filter(t => t != null)
  if (tr.length < 2) return <Card className={'champ-full ' + cstCard} eyebrow={eyebrow} title={title}>{head}<Empty>No lap traces for these drivers.</Empty></Card>
  const step = tr[0].step_m, n = Math.min(tr[0].speed.length, tr[1].speed.length)
  const i0 = Math.max(0, Math.round((sec.start_m - 250) / step)), i1 = Math.min(n - 1, Math.round((sec.end_m + 150) / step))
  const W = phone ? 700 : 1284, H = 420, m = { l: 48, r: 14, t: 18, b: 92 }
  const vs = tr.flatMap(t => t.speed.slice(i0, i1 + 1))
  const v0 = Math.floor(Math.min(...vs) / 20) * 20, v1 = Math.ceil(Math.max(...vs) / 20) * 20
  const X = (i: number) => m.l + (i - i0) / Math.max(1, i1 - i0) * (W - m.l - m.r), Y = (v: number) => m.t + (v1 - v) / Math.max(1, v1 - v0) * (H - m.t - m.b)
  const a = Math.round(sec.start_m / step), b = Math.min(n - 1, Math.round(sec.end_m / step))
  const marks = tr.map(t => {
    let lo = a
    for (let i = a; i <= b; i++) if (t.speed[i] < t.speed[lo]) lo = i
    let full: number | null = null
    for (let i = lo; i <= Math.min(n - 1, b + Math.round(400 / step)); i++) if (t.throttle[i] >= 98 && t.throttle[i] <= 100 && t.throttle.slice(i, i + 1 + 50 / step).every(v => v >= 95)) { full = i; break }
    return { lo, full }
  })
  const ticks = []
  for (let v = v0; v <= v1; v += (v1 - v0) > 160 ? 40 : 20) ticks.push(v)
  return <Card className={'champ-full ' + cstCard} eyebrow={eyebrow} title={title}>
    {head}
    <svg className="w-full h-auto block" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${labels[d.sections.indexOf(sec)]}: speed and throttle of ${pair[0].driver.code} and ${pair[1].driver.code}`}>
      {ticks.map(v => <g key={v}><line x1={m.l} x2={W - m.r} y1={Y(v)} y2={Y(v)} className="cst-grid-line stroke-line"/><text x={m.l - 8} y={Y(v) + 4} textAnchor="end" className="text-[12px] fill-muted">{v}</text></g>)}
      <rect x={X(a)} y={m.t} width={X(b) - X(a)} height={H - m.t - m.b} className="fill-[color-mix(in_srgb,var(--worse)_6%,transparent)]"/>
      <text x={X(a) + 8} y={m.t + 14} className="text-[12px] fill-muted">{sec.turns.length > 1 ? `Turns ${sec.turns[0]}–${sec.turns[sec.turns.length - 1]}` : `Turn ${sec.turns[0] ?? ''}`} · {sec.kind} corner section</text>
      {tr.map((t, k) => { const st = colour(t.driver.team.name, year, shade.get(pair[k].driver.id)), mk = marks[k], yb = H - m.b + 20 + k * 26
        let path = ''
        for (let i = i0; i <= i1; i++) path += (path ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(t.speed[i]).toFixed(1)
        return <g key={t.driver.code} className="tint" style={st}>
          <path d={path} className="fill-none stroke-(color:--series) stroke-[number:2.4]"/>
          {mk.full != null && <line x1={X(mk.full)} x2={X(mk.full)} y1={m.t} y2={yb + 18} className="stroke-(color:--series) [stroke-dasharray:3_4] stroke-[number:1.4]"/>}
          <circle cx={X(mk.lo)} cy={Y(t.speed[mk.lo])} r={5} className="fill-(color:--series) stroke-canvas stroke-2"/>
          <text x={X(mk.lo) + (k ? 9 : -9)} y={Y(t.speed[mk.lo]) + 18} textAnchor={k ? 'start' : 'end'} className={cstLabel}>{t.driver.code} {Math.round(t.speed[mk.lo])} km/h</text>
          <text x={m.l - 8} y={yb + 13} textAnchor="end" className={cstLabel}>{t.driver.code}</text>
          {Array.from({ length: i1 - i0 }, (_, j) => { const i = i0 + j, th = Math.max(0, Math.min(100, t.throttle[i] ?? 0))
            return <rect key={i} x={X(i)} y={yb} width={X(i + 1) - X(i) + 0.5} height={18} className="fill-(color:--series)" style={{ opacity: th >= 98 && th <= 100 ? 0.95 : th / 100 * 0.45 } as CSSProperties}/> })}
        </g> })}
      <text x={m.l} y={H - 6} className="text-[12px] fill-muted">Throttle below the speed: full colour = full throttle. Distance along the lap →</text>
    </svg>
    <p className="pace-legend">{tr.map((t, k) => <span key={t.driver.code} className="tint" style={colour(t.driver.team.name, year, shade.get(pair[k].driver.id))}><i className="cp-key"/>{t.driver.code}</span>)}
      <span>● slowest point</span><span>┆ back on full throttle</span></p>
  </Card>
}
