import { useState, type CSSProperties } from 'react'
import { Method } from '../ui/Method'
import { getJson } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, ErrorState, Loading } from '../ui/States'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { Segments } from '../championship/Segments'
import type { RaceSummary } from '../api/types/season-races'
import { shortName } from '../seasons/shared'
import type { PairGap, PairRace, SeasonTeammates, TeammatePair } from '../api/types/season-teammates'

const surname = (name: string) => name.split(' ').slice(-1)[0]

/** The Teammates view: head-to-head counts, then the measured pace gaps (season, race by race, or one race). */
export function TeammatesView({ year, asOf, round, races }: { year: number; asOf?: string; round?: number; races: RaceSummary[] }) {
  const state = useApi(signal => getJson<SeasonTeammates>(`/api/v1/seasons/${year}/teammates${asOf ? '?as_of=' + asOf : ''}`, signal), [year, asOf])
  const pairs = state.status === 'ok' ? state.data.pairs : []
  return <>
    <TeammatesCard year={year} state={state}/>
    {pairs.length > 0 && <TeammateGaps year={year} pairs={pairs} round={round} races={races}/>}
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
      : <div className="h2h-list tm-h2h">{pairs.map((p, i) => <Pair key={p.constructor.id + p.a.id + p.b.id} p={p} year={year} index={i}/>)}</div>}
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
      <strong><span className="tm-n-a">{a}</span> <small>vs</small> <span className="tm-n-b">{b}</span></strong></div>
    {(['quali', 'race'] as const).map(k => {
      const t = p[k], s = streak(k === 'quali' ? p.quali_streak : p.race_streak)
      return <div key={k} className="h2h-row">
        <span className="h2h-label">{k === 'quali' ? 'Qualifying' : 'Race'}</span>
        <span className="h2h-score"><span className="tint" style={colour(p.constructor.name, year, 0)}><b className={t.a > t.b ? 'lead' : ''}>{t.a}</b></span>
          <i>–</i><span className="tint" style={colour(p.constructor.name, year, 1)}><b className={t.b > t.a ? 'lead' : ''}>{t.b}</b></span>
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

function TeammateGaps({ year, pairs, round, races }: { year: number; pairs: TeammatePair[]; round?: number; races: RaceSummary[] }) {
  const [unit, setUnit] = useState<Unit>('Percent')
  const [selected, select] = useState(pairKey(pairs[0]))
  const chosen = pairs.find(p => pairKey(p) === selected) ?? pairs[0]
  const [how, setHow] = useState<'Median' | 'Mean'>('Median')
  const [cond, setCond] = useState<'All sessions' | 'Dry only'>('All sessions')
  const keep = (g: PairGap) => cond === 'All sessions' || g.condition === 'dry'
  return <Card className="champ-full pace-board" eyebrow="Teammates" title={round ? 'Pace gap to the teammate, this race' : 'Pace gap to the teammate'}>
    <p className="card-sub">{round ? 'Each pair in every session of the race weekend' : 'Each pair across the season, session by session; click a pair for its rounds'}</p>
    <div className="pace-controls">
      <label><span>Unit</span><Segments label="Unit" options={['Percent', 'Seconds'] as const} value={unit} change={setUnit}/></label>
      {!round && <label><span>Average</span><Segments label="Average" options={['Median', 'Mean'] as const} value={how} change={setHow}/></label>}
      <label><span>Conditions</span><Segments label="Conditions" options={['All sessions', 'Dry only'] as const} value={cond} change={setCond}/></label>
    </div>
    <Method>Qualifying: the two best laps in the last part of qualifying both drivers set a valid time in, a dry part preferred.
      Race and sprint: each driver's race pace from clean laps, fuel, tyre age and compound taken out, as in the race pace view. Each bar
      points to the quicker driver. Season rows: each mark is one session, placed towards the driver who was quicker; the bar is the
      season average and its value is printed on that driver's side. Pairs are ordered by the size of the gap. Click a pair for its rounds.</Method>
    {round ? <RaceGaps year={year} pairs={pairs} round={round} unit={unit} keep={keep}/>
      : <>
        <PairStrips year={year} pairs={pairs} unit={unit} how={how} keep={keep} selected={pairKey(chosen)} select={select}/>
        <PairDetail year={year} p={chosen} races={races} unit={unit} how={how} keep={keep}/>
      </>}
  </Card>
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

type Group = 'Qualifying' | 'Race'
const GROUP: Record<Group, Session[]> = { Qualifying: ['qualifying', 'sprint_qualifying'], Race: ['race', 'sprint'] }
const pairKey = (p: TeammatePair) => p.constructor.id + p.a.id + p.b.id
const SHAPE_NAME: Record<Session, string> = { qualifying: 'Qualifying', sprint_qualifying: 'Sprint qualifying', sprint: 'Sprint', race: 'Race' }

/** A session's mark: circle = qualifying, diamond = sprint qualifying, square = race, triangle = sprint; hollow when wet or mixed. */
function Mark({ s, cx, cy, wet, size = 4.5 }: { s: Session; cx: number; cy: number; wet: boolean; size?: number }) {
  const cls = 'tg-mark' + (wet ? ' wet' : ''), k = size
  return s === 'qualifying' ? <circle cx={cx} cy={cy} r={k} className={cls}/>
    : s === 'race' ? <rect x={cx - k} y={cy - k} width={2 * k} height={2 * k} rx="1.5" className={cls}/>
    : s === 'sprint_qualifying' ? <path d={`M${cx},${cy - k - 1} L${cx + k + 1},${cy} L${cx},${cy + k + 1} L${cx - k - 1},${cy} Z`} className={cls}/>
    : <path d={`M${cx},${cy - k - 1} L${cx + k},${cy + k - .5} L${cx - k},${cy + k - .5} Z`} className={cls}/>
}

function MarkKey() {
  return <p className="pace-legend">
    <span><svg width="12" height="12"><circle cx="6" cy="6" r="4.5" className="tg-key"/></svg>Qualifying</span>
    <span><svg width="12" height="12"><path d="M6,0.5 L11.5,6 L6,11.5 L0.5,6 Z" className="tg-key"/></svg>Sprint qualifying</span>
    <span><svg width="12" height="12"><rect x="1.5" y="1.5" width="9" height="9" rx="1.5" className="tg-key"/></svg>Race</span>
    <span><svg width="12" height="12"><path d="M6,0.5 L11,10 L1,10 Z" className="tg-key"/></svg>Sprint</span>
    <span><svg width="12" height="12"><circle cx="6" cy="6" r="4.5" className="tg-key wet"/></svg>Wet or mixed (hollow)</span>
    <span><i className="tm-med-key"/>Season average (the bar)</span>
  </p>
}

/** The axis half-width: covers nearly every session; the rare bigger gap sits at the edge (its value is in the tooltip). */
const spanOf = (vs: number[], unit: Unit) => {
  const a = vs.map(Math.abs).sort((x, y) => x - y)
  const q = a.length ? a[Math.min(a.length - 1, Math.floor(a.length * .95))] : 0
  return Math.max(q * 1.1, unit === 'Percent' ? .3 : .25)
}

/** Every pair on one row: each session a mark on a shared axis centred on "level", the season average in large type on the quicker driver's side. */
function PairStrips({ year, pairs, unit, how, keep, selected, select }: { year: number; pairs: TeammatePair[]; unit: Unit; how: 'Median' | 'Mean'
  keep: (g: PairGap) => boolean; selected: string; select: (k: string) => void }) {
  const [group, setGroup] = useState<Group>('Qualifying')
  const rows = pairs.map(p => {
    const pts = p.races.flatMap(r => r.gaps.filter(g => GROUP[group].includes(g.session as Session) && keep(g)).map(g => ({ r, g, v: value(g, unit) })))
      .filter((x): x is typeof x & { v: number } => x.v != null)
    return { p, pts, avg: average(pts.map(x => x.v), how) }
  })
  const shown = rows.filter(r => r.avg != null).sort((a, b) => Math.abs(b.avg!) - Math.abs(a.avg!))
  const none = rows.filter(r => r.avg == null)
  const span = spanOf(shown.flatMap(r => r.pts.map(x => x.v)), unit)
  const W = 420, H = 36, mid = W / 2
  const x = (v: number) => mid - Math.max(-1, Math.min(1, v / span)) * (mid - 10)
  return <div className="tm-strips">
    <div className="tm-strips-head"><h3>Gap to the teammate, every session</h3>
      <Segments label="Sessions" options={['Qualifying', 'Race'] as const} value={group} change={setGroup}/></div>
    <div className="tm-axis"><span/><span className="tm-axis-scale"><b>{fmt(span, unit)}</b><b>level</b><b>{fmt(span, unit)}</b></span><span/></div>
    {shown.map(({ p, pts, avg }) => { const [a, b] = surnames(p), k = pairKey(p), aq = avg! > 0
      return <button key={k} type="button" className={'tm-row' + (k === selected ? ' on' : '')} onClick={() => select(k)} aria-pressed={k === selected}
        title={`${a} against ${b}: open race by race`}>
        <span className={'tm-side tm-a tint' + (aq ? ' quick' : '')} style={colour(p.constructor.name, year, 0)}>
          <span className="tm-who"><i/>{a}</span>{aq && <b>{fmt(avg!, unit)}</b>}</span>
        <svg viewBox={`0 0 ${W} ${H}`} className="tm-strip tint" style={colour(p.constructor.name, year)} role="img" aria-label={`${a} against ${b}: ${pts.length} sessions`}>
          <rect x="2" y="4" width={W - 4} height={H - 8} rx="8" className="tm-band"/>
          <line x1={mid} x2={mid} y1="2" y2={H - 2} className="tm-zero"/>
          {pts.map(({ r, g, v }, i) => <g key={r.round + g.session + i} className="tint" style={colour(p.constructor.name, year, v > 0 ? 0 : 1)}>
            <Mark s={g.session as Session} cx={x(v)} cy={H / 2 + ((i % 3) - 1) * 5} wet={g.condition !== 'dry'} size={3.6}/>
            <title>{`R${r.round} ${SHAPE_NAME[g.session as Session]}${g.segment ? ' (' + g.segment + ')' : ''}: ${v > 0 ? a : b} quicker by ${fmt(v, unit)}${g.condition !== 'dry' ? ' · ' + g.condition : ''}`}</title>
          </g>)}
          <rect x={x(avg!) - 1.5} y="3" width="3" height={H - 6} rx="1.5" className="tm-med"/>
        </svg>
        <span className={'tm-side tm-b tint' + (!aq ? ' quick' : '')} style={colour(p.constructor.name, year, 1)}>
          {!aq && <b>{fmt(avg!, unit)}</b>}<span className="tm-who">{b}<i/></span></span>
        <small className="tm-n">{pts.length} {pts.length === 1 ? 'session' : 'sessions'}</small>
      </button> })}
    {none.length > 0 && <p className="tm-none">No measured {group.toLowerCase()} session: {none.map(({ p }) => surnames(p).join(' and ')).join(' · ')}.</p>}
    <MarkKey/>
  </div>
}

/** One pair through the season: a row per round, each session a mark towards the quicker driver, the gaps printed at the end. */
function PairDetail({ year, p, races, unit, how, keep }: { year: number; p: TeammatePair; races: RaceSummary[]; unit: Unit; how: 'Median' | 'Mean'; keep: (g: PairGap) => boolean }) {
  const [a, b] = surnames(p)
  const rows = p.races.map(r => ({ r, pts: r.gaps.filter(keep).map(g => ({ g, v: value(g, unit) })).filter((x): x is typeof x & { v: number } => x.v != null) }))
  const span = spanOf(rows.flatMap(x => x.pts.map(y => y.v)), unit)
  const W = 420, H = 26, mid = W / 2
  const x = (v: number) => mid - Math.max(-1, Math.min(1, v / span)) * (mid - 10)
  const avgOf = (g: Group) => average(rows.flatMap(x => x.pts.filter(y => GROUP[g].includes(y.g.session as Session)).map(y => y.v)), how)
  const head = (g: Group, t: TeammatePair['quali']) => { const v = avgOf(g)
    return <div className="tm-stat"><span>{g}</span>
      <b>{v == null ? '–' : `${v > 0 ? a : b} ${fmt(v, unit)}`}</b>
      <small>{how.toLowerCase()} gap · ahead {t.a}–{t.b}{t.undecided ? ` (${t.undecided} undecided)` : ''}</small></div> }
  const name = (round: number) => { const e = races.find(x => x.event.round === round); return e ? shortName(e.event.name) : '' }
  return <div className="tm-detail">
    <div className="tm-detail-head">
      <h3><span className="tint" style={colour(p.constructor.name, year, 0)}><i/>{a}</span> <small>vs</small> <span className="tint" style={colour(p.constructor.name, year, 1)}><i/>{b}</span>
        <small className="tm-team">{teamDisplayName(p.constructor.name, year)} · race by race</small></h3>
      <div className="tm-stats">{head('Qualifying', p.quali)}{head('Race', p.race)}</div>
    </div>
    <div className="tm-axis"><span/><span className="tm-axis-scale"><b>◀ {a} quicker</b><b>{b} quicker ▶</b></span><span/></div>
    {rows.map(({ r, pts }) => <div key={r.round} className="tm-round">
      <span className="tm-rname"><small>R{r.round}</small>{name(r.round)}</span>
      <svg viewBox={`0 0 ${W} ${H}`} className="tm-strip tint" style={colour(p.constructor.name, year)} role="img" aria-label={`Round ${r.round}`}>
        <rect x="2" y="3" width={W - 4} height={H - 6} rx="7" className="tm-band"/>
        <line x1={mid} x2={mid} y1="1" y2={H - 1} className="tm-zero"/>
        {pts.map(({ g, v }) => <g key={g.session + g.segment} className="tint" style={colour(p.constructor.name, year, v > 0 ? 0 : 1)}>
          <Mark s={g.session as Session} cx={x(v)} cy={H / 2} wet={g.condition !== 'dry'} size={4.2}/>
          <title>{`${SHAPE_NAME[g.session as Session]}${g.segment ? ' (' + g.segment + ')' : ''}: ${v > 0 ? a : b} quicker by ${fmt(v, unit)}${g.condition !== 'dry' ? ' · ' + g.condition : ''}${g.laps_a != null ? ` · ${g.laps_a} and ${g.laps_b} laps` : ''}${g.note ? ' · ' + g.note : ''}`}</title>
        </g>)}
      </svg>
      <span className="tm-vals">{pts.length === 0 ? <small title={Object.values(r.gap_reasons).join(' ') || 'Not measured'}>not measured</small>
        : pts.map(({ g, v }) => <span key={g.session + g.segment}><small>{SESSIONS.find(z => z.id === g.session)?.short}</small> {v > 0 ? a.slice(0, 3).toUpperCase() : b.slice(0, 3).toUpperCase()} {fmt(v, unit)}</span>)}</span>
    </div>)}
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
