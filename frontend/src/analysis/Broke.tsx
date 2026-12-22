import { useState, type CSSProperties, type ReactNode } from 'react'
import { Link } from 'react-router'
import type { ReliabilityCar, SeasonReliability } from '../api/types/season-reliability'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { Card } from '../ui/Card'
import { CarTop, INSIDE, type Lit } from '../ui/CarTop'
import { Empty } from '../ui/States'
import { tip } from '../ui/tip'
import { GROUPS, Legend, percent, share, type Group } from './breakdowns'
import type { Sheet } from '../share/sheet'
import { count } from './Tyre'

export type Out = { car: ReliabilityCar; team: string; engine: string; at: number }
/** "after 41 laps", "before the start" */
export const when = (c: ReliabilityCar) => !c.started ? 'before the start' : c.laps ? `after ${count(c.laps, 'lap')}` : 'on the first lap'

/** Every car of the season that broke down, race by race and in the order they stopped. */
export const outOf = (d: SeasonReliability): Out[] => d.makers.flatMap(m => m.teams.flatMap(t => t.rounds.flatMap((cars, at) => cars.flatMap(car => car?.outcome === 'broke' ? [{ car, team: t.team.name, engine: m.engine.name, at }] : []))))
  .sort((a, b) => a.at - b.at || Number(a.car.started) - Number(b.car.started) || a.car.laps - b.car.laps || a.car.driver.name.localeCompare(b.car.driver.name))
const zoneOf = (part: string) => INSIDE.find(z => z.parts.includes(part))
const tallied = (list: Out[]) => [...list.reduce((m, x) => m.set(x.car.part, (m.get(x.car.part) ?? 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1])
const words = (list: [string, number][]) => { const more = list.filter(x => x[1] > 1).map(([p, n]) => `${p.toLowerCase()} ${n}`), once = list.filter(x => x[1] === 1).map(x => x[0].toLowerCase())
  return [...more, ...once.length ? [`${more.length ? 'and once each ' : ''}${once.join(', ')}`] : []].join(', ') }

/** What broke on the car and where it sits, over a season or in one race: one design for both. */
export function BrokeCard({ d, round, title, table, children, foot }: { d: SeasonReliability; round?: number; title: string; table?: (() => Sheet) | false; children?: ReactNode; foot: ReactNode }) {
  const [asked, setAsked] = useState(''), all = outOf(d), at = d.rounds.findIndex(r => r.round === round), one = at >= 0, list = one ? all.filter(x => x.at === at) : all
  const of = (id: string) => list.filter(x => zoneOf(x.car.part)?.id === id), most = Math.max(1, ...INSIDE.map(z => of(z.id).length)), before = (id: string) => d.parts.filter(p => zoneOf(p.part)?.id === id).reduce((a, p) => a + p.before, 0)
  const lit = new Map(INSIDE.flatMap((z): [string, Lit][] => { const x = of(z.id); if (!x.length) return []; const parts = tallied(x)
    return [[z.id, { colour: GROUPS[x[0].car.group as Group].tone, strength: one ? 1 : x.length / most, value: x.length, tip: { who: z.name, big: count(x.length, 'car'), say: 'stopped by it', rows: parts.length > 1 ? parts : undefined, foot: one ? undefined : `${before(z.id) || 'none'} in ${d.season - 1}`, go: one ? undefined : 'see who' } }]] }))
  const picked = !one && lit.has(asked) ? asked : '', off = list.filter(x => !zoneOf(x.car.part)), race = d.rounds[at], tallest = Math.max(1, ...d.rounds.map((_, i) => all.filter(x => x.at === i).length))
  return <Card className="champ-full" eyebrow={`Reliability · ${race?.name ?? `${d.season} season`}`} title={title} table={table}>
    <div className="mt-2 gap-10 grid grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] items-center [&&]:upto-1100:grid-cols-[minmax(0,1fr)] [&&]:upto-1100:gap-6">
      <div><CarTop zones={INSIDE} lit={lit} picked={picked || undefined} pick={one ? undefined : id => setAsked(id === asked ? '' : id)} label={`${title}: ${[...lit].map(([id, l]) => `${INSIDE.find(z => z.id === id)!.name} ${l.value}`).join(', ') || 'no part broke'}`}/>
        <Legend className="mt-3"/>
        {off.length > 0 && <p className="mt-2 text-muted text-[12.5px]">Not on the drawing: <span className="text-ink">{words(tallied(off))}</span></p>}</div>
      {picked ? <Stopped d={d} list={of(picked)} name={INSIDE.find(z => z.id === picked)!.name} tone={lit.get(picked)!.colour} close={() => setAsked('')}/> : children}
    </div>
    <h3 className="mt-7 mb-3 text-[15.5px] font-bold">Race by race <span className="ml-1 text-muted text-[13px] font-normal">one block for every car that broke down</span></h3>
    <div className="gap-1.75 grid grid-cols-[repeat(var(--n),minmax(0,1fr))] items-end upto-700:gap-0.75" style={{ '--n': d.rounds.length } as CSSProperties}>{d.rounds.map((r, i) => { const x = all.filter(o => o.at === i && (!picked || zoneOf(o.car.part)?.id === picked)), here = i === at
      return <Link key={r.round} to={`/analysis/${d.season}/reliability?race=${r.round}`} aria-current={here || undefined} aria-label={`${r.name}: ${count(x.length, 'breakdown')}`}
        {...tip({ who: r.name, big: count(x.length, 'breakdown'), rows: x.slice(0, 8).map(o => [o.car.driver.name, o.car.cause, GROUPS[o.car.group as Group].tone] as const), go: here ? undefined : 'open the race' })}
        className={`group grid content-end text-center text-[12px] text-muted aria-[current]:text-ink aria-[current]:font-bold ${one && !here ? 'opacity-32 transition-opacity hover:opacity-85' : ''}`} style={{ minHeight: `${tallest * 17 + 44}px` }}>
        <b className={`mb-1 tabular-nums ${x.length ? 'text-ink' : 'text-quiet font-medium'}`}>{x.length || (picked ? '' : '0')}</b>
        <span className="gap-0.75 grid">{[...x].reverse().map((o, k) => <i key={k} className={`h-3.5 rounded-[5px] transition-[filter] group-hover:brightness-115 upto-700:rounded-[3px] ${GROUPS[o.car.group as Group].fill}`}/>)}</span>
        <span className="mt-2 text-[11.5px] group-hover:text-ink upto-700:text-[9.5px]"><span className="upto-700:hidden">{r.code}</span><span className="hidden upto-700:inline">{r.round}</span></span></Link> })}</div>
    {foot}
  </Card>
}

/** The cars one part stopped. */
function Stopped({ d, list, name, tone, close }: { d: SeasonReliability; list: Out[]; name: string; tone: string; close: () => void }) {
  return <div className="self-start"><p className="gap-3 flex items-end justify-between"><span><small className="eyebrow block">Stopped by</small><b className="text-[25px] font-[720] tracking-[-.03em]">{name}</b></span>
    <span><b className="text-[44px] font-[200] tracking-[-.05em] leading-none" style={{ color: tone }}>{list.length}</b><small className="ml-1.5 text-muted text-[13px]">{list.length === 1 ? 'car' : 'cars'}</small></span></p>
    <ul className="mt-3 max-h-84 overflow-y-auto [scrollbar-width:thin]">{list.map((x, i) => <li key={i} className="tint py-2 gap-2.5 grid grid-cols-[4px_minmax(0,1fr)_auto] items-center border-t border-line text-[13.5px]" style={colour(x.team, d.season)}><i className="h-7 rounded-[2px] bg-(--series)"/>
      <span className="min-w-0"><b className="font-[650]">{x.car.driver.name}</b><small className="block truncate text-muted text-[12px]">{teamDisplayName(x.team, d.season)}{x.car.cause !== name ? ` · ${x.car.cause}` : ''}</small></span>
      <Link to={`/analysis/${d.season}/reliability?race=${d.rounds[x.at].round}`} className="text-right hover:underline">{d.rounds[x.at].code}<small className="block text-muted text-[12px]">{when(x.car)}</small></Link></li>)}</ul>
    <button type="button" onClick={close} className="mt-2 text-muted text-[13px] font-semibold cursor-pointer hover:text-ink">Back to the seasons</button></div>
}

/** The season's share of breakdowns beside the other seasons'. */
export function SeasonsSide({ d }: { d: SeasonReliability }) {
  const rank = !d.rank ? '' : d.rank_since ? `, the ${d.rank} since ${d.rank_since}` : `, ${d.rank === 'most' ? 'more' : 'fewer'} than in any season before`, max = Math.max(...d.seasons.map(s => share(s.count)), 1)
  return <div><p className="eyebrow">Share of starts that ended in a breakdown</p>
    <p className="mt-1 text-muted text-[14.5px]"><b className="text-ink text-[60px] font-[200] tracking-[-.06em] leading-none tabular-nums">{share(d.count).toFixed(1)}</b> % in {d.season}{rank}</p>
    <div className="mt-4 gap-2 grid grid-cols-[repeat(var(--n),minmax(0,1fr))] h-48 upto-700:gap-1.25" style={{ '--n': d.seasons.length } as CSSProperties}>{d.seasons.map(s => <Link key={s.season} to={`/analysis/${s.season}/reliability`} aria-current={s.season === d.season || undefined} aria-label={`${s.season}: ${percent(s.count)}`}
      {...tip({ who: String(s.season), big: percent(s.count), say: 'of starts ended in a breakdown', rows: (Object.keys(GROUPS) as Group[]).filter(g => s.count[g]).map(g => [GROUPS[g].label, s.count[g], GROUPS[g].tone] as const), foot: `${s.count.broke} in ${s.count.starts} starts`, go: s.season === d.season ? undefined : 'open the season' })}
      className="group flex flex-col justify-end text-center text-muted text-[12px] tabular-nums aria-[current]:text-ink aria-[current]:font-bold hover:text-ink"><span>{share(s.count).toFixed(1)}</span>
      <i className="mt-1 rounded-[7px] bg-ink-9 transition-colors group-hover:bg-ink-20 group-aria-[current]:bg-[#f0b429]" style={{ height: `${share(s.count) / max * 74}%` }}/><span className="mt-1.5 text-[11.5px] upto-700:text-[10px]">{s.season}</span></Link>)}</div></div>
}

/** The cars that stopped in one race: how far each came, and what the race says about the others. */
export function RaceSide({ d, round }: { d: SeasonReliability; round: number }) {
  const at = d.rounds.findIndex(r => r.round === round), all = outOf(d), out = all.filter(x => x.at === at), cars = d.makers.flatMap(m => m.teams.flatMap(t => t.rounds[at].filter(c => c != null)))
  const laps = Math.max(1, ...cars.map(c => c.laps)), only = out.length === 1, crashed = cars.filter(c => c.outcome === 'crash').length, ran = cars.filter(c => c.outcome === 'ran').length
  const again = (x: Out) => all.filter(o => o.team === x.team && o.car.part === x.car.part).length
  const fact = (label: string, value: string) => <p className="py-1.25 gap-3 flex justify-between text-[13.5px]"><span className="text-muted">{label}</span><b className="font-[650]">{value}</b></p>
  return <div>
    {!out.length ? <Empty>Every car that stopped did so for another reason.</Empty> : <ul className={only ? '' : 'gap-3.5 grid'}>{out.map((x, i) => { const c = x.car, to = c.laps / laps * 100, team = teamDisplayName(x.team, d.season)
      return <li key={i} className="tint" style={colour(x.team, d.season)} {...tip({ who: c.driver.name, side: team, big: c.cause, say: when(c), foot: `${team} · ${x.car.part.toLowerCase()} this season: ${count(again(x), 'time')}` })}>
        {only && <p className="eyebrow">{c.started && c.laps ? `It stopped after ${c.laps} of ${laps} laps` : `It stopped ${when(c)}`}</p>}
        <p className={only ? 'mt-1.5' : 'gap-2.5 flex items-baseline'}><b className={only ? 'block text-[28px] font-[720] tracking-[-.03em]' : 'text-[14.5px] font-[680]'}>{c.driver.name}</b>
          <span className="text-muted text-[13px]">{team} · <span style={{ color: GROUPS[c.group as Group].tone }} className="font-[650]">{c.cause}</span></span>{!only && <span className="ml-auto text-muted text-[12px] whitespace-nowrap">{c.started ? c.laps ? `lap ${c.laps}` : 'first lap' : 'before the start'}</span>}</p>
        <span className={`relative block h-1.75 rounded-pill bg-ink-9 ${only ? 'mt-6' : 'mt-1.5'}`}><i className="absolute inset-y-0 left-0 rounded-pill bg-[linear-gradient(90deg,color-mix(in_srgb,var(--series)_25%,transparent),var(--series))]" style={{ width: `${to}%` }}/>
          <i className={`absolute top-1/2 -translate-1/2 rounded-circle bg-(--series) border-2 border-white ${only ? 'size-4.5' : 'size-3'}`} style={{ left: `${to}%` }}/></span>
        {only && <p className="mt-2.5 flex justify-between text-muted text-[12px]"><span>start</span><span>flag, lap {laps}</span></p>}</li> })}</ul>}
    <div className="mt-5 pt-3 border-t border-line">
      {only && fact(`${teamDisplayName(out[0].team, d.season)}: ${out[0].car.part.toLowerCase()} this season`, count(again(out[0]), 'breakdown'))}
      {fact('Kept running', `${ran} of ${count(cars.length, 'car')}`)}{crashed > 0 && fact('Out by accident, not counted', count(crashed, 'car'))}</div>
  </div>
}
