import { useState, type CSSProperties, type ReactNode } from 'react'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { ratingsPair } from '../methods/ratings'
import { Segments } from '../championship/Segments'
import { ChampionshipPicker } from '../championship/ChampionshipPicker'
import { colour } from '../championship/standings'
import type { RatingRace } from '../api/types/ratings-season'
import type { RatingRaceDriver } from '../api/types/ratings-race'
import { Blades, catName, CATS, place, reach, said, scoresOf, THIN, two, whole, type Cat, type Line, type Scores } from './RatingsViews'
import { tip } from '../ui/tip'
import { sheet } from '../share/sheet'
import { code, surname } from '../analysis/picked'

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

function Pick({ side, label, others, pick }: { side: { id: string; name: string }; label: string; others: { id: string; name: string }[]; pick: (id: string) => void }) {
  return <span className="analysis-pickers hh-pick inline-flex upto-760:min-w-0 upto-760:max-w-full"><ChampionshipPicker docked={false} label={label} caption={side.name} value={side.id}
    options={others.map(o => ({ id: o.id, label: o.name, detail: code(o.name) }))} onChange={pick}/></span>
}
const Picks = ({ a, b, all, choose, children }: { a: { id: string; name: string }; b: { id: string; name: string }; all: { id: string; name: string }[]; choose: (k: 0 | 1) => (id: string) => void; children?: ReactNode }) =>
  <div className="hh-picks gap-2.5 flex flex-wrap items-center text-muted text-[13px]"><Pick side={a} label="First driver" others={all.filter(o => o.id !== b.id)} pick={choose(0)}/><span data-screen="">against</span><Pick side={b} label="Second driver" others={all.filter(o => o.id !== a.id)} pick={choose(1)}/>{children}</div>

/** The two ratings above their blades, the first left, the second right. */
function Two({ a, b, va, vb, small }: { a: string; b: string; va: number | null | undefined; vb: number | null | undefined; small?: [string, string] }) {
  const side = (name: string, v: number | null | undefined, line: string | undefined, right: boolean) => <span className={`gap-3 flex items-center ${right ? 'flex-row-reverse text-right' : ''}`}><b className={`${THIN} text-[46px] upto-760:text-[36px]`}>{num(v)}</b>
    <span className="text-muted text-[12.5px] leading-[1.4]">{surname(name)}{line && <small className="block text-quiet text-[11.5px]">{line}</small>}</span></span>
  return <div className="flex justify-between gap-4">{side(a, va, small?.[0], false)}{side(b, vb, small?.[1], true)}</div>
}

/** Two drives of one Grand Prix: paired blades, and under each pair what the scores rest on, the first driver's first. */
function Drives({ x, y, line, tones }: { x: RatingRaceDriver; y: RatingRaceDriver; line: Line; tones: [CSSProperties, CSSProperties] }) {
  const a = scoresOf(x.categories), b = scoresOf(y.categories), why = (d: RatingRaceDriver, k: string) => { const c = d.categories.find(c => c.key === k); return c ? c.basis === 'none' ? c.detail : said(c) : '' }
  return <>
    <Two a={x.driver.name} b={y.driver.name} va={x.overall} vb={y.overall}/>
    <div className="mt-2"><Blades sets={[{ scores: a, tone: tones[0] }, { scores: b, tone: tones[1] }]} line={line} to={reach([a, b], line)} height={200} tips={k => ({ who: catName(k), rows: [[surname(x.driver.name), whole(a[k])], [surname(y.driver.name), whole(b[k])]], foot: `${line[k]} is an average drive in that car` })}/></div>
    <div className="mt-3 grid grid-cols-7 text-center text-[12px] leading-[1.4] upto-1000:hidden">{CATS.map(([k]) => <div key={k} className="px-2.5"><p>{why(x, k)}</p><p className="mt-1.5 text-muted">{why(y, k)}</p></div>)}</div>
    <dl className="mt-3 hidden upto-1000:block">{CATS.map(([k, label]) => <div key={k} className="py-2.5 border-t border-line text-[12.5px] leading-[1.45]"><dt className="font-[650]">{label}</dt><dd><b className="font-semibold">{surname(x.driver.name)}:</b> {why(x, k)}</dd><dd className="text-muted"><b className="font-semibold">{surname(y.driver.name)}:</b> {why(y, k)}</dd></div>)}</dl>
  </>
}

// ---- the season

type Row = RatingRace & { x?: RatingRaceDriver; y?: RatingRaceDriver; va: number | null; vb: number | null }

/** Two drivers' seasons of ratings side by side: the seven categories, who had the better drive in every race, and one race's reasons. */
export function HeadToHead({ sides, races, year, line }: { sides: Side[]; races: RatingRace[]; year: number; line: Line }) {
  const [ids, setIds] = useState<[string, string] | null>(null)
  const [view, setView] = useState<'Every rated race' | 'Both finished'>('Every rated race')
  const [open, setOpen] = useState<number | null>(null)
  const find = (id?: string) => sides.find(s => s.id === id)
  const a = find(ids?.[0]) ?? sides[0], b = find(ids?.[1]) ?? sides.find(s => s !== a)
  if (!a || !b) return null
  const tones = shades(a.team, b.team, year)
  const rows: Row[] = races.map(r => { const x = a.drives.get(r.round), y = b.drives.get(r.round)
    return { ...r, x, y, va: x?.rated ? x.overall : null, vb: y?.rated ? y.overall : null } })
  const both = rows.filter(r => r.va != null && r.vb != null), shared = view === 'Both finished'
  const won = (s: 1 | -1) => both.filter(r => ahead(r.va, r.vb, 2) === s).length, level = both.length - won(1) - won(-1)
  const words = (k: 'va' | 'vb') => { const of = (shared ? both : rows).filter(r => r[k] != null), best = of.reduce<Row | null>((p, r) => !p || r[k]! > p[k]! ? r : p, null)
    return best ? `best ${two(best[k]!)}, ${place(best.name)} GP · last five ${num(mean(of.slice(-5).map(r => r[k]!)))}` : '' }
  const overall = (s: Side, k: 'va' | 'vb') => shared ? mean(both.map(r => r[k]!)) : s.scores.overall ?? null
  // a category over the races both finished: the mean of the driver's scores there, as the season's mean is made
  const scores = (s: Side): Scores => shared ? Object.fromEntries(CATS.map(([k]) => [k, mean(both.map(r => s.drives.get(r.round)!.categories.find(c => c.key === k)?.score).filter((v): v is number => v != null))])) : s.scores
  const sa = scores(a), sb = scores(b), better = (k: Cat, s: 1 | -1) => both.filter(r => ahead(measured(r.x, k), measured(r.y, k), 0) === s).length
  const shown = both.find(r => r.round === open)
  const choose = (k: 0 | 1) => (id: string) => { const next: [string, string] = [a.id, b.id]; next[k] = id; setIds(next); setOpen(null) }
  return <Card className="min-w-0" eyebrow="Head to head" title={`${surname(a.name)} against ${surname(b.name)}`} table={sheet(shared ? both : rows, { Round: r => r.round, 'Grand Prix': r => r.name, [a.name]: r => r.va, [b.name]: r => r.vb })}
    actions={<Picks a={a} b={b} all={sides} choose={choose}><Segments label="Races" options={['Every rated race', 'Both finished'] as const} value={view} change={setView}/></Picks>}>
    <div className="mt-4 gap-x-14 gap-y-8 grid grid-cols-2 upto-1100:grid-cols-[minmax(0,1fr)]">
      <div className="min-w-0"><Two a={a.name} b={b.name} va={overall(a, 'va')} vb={overall(b, 'vb')} small={[words('va'), words('vb')]}/>
        <div className="mt-2"><Blades sets={[{ scores: sa, tone: tones[0] }, { scores: sb, tone: tones[1] }]} line={line} to={reach([sa, sb], line)} height={200}
          tips={k => ({ who: catName(k), rows: [[surname(a.name), whole(sa[k])], [surname(b.name), whole(sb[k])]], foot: both.length ? `better in ${better(k, 1)} and ${better(k, -1)} of the races both finished` : undefined })}/></div></div>
      <div className="min-w-0"><div className="flex justify-between items-end gap-4"><b className={`${THIN} text-[46px] upto-760:text-[36px]`}><span className="tint text-(--series)" style={tones[0]}>{won(1)}</span> – <span className="tint text-(--series)" style={tones[1]}>{won(-1)}</span></b>
        <p className="text-right text-muted text-[12.5px] leading-[1.45]">{both.length ? <>the better drive in the {both.length === 1 ? 'race' : `${both.length} races`}<br/>both finished{level > 0 && `, ${level === 1 ? 'one' : level} level`}</> : 'no race both finished'}</p></div>
        <Apart rows={rows} a={a} b={b} tones={tones} shared={shared} open={open} pick={r => setOpen(open === r ? null : r)}/></div>
    </div>
    {shown && <div className="mt-6 pt-5 border-t border-line"><p className="mb-3 text-[16px] font-[650]">{shown.name}<span className="text-muted font-normal"> · why each score, {surname(a.name)} first</span></p><Drives x={shown.x!} y={shown.y!} line={line} tones={tones}/></div>}
    <Method m={ratingsPair} lead={shown ? undefined : 'Click a race for the reasons side by side.'}/>
  </Card>
}

/** Race by race how far apart the two drives were: up when the first was better, down when the second was. */
function Apart({ rows, a, b, tones, shared, open, pick }: { rows: Row[]; a: Side; b: Side; tones: [CSSProperties, CSSProperties]; shared: boolean; open: number | null; pick: (round: number) => void }) {
  const gaps = rows.map(r => r.va != null && r.vb != null ? r.va - r.vb : null), most = Math.max(.3, ...gaps.map(g => Math.abs(g ?? 0))), H = 88
  const say = (v: number | null, e?: RatingRaceDriver) => v != null ? two(v) : !e ? 'not entered' : `not rated${e.status ? ` (${e.status.toLowerCase()})` : ''}`
  return <div className="mt-2 overflow-x-auto"><div style={{ minWidth: rows.length * 24 }}>
    <p className="text-muted text-[11.5px]">↑ {surname(a.name)} better</p>
    <div className="grid grid-flow-col auto-cols-[minmax(0,1fr)] relative"><i className="absolute inset-x-0 border-t border-ink opacity-50" style={{ top: H }}/>
      {rows.map((r, i) => { const g = gaps[i], w = ahead(r.va, r.vb, 2), h = Math.max(3, Math.abs(g ?? 0) / most * (H - 8))
        return <button key={r.round} type="button" disabled={g == null} aria-pressed={open === r.round} onClick={() => pick(r.round)} className={`px-[13%] rounded-[8px] enabled:cursor-pointer enabled:hover:bg-surface aria-pressed:bg-pressed ${g == null && shared ? 'opacity-35' : ''}`}
          {...tip({ who: place(r.name), side: `round ${r.round}`, duel: g == null ? undefined : { a: surname(a.name), b: surname(b.name), to: g / most, tones }, rows: [[surname(a.name), say(r.va, r.x)], [surname(b.name), say(r.vb, r.y)]], go: g == null ? undefined : 'compare this race' })}>
          <span className="block relative" style={{ height: H * 2 }}>{g == null ? <i className="absolute left-1/2 -ml-0.75 size-1.5 rounded-full bg-quiet" style={{ top: H - 3 }}/>
            : <i className="tint absolute inset-x-0 rounded-[4px] bg-(--series)" style={{ ...tones[w < 0 ? 1 : 0], height: h, top: w < 0 ? H : H - h }}/>}</span></button> })}</div>
    <p className="text-muted text-[11.5px]">↓ {surname(b.name)} better</p>
    <div className="mt-1.5 grid grid-flow-col auto-cols-[minmax(0,1fr)] text-center text-[10px] font-[650]">{rows.map(r => <span key={r.round} className={open === r.round ? 'text-ink' : 'text-muted'}>{r.circuit_code}</span>)}</div>
  </div></div>
}

// ---- one race

/** One Grand Prix: any two of its rated drivers side by side. */
export function RaceHeadToHead({ drivers, race, year, line }: { drivers: RatingRaceDriver[]; race: RatingRace; year: number; line: Line }) {
  const [ids, setIds] = useState<[string, string] | null>(null)
  const find = (id?: string) => drivers.find(d => d.driver.id === id)
  const a = find(ids?.[0]) ?? drivers[0], b = find(ids?.[1]) ?? drivers.find(d => d !== a)
  if (!a || !b) return null
  const choose = (k: 0 | 1) => (id: string) => { const next: [string, string] = [a.driver.id, b.driver.id]; next[k] = id; setIds(next) }
  return <Card className="min-w-0" eyebrow="Head to head" title={`${surname(a.driver.name)} against ${surname(b.driver.name)}`} table={sheet(CATS, { Category: ([, label]) => label, ...Object.fromEntries([a, b].flatMap(d => [[d.driver.name, ([k]: typeof CATS[number]) => d.categories.find(c => c.key === k)?.score], [`${d.driver.name}, why`, ([k]: typeof CATS[number]) => d.categories.find(c => c.key === k)?.detail]])) })}
    actions={<Picks a={a.driver} b={b.driver} all={drivers.map(d => d.driver)} choose={choose}/>}>
    <div className="mt-4"><Drives x={a} y={b} line={line} tones={shades(a.team.name, b.team.name, year)}/></div>
    <Method m={ratingsPair} lead={`Under each pair: what the scores rest on, ${surname(a.driver.name)} first.`}/>
  </Card>
}
