import { useState, type CSSProperties, type ReactNode } from 'react'
import { ChampionshipPicker } from '../championship/ChampionshipPicker'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import type { RatingCategory, RatingRaceDriver, RatingRule } from '../api/types/ratings-race'
import type { RatingRace } from '../api/types/ratings-season'
import { CardKit } from '../share/Tools'
import { sheet } from '../share/sheet'
import { teamDisplayName } from '../theme/teamColours'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { tip, type TipParts } from '../ui/tip'
import type { ratingsDrive } from '../methods/ratings'
import { ratingPicture } from './pictures'

/* The parts of the ratings pages. Everything stands on one line: what an average drive in that car scores. Better rises over it,
   worse hangs under it, in the season as in one race. */

export const CATS = [
  ['qualifying', 'Qualifying', 'Qualifying'], ['race_pace', 'Race pace', 'Pace'], ['racecraft', 'Racecraft', 'Racecraft'],
  ['consistency', 'Consistency', 'Consist.'], ['result', 'Result', 'Result'], ['mistakes', 'Mistakes', 'Mistakes'],
] as const
/** One word for a narrow column. */
const BRIEF: Record<Cat, string> = { qualifying: 'Quali', race_pace: 'Pace', racecraft: 'Craft', consistency: 'Steady', result: 'Result', mistakes: 'Mistakes' }
export type Cat = typeof CATS[number][0]
export const catName = (k: string) => CATS.find(c => c[0] === k)?.[1] ?? k
export const whole = (x: number | null | undefined) => x == null ? '–' : Math.round(x).toString()
export const two = (x: number) => x.toFixed(2)
export const place = (name: string) => name.replace(/ Grand Prix/, '').replace(/^Grand Prix of /, '')
export const ordinal = (n: number) => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')
const quantile = (xs: number[], q: number) => { const s = [...xs].sort((a, b) => a - b), i = (s.length - 1) * q, lo = Math.floor(i); return s[lo] + (s[Math.ceil(i)] - s[lo]) * (i - lo) }

/** The scores of a season entry or of one drive, by key. */
export type Scores = Partial<Record<Cat, number | null>>
export const scoresOf = (cats: RatingCategory[]): Scores => Object.fromEntries(cats.map(c => [c.key, c.score]))

/** The highest score as shown; none when more than half share it (no mistakes: nobody stands out). */
export const highest = (all: (number | null | undefined)[]) => { const xs = all.filter((v): v is number => v != null).map(Math.round), top = Math.max(...xs)
  return xs.length > 1 && xs.filter(v => v === top).length * 2 > xs.length ? null : top }
/** His own mistake ended his race: how. */
const out = (status: string) => `Out of the race by a mistake of the driver: ${status.toLowerCase()}.`

/** What a score rests on, in words. */
export const said = (c: RatingCategory) => c.review ? c.review.note || 'reviewed' : c.basis === 'none' ? `not rated: ${c.detail}` : c.detail
/** A colour step for a score inside the shown range: 0 (lowest) to 1 (highest). */
export const step = (v: number | null | undefined, lo: number, hi: number) => v == null ? 0 : Math.max(0, Math.min(1, (v - lo) / Math.max(1e-9, hi - lo)))
export const chipStyle = (t: number) => ({ '--t': `${Math.round(18 + t * 77)}%` } as CSSProperties)

/** What an average drive in that car scores, by category. */
export type Line = Record<Cat, number>
export const lineOf = (rules: RatingRule[]) => Object.fromEntries(CATS.map(([k]) => [k, rules.find(r => r.key === k)?.neutral ?? 87])) as Line
/** What the line of a category stands for. */
const lineSaid = (k: Cat, line: Line) => k === 'mistakes' ? `${whole(line[k])} is a drive without a mistake` : `${whole(line[k])} is an average drive in that car`
const off = (v: number | null | undefined, k: Cat, line: Line) => v == null ? null : v - line[k]

export const THIN = 'font-light tracking-[-.045em] leading-[.9] tabular-nums'

// ---- blades: the scores over and under the line

/** How far the blades of a drawing reach, so that drawings beside each other share one scale. */
type Reach = { up: number; down: number }
export const reach = (of: Scores[], line: Line, least = 6): Reach => {
  const all = of.flatMap(s => CATS.map(([k]) => off(s[k], k, line) ?? 0))
  return { up: Math.max(least, ...all), down: Math.max(0, ...all.map(v => -v)) }
}

/** The categories of one driver, or of two side by side, on the line of an average drive in that car. */
export function Blades({ sets, line, to, height, tips, names = 'upto-1200:text-[10.5px]' }: { sets: { scores: Scores; tone?: CSSProperties }[]; line: Line; to: Reach; height: number; tips?: (k: Cat) => TipParts; names?: string }) {
  const full = to.up + to.down, room = 22, y = (v: number) => v / full * (height - room)
  return <div className="grid grid-cols-6">{CATS.map(([k, label]) => <div key={k} className="min-w-0" {...tip(tips?.(k))}>
    <div className="relative flex justify-center gap-[6%]" style={{ height, paddingInline: sets.length > 1 ? '9%' : '20%' }}>
      {sets.map(({ scores, tone }, j) => { const v = scores[k], d = off(v, k, line), up = (d ?? 0) >= 0, h = Math.max(3, y(Math.abs(d ?? 0)))
        return <span key={j} className={`relative flex-1 min-w-0 ${tone ? 'tint' : ''}`} style={tone}>
          {d != null && <i className={`absolute inset-x-0 ${up ? 'rounded-t-[6px] bg-[linear-gradient(0deg,color-mix(in_srgb,var(--series)_14%,transparent),var(--series))]' : 'rounded-b-[6px] bg-[linear-gradient(180deg,color-mix(in_srgb,var(--worse)_16%,transparent),color-mix(in_srgb,var(--worse)_78%,transparent))]'}`} style={{ top: room + y(to.up) - (up ? h : 0), height: h }}/>}
          <b className={`absolute inset-x-[-12px] text-center tabular-nums leading-none ${sets.length > 1 ? 'text-[13px] upto-760:text-[10.5px]' : 'text-[14.5px]'} ${d == null ? 'text-quiet font-normal' : 'font-bold'}`} style={{ top: room + y(to.up) - (up ? h : 0) - 18 }}>{whole(v)}</b>
        </span> })}
      <i className="absolute inset-x-0 border-t border-ink opacity-55" style={{ top: room + y(to.up) }}/>
    </div>
    <p className={`mt-3 text-center text-muted text-[11.5px] font-semibold ${names}`}>{BRIEF[k]}</p>
  </div>)}</div>
}

// ---- every drive as a small bar

export type Form = { round: number; code: string; name: string; v: number | null; why: string }
export type Span = { lo: number; hi: number }
export const spanOf = (forms: (Form[] | undefined)[]): Span => {
  const all = forms.flatMap(f => f ?? []).map(f => f.v).filter((v): v is number => v != null)
  return all.length ? { lo: Math.min(...all) - .5, hi: Math.max(...all) } : { lo: 7, hi: 10 }
}

/** One bar per Grand Prix in the team's colour, the better the drive the taller and brighter; an outline: no rating. */
export function Every({ form, span: { lo, hi }, height = 32 }: { form: Form[]; span: Span; height?: number }) {
  return <span className="flex items-end gap-0.75" style={{ height }}>{form.map(f => { const t = f.v == null ? 0 : (f.v - lo) / (hi - lo)
    return <i key={f.round} className={`flex-1 min-w-0 rounded-[3px] ${f.v == null ? f.why ? 'h-1.5 border border-quiet opacity-60' : 'h-0' : 'bg-(--series)'}`} style={f.v == null ? undefined : { height: `${Math.max(12, t * 100)}%`, opacity: .35 + .65 * t }}
      {...tip(f.v == null ? { who: f.name, side: `round ${f.round}`, why: f.why || 'Not entered.' } : { who: f.name, side: `round ${f.round}`, big: two(f.v) })}/> })}</span>
}

// ---- the best three

export type CardStats = { value: string; label: string }[]

/** One of the best three: the rating large, the blades, and for a season every drive under them. */
export function DriverCard({ name, team, year, overall, rank, of, said: lines, stats, scores, line, to, form, span, when }: {
  name: string; team: string; year: number; overall: number | null; rank: number; of: number; said: ReactNode[]; stats: CardStats; scores: Scores
  line: Line; to: Reach; form?: Form[]; span?: Span; when: string[] }) {
  const rated = CATS.filter(([k]) => scores[k] != null), first = rank === 1
  const by = (better: (a: number, b: number) => boolean) => rated.length > 1 ? rated.reduce((a, b) => better(off(scores[b[0]], b[0], line)!, off(scores[a[0]], a[0], line)!) ? b : a)[0] : null
  return <CardKit share={ratingPicture({ name, team, year, overall, rank, of, scores, stats, strong: by((a, b) => a > b), weak: by((a, b) => a < b), when })}
    table={sheet(CATS, { Category: ([, label]) => label, Score: ([k]) => scores[k], 'An average drive in that car': ([k]) => line[k] })}>{tools => <article data-share="" style={colour(team, year)}
    className={`tint rounded-[24px] border relative overflow-hidden px-6.5 pt-6 pb-4 [background:radial-gradient(120%_90%_at_50%_100%,color-mix(in_srgb,var(--series)_var(--deep),transparent),transparent_70%),var(--glass)] ${first
      ? '[--deep:34%] border-[color-mix(in_srgb,var(--series)_75%,transparent)] [box-shadow:0_0_60px_-18px_var(--series),var(--card-shadow)] upto-1000:order-first' : '[--deep:20%] border-[color-mix(in_srgb,var(--series)_32%,transparent)] shadow-(--card-shadow)'}`}>
    <span aria-hidden="true" className="absolute right-4 -top-4 text-[190px] font-extralight leading-none tracking-[-.08em] text-(--series) opacity-22">{rank}</span>
    <header className="gap-2.25 flex items-center relative"><i className="flex-none w-1 h-8.5 rounded-[3px] bg-(--series)"/><div><h3 className={`font-[750] leading-[1.1] tracking-[-.02em] ${first ? 'text-[25px]' : 'text-[21px]'}`}>{name}</h3><p className="mt-0.75 text-muted text-[12.5px]">{teamDisplayName(team, year)}</p></div></header>
    <p className={`${first ? 'mt-5' : 'mt-3.5'} gap-3 flex items-end relative`}><b className={`${THIN} ${first ? 'text-[82px] upto-1200:text-[64px]' : 'text-[62px] upto-1200:text-[52px]'}`} {...tip({ who: 'Overall', text: 'How all six categories, each with its weight, add up, out of 10.' })}>{overall == null ? '–' : two(overall)}</b>
      <span className="pb-1 text-muted text-[12.5px] leading-[1.5]">{lines.map((x, i) => <span key={i} className="block">{x}</span>)}</span></p>
    <div className="mt-5"><Blades sets={[{ scores }]} line={line} to={to} height={first ? 212 : 176} tips={k => ({ who: catName(k), big: whole(scores[k]), foot: lineSaid(k, line) })}/></div>
    {form && span && <div className="mt-5"><Every form={form} span={span} height={34}/><p className="mt-1.5 flex justify-between text-quiet text-[11px]"><span>{form[0].code}</span><span>every drive of the season</span><span>{form[form.length - 1].code}</span></p></div>}
    {tools}
  </article>}</CardKit>
}

// ---- the whole field

export type FieldRow = { id: string; name: string; team: string; overall: number | null; races?: number; scores: Scores
  status?: string; soft?: Set<string>; tips?: Partial<Record<string, string>>; form?: Form[] }

/** The lowest and the highest score a chip is shaded between: up to 115, one score far beyond it would leave the others pale. */
export const shades = (rows: FieldRow[]): [number, number] => {
  const all = rows.flatMap(r => CATS.map(([k]) => r.scores[k]).filter((v): v is number => v != null))
  return all.length ? [Math.min(...all), Math.min(115, Math.max(...all))] : [0, 100]
}

/** Every driver on one row: the overall, the categories as small blades on the line of an average drive, and (season) every drive. */
export function FieldTable({ rows, year, sort, selected, select, line, span, hint }: { rows: FieldRow[]; year: number; sort: string; selected: string | null; select: (id: string) => void; line: Line; span?: Span; hint: string }) {
  const key = CATS.find(c => c[1] === sort)?.[0]
  const order = key ? [...rows].sort((a, b) => (b.scores[key] ?? -1) - (a.scores[key] ?? -1)) : rows
  const best = Object.fromEntries(CATS.map(([k]) => [k, highest(rows.map(r => r.scores[k]))]))
  // one score far away would leave the others flat
  const far = rows.flatMap(r => CATS.map(([k]) => Math.abs(off(r.scores[k], k, line) ?? 0))).sort((a, b) => a - b), most = Math.max(8, far[Math.floor(far.length * .94)] ?? 0)
  const cols = `grid items-center gap-x-1.5 ${span ? 'grid-cols-[30px_minmax(170px,236px)_74px_repeat(6,minmax(74px,1fr))_minmax(170px,2.6fr)]' : 'grid-cols-[30px_minmax(170px,236px)_74px_repeat(6,minmax(74px,1fr))]'
    } upto-1100:grid-cols-[28px_minmax(150px,1.4fr)_66px_repeat(6,minmax(56px,1fr))] ${key ? 'upto-900:grid-cols-[24px_minmax(0,1fr)_62px_72px]' : 'upto-900:grid-cols-[24px_minmax(0,1fr)_62px]'}`
  const shown = (k: Cat) => k === key ? '' : 'upto-900:hidden'
  const blade = (r: FieldRow, k: Cat) => { const v = r.scores[k], d = off(v, k, line), top = v != null && Math.round(v) === best[k], t = Math.min(1, Math.abs(d ?? 0) / most), up = (d ?? 0) >= 0
    return <span key={k} className={`relative block h-12.5 ${shown(k)}`} {...tip({ who: catName(k), side: r.name, big: v == null ? undefined : whole(v), why: v == null ? r.tips?.[k] || (r.overall == null ? 'Not rated.' : 'Nothing to measure.') : undefined, say: v == null ? undefined : r.tips?.[k], foot: lineSaid(k, line) })}>
      <span className="absolute left-1/2 -ml-8 w-16 inset-y-0"><i className="absolute top-[29px] left-0 w-10 border-t border-ink opacity-35"/>
        {d != null && <i className={`absolute left-1.25 w-7.5 rounded-[3px] ${top ? 'bg-(--fastest)' : up ? 'bg-better' : 'bg-worse'} ${r.soft?.has(k) ? 'outline-1 outline-dashed outline-muted outline-offset-1' : ''}`} style={{ height: Math.max(2, t * (up ? 25 : 16)), top: up ? 29 - Math.max(2, t * 25) : 30, opacity: top ? .95 : .3 + .6 * t }}/>}
        <b className={`absolute left-11 top-[21px] text-[13px] leading-none tabular-nums ${d == null ? 'text-quiet font-normal' : top ? 'text-(--fastest) font-extrabold' : 'font-semibold'}`}>{whole(v)}</b></span>
    </span> }
  return <>
    <div role="table" aria-label="Every driver">
      <div role="row" className={`${cols} pb-2 text-quiet text-[10.5px] font-bold tracking-[.02em] uppercase whitespace-nowrap`}><span/><span>Driver</span><span>Overall</span>
        {CATS.map(([k, label]) => <span key={k} className={`text-center overflow-hidden text-ellipsis ${shown(k)} ${k === key ? 'text-ink' : ''}`}>{label}</span>)}{span && <span className="pl-3 upto-1100:hidden">Every drive</span>}</div>
      <ol>{order.map((r, i) => <li key={r.id} style={colour(r.team, year)} className={`tint border-t border-line ${r.id === selected ? 'bg-surface-hover' : i < 3 && r.overall != null ? 'bg-[linear-gradient(90deg,color-mix(in_srgb,var(--series)_16%,transparent),transparent_46%)]' : ''}`}>
        <button type="button" aria-pressed={r.id === selected} onClick={() => select(r.id)} className={`${cols} w-full min-h-12.5 text-left cursor-pointer hover:bg-surface`}>
          <span className="pl-2 text-quiet text-[12.5px] tabular-nums">{i + 1}</span>
          <span className="gap-2.5 flex items-center min-w-0"><i className="flex-none w-0.75 h-6 rounded-[2px] bg-(--series)"/><span className="min-w-0 leading-[1.25]"><b className="block text-[14px] font-bold truncate">{r.name}</b><small className="block text-quiet text-[12px] truncate">{teamDisplayName(r.team, year)}{r.races != null && ` · ${r.races} rated`}</small></span></span>
          {r.overall == null ? <small className="text-muted text-[11.5px] leading-tight" {...tip({ who: r.name, why: r.status ? `Did not finish: ${r.status.toLowerCase()}.` : 'Not rated.' })}>{r.status ? 'DNF' : 'not rated'}</small> : <b className="text-[22px] font-light tracking-[-.03em] tabular-nums" {...tip(!!r.status && { who: r.name, big: two(r.overall), say: out(r.status) })}>{two(r.overall)}{r.status && <small className="ml-1.5 text-quiet text-[10.5px] font-semibold tracking-normal">DNF</small>}</b>}
          {CATS.map(([k]) => blade(r, k))}
          {span && <span className="block pl-3 pr-2 upto-1100:hidden">{r.form && <Every form={r.form} span={span}/>}</span>}
        </button></li>)}</ol>
    </div>
    <div className="mt-3.5 gap-x-4.5 gap-y-1.5 flex flex-wrap items-center text-muted text-[12px]">
      <span className={KEY}><i className="w-4.5 border-t-2 border-ink opacity-60"/>an average drive in that car</span><span className={KEY}><i className="size-2.5 rounded-[3px] bg-better"/>better</span><span className={KEY}><i className="size-2.5 rounded-[3px] bg-worse"/>worse</span><span className={KEY}><i className="size-2.5 rounded-[3px] bg-(--fastest)"/>best of the field</span>
      <span className="ml-auto text-quiet upto-760:ml-0">{hint}</span></div>
  </>
}
const KEY = 'gap-1.75 inline-flex items-center'

// ---- the season of one driver

export type Drive = { round: number; code: string; name: string; d?: RatingRaceDriver; field: number[] }

/** The season of one driver: every drive as a bar against the middle half of the field, and the picked one taken apart under it. */
export function SeasonDrives({ driver, team, year, others, choose, drives, race, round, pick, line, places, method }: { driver: { id: string; name: string }; team: string; year: number; others: { id: string; name: string }[]; choose: (id: string) => void
  drives: Drive[]; race: RatingRace | undefined; round: number | null; pick: (r: number) => void; line: Line; places: Record<Cat, { rank: number | null; score: number | null | undefined }>; method: typeof ratingsDrive }) {
  const [view, setView] = useState<'Overall' | 'By category'>('Overall')
  const n = drives.length, H = 150
  const middle = drives.map(d => d.field.length >= 4 ? [quantile(d.field, .25), quantile(d.field, .75)] as const : null)
  const vals = [...drives.map(d => d.d?.overall), ...middle.flatMap(m => m ?? [])].filter((v): v is number => v != null)
  const lo = Math.min(8, ...vals) - .4, hi = Math.max(9, ...vals), y = (v: number) => (v - lo) / (hi - lo) * (H - 22)
  const band = middle.flatMap((m, i) => m ? [[(i + .5) / n * 1000, H - y(m[0]), H - y(m[1])]] : [])
  const shown = drives.find(d => d.round === round), top = (d: Drive) => d.d?.overall != null && d.field.length > 0 && d.d.overall >= Math.max(...d.field) - 1e-9
  const code = (d: Drive) => <b className={`block mt-1.5 text-center text-[10.5px] font-[650] overflow-hidden ${d.round === round ? 'text-ink' : 'text-muted'}`}>{d.code}</b>
  const said_ = (d: Drive): TipParts => d.d?.overall != null ? { who: place(d.name), side: `round ${d.round}`, big: two(d.d.overall), say: d.d.status ? out(d.d.status) : top(d) ? 'best drive of the race' : undefined, foot: d.field.length ? `the field's middle: ${two(quantile(d.field, .5))}` : undefined, go: 'see its steps' }
    : { who: place(d.name), side: `round ${d.round}`, why: d.d ? d.d.status ? `Did not finish: ${d.d.status.toLowerCase()}.` : 'Not rated.' : 'Not entered.' }
  return <Card eyebrow={driver.name} title="The season, drive by drive" table={sheet(drives, { Round: d => d.round, 'Grand Prix': d => d.name, Rating: d => d.d?.overall, 'Middle half of the field from': d => d.field.length >= 4 ? quantile(d.field, .25) : null, to: d => d.field.length >= 4 ? quantile(d.field, .75) : null,
      ...Object.fromEntries(CATS.map(([k, label]) => [label, (d: Drive) => d.d?.categories.find(x => x.key === k)?.score])) })}
    actions={<div className="gap-2.5 flex flex-wrap items-center"><span className="analysis-pickers inline-flex"><ChampionshipPicker docked={false} label="Driver" caption={driver.name} value={driver.id} options={others.map(o => ({ id: o.id, label: o.name }))} onChange={choose}/></span>
      <Segments label="View" options={['Overall', 'By category'] as const} value={view} change={setView}/></div>}>
    <div className="tint overflow-x-auto -mx-1.5 px-1.5" style={colour(team, year)}>
      {view === 'Overall' ? <div className="mt-4.5 relative" style={{ minWidth: n * 27 }}>
        <svg viewBox={`0 0 1000 ${H}`} preserveAspectRatio="none" aria-hidden="true" className="absolute inset-x-0 top-1.5 w-full pointer-events-none" style={{ height: H }}>{band.length > 1 && <path className="fill-ink opacity-8" d={'M' + band.map(p => `${p[0]},${p[2]}`).join('L') + 'L' + [...band].reverse().map(p => `${p[0]},${p[1]}`).join('L') + 'Z'}/>}</svg>
        <div className="grid grid-flow-col auto-cols-[minmax(0,1fr)]">{drives.map(d => { const v = d.d?.overall
          return <button key={d.round} type="button" disabled={v == null} aria-pressed={d.round === round} onClick={() => pick(d.round)} {...tip(said_(d))} className="px-[12%] pt-1.5 pb-2 rounded-[10px] enabled:cursor-pointer enabled:hover:bg-surface aria-pressed:bg-pressed">
            <span className="block relative" style={{ height: H }}>{v != null ? <><i className="absolute inset-x-0 bottom-0 rounded-[6px] bg-[linear-gradient(0deg,color-mix(in_srgb,var(--series)_8%,transparent),var(--series))]" style={{ height: Math.max(4, y(v)) }}/>
              <b className={`absolute -inset-x-3 text-center text-[12.5px] font-bold tabular-nums upto-760:text-[10px] ${top(d) ? 'text-(--fastest)' : ''}`} style={{ bottom: y(v) + 3 }}>{d.round === round ? two(v) : v.toFixed(1)}</b></>
              : d.d && <small className="absolute -inset-x-[6%] bottom-0.5 h-4.25 rounded-[5px] border border-dashed border-quiet grid place-items-center text-quiet text-[9px]">DNF</small>}</span>{code(d)}</button> })}</div>
      </div> : <ByCategory drives={drives} round={round} pick={pick} line={line} places={places} code={code}/>}
    </div>
    {shown?.d && race && <div className="pt-3.5 mt-4.5 border-t border-line"><Steps d={shown.d} race={race} line={line} year={year}/></div>}
    <Method m={method} lead={view === 'Overall' ? 'Shaded: the middle half of the field. Purple: the best drive of that race. Click a race to open its steps.' : 'Teal is better than an average drive in that car, rose worse; purple: the best of the season. Click a race to open its steps.'}/>
  </Card>
}

/** The categories race by race, in the site's matrix colours. */
function ByCategory({ drives, round, pick, line, places, code }: { drives: Drive[]; round: number | null; pick: (r: number) => void; line: Line; places: Record<Cat, { rank: number | null; score: number | null | undefined }>; code: (d: Drive) => ReactNode }) {
  const cols = { gridTemplateColumns: `92px repeat(${drives.length},minmax(30px,1fr)) 92px` }
  return <div className="mt-4.5 grid gap-0.75 items-center" style={cols}>
    {CATS.map(([k, label]) => { const of = drives.map(d => d.d?.rated ? d.d.categories.find(c => c.key === k) : undefined), best = highest(of.map(c => c?.score))
      return [<span key={k} className="text-[12px] font-[650]">{label}</span>, ...drives.map((d, i) => { const c = of[i], v = c?.score, t = off(v, k, line)
        return <button key={k + d.round} type="button" disabled={!d.d?.rated} onClick={() => pick(d.round)} className={`h-8.5 rounded-[7px] text-[11.5px] font-semibold tabular-nums enabled:cursor-pointer ${d.round === round ? 'outline-1 outline-ink' : ''} ${v == null ? 'text-quiet' : Math.round(v) === best ? 'bg-[color-mix(in_srgb,var(--fastest)_62%,transparent)]' : 'bg-[color-mix(in_srgb,var(--tone)_var(--h),transparent)]'}`}
          style={{ '--tone': (t ?? 0) < 0 ? 'var(--worse)' : 'var(--better)', '--h': `${Math.round(8 + Math.min(1, Math.abs(t ?? 0) / 30) * 46)}%` } as CSSProperties}
          {...tip(v != null ? { who: place(d.name), side: label, big: whole(v), say: said(c!), go: 'see its steps' } : { who: place(d.name), side: label, why: !d.d ? 'Not entered.' : !d.d.rated ? d.d.status || 'Not rated.' : c?.detail })}>{v == null ? d.d ? '–' : '' : whole(v)}</button> }),
        <span key={k + 'all'} className="pl-3 text-muted text-[12px] whitespace-nowrap"><b className="text-ink tabular-nums">{whole(places[k].score)}</b>{places[k].rank && ` · ${ordinal(places[k].rank!)}`}</span>] })}
    <span/>{drives.map(d => <span key={d.round}>{code(d)}</span>)}<small className="pl-3 text-quiet text-[10.5px]">season, place</small>
  </div>
}

// ---- one drive

/** One drive from an average drive in that car up to its rating: what each category added or took away, and why. A sum above 9 is
 *  shown on a scale that nears 10 and never reaches it. */
export function Steps({ d, race, line, year }: { d: RatingRaceDriver; race: RatingRace; line: Line; year: number }) {
  const cats = CATS.flatMap(([k, label]) => { const c = d.categories.find(x => x.key === k); return c ? [{ k, label, c }] : [] })
  if (!d.rated || d.overall == null) return <p className="mt-2 text-muted text-[13px]">Not rated: {d.status ? `did not finish (${d.status.toLowerCase()})` : 'no rating this race'}. A driver who did not finish through no known mistake of their own is not rated and the race does not count in the season.</p>
  const weight = cats.reduce((a, { c }) => a + (c.score == null ? 0 : c.weight), 0) || 1
  const base = cats.reduce((a, { k, c }) => a + (c.score == null ? 0 : c.weight / weight * line[k]), 0) / 10
  let at = base
  const steps = cats.map(({ k, label, c }) => { const from = at, d = c.score == null ? null : c.weight / weight * (c.score - line[k]) / 10; at += d ?? 0; return { k, label, c, from, to: at, d } })
  const sum = at, levels = [base, ...steps.map(s => s.to)], lo = Math.min(...levels) - .45, hi = Math.max(...levels), H = 210
  const y = (v: number) => (v - lo) / Math.max(.8, hi - lo) * (H - 34)
  const change = (x: number | null) => x == null ? 'not measured' : Math.abs(x) < .005 ? 'level' : `${x > 0 ? '+' : '−'}${Math.abs(x).toFixed(2)}`
  const why = (c: RatingCategory) => c.basis === 'none' ? c.detail : c.basis === 'neutral' ? `${c.detail}: counts as an average drive` : said(c)
  return <div className="tint" style={colour(d.team.name, year)}>
    <div className="gap-x-4 gap-y-1 flex flex-wrap justify-between items-baseline"><p className="text-[16px] font-[650]">{race.name}<span className="text-muted font-normal"> · how the {two(d.overall)} came together</span></p>
      {sum > 9 && <p className="text-muted text-[12.5px]">adds up to {two(sum)}, shown as <b className="text-ink">{two(d.overall)}</b> on a scale that nears 10 but never reaches it</p>}</div>
    <div className="mt-3 gap-x-3.5 grid grid-cols-[minmax(70px,.7fr)_repeat(6,minmax(0,1fr))_minmax(80px,.78fr)] upto-900:hidden">
      <div><span className="block relative" style={{ height: H }}><i className="absolute inset-x-0 bottom-0 rounded-[8px] bg-surface" style={{ height: y(base) }}/><b className="absolute inset-x-0 text-center text-[17px]" style={{ bottom: y(base) + 6 }}>{two(base)}</b></span><p className="mt-3 text-center text-muted text-[11.5px]">an average drive</p></div>
      {steps.map(({ k, label, c, from, to, d: x }) => { const up = (x ?? 0) >= 0, h = Math.max(3, y(Math.max(from, to)) - y(Math.min(from, to)))
        return <div key={k} className="min-w-0" {...tip({ who: label, rows: [['Score', whole(c.score)], ['An average drive', whole(line[k])], ['Weight', c.score == null ? 'shared by the others' : `${(c.weight / weight * 100).toFixed(0)} %`]] })}>
          <span className="block relative" style={{ height: H }}><i className="absolute -inset-x-3.5 border-t border-dashed border-line" style={{ bottom: y(from) }}/>
            <i className={`absolute inset-x-0 rounded-[5px] ${x == null ? 'border border-dashed border-quiet' : up ? 'bg-[linear-gradient(0deg,color-mix(in_srgb,var(--series)_30%,transparent),var(--series))]' : 'bg-[linear-gradient(180deg,color-mix(in_srgb,var(--worse)_25%,transparent),var(--worse))]'}`} style={{ height: h, bottom: y(Math.min(from, to)) }}/>
            <b className={`absolute inset-x-0 text-center text-[14px] ${x == null ? 'text-quiet font-normal' : 'font-bold'}`} style={{ bottom: y(Math.max(from, to)) + 6 }}>{change(x)}</b></span>
          <p className="mt-3 text-center text-[12.5px] font-[650]">{label}</p><p className="mt-1.5 px-1 text-center text-muted text-[12px] leading-[1.4]">{why(c)}</p></div> })}
      <div><span className="block relative" style={{ height: H }}><i className="absolute inset-x-0 bottom-0 rounded-[8px] bg-[linear-gradient(0deg,color-mix(in_srgb,var(--series)_12%,transparent),color-mix(in_srgb,var(--series)_80%,transparent))]" style={{ height: y(sum) }}/><b className={`${THIN} absolute inset-x-0 text-center text-[30px]`} style={{ bottom: y(sum) + 5 }}>{two(d.overall)}</b></span><p className="mt-3 text-center text-[12.5px] font-[650]">Rating</p></div>
    </div>
    <dl className="mt-2 hidden upto-900:block"><div className="py-2.5 flex justify-between text-[13px]"><dt className="text-muted">An average drive in that car</dt><dd className="font-bold tabular-nums">{two(base)}</dd></div>
      {steps.map(({ k, label, c, d: x }) => <div key={k} className="py-2.5 gap-x-3 border-t border-line grid grid-cols-[minmax(0,1fr)_auto] items-baseline"><dt className="text-[13px] font-[650]">{label}</dt><dd className={`text-[14px] font-bold tabular-nums ${x == null ? 'text-quiet font-normal' : x < -.005 ? 'text-worse' : ''}`}>{change(x)}</dd><dd className="col-span-full text-muted text-[12.5px] leading-[1.45]">{why(c)}</dd></div>)}
      <div className="py-2.5 border-t border-line flex justify-between items-baseline text-[13px]"><dt className="font-[650]">Rating</dt><dd className={`${THIN} text-[28px]`}>{two(d.overall)}</dd></div></dl>
  </div>
}

/** The picked drive of a Grand Prix, taken apart. */
export function DriveCard({ d, race, line, year, pickers, method }: { d: RatingRaceDriver; race: RatingRace; line: Line; year: number; pickers: ReactNode; method: ReactNode }) {
  return <div id="drive" className="scroll-mt-20 min-w-0"><Card eyebrow={d.driver.name} title="The drive, step by step" actions={pickers}
    table={sheet(d.categories, { Category: c => catName(c.key), Score: c => c.score, 'An average drive': c => line[c.key as Cat], 'Weight (%)': c => c.score == null ? null : c.weight * 100, Why: c => c.detail })}>
    <Steps d={d} race={race} line={line} year={year}/>{method}</Card></div>
}
