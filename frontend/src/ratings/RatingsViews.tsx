import { useState, type CSSProperties, type ReactNode } from 'react'
import { Card } from '../ui/Card'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import type { RatingRace } from '../api/types/ratings-season'
import type { RatingCategory, RatingRaceDriver } from '../api/types/ratings-race'

export const CATS = [
  ['qualifying', 'Qualifying', 'Qualifying'], ['race_pace', 'Race pace', 'Pace'], ['racecraft', 'Racecraft', 'Racecraft'],
  ['consistency', 'Consistency', 'Consist.'], ['result', 'Result', 'Result'], ['overtaking', 'Overtaking', 'Overtake'],
  ['defending', 'Defending', 'Defending'],
] as const
export type Cat = typeof CATS[number][0]
export const catName = (k: string) => CATS.find(c => c[0] === k)?.[1] ?? k
export const whole = (x: number | null | undefined) => x == null ? '–' : Math.round(x).toString()
export const two = (x: number) => x.toFixed(2)
const plain = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '')
export const code = (name: string) => plain(name.split(' ').slice(-1)[0]).slice(0, 3).toUpperCase()
export const place = (name: string) => name.replace(/ Grand Prix/, '').replace(/^Grand Prix of /, '')
const ordinal = (n: number) => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')
export const median = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b), m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }
const quantile = (xs: number[], q: number) => { const s = [...xs].sort((a, b) => a - b), i = (s.length - 1) * q, lo = Math.floor(i); return s[lo] + (s[Math.ceil(i)] - s[lo]) * (i - lo) }

/** The seven scores of a season entry or of one drive, by key. */
export type Scores = Partial<Record<Cat, number | null>>
export const scoresOf = (cats: RatingCategory[]): Scores => Object.fromEntries(cats.map(c => [c.key, c.score]))

/** A colour step for a score inside the shown range: 0 (lowest) to 1 (highest). */
export const step = (v: number | null | undefined, lo: number, hi: number) => v == null ? 0 : Math.max(0, Math.min(1, (v - lo) / Math.max(1e-9, hi - lo)))
export const chipStyle = (t: number) => ({ '--t': `${Math.round(18 + t * 77)}%` } as CSSProperties)

// ---- driver card

export type CardStats = { value: string; label: string }[]

/** A driver card: code badge, name and team, the overall with its place, three figures, the seven categories as bars against the field. */
export function DriverCard({ name, team, year, overall, rank, of, stats, scores, medians, featured, eyebrow }: {
  name: string; team: string; year: number; overall: number | null; rank: number; of: number; stats: CardStats; scores: Scores
  medians: Scores; featured?: boolean; eyebrow: string }) {
  const rated = CATS.filter(([k]) => scores[k] != null)
  const lo = rated.length > 1 ? rated.reduce((a, b) => (scores[b[0]]! < scores[a[0]]! ? b : a))[0] : null
  const hi = rated.length > 1 ? rated.reduce((a, b) => (scores[b[0]]! > scores[a[0]]! ? b : a))[0] : null
  const x = (v: number) => `${Math.max(0, Math.min(1, (v - 30) / 70)) * 100}%`
  const parts = name.split(' '), last = parts.pop(), first = parts.join(' ')
  return <article className={'rt-card tint' + (featured ? ' featured' : '')} style={colour(team, year)}>
    <header>
      <span className="rt-badge"><small>{code(name)}</small><b>{rank}</b></span>
      <div className="rt-who"><p className="eyebrow">{eyebrow}</p><h3>{first && <>{first} </>}<span>{last}</span></h3><p>{teamDisplayName(team, year)}</p></div>
      <div className="rt-score"><b>{overall == null ? '–' : two(overall)}</b><small>overall / 10</small><small>No. {rank} of {of}</small></div>
    </header>
    <div className="rt-stats">{stats.map(s => <p key={s.label}><b>{s.value}</b><small>{s.label}</small></p>)}</div>
    <ul className="rt-cats">{CATS.map(([k, label]) => { const v = scores[k], m = medians[k]
      return <li key={k} className={k === lo ? 'weak' : k === hi ? 'strong' : ''}>
        <span>{label}</span><b>{whole(v)}</b>
        <i className="rt-track">{v != null && <i className="rt-fill" style={{ width: x(v) }}/>}{m != null && <i className="rt-med" style={{ left: x(m) }} title={`Field median ${whole(m)}`}/>}</i>
      </li> })}</ul>
  </article>
}

export function CardKey() {
  return <p className="rt-key"><span><i className="rt-key-med"/>field median</span><span><i className="rt-key-weak"/>weakest category</span>
    <span><i className="rt-key-strong"/>in the team colour: strongest</span><span>bars from 30 (last place) to 100</span></p>
}

// ---- the whole field

export type FieldRow = { id: string; name: string; team: string; overall: number | null; races?: number; scores: Scores
  status?: string; carried?: Set<string>; tips?: Partial<Record<string, string>>; form?: { round: number; name: string; v: number | null; why: string }[] }

/** Every driver in one table: the overall, the seven categories as shaded chips, and (season) the form round by round. */
export function FieldTable({ rows, year, sort, selected, select, note, rounds }: {
  rows: FieldRow[]; year: number; sort: string; selected: string | null; select: (id: string) => void
  note?: ReactNode; rounds?: number }) {
  const all = rows.flatMap(r => CATS.map(([k]) => r.scores[k]).filter((v): v is number => v != null))
  const lo = all.length ? Math.min(...all) : 0, hi = all.length ? Math.max(...all) : 100
  const forms = rows.flatMap(r => (r.form ?? []).map(f => f.v).filter((v): v is number => v != null))
  const flo = forms.length ? Math.min(...forms) : 0, fhi = forms.length ? Math.max(...forms) : 10
  const order = sort === 'Overall' ? rows : [...rows].sort((a, b) => {
    const k = CATS.find(c => c[1] === sort)![0]; return (b.scores[k] ?? -1) - (a.scores[k] ?? -1) })
  const key = sort === 'Overall' ? null : CATS.find(c => c[1] === sort)![0]
  return <>
    <div className="rt-field-wrap"><table className="rt-field" style={{ '--n': rounds ?? 0 } as CSSProperties}>
      <thead><tr><th>#</th><th>Driver</th>{rows.some(r => r.races != null) && <th className="num">GPs</th>}<th className="num">Overall</th>
        {CATS.map(([k, , s]) => <th key={k} className={'cat' + (k === key ? ' on' : '')}>{s}</th>)}{rounds ? <th className="rt-form-h">Form, round by round</th> : null}</tr></thead>
      <tbody>{order.map((r, i) => <tr key={r.id} className={'rt-pick' + (r.id === selected ? ' on' : '')} tabIndex={0} aria-selected={r.id === selected}
        onClick={() => select(r.id)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(r.id) } }}>
        <td className="num rt-pos">{i + 1}</td>
        <td><span className="rt-name tint" style={colour(r.team, year)}><i/><b>{r.name}</b><small>{teamDisplayName(r.team, year)}</small></span></td>
        {r.races != null && <td className="num">{r.races}</td>}
        <td className="num rt-ov">{r.overall == null ? <span className="rt-dnf">{r.status ? `DNF · ${r.status.toLowerCase()}` : 'not rated'}</span> : two(r.overall)}</td>
        {CATS.map(([k]) => { const v = r.scores[k], carried = r.carried?.has(k)
          return <td key={k} className="cat" title={r.tips?.[k]}>{v == null ? <span className="rt-chip none">–</span>
            : <span className={'rt-chip' + (carried ? ' carried' : '') + (step(v, lo, hi) > .55 ? ' deep' : '')} style={chipStyle(step(v, lo, hi))}>{whole(v)}</span>}</td> })}
        {rounds ? <td><span className="rt-form">{(r.form ?? []).map(f => <i key={f.round} className={f.v == null ? (f.why ? 'dnf' : 'out') : ''}
          style={f.v == null ? undefined : chipStyle(step(f.v, flo, fhi))} title={`R${f.round} ${f.name}: ${f.v == null ? f.why || 'not entered' : two(f.v)}`}/>)}</span></td> : null}
      </tr>)}</tbody>
    </table></div>
    <div className="rt-field-foot">
      <span className="rt-scale">Category {whole(lo)}<i/>{whole(hi)}{rounds ? <> · form {flo.toFixed(1)}<i/>{fhi.toFixed(1)}</> : null}</span>
      <span>Click a row to open its card</span>
    </div>
    {note && <p className="rt-note">{note}</p>}
  </>
}

// ---- the season of one driver

export type Drive = { round: number; name: string; d?: RatingRaceDriver; field: number[] }

/** One driver's season: every rated drive against the middle half of the field that race, or each category round by round. */
export function SeasonChart({ name, drives, round, pick, ranks }: { name: string; drives: Drive[]; round: number | null; pick: (r: number) => void
  ranks: { label: string; rank: number | null; diff: number | null }[] }) {
  const [view, setView] = useState<'Overall' | 'By category'>('Overall')
  const W = 640, H = 250, l = 34, r = 12, t = 16, b = 34
  const vals = drives.flatMap(x => [...(x.field.length >= 4 ? [quantile(x.field, .25), quantile(x.field, .75)] : []), x.d?.overall ?? NaN]).filter(v => Number.isFinite(v))
  const ylo = Math.floor(Math.min(7, ...vals) * 2) / 2, yhi = Math.ceil(Math.max(9.5, ...vals) * 2) / 2
  const x = (i: number) => l + (i + .5) * (W - l - r) / drives.length
  const y = (v: number) => t + (yhi - v) / (yhi - ylo) * (H - t - b)
  const band = drives.map((d, i) => d.field.length >= 4 ? { i, q1: quantile(d.field, .25), q3: quantile(d.field, .75) } : null).filter(Boolean) as { i: number; q1: number; q3: number }[]
  const segs: { i: number; v: number }[][] = []
  drives.forEach((d, i) => { const v = d.d?.overall; if (v == null) { segs.push([]); return }
    if (!segs.length) segs.push([]); segs[segs.length - 1].push({ i, v }) })
  const ticks: number[] = []; for (let v = ylo; v <= yhi + 1e-9; v += .5) ticks.push(v)
  const all = drives.flatMap(d => (d.d?.categories ?? []).map(c => c.score).filter((v): v is number => v != null))
  const clo = all.length ? Math.min(...all) : 30, chi = all.length ? Math.max(...all) : 100
  return <Card className="rt-season" eyebrow={`${name} · the season, race by race`} title="Every drive against the field"
    actions={<Segments label="View" options={['Overall', 'By category'] as const} value={view} change={setView}/>}>
    {view === 'Overall' ? <>
      <svg viewBox={`0 0 ${W} ${H}`} className="rt-chart" role="img" aria-label={`${name}: every rated drive against the field`}>
        {ticks.map(v => <g key={v}><line x1={l} x2={W - r} y1={y(v)} y2={y(v)} className="rt-grid"/><text x={l - 6} y={y(v) + 3} textAnchor="end" className="rt-axis">{v.toFixed(1)}</text></g>)}
        {band.length > 1 && <path className="rt-band" d={'M' + band.map(p => `${x(p.i)},${y(p.q3)}`).join('L') + 'L' + [...band].reverse().map(p => `${x(p.i)},${y(p.q1)}`).join('L') + 'Z'}/>}
        {segs.filter(s => s.length > 1).map((s, k) => <polyline key={k} className="rt-line" points={s.map(p => `${x(p.i)},${y(p.v)}`).join(' ')}/>)}
        {drives.map((d, i) => { const v = d.d?.overall, best = v != null && d.field.length > 0 && v >= Math.max(...d.field) - 1e-9
          return <g key={d.round} className="rt-pt" onClick={() => v != null && pick(d.round)}>
            <rect x={x(i) - (W - l - r) / drives.length / 2} width={(W - l - r) / drives.length} y={t} height={H - t - b} className="rt-hit"/>
            {v != null ? <circle cx={x(i)} cy={y(v)} r={best ? 6 : round === d.round ? 5 : 3.6} className={(best ? 'best' : '') + (round === d.round ? ' on' : '')}>
              <title>{`R${d.round} ${place(d.name)}: ${two(v)}${best ? ' · best drive of the race' : ''}${d.field.length >= 4 ? ` · middle half of the field ${quantile(d.field, .25).toFixed(2)}–${quantile(d.field, .75).toFixed(2)}` : ''}`}</title></circle>
              : <text x={x(i)} y={H - b - 6} textAnchor="middle" className="rt-dnf-l"><title>{`R${d.round} ${place(d.name)}: ${d.d ? (d.d.status || 'not rated') : 'not entered'}`}</title>{d.d ? 'DNF' : '·'}</text>}
            <text x={x(i)} y={H - b + 14} textAnchor="middle" className="rt-axis">{d.round}</text>
          </g> })}
        {round != null && (() => { const i = drives.findIndex(d => d.round === round), v = drives[i]?.d?.overall
          if (v == null) return null
          const label = `R${round} ${place(drives[i].name)} ${two(v)}`, w = label.length * 5.6 + 14, lx = Math.max(l, Math.min(W - r - w, x(i) - w / 2))
          return <g className="rt-flag"><rect x={lx} y={Math.max(0, y(v) - 30)} width={w} height={18} rx="5"/><text x={lx + w / 2} y={Math.max(0, y(v) - 30) + 12.5} textAnchor="middle">{label}</text></g> })()}
      </svg>
      <p className="rt-legend"><span><i className="rt-key-line"/>{name.split(' ').slice(-1)[0]}</span><span><i className="rt-key-band"/>middle half of the field</span>
        <span><i className="rt-key-best"/>best drive of the race</span><span>DNF: not rated · click a drive for its anatomy</span></p>
    </> : <div className="rt-heat-wrap"><table className="rt-heat">
      <thead><tr><th/>{drives.map(d => <th key={d.round} title={d.name}>{d.round}</th>)}</tr></thead>
      <tbody>{CATS.map(([k, label]) => <tr key={k}><th>{label}</th>{drives.map(d => { const c = d.d?.categories.find(c => c.key === k)
        return <td key={d.round} onClick={() => d.d?.rated && pick(d.round)} title={`R${d.round} ${place(d.name)} · ${label}: ${!d.d ? 'not entered' : !d.d.rated ? d.d.status || 'not rated' : c?.score == null ? `not rated (${c?.detail ?? ''})` : `${whole(c.score)}${c.basis === 'carried' ? ' (carried from his earlier races)' : ''} · ${c.detail}`}`}>
          {c?.score != null ? <span className={'rt-chip' + (c.basis === 'carried' ? ' carried' : '') + (step(c.score, clo, chi) > .55 ? ' deep' : '')} style={chipStyle(step(c.score, clo, chi))}>{whole(c.score)}</span>
            : <span className="rt-chip none">{d.d && !d.d.rated ? '' : '–'}</span>}</td> })}</tr>)}</tbody>
    </table></div>}
    <div className="rt-ranks">{ranks.map(x => <p key={x.label}><b>{x.rank == null ? '–' : ordinal(x.rank)}</b><small>{x.label}</small>
      <span>{x.diff == null ? 'not rated' : `${x.diff >= 0 ? '+' : '−'}${Math.abs(Math.round(x.diff))} on median`}</span></p>)}</div>
  </Card>
}

// ---- one drive

/** How the seven categories add up to one drive's overall: score times weight, the weights of unmeasured categories shared out. */
export function Anatomy({ d, race, eyebrow }: { d: RatingRaceDriver; race: RatingRace; eyebrow: string }) {
  const used = d.categories.filter(c => c.score != null)
  const wsum = used.reduce((a, c) => a + c.weight, 0) || 1
  const parts = used.map(c => { const part = (c.score! / 100) * (c.weight / wsum) * 10; return { c, part, text: `${catName(c.key)} ${part.toFixed(2)}` } })
  const missing = d.categories.filter(c => c.score == null).map(c => catName(c.key).toLowerCase())
  return <Card className="rt-anatomy" eyebrow={eyebrow} title={race.name}
    actions={<p className="rt-anat-score"><b>{d.overall == null ? '–' : two(d.overall)}</b><small>overall</small></p>}>
    <p className="card-sub">{d.driver.name} · how the seven categories add up to the overall (score × weight{missing.length ? `; ${missing.join(', ')} unmeasured, the other weights rescaled` : ''})</p>
    {d.rated ? <>
      <div className="rt-stack" style={{ '--chars': parts.reduce((n, p) => n + p.text.length, 0) } as CSSProperties}><div>{parts.map(({ c, part, text }) =>
        <span key={c.key} className={c.basis === 'carried' ? 'carried' : ''}
          title={`${catName(c.key)}: ${whole(c.score)} × ${(c.weight / wsum * 100).toFixed(1)} % = ${part.toFixed(2)}`}>{text}</span>)}</div></div>
      <dl className="rt-why">{d.categories.map(c => <div key={c.key}><dt>{catName(c.key)}</dt><dd className={'rt-why-n' + (c.basis === 'carried' ? ' carried' : '')}>{whole(c.score)}</dd>
        <dd>{c.basis === 'measured' ? c.detail : c.basis === 'carried' ? `no evidence this race (${c.detail}): carried from his earlier races this season`
          : `not rated (${c.detail}): its weight went to the other categories`}</dd></div>)}</dl>
    </> : <p className="rt-note">Not rated: {d.status ? `did not finish (${d.status.toLowerCase()})` : 'no rating this race'}. A driver who did not finish is not rated and the race does not count in his season.</p>}
  </Card>
}
