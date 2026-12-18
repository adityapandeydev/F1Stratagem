import { Hold } from '../motion/Hold'
import { Frames } from '../ui/Frames'
import { useState, type CSSProperties } from 'react'
import { Method } from '../ui/Method'
import { cornerPairs, cornerRace, cornerSeason, cornerStyle } from '../methods/drivers'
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
import type { EventCorneringStyle, LapDriver, StyleFigure, StyleSection } from '../api/types/event-cornering-style'
import type { SeasonCorneringStyle } from '../api/types/season-cornering-style'
import { tip } from '../ui/tip'
import { sheet } from '../share/sheet'

const cstCard = 'gap-3.5 grid content-start'
const cstGridLine = '[&.cst-grid-line]:stroke-line [&&]:[&.cst-zero]:stroke-ink-26'
const cstQuad = 'text-[10.5px] tracking-[.14em] uppercase font-bold fill-ink-34'
const cstMore = 'px-3 py-1.5 rounded-[99px] justify-self-center text-muted text-[12.5px] hover:text-ink hover:bg-surface-hover'
const cstLabel = 'text-[12px] font-bold fill-(color:--series)'

type Session = 'qualifying' | 'sprint_qualifying'
/** A driver needs this many sessions to be drawn on the season chart. */
const MIN_SESSIONS = 3
/** Telemetry arrives about four times a second: a return to full throttle within this is "level" (m). */
const LEVEL_M = 10
/** A teammate is named only when ahead in at least this share of the comparisons. */
const CLEAR = 0.6

export const signed = (v: number, digits = 1) => (v > 0 ? '+' : v < 0 ? '−' : '±') + Math.abs(v).toFixed(digits)
/** Teal for better, rose for worse; nothing within `tol` of zero. */
export const tone = (v: number | null | undefined, tol = 0.05) => v == null || Math.abs(v) < tol ? '' : v > 0 ? ' v-better' : ' v-worse'

/** Each driver's shade of his team colour: teammates in code order. */
function steps(drivers: LapDriver[]) {
  const out = new Map<string, number>(), seen = new Map<string, number>()
  for (const d of [...drivers].sort((a, b) => a.code.localeCompare(b.code))) {
    const n = seen.get(d.team.id) ?? 0
    out.set(d.id, n)
    seen.set(d.team.id, n + 1)
  }
  return out
}

const sectionLabel = (s: StyleSection) => s.turns.length ? 'T' + s.turns[0] + (s.turns.length > 1 ? '–' + s.turns[s.turns.length - 1] : '') : 'Section ' + (s.index + 1)

type Point = { driver: LapDriver; f: StyleFigure; sessions?: number }

type SessionLabel = 'Qualifying' | 'Sprint qualifying'
export function CorneringStyle({ year, round, races }: { year: number; round?: number; races: RaceSummary[] }) {
  const [chosen, setSession] = useState<SessionLabel>('Qualifying')
  return <Hold id={`${year}-${round ?? 'season'}`}><Cards year={year} round={round} races={races} chosen={chosen} setSession={setSession}/></Hold>
}

function Cards({ year, round, races, chosen, setSession }: { year: number; round?: number; races: RaceSummary[]; chosen: SessionLabel; setSession: (s: SessionLabel) => void }) {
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
  const why = event.status === 'ok' && event.data && !event.data.measured ? `Not measured: ${event.data.reason}.` : 'Not measured for this session.'
  return <>
    {switcher}
    <div className="gap-5 grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] items-stretch [&&]:upto-1100:grid-cols-[1fr]">
      <StyleScatter year={year} season={s} event={ev} who={race ? sessionLabel.toLowerCase() : ''}/>
      {ev && ev.measured ? <RacePairs d={ev} year={year}/> : <SeasonPairs d={s} year={year}/>}
    </div>
    {notMeasured && <Card className="champ-full" eyebrow={`This race · ${sessionLabel.toLowerCase()}`} title="Every slow and medium corner"><Empty>{why}</Empty></Card>}
    {ev && ev.measured && <div className="gap-5 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-stretch [&&]:upto-1100:grid-cols-[1fr]">
      <CloseUp d={ev} year={year} session={session}/>
      <RaceTable d={ev} year={year}/>
    </div>}
    {round == null && <SeasonTable d={s} year={year}/>}
    <div className="px-4.5 py-4 gap-3.5 rounded-2xl border border-line border-dashed flex items-start text-[13px] text-muted leading-[1.55]"><span className="text-[20px] leading-none" aria-hidden="true">ⓘ</span><p><b className="text-ink">What the telemetry can show.</b> The car's data arrives about four
      times a second: at 100 km/h that is one reading every 7 m. Speeds at the slowest point and at the exit are solid; the point where a
      driver is back on full throttle is known only to about 10 m, so it is shown as sooner, level or later and no driver is ranked on it.</p></div>
  </>
}

/** Card 1: every driver by speed kept to the slowest point (across) and speed gained from there to the exit (up). */
function StyleScatter({ year, season, event, who }: { year: number; season: SeasonCorneringStyle; event: EventCorneringStyle | null; who: string }) {
  const [view, setView] = useState<'Season' | 'This race'>('This race')
  const race = event?.measured ? event : null
  const show = race ? view : 'Season'
  const points: Point[] = show === 'Season'
    ? season.drivers.filter(d => d.sessions >= MIN_SESSIONS).map(d => ({ driver: d.driver, f: d.vs_field, sessions: d.sessions }))
    : race!.drivers.filter(d => d.vs_field).map(d => ({ driver: d.driver, f: d.vs_field! }))
  const shade = steps(points.map(p => p.driver))
  const W = 760, H = 540, m = { l: 56, r: 20, t: 20, b: 52 }
  const xs = points.map(p => p.f.min), ys = points.map(p => p.f.gain)
  const x0 = Math.floor(Math.min(0, ...xs)) - 1, x1 = Math.ceil(Math.max(0, ...xs)) + 1
  const y0 = Math.floor(Math.min(0, ...ys)) - 1, y1 = Math.ceil(Math.max(0, ...ys)) + 1
  const X = (v: number) => m.l + (v - x0) / (x1 - x0) * (W - m.l - m.r), Y = (v: number) => H - m.b - (v - y0) / (y1 - y0) * (H - m.t - m.b)
  const every = (a: number, b: number) => { const k = Math.max(1, Math.ceil((b - a) / 10)); const out = []; for (let v = Math.ceil(a / k) * k; v <= b; v += k) out.push(v); return out }
  const teams = new Map<string, Point[]>()
  points.forEach(p => teams.set(p.driver.team.id, [...(teams.get(p.driver.team.id) ?? []), p]))
  // labels to the right of their dot, else left, else above or below: whichever first clears the labels already placed
  const placed: { x: number; y: number; w: number }[] = []
  const label = new Map<string, { x: number; y: number; end: boolean }>()
  for (const p of [...points].sort((u, v) => v.f.gain - u.f.gain)) {
    const cx = X(p.f.min), cy = Y(p.f.gain), w = p.driver.code.length * 8 + 4
    const tries = [{ x: cx + 11, y: cy + 4, end: false }, { x: cx - 11, y: cy + 4, end: true }, { x: cx + 8, y: cy - 10, end: false }, { x: cx + 8, y: cy + 18, end: false }]
    const box = (t: typeof tries[number]) => ({ x: t.end ? t.x - w : t.x, y: t.y, w })
    const hit = (b: { x: number; y: number; w: number }) => placed.some(o => Math.abs(o.y - b.y) < 13 && b.x < o.x + o.w && o.x < b.x + b.w)
      || points.some(q => q !== p && Math.abs(Y(q.f.gain) - (b.y - 4)) < 8 && X(q.f.min) > b.x - 6 && X(q.f.min) < b.x + b.w + 6)
    const t = tries.find(t => !hit(box(t))) ?? tries[0]
    placed.push(box(t))
    label.set(p.driver.id, t)
  }
  const eyebrow = show === 'Season' ? `${year} season · qualifying and sprint qualifying` : `This race · ${who}`
  return <Card className={cstCard} eyebrow={eyebrow + ' · slow and medium corners'} title="Speed kept to the slowest point, speed gained to the exit" table={sheet(points, { Driver: p => p.driver.code, Team: p => teamDisplayName(p.driver.team.name, year), 'Slowest point, against the field (km/h)': p => p.f.min, 'Gained to the exit, against the field (km/h)': p => p.f.gain, 'Back on full throttle, against the field (m)': p => p.f.back_m, 'Corners counted': p => p.f.sections })}
    actions={race ? <Segments label="Show" options={['Season', 'This race'] as const} value={view} change={setView}/> : undefined}>
    {points.length < 2 ? <Empty>Too few drivers measured.</Empty> : <svg className="w-full h-auto block" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Drivers by speed at the slowest point and speed gained to the exit">
      {every(x0, x1).map(v => <g key={'x' + v}><line x1={X(v)} x2={X(v)} y1={m.t} y2={H - m.b} className={`${cstGridLine} ${v === 0 ? 'cst-zero' : 'cst-grid-line'}`}/>
        <text x={X(v)} y={H - m.b + 18} textAnchor="middle" className="text-[12px] fill-muted">{signed(v, 0)}</text></g>)}
      {every(y0, y1).map(v => <g key={'y' + v}><line x1={m.l} x2={W - m.r} y1={Y(v)} y2={Y(v)} className={`${cstGridLine} ${v === 0 ? 'cst-zero' : 'cst-grid-line'}`}/>
        <text x={m.l - 10} y={Y(v) + 4} textAnchor="end" className="text-[12px] fill-muted">{signed(v, 0)}</text></g>)}
      <text x={(m.l + W - m.r) / 2} y={H - 10} textAnchor="middle" className="text-[13px] fill-muted">Speed at the slowest point, km/h against the field →</text>
      <text x={14} y={(m.t + H - m.b) / 2} textAnchor="middle" className="text-[13px] fill-muted" transform={`rotate(-90 14 ${(m.t + H - m.b) / 2})`}>Speed gained to the exit, km/h against the field →</text>
      <text x={m.l + 12} y={m.t + 18} className={cstQuad}>Slows more · fires out</text>
      <text x={W - m.r - 12} y={m.t + 18} textAnchor="end" className={cstQuad}>Quick in and quick out</text>
      <text x={m.l + 12} y={H - m.b - 12} className={cstQuad}>Slow in and slow out</text>
      <text x={W - m.r - 12} y={H - m.b - 12} textAnchor="end" className={cstQuad}>Carries speed · gains less</text>
      {[...teams.values()].filter(l => l.length === 2).map(([a, b]) => <g key={a.driver.team.id} className="tint" style={colour(a.driver.team.name, year)}>
        <line x1={X(a.f.min)} y1={Y(a.f.gain)} x2={X(b.f.min)} y2={Y(b.f.gain)} className="stroke-(color:--series) stroke-2 [stroke-opacity:.55]"/></g>)}
      {points.map(p => <g key={p.driver.id} className="tint cst-dot" style={colour(p.driver.team.name, year, shade.get(p.driver.id))} {...tip({ who: p.driver.code, side: teamDisplayName(p.driver.team.name, year), rows: [['Slowest point', `${signed(p.f.min)} km/h`], ['Gained to the exit', `${signed(p.f.gain)} km/h`]], foot: `against the field · ${p.sessions ? `${p.sessions} sessions` : `${p.f.sections} corners`}` })}>
        <circle className="fill-(color:--series) stroke-canvas stroke-2 [.cst-dot:hover_&]:stroke-ink" cx={X(p.f.min)} cy={Y(p.f.gain)} r={7}/>
        {(l => <text className="text-[12.5px] font-[650] fill-ink" x={l.x} y={l.y} textAnchor={l.end ? 'end' : 'start'}>{p.driver.code}</text>)(label.get(p.driver.id)!)}
      </g>)}
    </svg>}
    <Method lead={show === 'Season' ? `Each dot is a driver: the median over the season's dry qualifying sessions (at least ${MIN_SESSIONS}) of his difference from the field. Teammates are joined: the car moves both dots together, the line between them is the drivers' own difference.`
      : 'Each dot is a driver: the median over this session\'s slow and medium corner sections of his difference from the field. Teammates are joined.'} m={cornerStyle}/>
  </Card>
}

/** Ahead-in counts for one measure: a strip with each driver's share (grey = level) and who was clearly ahead. */
function Strip({ diffs, tol, unit, a, b, year, shades }: { diffs: number[]; tol: number; unit: string; a: LapDriver; b: LapDriver; year: number; shades: [number, number] }) {
  const n = diffs.length
  if (!n) return <div><span className="text-muted font-medium">not measured</span></div>
  const wa = diffs.filter(d => d > tol).length, wb = diffs.filter(d => d < -tol).length
  const sorted = [...diffs].sort((p, q) => p - q), md = sorted[Math.floor(n / 2)]
  const lead = wa >= wb ? a : b, w = Math.max(wa, wb), clear = w / n >= CLEAR && Math.abs(md) >= tol
  return <div>
    <div className="gap-0.5 overflow-hidden rounded-sm flex h-2 bg-surface"><b className="tint bg-(color:--series)" style={{ ...colour(a.team.name, year, shades[0]), flexGrow: wa }}/><i className="bg-ink-14" style={{ flexGrow: n - wa - wb }}/>
      <b className="tint bg-(color:--series)" style={{ ...colour(b.team.name, year, shades[1]), flexGrow: wb }}/></div>
    <p className="mt-1.5 text-[12px] whitespace-nowrap text-muted">{clear ? <><b className="tint text-(color:--series)" style={colour(lead.team.name, year, lead === a ? shades[0] : shades[1])}>{lead.code}</b> {w} of {n}{unit === 'm' ? '' : ` · ${Math.abs(md).toFixed(1)} ${unit}`}</>
      : <span className="text-muted font-medium">even · {wa}–{wb}</span>}</p>
  </div>
}

type Pair = { a: LapDriver; b: LapDriver; min: number[]; gain: number[]; back: number[]; unit: string }

function PairsCard({ pairs, year, eyebrow, title, note, backTol }: { pairs: Pair[]; year: number; eyebrow: string; title: string; note: string; backTol: number }) {
  const shade = steps(pairs.flatMap(p => [p.a, p.b])), middle = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)]
  return <Card className={cstCard} eyebrow={eyebrow} title={title} table={sheet(pairs, { Team: p => teamDisplayName(p.a.team.name, year), Driver: p => p.a.code, Teammate: p => p.b.code,
    'Slowest point, first driver minus teammate (km/h)': p => middle(p.min), 'Gained to the exit (km/h)': p => middle(p.gain), 'Back on full throttle (m)': p => middle(p.back), 'Counted together': p => p.min.length })}>
    {!pairs.length ? <Empty>No teammates measured together.</Empty> : <div data-least="680" className="grid">
      <div className="cst-pair pt-0 pb-2.5 gap-3 border-t-0 border-t-line grid grid-cols-[150px_repeat(3,minmax(0,1fr))] items-center text-[10.5px] tracking-[.14em] uppercase text-muted font-bold [&&]:upto-700:grid-cols-[1fr_1fr_1fr]"><span/><span>Slowest point</span><span {...tip({ who: 'Gained to the exit', text: 'The speed where the section ends minus the lowest speed in it.' })}>Gained to the exit</span><span {...tip({ who: 'Full throttle', text: 'Who was back on full throttle sooner.' })}>Full throttle</span></div>
      {pairs.map(p => { const sh: [number, number] = [shade.get(p.a.id) ?? 0, shade.get(p.b.id) ?? 1]
        return <div key={p.a.team.id} className="cst-pair py-2.5 gap-3 border-t border-t-line grid grid-cols-[150px_repeat(3,minmax(0,1fr))] items-center [&&]:upto-700:grid-cols-[1fr_1fr_1fr]">
          <span className="pace-team tint" style={colour(p.a.team.name, year)}><i/>{teamDisplayName(p.a.team.name, year)}<small>{p.a.code} · {p.b.code}</small></span>
          <Strip diffs={p.min} tol={0.3} unit="km/h" a={p.a} b={p.b} year={year} shades={sh}/>
          <Strip diffs={p.gain} tol={0.3} unit="km/h" a={p.a} b={p.b} year={year} shades={sh}/>
          <Strip diffs={p.back} tol={backTol} unit="m" a={p.a} b={p.b} year={year} shades={sh}/>
        </div> })}
    </div>}
    <Method lead={note} m={cornerPairs} c={{ tol: backTol, clear: CLEAR }}/>
  </Card>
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

function SeasonPairs({ d, year }: { d: SeasonCorneringStyle; year: number }) {
  const pairs: Pair[] = pairsOf(d.drivers, r => r.sessions).map(([a, b]) => {
    const theirs = new Map(b.each.map(e => [e.event_key + e.session, e]))
    const both = a.each.flatMap(e => { const o = theirs.get(e.event_key + e.session); return o ? [[e, o] as const] : [] })
    return { a: a.driver, b: b.driver, unit: 'session', min: both.map(([x, y]) => x.min - y.min), gain: both.map(([x, y]) => x.gain - y.gain),
      back: both.flatMap(([x, y]) => x.back_m != null && y.back_m != null ? [y.back_m - x.back_m] : []) }
  })
  return <PairsCard pairs={pairs} year={year} backTol={5} eyebrow="Same car, two ways through a corner" title="Teammates, season"
    note="Each strip counts the sessions both drivers were measured: the share each was ahead (grey = level), then who led most often, in how many sessions, and the median gap."/>
}

function RacePairs({ d, year }: { d: EventCorneringStyle; year: number }) {
  const pairs: Pair[] = pairsOf(d.drivers, r => r.values.filter(Boolean).length).map(([a, b]) => {
    const both = a.values.flatMap((x, k) => { const y = b.values[k]; return x && y ? [[x, y] as const] : [] })
    return { a: a.driver, b: b.driver, unit: 'corner', min: both.map(([x, y]) => x.min - y.min), gain: both.map(([x, y]) => (x.exit - x.min) - (y.exit - y.min)),
      back: both.flatMap(([x, y]) => x.back_m != null && y.back_m != null ? [y.back_m - x.back_m] : []) }
  })
  return <PairsCard pairs={pairs} year={year} backTol={LEVEL_M} eyebrow="Same car, two ways through a corner" title="Teammates, this race"
    note="Each strip counts this session's slow and medium corner sections: the share each driver was ahead in (grey = level), then who led most often and the median gap."/>
}

const backWord = (v: number | null | undefined) => v == null ? <span className="text-muted font-medium">–</span>
  : Math.abs(v) < LEVEL_M ? <span className="text-muted font-medium">level</span> : v < 0 ? <span className="v-better">sooner</span> : <span className="v-worse">later</span>

/** Card 4 (race): each driver against the field over the session's slow and medium corners. */
function RaceTable({ d, year }: { d: EventCorneringStyle; year: number }) {
  const [all, setAll] = useState(false)
  const rows = d.drivers.filter(x => x.vs_field).sort((p, q) => q.vs_field!.min - p.vs_field!.min)
  const shown = all ? rows : rows.slice(0, 12)
  return <Card className={cstCard} eyebrow="This race · every slow and medium corner" title="Each driver against the field" table={sheet(rows, { Driver: x => x.driver.code, Team: x => teamDisplayName(x.driver.team.name, year), 'Corners counted': x => x.vs_field!.sections, 'Slowest point, against the field (km/h)': x => x.vs_field!.min, 'Exit (km/h)': x => x.vs_field!.exit, 'Gained to the exit (km/h)': x => x.vs_field!.gain, 'Back on full throttle (m)': x => x.vs_field!.back_m })}>
    <StyleLegend/>
    <div className="tg-table-wrap"><table className="tg-table cst-table">
      <thead><tr><th>Driver</th><th>Corners</th><th>Slowest point</th><th>Exit</th><th {...tip({ who: 'Gained to exit', text: 'The speed where the section ends minus the lowest speed in it.' })}>Gained to exit</th><th {...tip({ who: 'Full throttle', text: 'Who was back on full throttle sooner, and by how many metres.' })}>Full throttle</th></tr></thead>
      <tbody>{shown.map(x => { const f = x.vs_field!
        return <tr key={x.driver.id}><td><span className="pace-team tint" style={colour(x.driver.team.name, year)}><i/>{x.driver.code}<small>{teamDisplayName(x.driver.team.name, year)}</small></span></td>
          <td className="fl-num">{f.sections} of {d.sections.length}</td>
          <td className={'fl-num' + tone(f.min, 1)}>{signed(f.min)}</td><td className={'fl-num' + tone(f.exit, 1)}>{signed(f.exit)}</td>
          <td className={'fl-num' + tone(f.gain, 1)}>{signed(f.gain)}</td><td className="fl-num">{backWord(f.back_m)}</td></tr> })}</tbody>
    </table></div>
    {rows.length > 12 && <button type="button" className={cstMore} onClick={() => setAll(!all)}>{all ? 'Fewer drivers ▴' : `${rows.length - 12} more drivers ▾`}</button>}
    <Method lead="km/h against the field's median in each corner section; the driver's median over the sections." m={cornerRace} c={{ level: LEVEL_M }}/>
  </Card>
}

function SeasonTable({ d, year }: { d: SeasonCorneringStyle; year: number }) {
  const [all, setAll] = useState(false)
  const rows = d.drivers
  const shown = all ? rows : rows.slice(0, 12)
  return <Card className="champ-full" eyebrow={`${year} season · every slow and medium corner`} title="Each driver against the field" table={sheet(rows, { Driver: x => x.driver.code, Team: x => teamDisplayName(x.driver.team.name, year), Sessions: x => x.sessions, 'Slowest point, against the field (km/h)': x => x.vs_field.min, 'Exit (km/h)': x => x.vs_field.exit, 'Gained to the exit (km/h)': x => x.vs_field.gain, 'Back on full throttle (m)': x => x.vs_field.back_m })}>
    <StyleLegend/>
    <div className="tg-table-wrap"><table className="tg-table cst-table">
      <thead><tr><th>Driver</th><th>Sessions</th><th>Slowest point</th><th>Exit</th><th {...tip({ who: 'Gained to exit', text: 'The speed where the section ends minus the lowest speed in it.' })}>Gained to exit</th><th {...tip({ who: 'Full throttle', text: 'Who was back on full throttle sooner, and by how many metres.' })}>Full throttle</th></tr></thead>
      <tbody>{shown.map(x => { const f = x.vs_field
        return <tr key={x.driver.id}><td><span className="pace-team tint" style={colour(x.driver.team.name, year)}><i/>{x.driver.code}<small>{teamDisplayName(x.driver.team.name, year)}</small></span></td>
          <td className="fl-num">{x.sessions}</td>
          <td className={'fl-num' + tone(f.min, 1)}>{signed(f.min)}</td><td className={'fl-num' + tone(f.exit, 1)}>{signed(f.exit)}</td>
          <td className={'fl-num' + tone(f.gain, 1)}>{signed(f.gain)}</td><td className="fl-num">{backWord(f.back_m)}</td></tr> })}</tbody>
    </table></div>
    {rows.length > 12 && <button type="button" className={cstMore} onClick={() => setAll(!all)}>{all ? 'Fewer drivers ▴' : `${rows.length - 12} more drivers ▾`}</button>}
    <Method lead="km/h against the field; each session's figure is the driver's median over its slow and medium corners, the season the median over his sessions." m={cornerSeason} c={{ level: LEVEL_M }}/>
  </Card>
}

export function StyleLegend() {
  return <p className="pace-legend cst-legend"><span><i className="size-3 rounded-sm bg-[color-mix(in_srgb,var(--better)_55%,transparent)] inline-block align-[-2px]"/>better than the field</span><span><i className="size-3 rounded-sm bg-[color-mix(in_srgb,var(--worse)_55%,transparent)] inline-block align-[-2px]"/>worse</span></p>
}

/** Card 3 (race): one corner section, two teammates: speed, the slowest point, the return to full throttle, the throttle below. */
function CloseUp({ d, year, session }: { d: EventCorneringStyle; year: number; session: Session }) {
  const pairs = pairsOf(d.drivers.filter(x => x.vs_field), r => r.values.filter(Boolean).length)
  const [team, setTeam] = useState(pairs[0]?.[0].driver.team.id ?? '')
  const [at, setAt] = useState(0)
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
  if (traces.status !== 'ok' || !traces.data) return <Card className={cstCard} eyebrow={eyebrow} title={title}>{head}{traces.status === 'loading' ? <Loading shape="lines"/> : <Empty>No lap traces for these drivers.</Empty>}</Card>
  const tr = pair.map(p => traces.data!.traces.find(t => t.driver.code === p.driver.code)).filter(t => t != null)
  if (tr.length < 2) return <Card className={cstCard} eyebrow={eyebrow} title={title}>{head}<Empty>No lap traces for these drivers.</Empty></Card>
  const step = tr[0].step_m, n = Math.min(tr[0].speed.length, tr[1].speed.length)
  const i0 = Math.max(0, Math.round((sec.start_m - 250) / step)), i1 = Math.min(n - 1, Math.round((sec.end_m + 150) / step))
  const W = 700, H = 420, m = { l: 48, r: 14, t: 18, b: 92 }
  const vs = tr.flatMap(t => t.speed.slice(i0, i1 + 1))
  const v0 = Math.floor(Math.min(...vs) / 20) * 20, v1 = Math.ceil(Math.max(...vs) / 20) * 20
  const X = (i: number) => m.l + (i - i0) / Math.max(1, i1 - i0) * (W - m.l - m.r), Y = (v: number) => m.t + (v1 - v) / Math.max(1, v1 - v0) * (H - m.t - m.b)
  const a = Math.round(sec.start_m / step), b = Math.min(n - 1, Math.round(sec.end_m / step))
  const marks = tr.map(t => {
    let lo = a
    for (let i = a; i <= b; i++) if (t.speed[i] < t.speed[lo]) lo = i
    let full: number | null = null
    for (let i = lo; i <= Math.min(n - 1, b + Math.round(400 / step)); i++) if (t.throttle[i] >= 98 && t.throttle[i] <= 100) { full = i; break }
    return { lo, full }
  })
  const ticks = []
  for (let v = v0; v <= v1; v += (v1 - v0) > 160 ? 40 : 20) ticks.push(v)
  return <Card className={cstCard} eyebrow={eyebrow} title={title}>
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
          <text x={X(mk.lo) + (k ? 9 : -9)} y={Y(t.speed[mk.lo]) + (k ? 18 : -9)} textAnchor={k ? 'start' : 'end'} className={cstLabel}>{t.driver.code} {Math.round(t.speed[mk.lo])} km/h</text>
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
