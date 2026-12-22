import { useState, type CSSProperties } from 'react'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { ratingsPair } from '../methods/ratings'
import { Segments } from '../championship/Segments'
import { ChampionshipPicker } from '../championship/ChampionshipPicker'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import type { RatingRace } from '../api/types/ratings-season'
import type { RatingRaceDriver } from '../api/types/ratings-race'
import { CATS, place, said, two, whole, type Cat, type Scores } from './RatingsViews'
import { tip } from '../ui/tip'
import { sheet } from '../share/sheet'
import { code, surname } from '../analysis/picked'

const hhRecordB = 'text-[54px] font-light leading-none tracking-[-.04em] tabular-nums'
const hhStatsLi = 'px-4 py-2.75 gap-2.5 rounded-xl border border-line grid grid-cols-[1fr_auto_1fr] items-center bg-surface text-[15px] tabular-nums'
const hhStatsB = 'text-(color:--series) last:text-right'
const hhStatsSmall = 'text-muted text-[12px] font-medium'
const hhStatsSpan = 'text-muted text-[10px] tracking-[.1em] text-center uppercase'
const hhH3 = 'mb-1 text-[16px] font-bold'
const hhSub = 'mb-4 text-muted text-[12.5px] leading-[1.45]'
const hhCatsB = 'gap-1.75 flex items-baseline text-muted text-[17px] font-medium tabular-nums last:justify-end [.b>&]:last:text-ink [.b>&]:last:font-[750] [.a>&]:first:text-ink [.a>&]:first:font-[750]'
const hhCatsSmall = 'text-[color:var(--quiet,var(--muted))] text-[11.5px] font-medium'
const rtLegendSpan = 'gap-1.5 inline-flex items-center'
const hhKey = 'size-2.25 rounded-circle bg-(color:--series)'
const hhWhyB = 'text-[34px] font-light tracking-[-.03em] tabular-nums'
const hhWhyTh = 'px-0 pt-1 pb-2 border-t-0 border-t-line text-muted text-[11px] leading-[1.45] text-left align-middle w-[43%] tracking-[.1em] uppercase last:pl-16 first:pr-16 first:text-right [&:nth-child(2)]:w-27.5'
const hhWhyTd = 'px-0 py-2.75 border-t border-t-line text-muted text-[12.5px] leading-[1.45] text-left align-middle first:text-right'
const hhWhyTdClass = 'px-0 py-2.75 border-t border-t-line text-muted text-[17px] leading-[1.45] text-center align-middle w-16 min-w-16 font-medium tabular-nums [&.on]:text-ink [&.on]:font-extrabold'

/** A driver to compare: the season's scores and place, and every Grand Prix entered. */
export type Side = { id: string; name: string; team: string; races: number; rank: number | null; scores: Scores & { overall?: number | null }; drives: Map<number, RatingRaceDriver> }

const mean = (v: number[]) => v.length ? v.reduce((a, b) => a + b, 0) / v.length : null
const num = (v: number | null | undefined) => v == null ? '–' : two(v)
/** Who is ahead by the figures as shown: 1 the first, -1 the second, 0 level. */
const ahead = (a: number | null | undefined, b: number | null | undefined, digits: number) =>
  a == null || b == null ? 0 : Math.sign(Number(a.toFixed(digits)) - Number(b.toFixed(digits)))
/** A drive's score in a category when this race measured it (a neutral one says nothing about the driver). */
const measured = (d: RatingRaceDriver | undefined, k: string) => { const c = d?.categories.find(c => c.key === k); return c?.basis === 'measured' ? c.score : null }
/** The two sides' colours: teammates get two shades of their team's. */
const shades = (a: string, b: string, year: number): [CSSProperties, CSSProperties] => [colour(a, year), colour(b, year, a === b ? 1 : 0)]

function Pick({ side, label, others, pick }: { side: { id: string; name: string }; label: string; others: { id: string; name: string; team: string }[]; pick: (id: string) => void }) {
  return <span className="analysis-pickers hh-pick inline-flex upto-760:min-w-0 upto-760:max-w-full"><ChampionshipPicker docked={false} label={label} caption={side.name} value={side.id}
    options={others.map(o => ({ id: o.id, label: o.name, detail: code(o.name) }))} onChange={pick}/></span>
}

// ---- the season

/** Two drivers' seasons of ratings side by side: the record, the categories, every race, and one race's reasons. */
export function HeadToHead({ sides, races, year }: { sides: Side[]; races: RatingRace[]; year: number }) {
  const [ids, setIds] = useState<[string, string] | null>(null)
  const [view, setView] = useState<'Every rated race' | 'Both finished'>('Every rated race')
  const [open, setOpen] = useState<number | null>(null)
  const find = (id?: string) => sides.find(s => s.id === id)
  const a = find(ids?.[0]) ?? sides[0], b = find(ids?.[1]) ?? sides.find(s => s !== a)
  if (!a || !b) return null
  const [ca, cb] = shades(a.team, b.team, year)
  const rows = races.map(r => { const x = a.drives.get(r.round), y = b.drives.get(r.round)
    return { ...r, x, y, va: x?.rated ? x.overall : null, vb: y?.rated ? y.overall : null } })
  const both = rows.filter(r => r.va != null && r.vb != null)
  const shared = view === 'Both finished'
  const won = (s: 1 | -1) => both.filter(r => ahead(r.va, r.vb, 2) === s).length
  const level = both.length - won(1) - won(-1)
  const rated = (k: 'va' | 'vb') => (shared ? both : rows).filter(r => r[k] != null)
  const best = (k: 'va' | 'vb') => rated(k).reduce<typeof rows[number] | null>((p, r) => !p || r[k]! > p[k]! ? r : p, null)
  const last5 = (k: 'va' | 'vb') => mean(rated(k).slice(-5).map(r => r[k]!))
  const bothMean = (k: 'va' | 'vb') => mean(both.map(r => r[k]!))
  const overall = (s: Side, k: 'va' | 'vb') => shared ? bothMean(k) : s.scores.overall ?? null
  // a category over the races both finished: the mean of the two drivers' scores there, as the season's mean is made
  const score = (s: Side, k: Cat) => shared ? mean(both.map(r => s.drives.get(r.round)!.categories.find(c => c.key === k)?.score).filter((v): v is number => v != null)) : s.scores[k] ?? null
  // the race taken apart: the picked one, else the one they differed most in
  const widest = both.reduce<typeof rows[number] | null>((p, r) => !p || Math.abs(r.va! - r.vb!) > Math.abs(p.va! - p.vb!) ? r : p, null)
  const shown = both.find(r => r.round === open) ?? widest
  const choose = (k: 0 | 1) => (id: string) => { const next: [string, string] = [a.id, b.id]; next[k] = id; setIds(next); setOpen(null) }
  const ba = best('va'), bb = best('vb')
  const panel = (s: Side, k: 0 | 1) => <div className={'hh-who tint px-4.5 py-4 gap-4 rounded-[20px] border border-line grid grid-cols-[auto_minmax(0,1fr)_auto] items-center [background:linear-gradient(120deg,color-mix(in_srgb,var(--series)_16%,transparent),transparent_60%),var(--surface)] [&.r]:grid-cols-[auto_minmax(0,1fr)_auto] [&.r]:[background:linear-gradient(240deg,color-mix(in_srgb,var(--series)_16%,transparent),transparent_60%),var(--surface)] [&.r]:text-right [&&]:upto-760:p-3.5 [&&]:upto-760:gap-3' + (k ? ' r' : '')} style={k ? cb : ca}>
    <span className="px-2.25 py-2 rounded-[14px] relative grid [align-content:space-between] w-15 h-17.5 bg-transparent bg-[linear-gradient(150deg,var(--series),color-mix(in_srgb,var(--series)_55%,#000))] text-white [.hh-who.r>&]:order-3"><small className="text-[10.5px] font-extrabold tracking-[.1em]">{code(s.name)}</small><b className="justify-self-end text-[30px] leading-[.9] font-extrabold tracking-[-.04em]">{s.rank ?? '–'}</b></span>
    <div className="upto-760:min-w-0 upto-760:max-w-full [.hh-who.r>&]:order-2"><Pick side={s} label={k ? 'Second driver' : 'First driver'} others={sides.filter(o => o !== (k ? a : b))} pick={choose(k)}/>
      <p className="mx-0.5 mt-2 text-muted text-[12.5px]">{teamDisplayName(s.team, year)} · {s.races} race{s.races === 1 ? '' : 's'} rated</p></div>
    <strong className="text-[44px] font-light leading-none tracking-[-.04em] text-center tabular-nums [.hh-who.r>&]:order-1 [&&]:upto-760:text-[34px]">{num(overall(s, k ? 'vb' : 'va'))}<small className="mt-1.25 block text-muted text-[9.5px] font-medium tracking-[.1em] uppercase">{shared ? 'both finished' : 'overall / 10'}</small></strong></div>
  return <Card eyebrow={`Head to head · ${year}`} title={`${surname(a.name)} against ${surname(b.name)}`} table={sheet(shared ? both : rows, { Round: r => r.round, 'Grand Prix': r => r.name, [a.name]: r => r.va, [b.name]: r => r.vb })}
    actions={<Segments label="Races" options={['Every rated race', 'Both finished'] as const} value={view} change={setView}/>}>
    <div className="gap-7 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center [&&]:upto-1200:gap-3.5 [&&]:upto-1200:grid-cols-2 [&&&]:upto-760:grid-cols-[minmax(0,1fr)]">{panel(a, 0)}
      <div className="hh-record max-w-42.5 text-center upto-1200:col-span-full upto-1200:row-[1] [&&]:upto-1200:max-w-none"><p className="gap-3 flex items-baseline justify-center"><b className={`${hhRecordB} ${won(1) > won(-1) ? 'tint on' : ''}`} style={ca}>{won(1)}</b><i className="text-muted not-italic text-[26px]">–</i><b className={`${hhRecordB} ${won(-1) > won(1) ? 'tint on' : ''}`} style={cb}>{won(-1)}</b></p>
        <span className="mt-1.5 block text-muted text-[12px] leading-[1.35]">{both.length ? `better drive in the ${both.length === 1 ? 'race' : `${both.length} races`} both finished${level ? `, ${level} level` : ''}` : 'no race both finished'}</span></div>
      {panel(b, 1)}</div>
    <ul className="mt-4.5 gap-3 grid grid-cols-3 [&&]:upto-760:grid-cols-[minmax(0,1fr)]">
      <li className={hhStatsLi}><b className={`tint ${hhStatsB}`} style={ca}>{num(ba?.va)}{ba && <small className={hhStatsSmall}> {place(ba.name)}</small>}</b><span className={hhStatsSpan}>Best drive</span><b className={`tint ${hhStatsB}`} style={cb}>{bb && <small className={hhStatsSmall}>{place(bb.name)} </small>}{num(bb?.vb)}</b></li>
      <li className={hhStatsLi}><b className={`tint ${hhStatsB}`} style={ca}>{num(last5('va'))}</b><span className={hhStatsSpan}>Last five rated</span><b className={`tint ${hhStatsB}`} style={cb}>{num(last5('vb'))}</b></li>
      {shared ? <li className={hhStatsLi}><b className={`tint ${hhStatsB}`} style={ca}>{num(a.scores.overall)}</b><span className={hhStatsSpan}>Every rated race</span><b className={`tint ${hhStatsB}`} style={cb}>{num(b.scores.overall)}</b></li>
        : <li className={hhStatsLi}><b className={`tint ${hhStatsB}`} style={ca}>{num(bothMean('va'))}</b><span className={hhStatsSpan}>In the races both finished</span><b className={`tint ${hhStatsB}`} style={cb}>{num(bothMean('vb'))}</b></li>}
    </ul>
    <div className="mt-7.5 gap-11 grid grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] [&&]:upto-1200:gap-7.5 [&&]:upto-1200:grid-cols-[minmax(0,1fr)]">
      <div><h3 className={hhH3}>Category by category</h3>
        <p className={hhSub}>{shared ? 'Mean over the races both finished' : 'Season score'}. In brackets: the races both finished in which each was better.</p>
        <ul className="hh-cats pt-1.5 gap-6.75 grid [&&]:upto-1200:gap-4">{CATS.map(([k, label]) => { const va = score(a, k), vb = score(b, k), w = ahead(va, vb, 0)
          const n = (s: 1 | -1) => both.filter(r => ahead(measured(r.x, k), measured(r.y, k), 0) === s).length
          const bar = (v: number | null, c: CSSProperties) => <div className="overflow-hidden rounded-md flex h-2.75 bg-surface-hover [b+&]:justify-end"><i className="tint" style={{ ...c, width: `${v == null ? 0 : Math.max(0, Math.min(1, (v - 30) / 90)) * 100}%` }}/></div>
          return <li key={k} className={`gap-2.5 grid grid-cols-[62px_1fr_96px_1fr_62px] items-center [&&]:upto-760:gap-2 [&&]:upto-760:grid-cols-[54px_1fr_80px_1fr_54px] ${w > 0 ? 'a' : w < 0 ? 'b' : ''}`}><b className={hhCatsB}>{whole(va)}<small className={hhCatsSmall}>({n(1)})</small></b>{bar(va, ca)}<span className="text-[12.5px] font-semibold text-center [&&]:upto-760:text-[11.5px]">{label}</span>{bar(vb, cb)}<b className={hhCatsB}><small className={hhCatsSmall}>({n(-1)})</small>{whole(vb)}</b></li> })}</ul></div>
      <div><h3 className={hhH3}>Race by race</h3>
        <p className={hhSub}>The overall of every drive. The line between the two takes the colour of the better one; click a race for the reasons.</p>
        <Races rows={rows} a={a} b={b} ca={ca} cb={cb} shared={shared} open={shown?.round ?? null} pick={setOpen}/></div>
    </div>
    {shown && <Why eyebrow={`Round ${shown.round} · ${shown === widest ? 'their biggest difference' : 'the picked race'}`} title={shown.name} x={shown.x!} y={shown.y!} ca={ca} cb={cb}/>}
    <Method m={ratingsPair}/>
  </Card>
}

type Row = RatingRace & { x?: RatingRaceDriver; y?: RatingRaceDriver; va: number | null; vb: number | null }

function Races({ rows, a, b, ca, cb, shared, open, pick }: { rows: Row[]; a: Side; b: Side; ca: CSSProperties; cb: CSSProperties; shared: boolean; open: number | null; pick: (round: number) => void }) {
  const W = 640, H = 330, l = 34, r = 4, t = 16, foot = 46
  const vals = rows.flatMap(x => [x.va, x.vb]).filter((v): v is number => v != null)
  const lo = Math.floor(Math.min(7.5, ...vals) * 2) / 2 - .25, hi = 10
  const x = (i: number) => l + (i + .5) * (W - l - r) / rows.length, y = (v: number) => t + (hi - v) / (hi - lo) * (H - t - foot)
  const ticks = Array.from({ length: 10 - Math.ceil(lo) + 1 }, (_, k) => 10 - k)
  const step = (W - l - r) / rows.length
  return <>
    <svg viewBox={`0 0 ${W} ${H}`} className="hh-chart block w-full h-auto" role="img" aria-label={`${a.name} and ${b.name}: the overall of every drive`}>
      {ticks.map(v => <g key={v}><line x1={l} x2={W} y1={y(v)} y2={y(v)} className="stroke-line"/><text className="fill-muted text-[10px] tabular-nums" x={l - 8} y={y(v) + 3.5} textAnchor="end">{v}</text></g>)}
      {rows.map((d, i) => { const both = d.va != null && d.vb != null, w = ahead(d.va, d.vb, 2)
        const say = (v: number | null, e?: RatingRaceDriver) => v != null ? two(v) : !e ? 'not entered' : `not rated${e.status ? ` (${e.status.toLowerCase()})` : ''}`
        // a drive without a rating: a tag under the chart, the second driver's above the first's when both have one
        const tag = (c: CSSProperties, e: RatingRaceDriver | undefined, up: boolean) => <g className="tint" style={c} transform={`translate(${x(i)} ${H - foot + (up ? -9 : 8)})`}>
          <rect className="fill-canvas stroke-(color:--series)" x="-13" y="-8" width="26" height="14" rx="4"/><text className="fill-muted text-[7.5px] tabular-nums font-extrabold" y="2.5" textAnchor="middle">{e ? 'DNF' : 'OUT'}</text></g>
        const at = (v: number, c: CSSProperties) => <circle className="tint fill-(color:--series) transition-[cy] duration-450" style={c} cx={x(i)} cy={y(v)} r="6"/>
        return <g key={d.round} className={`[&.hh-dim]:opacity-22 [&.hh-race]:cursor-pointer ${(both ? 'hh-race' : '') + (shared && !both ? ' hh-dim' : '')}`} onClick={both ? () => pick(d.round) : undefined} {...tip({ who: `Round ${d.round}`, side: place(d.name), duel: both ? { a: surname(a.name), b: surname(b.name), to: (d.va! - d.vb!) / (ticks[0] - ticks[ticks.length - 1]), tones: [ca, cb] } : undefined,
            rows: [[surname(a.name), say(d.va, d.x)], [surname(b.name), say(d.vb, d.y)]], go: both ? 'compare this race' : undefined })}>
          <rect x={x(i) - Math.min(step, 30) / 2} y={t - 10} width={Math.min(step, 30)} height={H - t} rx="8" className={'fill-transparent [&&&]:[&.on]:fill-ink-9 [.hh-race:hover_&]:fill-ink-5' + (open === d.round ? ' on' : '')}/>
          {both && w !== 0 && <line className="tint stroke-(color:--series) stroke-3 opacity-55" style={w > 0 ? ca : cb} x1={x(i)} x2={x(i)} y1={y(d.va!)} y2={y(d.vb!)}/>}
          {d.vb != null ? at(d.vb, cb) : tag(cb, d.y, d.va == null)}{d.va != null ? at(d.va, ca) : tag(ca, d.x, false)}
          <text x={x(i)} y={H - 10} textAnchor="middle" className={`fill-muted text-[10px] tabular-nums [&.on]:fill-ink ${open === d.round ? 'on' : ''}`}>{d.round}</text>
        </g> })}
    </svg>
    <p className="mt-1.5 gap-x-4 gap-y-1.5 flex flex-wrap text-muted text-[11.5px]"><span className={rtLegendSpan}><i className={`tint ${hhKey}`} style={ca}/>{surname(a.name)}</span><span className={rtLegendSpan}><i className={`tint ${hhKey}`} style={cb}/>{surname(b.name)}</span>
      <span className={rtLegendSpan}>DNF: did not finish, so not rated · OUT: not entered</span></p>
  </>
}

// ---- one race

/** Two drives of one Grand Prix, category by category, each score with what it rests on. */
function Why({ eyebrow, title, x, y, ca, cb }: { eyebrow?: string; title?: string; x: RatingRaceDriver; y: RatingRaceDriver; ca: CSSProperties; cb: CSSProperties }) {
  const cell = (d: RatingRaceDriver, k: string) => { const c = d.categories.find(c => c.key === k)
    return { score: c?.score ?? null, text: c ? said(c) : '' } }
  const w = ahead(x.overall, y.overall, 2)
  return <div className="hh-why px-5.5 py-5 mt-7.5 rounded-[18px] border border-line bg-surface last:mt-1">
    <header className="mb-2 gap-4 flex items-center justify-between"><div>{eyebrow && <p className="eyebrow">{eyebrow}</p>}{title && <h3 className="m-0 text-[19px] font-bold">{title}</h3>}</div>
      <p className="gap-2.5 flex items-baseline"><b className={`${hhWhyB} ${w > 0 ? 'tint on' : ''}`} style={ca}>{num(x.overall)}</b><i className="text-muted not-italic">–</i><b className={`${hhWhyB} ${w < 0 ? 'tint on' : ''}`} style={cb}>{num(y.overall)}</b></p></header>
    <div className="overflow-x-auto"><table className="w-full min-w-[620px] border-collapse table-auto">
      <thead><tr><th className={hhWhyTh} colSpan={2}>{surname(x.driver.name)}</th><th className={hhWhyTh} aria-label="Category"/><th className={hhWhyTh} colSpan={2}>{surname(y.driver.name)}</th></tr></thead>
      <tbody>{CATS.map(([k, label]) => { const p = cell(x, k), q = cell(y, k), s = ahead(p.score, q.score, 0)
        return <tr key={k}><td className={hhWhyTd}>{p.text}</td><td className={`${hhWhyTdClass}` + (s > 0 ? ' on' : '')}>{whole(p.score)}</td><th className="px-0 py-2.75 border-t border-t-line text-ink text-[13px] leading-[1.45] text-center align-middle w-27.5 font-[650] tracking-normal normal-case whitespace-nowrap" scope="row">{label}</th><td className={`${hhWhyTdClass}` + (s < 0 ? ' on' : '')}>{whole(q.score)}</td><td className={hhWhyTd}>{q.text}</td></tr> })}</tbody>
    </table></div>
  </div>
}

/** One Grand Prix: any two of its rated drivers side by side. */
export function RaceHeadToHead({ drivers, race, year }: { drivers: RatingRaceDriver[]; race: RatingRace; year: number }) {
  const [ids, setIds] = useState<[string, string] | null>(null)
  const find = (id?: string) => drivers.find(d => d.driver.id === id)
  const a = find(ids?.[0]) ?? drivers[0], b = find(ids?.[1]) ?? drivers.find(d => d !== a)
  if (!a || !b) return null
  const [ca, cb] = shades(a.team.name, b.team.name, year)
  const choose = (k: 0 | 1) => (id: string) => { const next: [string, string] = [a.driver.id, b.driver.id]; next[k] = id; setIds(next) }
  const pick = (d: RatingRaceDriver, k: 0 | 1) => <Pick side={d.driver} label={k ? 'Second driver' : 'First driver'} pick={choose(k)}
    others={drivers.filter(o => o !== (k ? a : b)).map(o => ({ id: o.driver.id, name: o.driver.name, team: o.team.name }))}/>
  return <Card eyebrow={`Head to head · round ${race.round} · ${place(race.name)}`} title={`${surname(a.driver.name)} against ${surname(b.driver.name)}`} table={sheet(CATS, { Category: ([, label]) => label, ...Object.fromEntries([a, b].flatMap(d => [[d.driver.name, ([k]: typeof CATS[number]) => d.categories.find(c => c.key === k)?.score], [`${d.driver.name}, why`, ([k]: typeof CATS[number]) => d.categories.find(c => c.key === k)?.detail]])) })}
    actions={<div className="hh-picks gap-2.5 flex flex-wrap items-center text-muted text-[13px]">{pick(a, 0)}<span data-screen="">against</span>{pick(b, 1)}</div>}>
    <Why x={a} y={b} ca={ca} cb={cb}/>
  </Card>
}
