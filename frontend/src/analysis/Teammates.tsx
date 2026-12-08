import { useState, type CSSProperties } from 'react'
import { Method } from '../ui/Method'
import { getJson } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, ErrorState, Loading } from '../ui/States'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { Segments } from '../championship/Segments'
import { ChampionshipPicker } from '../championship/ChampionshipPicker'
import type { PairGap, PairRace, SeasonTeammates, TeammatePair } from '../api/types/season-teammates'

const surname = (name: string) => name.split(' ').slice(-1)[0]

/** The Teammates view: head-to-head counts, then the measured pace gaps (season, race by race, or one race). */
export function TeammatesView({ year, asOf, round }: { year: number; asOf?: string; round?: number }) {
  const state = useApi(signal => getJson<SeasonTeammates>(`/api/v1/seasons/${year}/teammates${asOf ? '?as_of=' + asOf : ''}`, signal), [year, asOf])
  const pairs = state.status === 'ok' ? state.data.pairs : []
  return <>
    <TeammatesCard year={year} state={state}/>
    {pairs.length > 0 && <TeammateGaps year={year} pairs={pairs} round={round}/>}
  </>
}

/** Every teammate pair of a season: who was ahead in qualifying and in the race, race by race, and the current run. */
function TeammatesCard({ year, state }: { year: number; state: ReturnType<typeof useApi<SeasonTeammates>> }) {
  // a pair that met in only one or two races (a stand-in) is listed after the regular pairs
  const pairs = state.status === 'ok' ? state.data.pairs : []
  return <Card className="champ-full" eyebrow="Teammates" title="Head to head">
    {state.status === 'loading' ? <Loading/>
      : state.status === 'error' ? (state.error.status === 404 ? <Empty>No races of {year} have results yet.</Empty>
        : <ErrorState message="The head-to-heads could not be loaded." retry={() => location.reload()}/>)
      : !pairs.length ? <Empty>No teammates raced together in {year} yet.</Empty>
      : <div className="h2h-list">{pairs.map((p, i) => <Pair key={p.constructor.id + p.a.id + p.b.id} p={p} year={year} index={i}/>)}</div>}
    <Method>Qualifying: the qualifying classification (the grid before it was published). Race: only when both were classified, so a
      retirement or disqualification leaves the race undecided. Filled square: the first driver ahead; outlined: the second; dot: undecided.</Method>
  </Card>
}

function Pair({ p, year, index }: { p: TeammatePair; year: number; index: number }) {
  const [a, b] = [surname(p.a.name), surname(p.b.name)]
  const streak = (s: TeammatePair['quali_streak']) => s && s.count > 1 ? `${s.driver === p.a.id ? a : b} ${s.count} in a row` : ''
  const mark = (r: PairRace, w: string | null | undefined, why: string, what: string) =>
    <i key={r.event_key + what} className={w == null ? 'none' : w === p.a.id ? 'a' : 'b'}
      title={`R${r.round} ${what}: ${w == null ? `undecided${why ? ` (${why})` : ''}` : (w === p.a.id ? a : b) + ' ahead'}`}/>
  return <div className="h2h tint" style={{ ...colour(p.constructor.name, year), '--j': Math.min(index, 12) } as CSSProperties}>
    <div className="h2h-head"><span className="champ-name"><i/><span>{teamDisplayName(p.constructor.name, year)}</span></span>
      <strong>{a} <small>vs</small> {b}</strong></div>
    {(['quali', 'race'] as const).map(k => {
      const t = p[k], s = streak(k === 'quali' ? p.quali_streak : p.race_streak)
      return <div key={k} className="h2h-row">
        <span className="h2h-label">{k === 'quali' ? 'Qualifying' : 'Race'}</span>
        <span className="h2h-score"><b className={t.a > t.b ? 'lead' : ''}>{t.a}</b>–<b className={t.b > t.a ? 'lead' : ''}>{t.b}</b>
          {t.undecided > 0 && <small title="Races without a decision">{t.undecided} undecided</small>}</span>
        <span className="h2h-marks">{p.races.map(r => k === 'quali' ? mark(r, r.quali_winner, r.quali_reason, 'qualifying') : mark(r, r.race_winner, r.race_reason, 'race'))}</span>
        <span className="h2h-streak">{s}</span>
      </div>
    })}
  </div>
}

// ---- pace gaps -------------------------------------------------------------------------

type Session = 'qualifying' | 'sprint_qualifying' | 'sprint' | 'race'
const SESSIONS: { id: Session; label: string; short: string }[] = [
  { id: 'qualifying', label: 'Qualifying', short: 'Q' },
  { id: 'sprint_qualifying', label: 'Sprint qualifying', short: 'SQ' },
  { id: 'sprint', label: 'Sprint', short: 'S' },
  { id: 'race', label: 'Race', short: 'R' },
]
type Unit = 'Percent' | 'Seconds'
/** A gap as "the first driver ahead by": positive = A quicker (the API gives B's time minus A's). */
const value = (g: PairGap, unit: Unit) => unit === 'Percent' ? g.gap_pct : g.gap_s
const fmt = (v: number, unit: Unit) => unit === 'Percent' ? `${Math.abs(v).toFixed(2)} %` : `${Math.abs(v).toFixed(3)} s`
const average = (xs: number[], how: 'Median' | 'Mean') => {
  if (!xs.length) return null
  if (how === 'Mean') return xs.reduce((a, b) => a + b, 0) / xs.length
  const s = [...xs].sort((a, b) => a - b), m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

function TeammateGaps({ year, pairs, round }: { year: number; pairs: TeammatePair[]; round?: number }) {
  const [unit, setUnit] = useState<Unit>('Percent')
  const [how, setHow] = useState<'Median' | 'Mean'>('Median')
  const [cond, setCond] = useState<'All sessions' | 'Dry only'>('All sessions')
  const keep = (g: PairGap) => cond === 'All sessions' || g.condition === 'dry'
  return <section className="card champ-full pace-board">
    <div className="pace-controls">
      <label><span>Unit</span><Segments label="Unit" options={['Percent', 'Seconds'] as const} value={unit} change={setUnit}/></label>
      {!round && <label><span>Average</span><Segments label="Average" options={['Median', 'Mean'] as const} value={how} change={setHow}/></label>}
      <label><span>Conditions</span><Segments label="Conditions" options={['All sessions', 'Dry only'] as const} value={cond} change={setCond}/></label>
    </div>
    <Method>Qualifying: the two best laps in the last part of qualifying both drivers set a valid time in, a dry part preferred.
      Race and sprint: each driver's race pace from clean laps, fuel, tyre age and compound taken out, as in the race pace view. Each bar
      points to the quicker driver.</Method>
    {round ? <RaceGaps year={year} pairs={pairs} round={round} unit={unit} keep={keep}/>
      : <>
        <SeasonGaps year={year} pairs={pairs} unit={unit} how={how} keep={keep}/>
        <PairByRace year={year} pairs={pairs} unit={unit} keep={keep}/>
      </>}
  </section>
}

const surnames = (p: TeammatePair) => [surname(p.a.name), surname(p.b.name)] as const

/** A driver beside the sessions, with the shade their bars use. */
function DriverCell({ p, year, side, name }: { p: TeammatePair; year: number; side: 'a' | 'b'; name: string }) {
  return <td className={'tg-driver tg-driver-' + side}><span className="pace-team tint" style={colour(p.constructor.name, year, side === 'a' ? 0 : 1)}>
    {side === 'a' ? <>{name}<i/></> : <><i/>{name}</>}</span></td>
}

/** A bar from the middle towards the quicker driver, in that driver's shade. */
function GapBar({ v, scale, p, year, label, title }: { v: number | null; scale: number; p: TeammatePair; year: number; label?: string; title?: string }) {
  if (v == null) return <span className="tg-cell tg-none" title={title}>–</span>
  const [a, b] = surnames(p), aQuicker = v > 0
  const w = Math.min(50, Math.abs(v) / scale * 50)
  return <span className={'tg-cell ' + (aQuicker ? 'to-a' : 'to-b')} title={`${aQuicker ? a : b} quicker${title ? ' · ' + title : ''}`}>
    <span className="tg-track"><span className="tg-bar tint" style={{ ...colour(p.constructor.name, year, aQuicker ? 0 : 1),
      [aQuicker ? 'right' : 'left']: '50%', width: `${w}%` } as CSSProperties}/></span>
    <span className="tg-value">{label}</span>
  </span>
}

function SeasonGaps({ year, pairs, unit, how, keep }: { year: number; pairs: TeammatePair[]; unit: Unit; how: 'Median' | 'Mean'; keep: (g: PairGap) => boolean }) {
  const sessions = SESSIONS.filter(s => s.id !== 'sprint' && pairs.some(p => p.races.some(r => r.gaps.some(g => g.session === s.id))))
  const rows = pairs.map(p => ({ p, cells: sessions.map(s => {
    const vals = p.races.flatMap(r => r.gaps.filter(g => g.session === s.id && keep(g))).map(g => value(g, unit)).filter((v): v is number => v != null)
    return { v: average(vals, how), n: vals.length }
  }) }))
  const scale = Math.max(...rows.flatMap(r => r.cells.map(c => Math.abs(c.v ?? 0))), unit === 'Percent' ? .2 : .15)
  return <div className="tg-table-wrap"><table className="tg-table">
    <thead><tr><th>Team</th><th className="tg-driver-a">Driver</th>{sessions.map(s => <th key={s.id} className="tg-session">{s.label} <small>{how.toLowerCase()}</small></th>)}<th>Teammate</th></tr></thead>
    <tbody>{rows.map(({ p, cells }) => { const [a, b] = surnames(p)
      return <tr key={p.constructor.id + p.a.id + p.b.id}>
        <td><span className="pace-team tint" style={colour(p.constructor.name, year)}><i/>{teamDisplayName(p.constructor.name, year)}</span></td>
        <DriverCell p={p} year={year} side="a" name={a}/>
        {cells.map((c, i) => <td key={sessions[i].id}><GapBar v={c.v} scale={scale} p={p} year={year}
          label={c.v == null ? '' : `${fmt(c.v, unit)} · ${c.n}`}
          title={c.v == null ? 'No measured sessions' : `${how} over ${c.n} ${c.n === 1 ? 'session' : 'sessions'}`}/></td>)}
        <DriverCell p={p} year={year} side="b" name={b}/>
      </tr> })}</tbody>
  </table>
  <Method>The number after the gap: sessions measured. Sprints are left out of the season columns: few have enough clean laps.</Method></div>
}

/** One pair through the season: every measured session as a mark, above the line when the first driver was quicker. */
function PairByRace({ year, pairs, unit, keep }: { year: number; pairs: TeammatePair[]; unit: Unit; keep: (g: PairGap) => boolean }) {
  const [key, setKey] = useState(pairs[0].constructor.id + pairs[0].a.id + pairs[0].b.id)
  const p = pairs.find(x => x.constructor.id + x.a.id + x.b.id === key) ?? pairs[0]
  const [a, b] = surnames(p)
  const pts = p.races.flatMap(r => r.gaps.filter(keep).map(g => ({ r, g, v: value(g, unit) }))).filter((x): x is typeof x & { v: number } => x.v != null)
  const rounds = p.races.map(r => r.round)
  const W = 720, H = 260, L = 50, R = 16, mid = H / 2
  const span = Math.max(...pts.map(x => Math.abs(x.v)), unit === 'Percent' ? .5 : .4)
  const x = (round: number) => L + (rounds.indexOf(round) + .5) / rounds.length * (W - L - R)
  const y = (v: number) => mid - v / span * (mid - 18)
  const off: Record<Session, number> = { qualifying: -6, sprint_qualifying: -2, sprint: 2, race: 6 }
  const shape = (s: Session, cx: number, cy: number, wet: boolean, st: CSSProperties) => {
    const cls = 'tg-mark' + (wet ? ' wet' : '')
    return s === 'qualifying' ? <circle cx={cx} cy={cy} r="4.5" className={cls} style={st}/>
      : s === 'race' ? <rect x={cx - 4.5} y={cy - 4.5} width="9" height="9" rx="1.5" className={cls} style={st}/>
      : s === 'sprint_qualifying' ? <path d={`M${cx},${cy - 5.5} L${cx + 5.5},${cy} L${cx},${cy + 5.5} L${cx - 5.5},${cy} Z`} className={cls} style={st}/>
      : <path d={`M${cx},${cy - 5.5} L${cx + 5},${cy + 4} L${cx - 5},${cy + 4} Z`} className={cls} style={st}/>
  }
  const options = pairs.map(q => { const [qa, qb] = surnames(q); return { id: q.constructor.id + q.a.id + q.b.id, label: `${qa} vs ${qb}`, detail: teamDisplayName(q.constructor.name, year) } })
  return <div className="tg-byrace">
    <div className="tg-byrace-head"><h3>Race by race</h3>
      <span className="year-range tg-pair-pick"><ChampionshipPicker docked={false} label="Pair" caption={`${a} vs ${b}`} value={key} options={options} onChange={setKey}/></span></div>
    <svg viewBox={`0 0 ${W} ${H}`} className="pace-lines" role="img" aria-label={`${a} against ${b}, race by race`}>
      <line x1={L} x2={W - R} y1={mid} y2={mid} className="grid"/>
      {[span, span / 2, -span / 2, -span].map(t => <g key={t}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} className="grid" opacity=".45"/>
        <text x={L - 6} y={y(t) + 3} textAnchor="end" className="axis">{fmt(t, unit)}</text></g>)}
      <g className="tint" style={colour(p.constructor.name, year, 0)}><rect x={L + 4} y={6} width="3" height="12" rx="1.5" fill="var(--series)"/><text x={L + 12} y={16} className="axis">{a} quicker</text></g>
      <g className="tint" style={colour(p.constructor.name, year, 1)}><rect x={L + 4} y={H - 30} width="3" height="12" rx="1.5" fill="var(--series)"/><text x={L + 12} y={H - 20} className="axis">{b} quicker</text></g>
      {p.races.map(r => <text key={r.round} x={x(r.round)} y={H - 4} textAnchor="middle" className="axis">{r.round}</text>)}
      {pts.map(({ r, g, v }) => { const s = g.session as Session
        return <g key={r.round + s} className="tint" style={colour(p.constructor.name, year, v > 0 ? 0 : 1)}>
          {shape(s, x(r.round) + off[s], y(v), g.condition !== 'dry', {})}
          <title>{`R${r.round} ${SESSIONS.find(z => z.id === s)?.label ?? s}${g.segment ? ' (' + g.segment + ')' : ''}: ${v > 0 ? a : b} quicker by ${fmt(v, unit)}${g.condition !== 'dry' ? ' · ' + g.condition : ''}${g.laps_a != null ? ` · ${g.laps_a} and ${g.laps_b} laps` : ''}${g.note ? ' · ' + g.note : ''}`}</title>
        </g> })}
    </svg>
    <p className="pace-legend">
      <span><svg width="12" height="12"><circle cx="6" cy="6" r="4.5" className="tg-key"/></svg>Qualifying</span>
      <span><svg width="12" height="12"><path d="M6,0.5 L11.5,6 L6,11.5 L0.5,6 Z" className="tg-key"/></svg>Sprint qualifying</span>
      <span><svg width="12" height="12"><path d="M6,0.5 L11,10 L1,10 Z" className="tg-key"/></svg>Sprint</span>
      <span><svg width="12" height="12"><rect x="1.5" y="1.5" width="9" height="9" rx="1.5" className="tg-key"/></svg>Race</span>
      <span><svg width="12" height="12"><circle cx="6" cy="6" r="4.5" className="tg-key wet"/></svg>Wet or mixed (hollow)</span>
      <span>Hover a mark for the session, laps and any times left out · bottom: round</span>
    </p>
  </div>
}

/** One race: every pair's gap in each session, or why there is none. */
function RaceGaps({ year, pairs, round, unit, keep }: { year: number; pairs: TeammatePair[]; round: number; unit: Unit; keep: (g: PairGap) => boolean }) {
  const here = pairs.map(p => ({ p, r: p.races.find(r => r.round === round) })).filter((x): x is { p: TeammatePair; r: PairRace } => !!x.r)
  if (!here.length) return <Empty>No teammates raced together at this race.</Empty>
  const sprint = here.some(({ r }) => r.gaps.some(g => g.session === 'sprint' || g.session === 'sprint_qualifying'))
  const sessions = SESSIONS.filter(s => sprint || (s.id !== 'sprint' && s.id !== 'sprint_qualifying'))
  const scale = Math.max(...here.flatMap(({ r }) => r.gaps.filter(keep).map(g => Math.abs(value(g, unit) ?? 0))), unit === 'Percent' ? .3 : .2)
  const reason = (r: PairRace, s: Session) => r.gap_reasons[s]
    ?? (s === 'sprint' ? 'Not measured: a sprint is short, and the pace measurement needs 5 clean laps from each driver.'
      : s === 'sprint_qualifying' ? 'No comparable sprint qualifying times for both drivers.' : 'Not measured.')
  return <div className="tg-table-wrap"><table className="tg-table">
    <thead><tr><th>Team</th><th className="tg-driver-a">Driver</th>{sessions.map(s => <th key={s.id} className="tg-session">{s.label}</th>)}<th>Teammate</th></tr></thead>
    <tbody>{here.map(({ p, r }) => { const [a, b] = surnames(p)
      return <tr key={p.constructor.id + p.a.id + p.b.id}>
        <td><span className="pace-team tint" style={colour(p.constructor.name, year)}><i/>{teamDisplayName(p.constructor.name, year)}</span></td>
        <DriverCell p={p} year={year} side="a" name={a}/>
        {sessions.map(s => { const g = r.gaps.find(x => x.session === s.id), v = g && keep(g) ? value(g, unit) : null
          return <td key={s.id}>{g && v != null
            ? <GapBar v={v} scale={scale} p={p} year={year} label={fmt(v, unit) + (g.segment ? ` · ${g.segment}` : '') + (g.condition !== 'dry' ? ' · wet' : '')}
              title={[g.condition !== 'dry' ? g.condition : '', g.laps_a != null ? `${g.laps_a} and ${g.laps_b} laps` : '', g.note].filter(Boolean).join(' · ')}/>
            : <span className="tg-cell tg-none" title={g ? 'A wet or mixed session: hidden by Dry only' : reason(r, s.id)}>{g ? 'wet' : '–'}</span>}</td> })}
        <DriverCell p={p} year={year} side="b" name={b}/>
      </tr> })}</tbody>
  </table>
    <MissingNotes items={here.flatMap(({ p, r }) => sessions.flatMap(s => {
      const g = r.gaps.find(x => x.session === s.id)
      if (g && (!keep(g) || value(g, unit) == null)) return [{ who: teamDisplayName(p.constructor.name, year), session: s.label, why: 'A wet or mixed session: hidden by Dry only.' }]
      return g ? [] : [{ who: teamDisplayName(p.constructor.name, year), session: s.label, why: reason(r, s.id) }]
    }))}/>
  </div>
}

/** Why the dashes in the table are empty: each reason once, with the sessions and teams it applies to. */
function MissingNotes({ items }: { items: { who: string; session: string; why: string }[] }) {
  if (!items.length) return null
  const by = new Map<string, Map<string, string[]>>()
  for (const i of items) {
    const sessions = by.get(i.why) ?? new Map<string, string[]>()
    sessions.set(i.session, [...(sessions.get(i.session) ?? []), i.who])
    by.set(i.why, sessions)
  }
  return <div className="tg-missing"><p className="tg-missing-head">Why a dash</p><ul>{[...by].map(([why, sessions]) =>
    <li key={why}><span>{why}</span>{[...sessions].map(([session, who]) => <small key={session}><b>{session}:</b> {who.join(', ')}</small>)}</li>)}</ul></div>
}
