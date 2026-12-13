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
import { DuelCard, SHORT, ShortPairs, TugOfWar, type Unit } from './TeammatesViews'

const tgCell = 'gap-1 text-center grid min-w-29.5 text-muted'
const tgAheadSmall = 'text-muted text-[10px] font-bold'

const surname = (name: string) => name.split(' ').slice(-1)[0]

/** The Teammates view: every pair on one line, a duel card per pair, then the measured gaps session by session (season or one race). */
export function TeammatesView({ year, asOf, round, races }: { year: number; asOf?: string; round?: number; races: RaceSummary[] }) {
  const state = useApi(signal => getJson<SeasonTeammates>(`/api/v1/seasons/${year}/teammates${asOf ? '?as_of=' + asOf : ''}`, signal), [year, asOf])
  const [unit, setUnit] = useState<Unit>('Percent')
  const [how, setHow] = useState<'Median' | 'Mean'>('Median')
  const [cond, setCond] = useState<'All sessions' | 'Dry only'>('All sessions')
  const keep = (g: PairGap) => cond === 'All sessions' || g.condition === 'dry'
  if (state.status === 'loading') return <Loading/>
  if (state.status === 'error') return <Card className="champ-full" eyebrow="Teammates" title="Head to head">{state.error.status === 404
    ? <Empty>No races of {year} have results yet.</Empty> : <ErrorState message="The head-to-heads could not be loaded." retry={() => location.reload()}/>}</Card>
  const pairs = state.data.pairs
  if (!pairs.length) return <Card className="champ-full" eyebrow="Teammates" title="Head to head"><Empty>No teammates raced together in {year} yet.</Empty></Card>
  const rounds = [...new Set(pairs.flatMap(p => p.races.map(r => r.round)))].sort((a, b) => a - b)
  const regular = pairs.filter(p => p.races.length >= SHORT), short = pairs.filter(p => p.races.length < SHORT)
  return <>
    <TugOfWar pairs={pairs} year={year} unit={unit} how={how} keep={keep}/>
    {round ? <div className="story-bar pace-controls">
        <label><span>Unit</span><Segments label="Unit" options={['Percent', 'Seconds'] as const} value={unit} change={setUnit}/></label>
        <label><span>Conditions</span><Segments label="Conditions" options={['All sessions', 'Dry only'] as const} value={cond} change={setCond}/></label>
      </div> : <>
    <div className="mt-(--section-gap) mb-2 gap-3 flex justify-between items-end flex-wrap">
        <div><p className="eyebrow">Duels</p><h2 className="text-[26px] font-bold tracking-[-.02em]">Round by round</h2></div>
        <div className="pace-controls gap-x-4.5 gap-y-3 flex flex-wrap items-end">
          <label><span>Unit</span><Segments label="Unit" options={['Percent', 'Seconds'] as const} value={unit} change={setUnit}/></label>
          <label><span>Average</span><Segments label="Average" options={['Median', 'Mean'] as const} value={how} change={setHow}/></label>
          <label><span>Conditions</span><Segments label="Conditions" options={['All sessions', 'Dry only'] as const} value={cond} change={setCond}/></label>
        </div>
      </div>
      <p className="pace-legend mb-3"><span><i className="rounded-[1.5px] w-1.5 h-3 bg-muted"/>qualifying gap (the deepest part both reached)</span><span><i className="size-2 rounded-circle border-[1.6px] border-ink bg-transparent"/>race-pace gap</span>
        <span>💧 a wet or mixed session</span><span><i className="rounded-[1.5px] w-2.5 h-1.25 bg-muted"/>who was ahead: qualifying row, race row (outlined: undecided)</span><span><i className="rounded-[3px] w-4.5 h-2.25 bg-transparent bg-[repeating-linear-gradient(135deg,color-mix(in_srgb,var(--muted)_70%,transparent)_0_2px,transparent_2px_5px)]"/>tally: undecided</span></p>
      <div className="gap-(--section-gap) grid grid-cols-[repeat(auto-fill,minmax(min(100%,420px),1fr))]">{regular.map(p => <DuelCard key={p.constructor.id + p.a.id + p.b.id} p={p} year={year} rounds={rounds} unit={unit} how={how} keep={keep}/>)}
        {short.length > 0 && <ShortPairs pairs={short} year={year}/>}</div>
      <Method>Ahead in qualifying: the qualifying classification (the grid before it was published). Ahead in the race: only when both were
        classified, so a retirement or disqualification leaves the race undecided. Chart: each round's qualifying gap as a bar toward the
        quicker driver (values past the scale printed at the edge) and the race-pace gap as a ring; the sprint sessions are in the session
        detail below. Gaps measured as in the card below.</Method>
    </>}
    <TeammateGaps year={year} pairs={pairs} round={round} races={races} unit={unit} how={how} keep={keep}/>
  </>
}

// ---- pace gaps -------------------------------------------------------------------------

type Session = 'qualifying' | 'sprint_qualifying' | 'sprint' | 'race'
const SESSIONS: { id: Session; label: string; short: string }[] = [
  { id: 'qualifying', label: 'Qualifying', short: 'Q' },
  { id: 'sprint_qualifying', label: 'Sprint qualifying', short: 'SQ' },
  { id: 'sprint', label: 'Sprint', short: 'S' },
  { id: 'race', label: 'Race', short: 'R' },
]
/** A gap as "the first driver ahead by": positive = A quicker (the API gives B's time minus A's). */
const value = (g: PairGap, unit: Unit) => unit === 'Percent' ? g.gap_pct : g.gap_s
const fmt = (v: number, unit: Unit) => unit === 'Percent' ? `${Math.abs(v).toFixed(2)} %` : `${Math.abs(v).toFixed(3)} s`
const average = (xs: number[], how: 'Median' | 'Mean') => {
  if (!xs.length) return null
  if (how === 'Mean') return xs.reduce((a, b) => a + b, 0) / xs.length
  const s = [...xs].sort((a, b) => a - b), m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

function TeammateGaps({ year, pairs, round, races, unit, how, keep }: { year: number; pairs: TeammatePair[]; round?: number; races: RaceSummary[]
  unit: Unit; how: 'Median' | 'Mean'; keep: (g: PairGap) => boolean }) {
  const [selected, select] = useState(pairKey(pairs[0]))
  const chosen = pairs.find(p => pairKey(p) === selected) ?? pairs[0]
  return <><Card className="champ-full pace-board gap-4.5 grid" eyebrow="Session detail" title={round ? 'Pace gap to the teammate, this race' : 'Pace gap to the teammate, this season'}>
    <p className="card-sub">{round ? 'Each pair in every session of the race weekend' : `Each pair's ${how.toLowerCase()} gap in every kind of session; click a pair for its race by race below`} · {round ? 'unit and conditions' : 'unit, average and conditions'} as set above</p>
    <Method>Qualifying: the two best laps in the last part of qualifying both drivers set a valid time in, a dry part preferred.
      Race and sprint: each driver's race pace from clean laps, fuel, tyre age and compound taken out, as in the race pace view. Each bar
      points to the quicker driver.{!round && ' Season: the pair\'s ' + how.toLowerCase() + ' over the sessions of that kind (how many in brackets); pairs ordered by the size of the qualifying gap.'}</Method>
    {round ? <RaceGaps year={year} pairs={pairs} round={round} unit={unit} keep={keep}/>
      : <SeasonGaps year={year} pairs={pairs} unit={unit} how={how} keep={keep} selected={pairKey(chosen)} select={select}/>}
  </Card>
  {!round && <Card className="champ-full pace-board gap-4.5 grid" eyebrow="Race by race" title={`${surnames(chosen).join(' vs ')}`}>
    <p className="card-sub">{teamDisplayName(chosen.constructor.name, year)} · every round of the season, each session · pick another pair in the table above</p>
    <PairRounds year={year} p={chosen} races={races} unit={unit} keep={keep}/>
  </Card>}</>
}

const surnames = (p: TeammatePair) => [surname(p.a.name), surname(p.b.name)] as const

/** A driver beside the sessions, with the shade their bars use. */
function DriverCell({ p, year, side, name }: { p: TeammatePair; year: number; side: 'a' | 'b'; name: string }) {
  return <td className={'whitespace-nowrap tg-driver-' + side}><span className="pace-team tint" style={colour(p.constructor.name, year, side === 'a' ? 0 : 1)}>
    {side === 'a' ? <>{name}<i/></> : <><i/>{name}</>}</span></td>
}

/** A bar from the middle towards the quicker driver, in that driver's shade. */
function GapBar({ v, scale, p, year, label, title }: { v: number | null; scale: number; p: TeammatePair; year: number; label?: string; title?: string }) {
  if (v == null) return <span className={`tg-cell tg-none ${tgCell}`} title={title}>–</span>
  const [a, b] = surnames(p), aQuicker = v > 0
  const w = Math.min(50, Math.abs(v) / scale * 50)
  return <span className={'tg-cell gap-1 grid min-w-29.5 ' + (aQuicker ? 'to-a' : 'to-b')} title={`${aQuicker ? a : b} quicker${title ? ' · ' + title : ''}`}>
    <span className="rounded-[5px] relative h-2.5 bg-[color-mix(in_srgb,var(--line)_45%,transparent)] after:left-[50%] after:-inset-y-0.5 after:absolute after:bg-muted after:content-[''] after:w-px after:opacity-60"><span className="tint inset-y-px rounded-sm absolute bg-(color:--series)" style={{ ...colour(p.constructor.name, year, aQuicker ? 0 : 1),
      [aQuicker ? 'right' : 'left']: '50%', width: `${w}%` } as CSSProperties}/></span>
    <span className="tg-value text-[12px] text-muted [.tg-cell.to-a_&]:text-left [&&]:[.tg-cell.to-b_&]:text-right">{label}</span>
  </span>
}

const pairKey = (p: TeammatePair) => p.constructor.id + p.a.id + p.b.id

/** The sessions a table shows: the sprint pair only when some pair has a sprint gap. */
const sessionsFor = (gaps: PairGap[]) => {
  const sprint = gaps.some(g => g.session === 'sprint' || g.session === 'sprint_qualifying')
  return SESSIONS.filter(s => sprint || (s.id !== 'sprint' && s.id !== 'sprint_qualifying'))
}

/** The season: every pair's average gap in each kind of session, as in the one-race table; a click opens the pair race by race below. */
function SeasonGaps({ year, pairs, unit, how, keep, selected, select }: { year: number; pairs: TeammatePair[]; unit: Unit; how: 'Median' | 'Mean'
  keep: (g: PairGap) => boolean; selected: string; select: (k: string) => void }) {
  const sessions = sessionsFor(pairs.flatMap(p => p.races.flatMap(r => r.gaps)))
  const rows = pairs.map(p => {
    const cells = new Map(sessions.map(s => { const vs = p.races.flatMap(r => r.gaps.filter(g => g.session === s.id && keep(g)).map(g => value(g, unit)))
      .filter((v): v is number => v != null)
      return [s.id, { avg: average(vs, how), n: vs.length, wet: p.races.some(r => r.gaps.some(g => g.session === s.id && keep(g) && g.condition !== 'dry')) }] }))
    return { p, cells }
  }).sort((a, b) => Math.abs(b.cells.get('qualifying')?.avg ?? 0) - Math.abs(a.cells.get('qualifying')?.avg ?? 0))
  const scale = Math.max(unit === 'Percent' ? .3 : .2, ...rows.flatMap(r => [...r.cells.values()].map(c => Math.abs(c.avg ?? 0))))
  return <div className="tg-table-wrap"><table className="tg-table tg-season">
    <thead><tr><th>Team</th><th className="tg-driver-a">Driver</th>{sessions.map(s => <th key={s.id} className="tg-session">{s.label}</th>)}<th>Teammate</th></tr></thead>
    <tbody>{rows.map(({ p, cells }) => { const [a, b] = surnames(p), k = pairKey(p)
      return <tr key={k} className={'tg-pick cursor-pointer transition-[background]' + (k === selected ? ' on' : '')} onClick={() => select(k)} tabIndex={0}
        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(k) } }} aria-selected={k === selected} title={`${a} against ${b}: show race by race below`}>
        <td><span className="pace-team tint" style={colour(p.constructor.name, year)}><i/>{teamDisplayName(p.constructor.name, year)}</span></td>
        <DriverCell p={p} year={year} side="a" name={a}/>
        {sessions.map(s => { const c = cells.get(s.id)!
          return <td key={s.id}>{c.avg != null ? <GapBar v={c.avg} scale={scale} p={p} year={year} label={`${fmt(c.avg, unit)} (${c.n})`}
            title={`${how} of ${c.n} ${c.n === 1 ? 'session' : 'sessions'}${c.wet ? ', some wet or mixed' : ''}`}/>
            : <span className={`tg-cell tg-none ${tgCell}`} title="No measured session of this kind">–</span>}</td> })}
        <DriverCell p={p} year={year} side="b" name={b}/>
      </tr> })}</tbody>
  </table></div>
}

/** One pair through the season: a row per round, each session's gap as in the one-race table, with why a dash is empty. */
function PairRounds({ year, p, races, unit, keep }: { year: number; p: TeammatePair; races: RaceSummary[]; unit: Unit; keep: (g: PairGap) => boolean }) {
  const [a, b] = surnames(p)
  const sessions = sessionsFor(p.races.flatMap(r => r.gaps))
  const scale = Math.max(unit === 'Percent' ? .3 : .2, ...p.races.flatMap(r => r.gaps.filter(keep).map(g => Math.abs(value(g, unit) ?? 0))))
  const name = (round: number) => { const e = races.find(x => x.event.round === round); return e ? shortName(e.event.name) : '' }
  const reason = (r: PairRace, s: Session) => r.gap_reasons[s] ?? (s === 'sprint' ? 'Not measured: a sprint is short, and the pace measurement needs 5 clean laps from each driver.'
    : s === 'sprint_qualifying' ? 'No comparable sprint qualifying times for both drivers.' : 'Not measured.')
  const ahead = (w: string | null | undefined) => w == null ? '·' : w === p.a.id ? a : b
  return <div className="tg-table-wrap"><table className="tg-table">
    <thead><tr><th>Round</th><th className="tg-driver-a">Driver</th>{sessions.map(s => <th key={s.id} className="tg-session">{s.label}</th>)}<th>Teammate</th><th title="Who finished ahead: qualifying · race">Ahead</th></tr></thead>
    <tbody>{p.races.map(r => <tr key={r.round}>
      <td><span className="gap-1.75 inline-flex items-baseline whitespace-nowrap"><small className="text-muted text-[10.5px] font-bold">R{r.round}</small>{name(r.round)}</span></td>
      <DriverCell p={p} year={year} side="a" name={a}/>
      {sessions.map(s => { const g = r.gaps.find(x => x.session === s.id), v = g && keep(g) ? value(g, unit) : null
        const hasSprint = races.find(x => x.event.round === r.round)?.event.has_sprint
        return <td key={s.id}>{g && v != null
          ? <GapBar v={v} scale={scale} p={p} year={year} label={fmt(v, unit) + (g.segment ? ` · ${g.segment}` : '') + (g.condition !== 'dry' ? ' · wet' : '')}
            title={[g.condition !== 'dry' ? g.condition : '', g.laps_a != null ? `${g.laps_a} and ${g.laps_b} laps` : '', g.note].filter(Boolean).join(' · ')}/>
          : <span className={`tg-cell tg-none ${tgCell}`} title={g ? 'A wet or mixed session: hidden by Dry only' : (s.id === 'sprint' || s.id === 'sprint_qualifying') && !hasSprint ? 'No sprint at this round' : reason(r, s.id)}>
            {g ? 'wet' : (s.id === 'sprint' || s.id === 'sprint_qualifying') && !hasSprint ? '' : '–'}</span>}</td> })}
      <DriverCell p={p} year={year} side="b" name={b}/>
      <td className="whitespace-nowrap text-[12px]" title={`Qualifying: ${r.quali_winner == null ? 'undecided' + (r.quali_reason ? ` (${r.quali_reason})` : '') : ahead(r.quali_winner) + ' ahead'} · race: ${r.race_winner == null ? 'undecided' + (r.race_reason ? ` (${r.race_reason})` : '') : ahead(r.race_winner) + ' ahead'}`}>
        <small className={tgAheadSmall}>Q</small> {ahead(r.quali_winner)} <small className={tgAheadSmall}>R</small> {ahead(r.race_winner)}</td>
    </tr>)}</tbody>
  </table>
    <MissingNotes items={p.races.flatMap(r => sessions.flatMap(s => {
      const g = r.gaps.find(x => x.session === s.id), hasSprint = races.find(x => x.event.round === r.round)?.event.has_sprint
      if ((s.id === 'sprint' || s.id === 'sprint_qualifying') && !hasSprint) return []
      if (g && (!keep(g) || value(g, unit) == null)) return [{ who: 'R' + r.round, session: s.label, why: 'A wet or mixed session: hidden by Dry only.' }]
      return g ? [] : [{ who: 'R' + r.round, session: s.label, why: reason(r, s.id) }]
    }))}/>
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
            : <span className={`tg-cell tg-none ${tgCell}`} title={g ? 'A wet or mixed session: hidden by Dry only' : reason(r, s.id)}>{g ? 'wet' : '–'}</span>}</td> })}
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
  return <div className="pt-3 mt-3.5 border-t border-t-line"><p className="mb-1.5 text-[12px] tracking-[.08em] uppercase text-muted">Why a dash</p><ul className="gap-1.5 grid">{[...by].map(([why, sessions]) =>
    <li className="gap-x-3.5 gap-y-1 flex flex-wrap text-[13px] text-muted" key={why}><span className="flex-[1_1_100%] text-ink">{why}</span>{[...sessions].map(([session, who]) => <small className="text-[12px]" key={session}><b className="font-semibold text-ink">{session}:</b> {who.join(', ')}</small>)}</li>)}</ul></div>
}
