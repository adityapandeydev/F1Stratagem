import { useState, type CSSProperties, type ReactNode } from 'react'
import { Card } from '../ui/Card'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import type { RatingRace } from '../api/types/ratings-season'
import type { RatingCategory, RatingRaceDriver } from '../api/types/ratings-race'
import { tip } from '../ui/tip'
import { CardKit } from '../share/Tools'
import { sheet } from '../share/sheet'
import { ratingPicture } from './pictures'
import { surname } from '../analysis/picked'

const rtScoreSmall = 'mt-0.75 text-muted text-[10px] tracking-[.12em] uppercase'
const spanStyle = 'gap-1.5 inline-flex items-center'
const rtFieldTd = 'first:rounded-l-[10px] first:rounded-r-none [&&]:last:rounded-l-none [&&]:last:rounded-r-[10px]'
const rtScaleI = 'rounded-[3px] w-22.5 h-1.5 bg-transparent bg-[linear-gradient(90deg,color-mix(in_srgb,var(--chip)_18%,transparent),var(--chip))]'
const rtNote = 'mt-2.5 text-[color:var(--quiet,var(--muted))] text-[12px]'
const rtAxis = 'fill-muted text-[9.5px] tabular-nums'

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
export const code = (name: string) => plain(surname(name)).replaceAll(' ', '').slice(0, 3).toUpperCase()
export const place = (name: string) => name.replace(/ Grand Prix/, '').replace(/^Grand Prix of /, '')
const ordinal = (n: number) => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')
export const median = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b), m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }
const quantile = (xs: number[], q: number) => { const s = [...xs].sort((a, b) => a - b), i = (s.length - 1) * q, lo = Math.floor(i); return s[lo] + (s[Math.ceil(i)] - s[lo]) * (i - lo) }

/** The seven scores of a season entry or of one drive, by key. */
export type Scores = Partial<Record<Cat, number | null>>
export const scoresOf = (cats: RatingCategory[]): Scores => Object.fromEntries(cats.map(c => [c.key, c.score]))

/** What a score rests on, in words. */
export const said = (c: RatingCategory) => c.review ? c.review.note || 'reviewed' : c.basis === 'none' ? `not rated: ${c.detail}` : c.detail
/** Bars run from 30 (last place) past 100 (the most a place can give) to 130: what is beyond the car is drawn beyond the line at 100. */
const LOW = 30, HUNDRED = 100, TOP = 130
const at = (v: number) => Math.max(0, Math.min(1, (v - LOW) / (TOP - LOW))) * 100
/** A score's bar with the line at 100; `tone`: the classes of its fill. */
export function ScoreBar({ v, m, tone = 'bg-ink-62', className = '' }: { v: number | null | undefined; m?: number | null; tone?: string; className?: string }) {
  return <i className={`relative block overflow-visible rounded-[3px] bg-ink-9 ${className}`}>
    {v != null && <i className={`absolute left-0 inset-y-0 rounded-[3px] ${tone}`} style={{ width: `${at(Math.min(v, HUNDRED))}%` }}/>}
    {v != null && v > HUNDRED && <i className={`absolute inset-y-0 rounded-r-[3px] brightness-150 saturate-150 ${tone}`} style={{ left: `calc(${at(HUNDRED)}% + 1px)`, width: `calc(${at(v) - at(HUNDRED)}% - 1px)` }}/>}
    <i className="absolute -inset-y-0.5 w-px bg-muted" style={{ left: `${at(HUNDRED)}%` }}/>
    {m != null && <i className="absolute -inset-y-0.75 -ml-px w-0.5 rounded-[1px] bg-ink" style={{ left: `${at(m)}%` }} {...tip({ who: 'Field median', big: whole(m) })}/>}
  </i>
}

/** A colour step for a score inside the shown range: 0 (lowest) to 1 (highest). */
export const step = (v: number | null | undefined, lo: number, hi: number) => v == null ? 0 : Math.max(0, Math.min(1, (v - lo) / Math.max(1e-9, hi - lo)))
export const chipStyle = (t: number) => ({ '--t': `${Math.round(18 + t * 77)}%` } as CSSProperties)

// ---- driver card

export type CardStats = { value: string; label: string }[]

/** A driver card: code badge, name and team, the overall with its place, three figures, the seven categories as bars against the field. */
export function DriverCard({ name, team, year, overall, rank, of, stats, scores, medians, featured, eyebrow, when }: {
  name: string; team: string; year: number; overall: number | null; rank: number; of: number; stats: CardStats; scores: Scores
  medians: Scores; featured?: boolean; eyebrow: string; when: string[] }) {
  const rated = CATS.filter(([k]) => scores[k] != null)
  const lo = rated.length > 1 ? rated.reduce((a, b) => (scores[b[0]]! < scores[a[0]]! ? b : a))[0] : null
  const hi = rated.length > 1 ? rated.reduce((a, b) => (scores[b[0]]! > scores[a[0]]! ? b : a))[0] : null
  const last = surname(name), first = name.slice(0, -last.length).trim()
  return <CardKit share={ratingPicture({ name, team, year, overall, rank, of, scores, stats, strong: hi, weak: lo, when })}
    table={sheet(CATS, { Category: ([, label]) => label, Score: ([k]) => scores[k], 'Field median': ([k]) => medians[k] })}>{tools => <article data-share="" className={'rt-card tint px-5.5 pt-5 pb-4.5 overflow-hidden rounded-[24px] border border-line relative [background:linear-gradient(160deg,color-mix(in_srgb,var(--series)_16%,transparent),transparent_55%),var(--glass)] shadow-(--card-shadow) [&.featured]:px-6 [&.featured]:pt-6 [&.featured]:pb-5.5 [&.featured]:border-[color-mix(in_srgb,var(--series)_55%,transparent)] [&.featured]:[box-shadow:0_0_60px_-18px_color-mix(in_srgb,var(--series)_70%,transparent),var(--card-shadow)] upto-1000:[&.featured]:[order:-1]' + (featured ? ' featured' : '')} style={colour(team, year)}>
    <header className="gap-3.5 grid grid-cols-[auto_minmax(0,1fr)_auto] items-start">
      <span className="px-2.25 py-2 rounded-[14px] relative grid [align-content:space-between] w-18.5 h-21.5 bg-transparent bg-[linear-gradient(150deg,var(--series),color-mix(in_srgb,var(--series)_55%,#000))] text-white"><small className="text-[10.5px] font-extrabold tracking-[.1em]">{code(name)}</small><b className="justify-self-end text-[40px] leading-[.9] font-extrabold tracking-[-.04em]">{rank}</b></span>
      <div className="rt-who"><p className="eyebrow">{eyebrow}</p><h3 className="text-[21px] leading-[1.08] font-[750] tracking-[-.02em] [.rt-card.featured_&]:text-[25px]">{first && <>{first} </>}<span className="whitespace-nowrap">{last}</span></h3><p>{teamDisplayName(team, year)}</p></div>
      <div className="grid justify-items-end text-right"><b className="text-[44px] font-light tracking-[-.04em] leading-none tabular-nums [.rt-card.featured_&]:text-[54px]">{overall == null ? '–' : two(overall)}</b><small className={rtScoreSmall} {...tip({ who: 'Overall', text: 'How all seven categories, each with its weight, add up, out of 10.' })}>overall / 10</small><small className={rtScoreSmall}>No. {rank} of {of}</small></div>
    </header>
    <div className="mt-4 mb-3.5 gap-2 grid grid-cols-3">{stats.map(s => <p className="px-2.5 py-2 gap-0.5 rounded-[10px] border border-line bg-surface grid min-w-0" key={s.label}><b className="text-[16px] font-[650] tabular-nums">{s.value}</b><small className="truncate text-muted text-[9.5px] tracking-[.1em] uppercase">{s.label}</small></p>)}</div>
    <ul className="gap-2.25 grid">{CATS.map(([k, label]) => { const v = scores[k], m = medians[k]
      return <li key={k} className={`gap-y-1.25 grid grid-cols-[1fr_auto] items-end ${k === lo ? 'weak' : k === hi ? 'strong' : ''}`}>
        <span className="text-muted text-[10.5px] tracking-[.12em] uppercase">{label}</span><b className="text-[16px] font-semibold tabular-nums [.strong>&]:text-(color:--series) [&&]:[.weak>&]:text-(color:--weak)">{whole(v)}</b>
        <ScoreBar v={v} m={m} className="col-span-full h-1.25" tone="bg-ink-62 [.strong_&]:bg-(color:--series) [&&]:[.weak_&]:bg-(color:--weak)"/>
      </li> })}</ul>
    {tools}
  </article>}</CardKit>
}

export function CardKey() {
  return <p className="-mt-1.5 gap-x-4.5 gap-y-1.5 flex flex-wrap justify-end text-muted text-[11.5px]"><span className={spanStyle}><i className="w-0.5 h-2.75 bg-ink"/>field median</span><span className={spanStyle}><i className="size-2.25 rounded-[2px] bg-(color:--weak)"/>weakest category</span>
    <span className={spanStyle}><i className="size-2.25 rounded-[2px] bg-muted"/>in the team colour: strongest</span><span className={spanStyle}><i className="w-px h-2.75 bg-muted"/>100; past it: beyond the car</span></p>
}

// ---- the whole field

export type FieldRow = { id: string; name: string; team: string; overall: number | null; races?: number; scores: Scores
  status?: string; soft?: Set<string>; tips?: Partial<Record<string, string>>; form?: { round: number; name: string; v: number | null; why: string }[] }

/** The lowest and the highest score a chip is shaded between: up to 115, one score far beyond it would leave the others pale. */
export const shades = (rows: FieldRow[]): [number, number] => {
  const all = rows.flatMap(r => CATS.map(([k]) => r.scores[k]).filter((v): v is number => v != null))
  return all.length ? [Math.min(...all), Math.min(115, Math.max(...all))] : [0, 100]
}

/** Every driver in one table: the overall, the seven categories as shaded chips, and (season) the form round by round. */
export function FieldTable({ rows, year, sort, selected, select, note, rounds }: {
  rows: FieldRow[]; year: number; sort: string; selected: string | null; select: (id: string) => void
  note?: ReactNode; rounds?: number }) {
  const [lo, hi] = shades(rows)
  const forms = rows.flatMap(r => (r.form ?? []).map(f => f.v).filter((v): v is number => v != null))
  const flo = forms.length ? Math.min(...forms) : 0, fhi = forms.length ? Math.max(...forms) : 10
  const order = sort === 'Overall' ? rows : [...rows].sort((a, b) => {
    const k = CATS.find(c => c[1] === sort)![0]; return (b.scores[k] ?? -1) - (a.scores[k] ?? -1) })
  const key = sort === 'Overall' ? null : CATS.find(c => c[1] === sort)![0]
  return <>
    <div className="overflow-x-auto"><table className="rt-field w-full border-separate [border-spacing:0_4px] text-[13px]" style={{ '--n': rounds ?? 0 } as CSSProperties}>
      <thead><tr><th>#</th><th>Driver</th>{rows.some(r => r.races != null) && <th className="num">GPs</th>}<th className="num" {...tip({ who: 'Overall', text: 'How all seven categories, each with its weight, add up, out of 10.' })}>Overall</th>
        {CATS.map(([k, , s]) => <th key={k} className={'text-center w-17.5 upto-760:hidden' + (k === key ? ' on' : '')}>{s}</th>)}{rounds ? <th className="min-w-55">Form, round by round</th> : null}</tr></thead>
      <tbody>{order.map((r, i) => <tr key={r.id} className={'rt-pick cursor-pointer focus-visible:[outline:2px_solid_var(--text)] focus-visible:-outline-offset-2' + (r.id === selected ? ' on' : '')} tabIndex={0} aria-selected={r.id === selected}
        onClick={() => select(r.id)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(r.id) } }}>
        <td className="num text-muted w-7.5 first:rounded-l-[10px] first:rounded-r-none [&&]:last:rounded-l-none [&&]:last:rounded-r-[10px]">{i + 1}</td>
        <td className={rtFieldTd}><span className="rt-name tint" style={colour(r.team, year)}><i className="rounded-[2px] flex-none w-0.75 h-4.25 bg-(color:--series)"/><b>{r.name}</b><small className="text-muted text-[11.5px]">{teamDisplayName(r.team, year)}</small></span></td>
        {r.races != null && <td className={`num ${rtFieldTd}`}>{r.races}</td>}
        <td className="num text-[17px] font-light tracking-[-.02em] first:rounded-l-[10px] first:rounded-r-none [&&]:last:rounded-l-none [&&]:last:rounded-r-[10px]">{r.overall == null ? <span className="text-muted text-[12px] font-medium whitespace-nowrap">{r.status ? `DNF · ${r.status.toLowerCase()}` : 'not rated'}</span> : two(r.overall)}</td>
        {CATS.map(([k]) => { const v = r.scores[k], soft = r.soft?.has(k)
          return <td key={k} className="text-center w-17.5 first:rounded-l-[10px] first:rounded-r-none upto-760:hidden [&&]:last:rounded-l-none [&&]:last:rounded-r-[10px]" {...tip(r.tips?.[k] && { who: catName(k), side: r.name, text: r.tips[k] })}>{v == null ? <span className="rt-chip none">–</span>
            : <span className={'rt-chip [&.deep]:text-white' + (soft ? ' outline-1 outline-dashed outline-muted -outline-offset-1' : '') + (step(v, lo, hi) > .55 ? ' deep' : '')} style={chipStyle(step(v, lo, hi))}>{whole(v)}</span>}</td> })}
        {rounds ? <td className={rtFieldTd}><span className="gap-0.75 grid grid-cols-[repeat(var(--n),minmax(6px,1fr))] min-w-50">{(r.form ?? []).map(f => <i key={f.round} className={`rounded-[3px] h-4 bg-[color-mix(in_srgb,var(--chip)_var(--t),transparent)] bg-none [&.dnf]:bg-transparent [&.dnf]:bg-[repeating-linear-gradient(135deg,transparent_0_3px,color-mix(in_srgb,var(--muted)_35%,transparent)_3px_4px)] [&.dnf]:[box-shadow:inset_0_0_0_1px_var(--muted)] [&.out]:bg-transparent [&&]:[&.out]:bg-none [&&]:[&.out]:[box-shadow:inset_0_0_0_1px_color-mix(in_srgb,var(--muted)_35%,transparent)] ${f.v == null ? (f.why ? 'dnf' : 'out') : ''}`}
          style={f.v == null ? undefined : chipStyle(step(f.v, flo, fhi))} {...tip(f.v == null ? { who: f.name, side: `round ${f.round}`, why: f.why || 'Not entered.' } : { who: f.name, side: `round ${f.round}`, big: two(f.v) })}/>)}</span></td> : null}
      </tr>)}</tbody>
    </table></div>
    <div className="mt-2 gap-x-4 gap-y-1.5 flex justify-between flex-wrap text-muted text-[11.5px]">
      <span className="gap-2 inline-flex items-center">Category {whole(lo)}<i className={rtScaleI}/>{whole(hi)}{hi === 115 && '+'}{rounds ? <> · form {flo.toFixed(1)}<i className={rtScaleI}/>{fhi.toFixed(1)}</> : null}</span>
      <span>Click a row to open its card</span>
    </div>
    {note && <p className={rtNote}>{note}</p>}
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
  const clo = all.length ? Math.min(...all) : 30, chi = all.length ? Math.min(115, Math.max(...all)) : 100
  return <Card className="rt-season" eyebrow={`${name} · the season, race by race`} title="Every drive against the field" table={sheet(drives, { Round: d => d.round, 'Grand Prix': d => d.name, Rating: d => d.d?.overall, 'Middle half of the field from': d => d.field.length >= 4 ? quantile(d.field, .25) : null, to: d => d.field.length >= 4 ? quantile(d.field, .75) : null,
      ...Object.fromEntries((drives.find(d => d.d)?.d?.categories ?? []).map(c => [catName(c.key), (d: Drive) => d.d?.categories.find(x => x.key === c.key)?.score])) })}
    actions={<Segments label="View" options={['Overall', 'By category'] as const} value={view} change={setView}/>}>
    {view === 'Overall' ? <>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto block" role="img" aria-label={`${name}: every rated drive against the field`}>
        {ticks.map(v => <g key={v}><line x1={l} x2={W - r} y1={y(v)} y2={y(v)} className="stroke-line"/><text x={l - 6} y={y(v) + 3} textAnchor="end" className={rtAxis}>{v.toFixed(1)}</text></g>)}
        {band.length > 1 && <path className="fill-ink-9" d={'M' + band.map(p => `${x(p.i)},${y(p.q3)}`).join('L') + 'L' + [...band].reverse().map(p => `${x(p.i)},${y(p.q1)}`).join('L') + 'Z'}/>}
        {segs.filter(s => s.length > 1).map((s, k) => <polyline key={k} className="fill-none stroke-(color:--chip) stroke-2 [stroke-linejoin:round]" points={s.map(p => `${x(p.i)},${y(p.v)}`).join(' ')}/>)}
        {drives.map((d, i) => { const v = d.d?.overall, best = v != null && d.field.length > 0 && v >= Math.max(...d.field) - 1e-9
          return <g key={d.round} className="rt-pt cursor-pointer" onClick={() => v != null && pick(d.round)}>
            <rect x={x(i) - (W - l - r) / drives.length / 2} width={(W - l - r) / drives.length} y={t} height={H - t - b} className="fill-transparent [.rt-pt:hover_&]:fill-ink-4"/>
            {v != null ? <circle cx={x(i)} cy={y(v)} r={best ? 6 : round === d.round ? 5 : 3.6} className={`fill-(color:--chip) stroke-canvas stroke-[number:1.5] [&.on]:stroke-2 [&.best]:fill-canvas [&.best]:stroke-(color:--chip) [&.best]:stroke-2 [&&]:[&.on]:stroke-ink ${(best ? 'best' : '') + (round === d.round ? ' on' : '')}`} {...tip({ who: place(d.name), side: `round ${d.round}`, big: two(v), say: best ? 'best drive of the race' : undefined, foot: d.field.length >= 4 ? `middle half of the field: ${quantile(d.field, .25).toFixed(2)} to ${quantile(d.field, .75).toFixed(2)}` : undefined, go: 'see this drive' })}>
              </circle>
              : <text x={x(i)} y={H - b - 6} textAnchor="middle" className="fill-muted text-[8.5px] font-bold" {...tip({ who: place(d.name), side: `round ${d.round}`, why: d.d ? (d.d.status || 'not rated') : 'not entered' })}>{d.d ? 'DNF' : '·'}</text>}
            <text x={x(i)} y={H - b + 14} textAnchor="middle" className={rtAxis}>{d.round}</text>
          </g> })}
        {round != null && (() => { const i = drives.findIndex(d => d.round === round), v = drives[i]?.d?.overall
          if (v == null) return null
          const label = `R${round} ${place(drives[i].name)} ${two(v)}`, w = label.length * 5.6 + 14, lx = Math.max(l, Math.min(W - r - w, x(i) - w / 2))
          return <g><rect className="fill-dialog stroke-dialog-line" x={lx} y={Math.max(0, y(v) - 30)} width={w} height={18} rx="5"/><text className="fill-ink text-[9.5px] font-bold" x={lx + w / 2} y={Math.max(0, y(v) - 30) + 12.5} textAnchor="middle">{label}</text></g> })()}
      </svg>
      <p className="mt-1.5 gap-x-4 gap-y-1.5 flex flex-wrap text-muted text-[11.5px]"><span className={spanStyle}><i className="w-3.5 h-0.5 bg-(color:--chip)"/>{surname(name)}</span><span className={spanStyle}><i className="rounded-[2px] w-3.5 h-2.25 bg-ink-12"/>middle half of the field</span>
        <span className={spanStyle}><i className="size-2.25 rounded-circle border-2 border-(color:--chip)"/>best drive of the race</span><span className={spanStyle}>DNF: not rated · click a drive for its anatomy</span></p>
    </> : <div className="overflow-x-auto"><table className="rt-heat">
      <thead><tr><th/>{drives.map(d => <th key={d.round} {...tip(d.name)}>{d.round}</th>)}</tr></thead>
      <tbody>{CATS.map(([k, label]) => <tr key={k}><th>{label}</th>{drives.map(d => { const c = d.d?.categories.find(c => c.key === k)
        return <td key={d.round} onClick={() => d.d?.rated && pick(d.round)} {...tip(d.d?.rated && c?.score != null ? { who: place(d.name), side: label, big: whole(c.score), foot: said(c), go: 'see this drive' }
          : { who: place(d.name), side: label, why: !d.d ? 'not entered' : !d.d.rated ? d.d.status || 'not rated' : `not rated (${c?.detail ?? ''})` })}>
          {c?.score != null ? <span className={'rt-chip px-0 py-1 rounded-[5px] min-w-0 text-[10px] w-full [&.deep]:text-white' + (step(c.score, clo, chi) > .55 ? ' deep' : '')} style={chipStyle(step(c.score, clo, chi))}>{whole(c.score)}</span>
            : <span className="rt-chip none px-0 py-1 rounded-[5px] min-w-0 text-[10px] w-full">{d.d && !d.d.rated ? '' : '–'}</span>}</td> })}</tr>)}</tbody>
    </table></div>}
    <div className="mt-3.5 gap-2 grid grid-cols-7 [&&]:upto-1000:grid-cols-4">{ranks.map(x => <p className="px-2 py-2.5 gap-0.75 rounded-xl border border-line bg-surface grid min-w-0" key={x.label}><b className="text-[20px] font-light">{x.rank == null ? '–' : ordinal(x.rank)}</b><small className="overflow-hidden text-muted text-[9px] tracking-[.1em] uppercase text-ellipsis">{x.label}</small>
      <span className="text-(color:--chip) text-[11px]">{x.diff == null ? 'not rated' : `${x.diff >= 0 ? '+' : '−'}${Math.abs(Math.round(x.diff))} on median`}</span></p>)}</div>
  </Card>
}

// ---- one drive

/** How the seven categories add up to one drive's rating: score times weight, the weights of unmeasured categories shared out; a sum
 *  above 9 is then brought below 10. */
export function Anatomy({ d, race, eyebrow }: { d: RatingRaceDriver; race: RatingRace; eyebrow: string }) {
  const used = d.categories.filter(c => c.score != null)
  const wsum = used.reduce((a, c) => a + c.weight, 0) || 1
  const parts = used.map(c => { const part = (c.score! / 100) * (c.weight / wsum) * 10; return { c, part, text: `${catName(c.key)} ${part.toFixed(2)}` } })
  const missing = d.categories.filter(c => c.score == null).map(c => catName(c.key).toLowerCase())
  const sum = parts.reduce((a, p) => a + p.part, 0)
  return <Card className="rt-anatomy" eyebrow={eyebrow} title={race.name} table={sheet(d.categories, { Category: c => catName(c.key), Score: c => c.score, 'Weight (%)': c => c.score == null ? null : c.weight / wsum * 100, Adds: c => c.score == null ? null : c.score / 100 * c.weight / wsum * 10, Why: c => c.detail })}
    actions={<p className="grid justify-items-end"><b className="text-[40px] font-light tracking-[-.04em] leading-none">{d.overall == null ? '–' : two(d.overall)}</b><small className="text-muted text-[10px] tracking-[.12em] uppercase" {...tip({ who: 'Overall', text: 'How all seven categories, each with its weight, add up, out of 10.' })}>overall</small></p>}>
    <p className="card-sub">{d.driver.name} · how the seven categories add up to the rating (score × weight{missing.length ? `; ${missing.join(', ')} unmeasured, the other weights rescaled` : ''}){d.rated && sum > 9 ? `. They sum to ${two(sum)}, which is ${two(d.overall ?? 0)} on the scale that never reaches 10` : ''}</p>
    {d.rated ? <>
      <div className="rt-stack mt-3.5 mb-1.5 overflow-hidden rounded-[10px] [container-type:inline-size]" style={{ '--chars': parts.reduce((n, p) => n + p.text.length, 0) } as CSSProperties}><div className="gap-0.5 flex [@container_(max-width:480px)]:flex-wrap">{parts.map(({ c, part, text }) =>
        <span key={c.key} className={`px-0 py-2.25 flex-auto leading-[16px] text-center whitespace-nowrap text-[min(10.5px,calc((100cqi_-_66px)/(var(--chars)_*_.49)))] font-bold text-white bg-[color-mix(in_srgb,var(--chip)_85%,transparent)] [&:nth-child(even)]:bg-[color-mix(in_srgb,var(--chip)_65%,transparent)] [&&]:[@container_(max-width:480px)]:px-2 [&&]:[@container_(max-width:480px)]:py-1.75 [&&]:[@container_(max-width:480px)]:text-[10.5px]`}
          {...tip({ who: catName(c.key), rows: [['Score', whole(c.score)], ['Weight', `${(c.weight / wsum * 100).toFixed(1)} %`], ['Adds', part.toFixed(2)]] })}>{text}</span>)}</div></div>
      <dl className="rt-why mt-1.5 grid">{d.categories.map(c => <div className="py-2.5 gap-3 border-t border-t-line grid grid-cols-[110px_40px_minmax(0,1fr)] items-baseline [&&]:upto-760:grid-cols-[90px_34px_minmax(0,1fr)]" key={c.key}><dt className="text-[13px] font-[650]">{catName(c.key)}</dt><dd className={'text-ink text-[15px] leading-[1.45] font-bold text-right tabular-nums'}>{whole(c.score)}</dd>
        <dd className="text-muted text-[12.5px] leading-[1.45]">{c.basis === 'none' ? `not rated (${c.detail}): its weight went to the other categories` : c.basis === 'neutral' ? `${c.detail}: counts as the average drive` : said(c)}</dd></div>)}</dl>
    </> : <p className={rtNote}>Not rated: {d.status ? `did not finish (${d.status.toLowerCase()})` : 'no rating this race'}. A driver who did not finish is not rated and the race does not count in his season.</p>}
  </Card>
}
