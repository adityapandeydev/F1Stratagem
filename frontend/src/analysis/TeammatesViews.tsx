import type { CSSProperties } from 'react'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import type { PairGap, TeammatePair } from '../api/types/season-teammates'

export type Unit = 'Percent' | 'Seconds'
export type How = 'Median' | 'Mean'
const surname = (name: string) => name.split(' ').slice(-1)[0]
const first = (name: string) => name.split(' ').slice(0, -1).join(' ')
const value = (g: PairGap, unit: Unit) => unit === 'Percent' ? g.gap_pct : g.gap_s
export const fmt = (v: number, unit: Unit) => unit === 'Percent' ? `${Math.abs(v).toFixed(2)} %` : `${Math.abs(v).toFixed(3)} s`
const average = (xs: number[], how: How) => {
  if (!xs.length) return null
  if (how === 'Mean') return xs.reduce((a, b) => a + b, 0) / xs.length
  const s = [...xs].sort((a, b) => a - b), m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}
const QUALI = ['qualifying', 'sprint_qualifying'], RACE = ['race', 'sprint']
/** The pair's average gap over a group of sessions (positive: the first driver quicker). */
const avgGap = (p: TeammatePair, sessions: string[], unit: Unit, how: How, keep: (g: PairGap) => boolean) =>
  average(p.races.flatMap(r => r.gaps.filter(g => sessions.includes(g.session) && keep(g)).map(g => value(g, unit)).filter((v): v is number => v != null)), how)
export const SHORT = 5

/** Every regular pair on one line: the qualifying average as a bar towards the quicker driver, the race average as a diamond. */
export function TugOfWar({ pairs, year, unit, how, keep }: { pairs: TeammatePair[]; year: number; unit: Unit; how: How; keep: (g: PairGap) => boolean }) {
  const rows = pairs.filter(p => p.races.length >= SHORT).map(p => ({ p, q: avgGap(p, QUALI, unit, how, keep), r: avgGap(p, RACE, unit, how, keep) }))
    .sort((a, b) => Math.abs(b.q ?? 0) - Math.abs(a.q ?? 0))
  const span = Math.max(unit === 'Percent' ? .3 : .25, ...rows.flatMap(x => [Math.abs(x.q ?? 0), Math.abs(x.r ?? 0)])) * 1.08
  const x = (v: number) => 50 - Math.max(-1, Math.min(1, v / span)) * 50
  const ticks = [-1, -.5, 0, .5, 1].map(k => k * span)
  return <Card className="champ-full" eyebrow="Tug of war" title="Every pair on one line"
    actions={<p className="pace-legend"><span><i className="tw-key-bar"/>{how.toLowerCase()} qualifying gap, toward the quicker driver</span>
      <span><i className="tw-key-dia"/>{how.toLowerCase()} race-pace gap</span><span className="pit-n">Q · R: sessions ahead</span></p>}>
    <ol className="tw-rows">{rows.map(({ p, q, r }) => { const a = surname(p.a.name), b = surname(p.b.name)
      return <li key={p.constructor.id + p.a.id + p.b.id}>
        <span className="tw-team tint" style={colour(p.constructor.name, year)}><i/>{teamDisplayName(p.constructor.name, year)}</span>
        <span className="tw-who tint" style={colour(p.constructor.name, year, 0)}><i/><b>{a}</b><small>Q {p.quali.a} · R {p.race.a}</small></span>
        <span className="tw-lane">
          <i className="tw-zero"/>
          {q != null && <span className="tw-bar tint" style={{ ...colour(p.constructor.name, year, q > 0 ? 0 : 1), left: `${Math.min(50, x(q))}%`, width: `${Math.abs(x(q) - 50)}%` } as CSSProperties}
            title={`Qualifying: ${q > 0 ? a : b} quicker by ${fmt(q, unit)} (${how.toLowerCase()})`}>
            <small className={q > 0 ? 'l' : 'r'}>{fmt(q, unit)}</small></span>}
          {r != null && <i className="tw-dia tint" style={{ ...colour(p.constructor.name, year, r > 0 ? 0 : 1), left: `${x(r)}%` } as CSSProperties}
            title={`Race pace: ${r > 0 ? a : b} quicker by ${fmt(r, unit)} (${how.toLowerCase()})`}/>}
        </span>
        <span className="tw-who b tint" style={colour(p.constructor.name, year, 1)}><small>Q {p.quali.b} · R {p.race.b}</small><b>{b}</b><i/></span>
      </li> })}</ol>
    <div className="tw-axis"><span/><span/><span className="tw-lane">{ticks.map(t => <small key={t} style={{ left: `${x(t)}%` }}>{Math.abs(t) < 1e-9 ? 'level' : fmt(t, unit)}</small>)}</span><span/></div>
    <Method>Each pair that raced together at least {SHORT} times. Bar: the {how.toLowerCase()} qualifying gap (qualifying and sprint qualifying),
      drawn toward the quicker driver; diamond: the {how.toLowerCase()} race-pace gap (race and sprint). Q and R: qualifying sessions and races
      each driver finished ahead. Ordered by the size of the qualifying gap. The unit, average and conditions below apply here too.</Method>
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
    return <div className="du-tally"><span className="du-label">{label}</span>
      <b className="tint" style={colour(p.constructor.name, year, 0)}>{t.a}</b>
      <span className="du-bar"><i className="tint" style={{ ...colour(p.constructor.name, year, 0), width: `${t.a / n * 100}%` } as CSSProperties}/>
        <i className="du-und" style={{ width: `${t.undecided / n * 100}%` }} title={`${t.undecided} undecided`}/>
        <i className="tint" style={{ ...colour(p.constructor.name, year, 1), width: `${t.b / n * 100}%` } as CSSProperties}/></span>
      <b className="tint" style={colour(p.constructor.name, year, 1)}>{t.b}</b></div> }
  const streak = (s: TeammatePair['quali_streak'], what: string) => s && s.count > 1 ? <small className="du-chip">{s.driver === p.a.id ? a : b} · {s.count} {what} in a row</small> : null
  return <div className="du-card">
    <p className="du-head"><span className="tint" style={colour(p.constructor.name, year)}><i/>{teamDisplayName(p.constructor.name, year)}</span>
      <span className="du-chips">{streak(p.quali_streak, 'qualifyings')}{streak(p.race_streak, 'races')}</span></p>
    <div className="du-names">
      <p className="tint" style={colour(p.constructor.name, year, 0)}><small>{first(p.a.name)}</small><b>{a}</b></p><small className="du-vs">vs</small>
      <p className="tint b" style={colour(p.constructor.name, year, 1)}><small>{first(p.b.name)}</small><b>{b}</b></p>
    </div>
    {tally(p.quali, 'Qualifying')}{tally(p.race, 'Race')}
    <svg viewBox={`0 0 ${W} ${H}`} className="du-chart" role="img" aria-label={`${a} against ${b}, round by round`}>
      <text x={l} y={10} className="du-lab tint" style={colour(p.constructor.name, year, 0)}>▲ {a} quicker</text>
      <text x={l} y={mid + half + 12} className="du-lab tint" style={colour(p.constructor.name, year, 1)}>▼ {b} quicker</text>
      <line x1={l} x2={W - r0} y1={mid} y2={mid} className="du-zero"/>
      {rounds.map(round => { const q = gap(round, 'qualifying'), rc = gap(round, 'race'), race = by.get(round)
        const wet = race?.gaps.some(g => g.condition !== 'dry'), cx = x(round)
        return <g key={round}>
          {q?.v != null && <rect x={cx - bw / 2} width={bw} y={Math.min(mid, y(q.v))} height={Math.max(1.5, Math.abs(y(q.v) - mid))} rx="1.5"
            className="tint du-q" style={colour(p.constructor.name, year, q.v > 0 ? 0 : 1)}>
            <title>{`R${round} qualifying${q.g.segment ? ' (' + q.g.segment + ')' : ''}: ${q.v > 0 ? a : b} quicker by ${fmt(q.v, unit)}${q.g.condition !== 'dry' ? ' · ' + q.g.condition : ''}`}</title></rect>}
          {q?.v != null && Math.abs(q.v) > span && <text x={cx} y={q.v > 0 ? mid - half - 3 : mid + half + 3} textAnchor="middle" className="du-over">{Math.abs(q.v).toFixed(1)}</text>}
          {rc?.v != null && <circle cx={cx} cy={y(rc.v)} r="3.4" className="du-r">
            <title>{`R${round} race pace: ${rc.v > 0 ? a : b} quicker by ${fmt(rc.v, unit)}${rc.g.condition !== 'dry' ? ' · ' + rc.g.condition : ''}`}</title></circle>}
          {wet && <text x={cx} y={H - 14} textAnchor="middle" className="du-wet"><title>{`R${round}: a wet or mixed session`}</title>💧</text>}
          <text x={cx} y={H - 3} textAnchor="middle" className="du-round">{round}</text>
        </g> })}
    </svg>
    <div className="du-ahead" style={{ '--n': rounds.length } as CSSProperties}>{(['quali', 'race'] as const).map(k => <span key={k} className="du-ahead-row">
      {rounds.map(round => { const r = by.get(round), w = r ? (k === 'quali' ? r.quali_winner : r.race_winner) : undefined, why = r ? (k === 'quali' ? r.quali_reason : r.race_reason) : ''
        return <i key={round} className={'tint ' + (!r ? 'gone' : w == null ? 'none' : w === p.a.id ? 'a' : 'b')} style={colour(p.constructor.name, year, w === p.b.id ? 1 : 0)}
          title={`R${round} ${k === 'quali' ? 'qualifying' : 'race'}: ${!r ? 'not together' : w == null ? `undecided${why ? ` (${why})` : ''}` : (w === p.a.id ? a : b) + ' ahead'}`}/> })}
    </span>)}</div>
    <p className="du-foot"><span>{how} gap · qualifying {qAvg != null ? <b className="tint" style={colour(p.constructor.name, year, qAvg > 0 ? 0 : 1)}>{fmt(qAvg, unit)} {qAvg > 0 ? a : b}</b> : '–'}</span>
      <span>race {rAvg != null ? <b className="tint" style={colour(p.constructor.name, year, rAvg > 0 ? 0 : 1)}>{fmt(rAvg, unit)} {rAvg > 0 ? a : b}</b> : '–'}</span></p>
  </div>
}

/** Pairs that met fewer than five times: tallies only, kept out of the averages above. */
export function ShortPairs({ pairs, year }: { pairs: TeammatePair[]; year: number }) {
  return <div className="du-card du-short">
    <p className="eyebrow">Short pairings</p><h3>Stand-ins and changes</h3>
    <p className="pit-n">Pairs that met fewer than {SHORT} times: counted, kept out of the tug of war above.</p>
    <ul>{pairs.map(p => <li key={p.constructor.id + p.a.id + p.b.id} className="tint" style={colour(p.constructor.name, year)}><i/>
      {teamDisplayName(p.constructor.name, year)} · {surname(p.a.name)} vs {surname(p.b.name)} · Q {p.quali.a}–{p.quali.b} · R {p.race.a}–{p.race.b} · {p.races.length} {p.races.length === 1 ? 'race' : 'races'}</li>)}</ul>
  </div>
}
