import type { CSSProperties } from 'react'
import { Card } from '../ui/Card'
import { Method, type Note } from '../ui/Method'
import { mateTug } from '../methods/drivers'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import type { NoPair, PairGap, TeammatePair } from '../api/types/season-teammates'
import { tip } from '../ui/tip'
import { sheet } from '../share/sheet'
import { surname } from './picked'

const twWhoI = 'size-2 rounded-[2px] flex-none bg-(color:--series)'
const twWhoSmall = 'text-muted text-[11px] upto-760:hidden'
const duTallyB = 'text-(color:--series) text-[18px] font-semibold tabular-nums last:text-right'
const duBarI = 'block h-full bg-(color:--series)'
const duCard = 'px-4.5 pt-4 pb-3.5 rounded-[22px] border border-line bg-transparent bg-(image:--glass) shadow-(--card-shadow) min-w-0'
const duNamesSmall = 'text-muted text-[10px] font-bold tracking-[.1em] uppercase'
const duNamesB = 'text-(color:--series) text-[24px] font-bold tracking-[-.02em] leading-[1.1]'
const duLab = 'fill-(color:--series) text-[8.5px] font-bold'

export type Unit = 'Percent' | 'Seconds'
export type How = 'Median' | 'Mean'
const first = (name: string) => name.split(' ').slice(0, -1).join(' ')
/** A gap as "the first driver ahead by": positive = the first driver quicker (the API gives the second one's time minus the first's). */
export const value = (g: PairGap, unit: Unit) => unit === 'Percent' ? g.gap_pct : g.gap_s
export const fmt = (v: number, unit: Unit) => unit === 'Percent' ? `${Math.abs(v).toFixed(2)} %` : `${Math.abs(v).toFixed(3)} s`
export const average = (xs: number[], how: How) => {
  if (!xs.length) return null
  if (how === 'Mean') return xs.reduce((a, b) => a + b, 0) / xs.length
  const s = [...xs].sort((a, b) => a - b), m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}
const QUALI = ['qualifying', 'sprint_qualifying'], RACE = ['race', 'sprint']
/** The pair's average gap over a group of sessions (positive: the first driver quicker). */
const avgGap = (p: TeammatePair, sessions: string[], unit: Unit, how: How, keep: (g: PairGap) => boolean) =>
  average(p.races.flatMap(r => r.gaps.filter(g => sessions.includes(g.session) && keep(g)).map(g => value(g, unit)).filter((v): v is number => v != null)), how)
/** Races a pair needs to be shown among the regular ones after `rounds` races of the season: 5, and early in the season half of
 *  the races so far, so every regular pair is there from the first race and a stand-in is not. */
export const racesNeeded = (rounds: number) => Math.min(5, Math.ceil(rounds / 2))
export const times = (n: number) => n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`

/** Teams that are not in a table because their two drivers did not both start. */
export const noPairNote = (teams: NoPair[], year: number): Note | false => teams.length > 0 && ['Teams not shown',
  `${teams.map(t => `${teamDisplayName(t.constructor.name, year)}: ${t.why}`).join('; ')}. A pair needs both drivers to start the race.`]

/** Every regular pair on one line: the qualifying average as a bar towards the quicker driver, the race average as a diamond. */
export function TugOfWar({ pairs, noPair, need, year, unit, how, keep }: { pairs: TeammatePair[]; noPair: NoPair[]; need: number; year: number; unit: Unit; how: How; keep: (g: PairGap) => boolean }) {
  const rows = pairs.filter(p => p.races.length >= need).map(p => ({ p, q: avgGap(p, QUALI, unit, how, keep), r: avgGap(p, RACE, unit, how, keep) }))
    .sort((a, b) => Math.abs(b.q ?? 0) - Math.abs(a.q ?? 0))
  const name = (p: TeammatePair) => `${surname(p.a.name)} and ${surname(p.b.name)} (${teamDisplayName(p.constructor.name, year)})`
  const out = pairs.filter(p => p.races.length < need), noQuali = rows.filter(x => x.q == null), noRace = rows.filter(x => x.r == null)
  const alone = noPair.filter((n, i) => !pairs.some(p => p.constructor.id === n.constructor.id) && noPair.findIndex(x => x.constructor.id === n.constructor.id) === i)
  const notes: (Note | false)[] = [
    noPairNote(alone, year),
    out.length > 0 && ['Pairs not shown', `${out.map(p => `${name(p)}: raced together ${times(p.races.length)}`).join('; ')}. At this point of the season a pair needs ${need} ${need === 1 ? 'race' : 'races'} together.`],
    noQuali.length > 0 && ['No qualifying bar', `${noQuali.map(x => name(x.p)).join('; ')}: no qualifying session so far in which both can be compared.`],
    noRace.length > 0 && ['No race-pace diamond', `${noRace.map(x => name(x.p)).join('; ')}: no race so far in which both had 5 clean laps (green flag, 2 s clear of the car ahead).`]]
  const span = Math.max(unit === 'Percent' ? .3 : .25, ...rows.flatMap(x => [Math.abs(x.q ?? 0), Math.abs(x.r ?? 0)])) * 1.08
  const x = (v: number) => 50 - Math.max(-1, Math.min(1, v / span)) * 50
  const ticks = [-1, -.5, 0, .5, 1].map(k => k * span)
  return <Card className="champ-full" eyebrow="Tug of war" title="Every pair on one line" table={sheet(rows, { Team: x => teamDisplayName(x.p.constructor.name, year), Driver: x => x.p.a.name, Teammate: x => x.p.b.name, [`Qualifying gap, minus = the first driver quicker (${unit === 'Percent' ? '%' : 's'})`]: x => x.q, [`Race pace gap (${unit === 'Percent' ? '%' : 's'})`]: x => x.r, 'Races together': x => x.p.races.length })}
    actions={<p className="pace-legend"><span><i className="rounded-sm w-4.5 h-1.75 bg-[#8a8fff]"/>{how.toLowerCase()} qualifying gap, toward the quicker driver</span>
      <span><i className="size-2 rounded-[1px] bg-[#8a8fff] transform-[rotate(45deg)]"/>{how.toLowerCase()} race-pace gap</span><span className="pit-n">Q · R: sessions ahead</span></p>}>
    <ol>{rows.map(({ p, q, r }) => { const a = surname(p.a.name), b = surname(p.b.name)
      return <li className="gap-3 border-t border-t-[color-mix(in_srgb,var(--line)_45%,transparent)] grid grid-cols-[minmax(90px,130px)_minmax(120px,190px)_minmax(0,1fr)_minmax(120px,190px)] items-center min-h-10 [&&]:upto-760:grid-cols-[84px_minmax(0,1fr)_84px]" key={p.constructor.id + p.a.id + p.b.id}>
        <span className="tw-team tint" style={colour(p.constructor.name, year)}><i className="size-1.75 rounded-circle bg-(color:--series)"/>{teamDisplayName(p.constructor.name, year)}</span>
        <span className="tw-who tint" style={colour(p.constructor.name, year, 0)}><i className={twWhoI}/><b>{a}</b><small className={twWhoSmall}>Q {p.quali.a} · R {p.race.a}</small></span>
        <span className="relative h-6.5">
          <i className="left-[50%] -inset-y-1.5 absolute w-[1.5px] bg-muted opacity-60"/>
          {q != null && <span className="tint top-1.75 rounded-md absolute h-3 bg-transparent bg-[linear-gradient(90deg,var(--series),color-mix(in_srgb,var(--series)_70%,transparent))]" style={{ ...colour(p.constructor.name, year, q > 0 ? 0 : 1), left: `${Math.min(50, x(q))}%`, width: `${Math.abs(x(q) - 50)}%` } as CSSProperties}
            {...tip({ who: 'Qualifying', duel: { a, b, to: (50 - x(q)) / 50, tones: [colour(p.constructor.name, year, 0), colour(p.constructor.name, year, 1)] }, say: `${q > 0 ? a : b} quicker by ${fmt(q, unit)}`, foot: how.toLowerCase() })}>
            <small className={`top-[50%] absolute transform-[translateY(-50%)] text-[11px] font-bold text-(color:--series) whitespace-nowrap [&.l]:right-[calc(100%_+_6px)] [&.r]:left-[calc(100%_+_6px)] upto-760:[&.l]:right-auto upto-760:[&.l]:left-[calc(100%_+_7px)] upto-760:[&.r]:left-auto upto-760:[&.r]:right-[calc(100%_+_7px)] ${q > 0 ? 'l' : 'r'}`}>{fmt(q, unit)}</small></span>}
          {r != null && <i className="tint -ml-1 top-5.25 size-2 absolute transform-[rotate(45deg)] bg-(color:--series) [box-shadow:0_0_0_1.5px_var(--canvas)]" style={{ ...colour(p.constructor.name, year, r > 0 ? 0 : 1), left: `${x(r)}%` } as CSSProperties}
            {...tip({ who: 'Race pace', duel: { a, b, to: (50 - x(r)) / 50, tones: [colour(p.constructor.name, year, 0), colour(p.constructor.name, year, 1)] }, say: `${r > 0 ? a : b} quicker by ${fmt(r, unit)}`, foot: how.toLowerCase() })}/>}
        </span>
        <span className="tw-who b tint justify-end" style={colour(p.constructor.name, year, 1)}><small className={twWhoSmall}>Q {p.quali.b} · R {p.race.b}</small><b>{b}</b><i className={twWhoI}/></span>
      </li> })}</ol>
    <div className="mt-1.5 gap-3 grid grid-cols-[minmax(90px,130px)_minmax(120px,190px)_minmax(0,1fr)_minmax(120px,190px)] items-center [&&]:upto-760:grid-cols-[84px_minmax(0,1fr)_84px]"><span className="upto-760:first:hidden"/><span className="upto-760:first:hidden"/><span className="relative h-4 upto-760:first:hidden">{ticks.map(t => <small className="absolute transform-[translateX(-50%)] text-muted text-[10.5px] whitespace-nowrap upto-760:even:hidden" key={t} style={{ left: `${x(t)}%` }}>{Math.abs(t) < 1e-9 ? 'level' : fmt(t, unit)}</small>)}</span><span className="upto-760:first:hidden"/></div>
    <Method m={mateTug} c={{ short: need, how }} notes={notes}/>
  </Card>
}

/** One pair's season: tallies, a round-by-round chart of the qualifying gap (bars) and race pace (rings), who was ahead each round. */
export function DuelCard({ p, year, rounds, unit, how, keep }: { p: TeammatePair; year: number; rounds: number[]; unit: Unit; how: How; keep: (g: PairGap) => boolean }) {
  const a = surname(p.a.name), b = surname(p.b.name)
  const by = new Map(p.races.map(r => [r.round, r]))
  const gap = (round: number, s: string) => { const g = by.get(round)?.gaps.find(x => x.session === s && keep(x)); return g ? { v: value(g, unit), g } : null }
  const vals = p.races.flatMap(r => r.gaps.filter(g => (g.session === 'qualifying' || g.session === 'race') && keep(g)).map(g => Math.abs(value(g, unit) ?? 0))).sort((x, y) => x - y)
  const span = Math.max(unit === 'Percent' ? .3 : .25, vals[Math.floor((vals.length - 1) * .95)] ?? 0)
  const W = 320, H = 132, l = 6, r0 = 6, mid = 60, half = 46
  const x = (round: number) => l + (rounds.indexOf(round) + .5) * (W - l - r0) / rounds.length
  const y = (v: number) => mid - Math.max(-1, Math.min(1, v / span)) * half
  const bw = Math.max(3, (W - l - r0) / rounds.length * .55)
  const qAvg = avgGap(p, ['qualifying'], unit, how, keep), rAvg = avgGap(p, ['race'], unit, how, keep)
  const tally = (t: TeammatePair['quali'], label: string) => { const n = Math.max(1, t.a + t.b + t.undecided)
    return <div className="my-1.25 gap-2 grid grid-cols-[78px_24px_minmax(0,1fr)_24px] items-center"><span className="text-muted text-[10.5px] font-bold tracking-[.08em] uppercase">{label}</span>
      <b className={`tint ${duTallyB}`} style={colour(p.constructor.name, year, 0)}>{t.a}</b>
      <span className="gap-0.5 overflow-hidden rounded-[5px] flex h-2.5"><i className={`tint ${duBarI}`} style={{ ...colour(p.constructor.name, year, 0), width: `${t.a / n * 100}%` } as CSSProperties}/>
        <i className="block h-full bg-transparent bg-[repeating-linear-gradient(135deg,color-mix(in_srgb,var(--muted)_70%,transparent)_0_2px,transparent_2px_5px)]" style={{ width: `${t.undecided / n * 100}%` }} {...tip({ who: label, big: String(t.undecided), say: 'undecided' })}/>
        <i className={`tint ${duBarI}`} style={{ ...colour(p.constructor.name, year, 1), width: `${t.b / n * 100}%` } as CSSProperties}/></span>
      <b className={`tint ${duTallyB}`} style={colour(p.constructor.name, year, 1)}>{t.b}</b></div> }
  const streak = (s: TeammatePair['quali_streak'], what: string) => s && s.count > 1 ? <small className="px-2.25 py-0.75 rounded-pill border border-line text-muted text-[10.5px] whitespace-nowrap">{s.driver === p.a.id ? a : b} · {s.count} {what} in a row</small> : null
  return <div className={duCard}>
    <p className="du-head mb-2.5 gap-2 flex justify-between items-center text-[12.5px] font-[650]"><span className="tint" style={colour(p.constructor.name, year)}><i className="[span:first-child_&]:size-2 [span:first-child_&]:rounded-circle [span:first-child_&]:bg-(color:--series)"/>{teamDisplayName(p.constructor.name, year)}</span>
      <span className="gap-1 flex flex-wrap justify-end first:gap-1.75 first:inline-flex">{streak(p.quali_streak, 'qualifyings')}{streak(p.race_streak, 'races')}</span></p>
    <div className="mb-2.5 gap-2 grid grid-cols-[1fr_auto_1fr] items-end">
      <p className="tint grid" style={colour(p.constructor.name, year, 0)}><small className={duNamesSmall}>{first(p.a.name)}</small><b className={duNamesB}>{a}</b></p><small className="pb-1.25 text-muted text-[10px] font-bold tracking-[.1em] uppercase">vs</small>
      <p className="tint b grid text-right" style={colour(p.constructor.name, year, 1)}><small className={duNamesSmall}>{first(p.b.name)}</small><b className={duNamesB}>{b}</b></p>
    </div>
    {tally(p.quali, 'Qualifying')}{tally(p.race, 'Race')}
    <svg viewBox={`0 0 ${W} ${H}`} className="pt-1.5 mt-2.5 rounded-[14px] w-full h-auto block bg-[color-mix(in_srgb,var(--surface)_70%,transparent)]" role="img" aria-label={`${a} against ${b}, round by round`}>
      <text x={l} y={10} className={`tint ${duLab}`} style={colour(p.constructor.name, year, 0)}>▲ {a} quicker</text>
      <text x={l} y={mid + half + 12} className={`tint ${duLab}`} style={colour(p.constructor.name, year, 1)}>▼ {b} quicker</text>
      <line x1={l} x2={W - r0} y1={mid} y2={mid} className="stroke-muted [stroke-opacity:.45] [stroke-dasharray:2_3]"/>
      {rounds.map(round => { const q = gap(round, 'qualifying'), rc = gap(round, 'race'), race = by.get(round)
        const wet = race?.gaps.some(g => g.condition !== 'dry'), cx = x(round)
        return <g key={round}>
          {q?.v != null && <rect x={cx - bw / 2} width={bw} y={Math.min(mid, y(q.v))} height={Math.max(1.5, Math.abs(y(q.v) - mid))} rx="1.5"
            className="tint fill-(color:--series)" style={colour(p.constructor.name, year, q.v > 0 ? 0 : 1)} {...tip({ who: `Round ${round}`, side: `qualifying${q.g.segment ? ` (${q.g.segment})` : ''}`, duel: { a, b, to: q.v / span, tones: [colour(p.constructor.name, year, 0), colour(p.constructor.name, year, 1)] }, say: `${q.v > 0 ? a : b} quicker by ${fmt(q.v, unit)}`, foot: q.g.condition !== 'dry' ? q.g.condition : undefined })}>
            </rect>}
          {q?.v != null && Math.abs(q.v) > span && <text x={cx} y={q.v > 0 ? mid - half - 3 : mid + half + 3} textAnchor="middle" className="fill-muted text-[7.5px] font-bold">{Math.abs(q.v).toFixed(1)}</text>}
          {rc?.v != null && <circle cx={cx} cy={y(rc.v)} r="3.4" className="fill-canvas stroke-ink stroke-[number:1.6]" {...tip({ who: `Round ${round}`, side: 'race pace', duel: { a, b, to: rc.v / span, tones: [colour(p.constructor.name, year, 0), colour(p.constructor.name, year, 1)] }, say: `${rc.v > 0 ? a : b} quicker by ${fmt(rc.v, unit)}`, foot: rc.g.condition !== 'dry' ? rc.g.condition : undefined })}>
            </circle>}
          {wet && <text x={cx} y={H - 14} textAnchor="middle" className="text-[7.5px]" {...tip({ who: `Round ${round}`, text: 'A wet or mixed session.' })}>💧</text>}
          <text x={cx} y={H - 3} textAnchor="middle" className="fill-muted text-[7.5px]">{round}</text>
        </g> })}
    </svg>
    <div className="px-1.5 mt-1 gap-0.5 grid" style={{ '--n': rounds.length } as CSSProperties}>{(['quali', 'race'] as const).map(k => <span key={k} className="du-ahead-row gap-0.5 grid grid-cols-[repeat(var(--n),minmax(0,1fr))]">
      {rounds.map(round => { const r = by.get(round), w = r ? (k === 'quali' ? r.quali_winner : r.race_winner) : undefined, why = r ? (k === 'quali' ? r.quali_reason : r.race_reason) : ''
        return <i key={round} className={'tint rounded-[1.5px] h-1.25 bg-(color:--series) [&.none]:bg-transparent [&.gone]:bg-transparent ' + (!r ? 'gone' : w == null ? 'none' : w === p.a.id ? 'a' : 'b')} style={colour(p.constructor.name, year, w === p.b.id ? 1 : 0)}
          {...tip(!r || w == null ? { who: `Round ${round}`, side: k === 'quali' ? 'qualifying' : 'race', why: !r ? 'Not together at this race.' : `Undecided${why ? `: ${why}` : '.'}` }
            : { who: `Round ${round}`, side: k === 'quali' ? 'qualifying' : 'race', big: w === p.a.id ? a : b, say: 'finished ahead' })}/> })}
    </span>)}</div>
    <p className="mt-2.5 gap-x-3 gap-y-1 flex justify-between flex-wrap text-muted text-[11.5px]"><span>{how} gap · qualifying {qAvg != null ? <b className="tint text-(color:--series)" style={colour(p.constructor.name, year, qAvg > 0 ? 0 : 1)}>{fmt(qAvg, unit)} {qAvg > 0 ? a : b}</b> : '–'}</span>
      <span>race {rAvg != null ? <b className="tint text-(color:--series)" style={colour(p.constructor.name, year, rAvg > 0 ? 0 : 1)}>{fmt(rAvg, unit)} {rAvg > 0 ? a : b}</b> : '–'}</span></p>
  </div>
}

/** Pairs that met too few times: tallies only, kept out of the averages above. */
export function ShortPairs({ pairs, need, year }: { pairs: TeammatePair[]; need: number; year: number }) {
  return <div className={duCard}>
    <p className="eyebrow">Short pairings</p><h3 className="mt-0.5 mb-1.5 text-[18px]">Stand-ins and changes</h3>
    <p className="pit-n">Pairs that raced together fewer than {need} times so far: counted, kept out of the tug of war above.</p>
    <ul className="mt-3 gap-2 grid">{pairs.map(p => <li key={p.constructor.id + p.a.id + p.b.id} className="tint px-2.5 py-1.5 gap-2 rounded-pill border border-line flex items-center text-[11.5px]" style={colour(p.constructor.name, year)}><i className="size-1.75 rounded-circle flex-none bg-(color:--series)"/>
      {teamDisplayName(p.constructor.name, year)} · {surname(p.a.name)} vs {surname(p.b.name)} · Q {p.quali.a}–{p.quali.b} · R {p.race.a}–{p.race.b} · {p.races.length} {p.races.length === 1 ? 'race' : 'races'}</li>)}</ul>
  </div>
}
