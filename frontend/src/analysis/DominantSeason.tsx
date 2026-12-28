import { useId, useState, type ReactNode } from 'react'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import type { DominantCars } from '../api/types/dominant-cars'
import type { SeasonDominantCar as Season } from '../api/types/season-dominant-car'
import { ChampionshipPicker } from '../championship/ChampionshipPicker'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { raceCode } from '../championship/season'
import { dominantSeason } from '../methods/car'
import { seasonRaces, shortName } from '../seasons/shared'
import { sheet } from '../share/sheet'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { ErrorState, Loading } from '../ui/States'
import { tip } from '../ui/tip'
import { useWidth } from '../ui/width'
import { NO_QUALIFYING, paint, teamIn, times } from './DominantCars'
import { RaceCar } from './RaceCar'

const VIEWS = ['Both', 'Qualifying', 'Race'] as const
type View = typeof VIEWS[number]
const key = (v: View) => v.toLowerCase() as 'both' | 'qualifying' | 'race'

/** One season race by race: each car behind the best one, the leader's clear road, and whose car was best every weekend. */
export function SeasonCard({ d, season, setSeason }: { d: DominantCars; season: number; setSeason: (y: number) => void }) {
  const [view, setView] = useState<View>('Both')
  const row = d.seasons.find(s => s.season === season)!, onlyRace = !row.qualifying, asked: View = onlyRace ? 'Race' : view
  const got = useApi(signal => api.dominantSeason(season, key(asked), signal), [season, asked])
  const races = useApi(signal => seasonRaces(season, signal), [season])
  const x = got.status === 'ok' ? got.data : null, name = (t: { name: string }) => teamIn(t, x?.season ?? season)
  const codes = new Map(races.status === 'ok' ? races.data.races.map(r => [r.event.event_key, raceCode(r.event)] as const) : [])
  const own = x && d.seasons.find(s => s.season === x.season)!
  const climb = x?.facts.climb, coming = x && climb && climb.team.id !== x.car.id && climb.x >= 1.5 ? `, ${name(climb.team)} coming` : ''
  const title = x && own ? `${x.season}: ${name(x.car)} ${own.lead.x >= 1 ? 'out on its own' : own.lead.x >= .4 ? 'ahead' : 'by a whisker'}${coming}` : `${season}, race by race`
  return <div id="dominant-season" className="scroll-mt-24"><Card eyebrow="The season as it happened" title={title}
    actions={<><Segments label="Session" options={VIEWS} value={asked} change={setView} off={onlyRace ? { Both: NO_QUALIFYING, Qualifying: NO_QUALIFYING } : undefined}/>
      <span className="analysis-pickers [&_.round-options]:right-0 [&_.round-options]:left-auto upto-700:[&_.round-options]:left-0 upto-700:[&_.round-options]:right-auto"><span className="season-pick"><ChampionshipPicker docked={false} label="Season" caption={`Season ${season}`} value={String(season)} options={[...d.seasons].reverse().map(s => ({ id: String(s.season), label: String(s.season) }))} onChange={k => setSeason(Number(k))}/></span></span></>}
    table={sheet(x ? x.races.flatMap((r, i) => x.cars.map(c => ({ r, c, i }))) : [], { Round: r => r.r.round, Race: r => r.r.name, Car: r => name(r.c.team), 'Behind the best car that weekend (usual teammate gaps)': r => r.c.behind[r.i], 'Behind the best on the line': r => r.c.line[r.i] })}>
    {got.status === 'error' ? <ErrorState message="This season could not be loaded." retry={() => location.reload()}/> : !x ? <Loading shape="lines"/> : <>
      <div className="mb-4.5 grid grid-cols-4 gap-2.5 upto-1000:grid-cols-2">
        <Fact label="Best car" big={`${x.facts.best} of ${x.facts.measured}`} text={`weekends for ${name(x.car)}`} tint={colour(x.car.name, x.season)}/>
        <Fact label="Most alone" big={x.facts.alone ? times(x.facts.alone.x) : '–'} text={x.facts.alone ? `clear at the ${shortName(x.facts.alone.name)}` : 'never the best car on a single weekend'}/>
        <Fact label="Beaten" big={x.facts.beaten ? shortName(x.facts.beaten.name) : 'Never'} text={x.facts.beaten ? `${name(x.facts.beaten.by)} was better by ${times(x.facts.beaten.x)}` : 'nobody had a better car'}/>
        <Fact label="Biggest climb" big={climb ? '+' + times(climb.x) : '–'} text={climb ? `${name(climb.team)}, first race to last` : 'no car gained on the best'}/>
      </div>
      <Curve x={x} codes={codes} stale={got.status === 'ok' && !!got.stale}/></>}
    <Method m={dominantSeason} lead="The coloured area is the best car’s clear road. The strip shows whose car was the best that weekend." notes={[
      x && x.races.some(r => !r.best) && ['Grey weekends', `${x.races.filter(r => !r.best).map(r => shortName(r.name)).join(', ')}: no figure, because of rain or because too few cars could be compared.`],
      onlyRace && ['Race only', NO_QUALIFYING], row.as_driven && ['Cars as driven', 'Too few drivers can be compared through teammates to take them all out of the figures this season, so good drivers still help their car.'],
      ['The line and the strip can differ', 'One weekend is one sample: the line follows the season, so a single odd weekend shows in the strip and in its dot, but hardly bends the line.']]}/>
  </Card></div>
}

const Fact = ({ label, big, text, tint }: { label: string; big: ReactNode; text: string; tint?: React.CSSProperties }) => <div style={tint}
  className={`rounded-[16px] border px-4.25 py-3.75 min-w-0 ${tint ? 'tint border-[color-mix(in_srgb,var(--series)_60%,transparent)] bg-[linear-gradient(150deg,color-mix(in_srgb,var(--series)_40%,transparent),var(--surface-2))]' : 'border-line bg-surface-2'}`}>
  <p className="eyebrow">{label}</p><p className="mt-2.25 mb-1.5 truncate text-[32px] font-[250] leading-tight tracking-[-.04em] tabular-nums upto-700:text-[25px]">{big}</p><p className="text-muted text-[13.5px]">{text}</p></div>

/** Steps between two Grands Prix at which the curves are worked out. */
const FINE = 12
const ease = (a: number, b: number, f: number) => a + (b - a) * f * f * (3 - 2 * f)

function Curve({ x, codes, stale }: { x: Season; codes: Map<string, string>; stale: boolean }) {
  const [el, W] = useWidth<HTMLDivElement>(280, 1500, 2), id = 'dom' + useId().replace(/[^a-zA-Z0-9]/g, '')
  const n = x.races.length, phone = W < 640, L = phone ? 28 : 62, R = phone ? 12 : 178, T = 22
  /** The line of a car at a point of the season; null outside the races it has one for. */
  const on = (line: (number | null)[], t: number) => { const i = Math.min(n - 2, Math.floor(t)), a = line[i], b = line[i + 1], f = t - i
    return f === 0 ? a : f === 1 ? b : a == null || b == null ? null : ease(a, b, f) }
  const ts = Array.from({ length: (n - 1) * FINE + 1 }, (_, i) => i / FINE)
  const lead = ts.map(t => x.cars.map(c => ({ c, v: on(c.line, t) })).filter((r): r is { c: Season['cars'][number]; v: number } => r.v != null).sort((a, b) => a.v - b.v))
  const leaders = new Set(lead.map(l => l[0]?.c.team.id)), climb = x.facts.climb
  // drawn in full: every car that led, the season's three best and the one that gained most
  const big = x.cars.filter((c, i) => leaders.has(c.team.id) || i < 3 || c.team.id === climb?.team.id)
  const deep = Math.min(5, Math.max(2, ...big.flatMap(c => c.line.map(v => v ?? 0)))) + .15, U = (phone ? 200 : 232) / deep, base = T + deep * U, H = base + 48
  const X = (i: number) => L + (W - L - R) * i / Math.max(1, n - 1), Y = (v: number) => T + v * U, name = (t: { name: string }) => teamIn(t, x.season)
  const path = (line: (number | null)[]) => { let out = '', pen = false
    for (const t of ts) { const v = on(line, t); if (v == null) { pen = false; continue } out += `${pen ? 'L' : 'M'}${X(t).toFixed(1)} ${Y(v).toFixed(1)}`; pen = true }
    return out }
  const areas: { who: Season['cars'][number]; a: number; b: number }[] = []
  lead.forEach((l, i) => { if (l.length < 2) return; const last = areas[areas.length - 1]; if (last && last.who.team.id === l[0].c.team.id && last.b >= i - 1) last.b = i; else { if (last && last.b === i - 1) last.b = i; areas.push({ who: l[0].c, a: i, b: i }) } })
  // the names at the end of the lines, apart from each other
  let low = -99
  const ends = big.map(c => ({ c, v: [...c.line].reverse().find(v => v != null) ?? null })).filter((e): e is { c: Season['cars'][number]; v: number } => e.v != null).sort((a, b) => a.v - b.v)
    .map(e => { low = Math.max(Math.min(Y(e.v), base), low + 30); return { ...e, y: low } })
  const over = ends.length ? Math.max(0, ends[ends.length - 1].y - base) : 0
  const widest = areas.map(a => ({ ...a, room: Math.max(...lead.slice(a.a, a.b + 1).map(l => l[1]?.v ?? 0)) })).sort((a, b) => (b.b - b.a) * b.room - (a.b - a.a) * a.room)[0]
  const spot = widest && (widest.b - widest.a) / FINE * (W - L - R) / Math.max(1, n - 1) > 110 && widest.room * U > 34 ? (() => { let best = widest.a, most = 0
    for (let i = widest.a; i <= widest.b; i++) { const v = Math.min(...lead.slice(Math.max(0, i - 8), i + 9).map(l => l[1]?.v ?? 0)); if (v > most) { most = v; best = i } } return { t: ts[best], v: most } })() : null
  const jump = climb && climb.jump >= .8 ? x.races.findIndex(r => r.event_key === climb.jump_at) : -1, jumped = jump >= 0 ? x.cars.find(c => c.team.id === climb!.team.id)!.line[jump] : null
  const every = Math.ceil(n / (phone ? 8 : 30)), box = Math.min(40, (W - L - R) / Math.max(1, n - 1) * .82)
  return <div ref={el} className={stale ? 'opacity-55' : ''}>
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} className="block [&_text]:fill-muted [&_text]:text-[11.5px]" role="img" aria-label={`Every car behind the best one through ${x.season}`}>
      <defs><clipPath id={id}><rect x={L - 8} y={T - 6} width={W - L - R + 16} height={base - T + 8}/></clipPath></defs>
      {Array.from({ length: Math.floor(deep) }, (_, i) => i + 1).map(v => <g key={v}><path d={`M${L} ${Y(v)}H${W - R}`} className="stroke-line"/><text x={L - 9} y={Y(v) + 4} textAnchor="end">{v}×</text></g>)}
      <g clipPath={`url(#${id})`}>
        {areas.map(({ who, a, b }) => { const cut = lead.slice(a, b + 1).map((l, i) => ({ t: ts[a + i], mine: l.find(r => r.c === who)?.v ?? 0, next: l.find(r => r.c !== who)?.v ?? 0 }))
          return <g key={who.team.id + a} {...paint(who.team.name, x.season)}>
            <defs><linearGradient id={`${id}-${a}`} gradientUnits="userSpaceOnUse" x1="0" y1={T} x2="0" y2={T + Math.min(deep, 2.4) * U}><stop style={{ stopColor: 'var(--series)' }} stopOpacity=".62"/><stop offset="1" style={{ stopColor: 'var(--series)' }} stopOpacity=".12"/></linearGradient></defs>
            <path d={`M${cut.map(p => `${X(p.t).toFixed(1)} ${Y(Math.min(p.mine, p.next)).toFixed(1)}`).join('L')}L${[...cut].reverse().map(p => `${X(p.t).toFixed(1)} ${Y(Math.max(p.mine, p.next)).toFixed(1)}`).join('L')}Z`} fill={`url(#${id}-${a})`}/></g> })}
        {x.cars.filter(c => !big.includes(c)).map(c => <path key={c.team.id} d={path(c.line)} className="fill-none stroke-ink-20" strokeWidth="1.3"/>)}
        {[...big].reverse().map(c => { const strong = c.team.id === x.car.id || c.team.id === climb?.team.id || leaders.has(c.team.id)
          return <g key={c.team.id} {...paint(c.team.name, x.season)}><path d={path(c.line)} className="fill-none stroke-(--series)" strokeWidth={strong ? 3.4 : 2} strokeOpacity={strong ? 1 : .8} strokeLinejoin="round"/>
            {c.behind.map((v, i) => v != null && v <= deep && <circle key={i} cx={X(i)} cy={Y(v)} r="2.3" className="fill-(--series)" fillOpacity=".55"/>)}</g> })}
      </g>
      {spot && <text x={Math.max(L + 48, Math.min(W - R - 48, X(spot.t)))} y={Y(spot.v / 2) + 5} textAnchor="middle" className="pointer-events-none [&&]:fill-ink font-[650] [&&]:text-[14px]">clear road</text>}
      {jumped != null && jumped < deep && !phone && <g {...paint(climb!.team.name, x.season)}><circle cx={X(jump)} cy={Y(jumped)} r="6" className="fill-(--series) stroke-ink" strokeWidth="2"/>
        <text x={X(jump) > W - R - 270 ? W - R - 8 : X(jump) + 12} y={Math.min(Y(jumped) + 26, base - 6)} textAnchor={X(jump) > W - R - 270 ? 'end' : 'start'} className="[&&]:fill-ink font-[650] [&&]:text-[12.5px] [paint-order:stroke] stroke-canvas stroke-[3px]">{name(climb!.team)} gains {times(climb!.jump)} in two weekends</text></g>}
      {x.races.map((r, i) => { const cars = x.cars.map(c => ({ c, v: c.behind[i] })).filter((c): c is { c: Season['cars'][number]; v: number } => c.v != null).sort((a, b) => a.v - b.v)
        return <g key={r.event_key} {...(r.best ? paint(r.best.name, x.season) : {})} {...tip(r.best ? { who: r.name, side: `Round ${r.round}`, big: name(r.best), say: `the best car, ${times(r.clear!)} clear`, rows: cars.slice(1, 5).map(c => [name(c.c.team), times(c.v) + ' behind'] as const) } : { who: r.name, why: 'No figure this weekend: rain, or too few cars to compare.' })}>
          <rect x={X(i) - box / 2 - 1} y={T - 6} width={box + 2} height={H - T} className="fill-transparent hover:fill-ink-6" rx="6"/>
          <rect x={X(i) - box / 2} y={base + 10} width={box} height="8" rx="3" className={r.best ? 'fill-(--series)' : 'fill-ink-14'}/>
          {i % every === 0 && <text x={X(i)} y={base + 37} textAnchor="middle">{codes.get(r.event_key) ?? r.round}</text>}</g> })}
      {!phone && ends.map(e => <g key={e.c.team.id} {...paint(e.c.team.name, x.season)}><g transform={`translate(${W - R + 80} ${e.y - over}) scale(.52)`}><RaceCar season={x.season}/></g>
        <text x={W - R + 88} y={e.y - over + 4} className="[&&]:fill-ink font-[650] [&&]:text-[12.5px]">{name(e.c.team)}</text></g>)}
    </svg>
    {phone && <p className="mt-2.5 flex flex-wrap gap-x-3.5 gap-y-1.5 text-[12.5px]">{ends.map(e => <span key={e.c.team.id} className="tint flex items-center gap-1.5" style={colour(e.c.team.name, x.season)}><i className="h-1 w-3.5 rounded-full bg-(--series)"/>{name(e.c.team)}</span>)}</p>}
  </div>
}
