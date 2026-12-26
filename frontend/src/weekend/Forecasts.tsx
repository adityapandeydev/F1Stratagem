import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { ApiError, getJson } from '../api/client'
import type { TitleChances } from '../api/types/title-chances'
import type { Chances, Driver, Moment, WeekendForecast } from '../api/types/weekend-forecast'
import { Segments } from '../championship/Segments'
import { colour, titleDecided } from '../championship/standings'
import { poleForecast, raceForecast, titleForecast } from '../methods/other'
import { sheet } from '../share/sheet'
import { inkOn, teamDisplayName } from '../theme/teamColours'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { dayTime } from '../ui/time'
import { tip } from '../ui/tip'
import { useNow } from './live'
import type { Shades } from './shades'

/** "23", "0.4", "<0.1": a chance in percent, without the sign. */
export const percent = (p: number, digits = p < .01 ? 1 : 0) => p > 0 && p < .001 ? '<0.1' : (p * 100).toFixed(p === 0 ? 0 : digits)
/** A title chance: "over 99" until the title is decided, however often the simulated seasons end the same way. */
const titlePercent = (p: number, decided: boolean, digits?: number) => !decided && p > .99 ? 'over 99' : percent(p, digits)
const family = (name: string) => name.split(' ').slice(1).join(' ') || name

/** Asked for again every minute: a new forecast appears by itself. What is on screen stays until the new one is there; null = none yet. */
function useFresh<T>(url: string | null): T | null | undefined {
  const [got, setGot] = useState<{ url: string; data: T | null }>(), minute = Math.floor(useNow(5000) / 60_000)
  useEffect(() => {
    if (!url) return
    const ctl = new AbortController()
    getJson<T>(url, ctl.signal).then(data => setGot({ url, data }), e => { if (!ctl.signal.aborted && e instanceof ApiError && e.status === 404) setGot({ url, data: null }) })
    return () => ctl.abort()
  }, [url, minute])
  return got?.url === url ? got?.data : undefined
}
export const useForecast = (season?: number, round?: number | null) => useFresh<WeekendForecast>(season && round ? `/api/v1/seasons/${season}/rounds/${round}/forecast` : null)
export const useTitleChances = (season?: number) => useFresh<TitleChances>(season ? `/api/v1/seasons/${season}/title-chances` : null)

type Sky = 'Dry' | 'Rain'
/** One version of a forecast; the one to be expected unless another is chosen. */
const versionOf = (m: Moment | undefined, sky?: Sky) => m && ((sky ? sky === 'Rain' : m.expected === 'wet') ? m.wet ?? m.dry : m.dry ?? m.wet)
export const latest = (list?: Moment[]) => list?.findLast(m => m.state === 'made')
/** The drivers of the newest forecast, the likeliest winner (or pole) first; what the session strip shows. */
export const favourites = (f: WeekendForecast | null | undefined, kind: 'race' | 'qualifying') => {
  const m = latest(f?.[kind]), v = versionOf(m)
  return m && v ? { moment: m, rows: v.drivers.map(c => ({ ...c, driver: f!.drivers.find(d => d.id === c.id)! })) } : null
}

/** Both of a driver's colours for the page's two themes, and the ink that reads on them. */
function paint(d: { team: string; code: string }, season: number, shades: Shades): CSSProperties {
  const step = shades(d.code)
  return { ...colour(d.team, season, step), '--ink-dark': inkOn(d.team, season, 'dark', step), '--ink-light': inkOn(d.team, season, 'light', step) } as CSSProperties
}
const INK = 'text-(color:--ink-dark) light:text-(color:--ink-light)'

const Waiting = ({ children, below }: { children: ReactNode; below?: boolean }) => <p className={`absolute inset-x-0 bottom-0 ${below ? 'top-14' : 'top-0'} px-6 grid place-items-center text-center`}><span className="px-5 py-3 rounded-[14px] border border-line bg-canvas/85 text-muted text-[14px] max-w-[52ch] text-balance">{children}</span></p>

const issued = (m: Moment) => m.route === 'pre_weekend' ? 'Issued before the weekend' : m.route === 'after_grid' ? 'Issued with the final grid' : `Issued after ${/^FP/.test(m.short) ? m.short : m.short.toLowerCase()}`
const when = (m: Moment) => m.route === 'pre_weekend' ? 'Before the weekend' : m.route === 'after_grid' ? 'Final grid' : `After ${/^FP/.test(m.short) ? m.short : m.short.toLowerCase()}`

const ZONES = [['Win', 1, 'text-[#ffd66b] light:text-[#8a6d00]', 'bg-ink/8'], ['Podium', 2, '', 'bg-ink/5'], ['Points', 7, '', 'bg-ink/3'], ['No points', 99, '', '']] as const
/** The share of the towers' area a driver's likeliest place takes. */
const HIGH = 72

/** Dry or rain, where the two differ. */
const SkyChoice = ({ m, sky, set }: { m: Moment; sky?: Sky; set: (s: Sky) => void }) => m.dry && m.wet
  ? <Segments label="Weather" options={['Dry', 'Rain'] as const} value={sky ?? (m.expected === 'wet' ? 'Rain' : 'Dry')} change={set}/> : null

/** How the race could end: every driver's chance of every place, at every moment a forecast was made. `now`: the places right now. */
export function RaceForecast({ day, forecast, shades, season, now, started }: { day: string; forecast?: WeekendForecast | null; shades: Shades; season: number; now: Map<string, number>; started: boolean }) {
  const [tab, setTab] = useState<'Probabilities' | 'Expected points'>('Probabilities'), [sky, setSky] = useState<Sky>(), [picked, setPicked] = useState<string>(), [all, setAll] = useState(false)
  const newest = latest(forecast?.race), m = forecast?.race.find(x => x.route === picked && x.state === 'made') ?? newest, v = versionOf(m, sky)
  if (!m || !v) return <EmptyRace day={day} missed={forecast?.race.filter(x => x.state === 'missed') ?? []}/>
  const who = new Map(forecast!.drivers.map(d => [d.id, d])), field = v.drivers.length, rows = all ? v.drivers : v.drivers.slice(0, 10)
  const top = Math.max(...v.drivers.flatMap(d => d.places)), points = tab === 'Expected points' ? [...v.drivers].sort((a, b) => b.points! - a.points!).slice(0, all ? undefined : 10) : []
  const name = (c: Chances) => { const d = who.get(c.id)!, at = now.get(d.code); return <>
    <i className="w-1 h-8 rounded-xs bg-(color:--series)" aria-hidden="true"/><span className="min-w-0"><b className="block truncate text-[15px] leading-tight">{d.short}</b><small className="block truncate text-muted text-[12px]">{teamDisplayName(d.team, season)}{at ? ` · P${at} now` : ''}</small></span></> }
  const figure = (p: number, big: string) => <span className={`text-right tabular-nums whitespace-nowrap ${big}`}>{percent(p)}<small className="text-muted text-[11.5px] font-normal"> %</small></span>
  return <Card eyebrow={`Race forecast · from ${m.simulated.toLocaleString()} simulated races`} title={`How ${day} could end`}
    actions={<><SkyChoice m={m} sky={sky} set={setSky}/><Segments label="Show" options={['Probabilities', 'Expected points'] as const} value={tab} change={setTab}/></>}
    table={sheet(v.drivers, { Driver: d => who.get(d.id)!.name, Team: d => teamDisplayName(who.get(d.id)!.team, season), 'Win (%)': d => d.win * 100, 'Podium (%)': d => d.podium * 100, 'Points (%)': d => d.ten * 100,
      'Out (%)': d => (d.out ?? 0) * 100, 'Expected points': d => d.points, ...Object.fromEntries(Array.from({ length: field }, (_, k) => [`Place ${k + 1} (%)`, (d: Chances) => d.places[k] * 100])) })}>
    {tab === 'Probabilities' ? <div className="mt-4.5 upto-1080:overflow-x-auto upto-1080:-mx-(--card-pad) upto-1080:px-(--card-pad)"><div className="relative upto-1080:w-255" style={{ '--cols': `4px minmax(110px,1fr) 58px 54px 56px 26px minmax(0,${field * .2}fr) 70px` } as CSSProperties}>
      <div className="absolute inset-0 grid gap-x-2.5 [grid-template-columns:var(--cols)]" aria-hidden="true"><div className="col-start-7 grid" style={{ gridTemplateColumns: `repeat(${field}, minmax(0,1fr))` }}>{ZONES.map(([t, n, , bg]) => <i key={t} style={{ gridColumn: `span ${Math.min(n, field - 10)}` }} className={bg}/>)}</div></div>
      <div className="relative grid gap-x-2.5 items-end [grid-template-columns:var(--cols)] text-muted text-[12px]">
        <span className="col-start-3 row-start-2 text-right">win</span><span className="col-start-4 row-start-2 text-right">podium</span><span className="col-start-5 row-start-2 text-right">points</span>
        <div className="col-start-7 row-start-1 grid" style={{ gridTemplateColumns: `repeat(${field}, minmax(0,1fr))` }}>{ZONES.map(([t, n, ink]) => <b key={t} style={{ gridColumn: `span ${Math.min(n, field - 10)}` }} className={`pt-1.5 text-[11.5px] uppercase whitespace-nowrap ${n === 1 ? 'text-center' : 'pl-2'} ${ink}`}>{t}</b>)}</div>
        <div className="col-start-7 row-start-2 mt-3 grid text-center tabular-nums" style={{ gridTemplateColumns: `repeat(${field}, minmax(0,1fr))` }}>{Array.from({ length: field }, (_, k) => <span key={k} className={k < 3 ? 'text-ink font-bold' : k < 10 ? 'text-ink' : 'text-quiet'}>{k + 1}</span>)}</div>
        <b className="col-start-8 row-start-1 text-center text-[11.5px]">OUT</b>
      </div>
      <ol className="relative mt-3.5 [&&]:list-none">{rows.map(c => { const d = who.get(c.id)!, at = now.get(d.code), best = c.places.indexOf(Math.max(...c.places))
        return <li key={c.id} className="tint h-16.5 grid gap-x-2.5 items-center border-b border-line [grid-template-columns:var(--cols)]" style={paint(d, season, shades)}>
          {name(c)}{figure(c.win, 'text-[19px] font-light')}{figure(c.podium, 'text-[15px]')}{figure(c.ten, 'text-[15px] text-muted')}
          <div className="col-start-7 self-stretch grid items-end" style={{ gridTemplateColumns: `repeat(${field}, minmax(0,1fr))` }}>{c.places.map((p, k) => { const bright = k + 1 >= c.low && k + 1 <= c.high, h = Math.max(2, p / top * HIGH)
            return <span key={k} className="relative self-stretch" {...tip({ who: d.name, side: `Place ${k + 1}`, big: `${percent(p, 1)} %`, say: bright ? 'one of the places where 8 of 10 races end' : undefined })}>
              <i className={`absolute inset-x-0.5 bottom-0.75 grid justify-items-center rounded-t-[5px] not-italic tabular-nums transition-[height,opacity] duration-440 ease-[cubic-bezier(.23,.75,.22,1)] motion-reduce:transition-none ${bright ? 'bg-[linear-gradient(180deg,color-mix(in_srgb,var(--series)_82%,#fff),color-mix(in_srgb,var(--series)_72%,transparent))]' : 'bg-(color:--series) opacity-27'}`} style={{ height: h }}>
                {bright && h > 15 && <b className={`${INK} leading-none ${h > 24 ? 'mt-1.75' : 'mt-0.75'} ${k === best ? 'text-[13.5px] font-extrabold' : 'text-[11.5px] font-semibold'}`}>{percent(p, 0)}</b>}</i>
              {at === k + 1 && <svg className="absolute left-1/2 -bottom-1.25 z-1 -translate-x-1/2 fill-ink" width="10" height="6" aria-label="Place right now"><path d="M0 6l5-6 5 6Z"/></svg>}
            </span> })}</div>
          <span className="col-start-8 text-center text-muted text-[14px] tabular-nums">{percent(c.out ?? 0)} %</span></li> })}</ol>
    </div></div>
      : <ol className="mt-4.5 [&&]:list-none">{points.map(c => { const d = who.get(c.id)!
        return <li key={c.id} className="tint h-13 gap-3 grid grid-cols-[4px_minmax(110px,190px)_minmax(0,1fr)_44px] items-center border-b border-line" style={paint(d, season, shades)} {...tip({ who: d.name, big: c.points!.toFixed(1), say: 'points on average over the simulated races' })}>
          {name(c)}<i className="h-5.5 rounded-[6px] bg-(color:--series) transition-[width] duration-440 motion-reduce:transition-none" style={{ width: `${c.points! / points[0].points! * 100}%` }}/><b className="text-right text-[17px] font-light tabular-nums">{c.points!.toFixed(1)}</b></li> })}</ol>}
    <div className="mt-3.5 gap-x-5 gap-y-1.5 flex flex-wrap items-baseline justify-between text-muted text-[12.5px]">
      <span className="gap-x-3.5 flex flex-wrap">{tab === 'Probabilities' ? <><span>Number on a tower: chance in % of that place.</span><span>Bright: where 8 of 10 races end.</span>{now.size > 0 && <span>▲ place right now.</span>}<span>Out: does not finish.</span></> : <span>The points a driver gets on average over all simulated races.</span>}</span>
      {field > 10 && <button type="button" data-screen="" aria-expanded={all} onClick={() => setAll(a => !a)} className="p-0 border-0 bg-transparent cursor-pointer text-ink text-[12.5px] font-bold hover:underline">{all ? 'Only the first 10' : `${field - 10} more drivers`} <svg className={`inline ${all ? 'rotate-180' : ''}`} width="10" viewBox="0 0 10 6" aria-hidden="true"><path d="m1 1 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.7"/></svg></button>}
    </div>
    <Moments list={forecast!.race} shown={m} pick={r => setPicked(r === newest?.route ? undefined : r)} started={started}/>
    <Method m={raceForecast} notes={[...missing(forecast!.race), m !== newest && ['An earlier forecast', `You are looking at the forecast ${issued(m).replace('Issued ', 'made ')}. The newest one is the last filled point of the line.`]]}/>
  </Card>
}

const missing = (list: Moment[]) => list.filter(x => x.state === 'missed').map(x => [when(x), 'No forecast was made then: the data it needs did not arrive in time.'] as const)

/** The moments a forecast is made at: those that are out can be looked at again. */
function Moments({ list, shown, pick, started }: { list: Moment[]; shown: Moment; pick: (route: string) => void; started: boolean }) {
  const dot = (on: boolean, made: boolean) => <i aria-hidden="true" className={`size-2.25 flex-none rounded-circle border-[1.5px] ${on ? 'bg-ink border-ink shadow-[0_0_0_4px_color-mix(in_srgb,var(--text)_14%,transparent)]' : made ? 'bg-quiet border-quiet' : 'border-quiet'}`}/>
  return <ol className="mt-4 gap-2.5 flex items-center text-[12px] text-muted [&&]:list-none upto-1080:flex-wrap" aria-label="When the forecasts are made">{list.map(m => <li key={m.route} className="contents">
      <button type="button" disabled={m.state !== 'made'} aria-pressed={m === shown} onClick={() => pick(m.route)} className={`p-0 border-0 bg-transparent gap-1.75 flex items-center whitespace-nowrap text-[12px] enabled:cursor-pointer enabled:hover:text-ink ${m === shown ? 'text-ink font-bold' : m.state === 'missed' ? 'text-quiet line-through' : 'text-muted'}`}
        {...tip(m.state === 'made' ? { who: when(m), text: `Made ${dayTime(m.issued_at!)}` } : m.state === 'missed' ? { who: when(m), why: 'No forecast was made then: the data it needs did not arrive in time.' } : { who: when(m), text: 'Still to come' })}>{dot(m === shown, m.state === 'made')}{when(m)}</button>
      <i aria-hidden="true" className="h-px flex-1 min-w-3 bg-line upto-1080:hidden"/></li>)}
    <li className={`gap-1.75 flex items-center whitespace-nowrap ${started ? 'text-ink' : ''}`}>{dot(false, started)}Lights out, frozen</li></ol>
}

/** The race forecast's card with its places, before a forecast is out. */
function EmptyRace({ day, missed }: { day: string; missed: Moment[] }) {
  return <section className="card"><header className="card-head"><div><p className="eyebrow">Race forecast</p><h2>How {day} could end</h2></div></header>
    <div className="relative mt-2 overflow-hidden">
      <div className="relative grid grid-cols-22 upto-760:w-[200%] pb-2" aria-hidden="true">
        <div className="absolute inset-0 grid grid-cols-22">{ZONES.map(([t, n, , bg]) => <i key={t} style={{ gridColumn: `span ${Math.min(n, 12)}` }} className={bg}/>)}</div>
        {ZONES.map(([t, n, ink]) => <div key={t} style={{ gridColumn: `span ${Math.min(n, 12)}` }} className="pt-2 px-1.5"><small className={`block text-[11.5px] font-bold uppercase whitespace-nowrap ${ink || 'text-muted'}`}>{t}</small></div>)}
        <div className="col-span-22 grid grid-cols-22 mt-2">{Array.from({ length: 22 }, (_, i) => <span key={i} className={`text-center text-[12px] ${i < 10 ? 'text-ink' : 'text-quiet'}`}>{i + 1}</span>)}</div>
        {[0, 1, 2, 3].map(r => <div key={r} className="col-span-22 grid grid-cols-22 mt-9 border-b border-line">{Array.from({ length: 22 }, (_, i) => <i key={i} className="mx-0.5 h-0.75 rounded-t-[2px] bg-ink/12"/>)}</div>)}
      </div>
      <Waiting below>{missed.length ? `No race forecast was made ${missed.map(m => when(m).toLowerCase().replace(/fp/g, 'FP')).join(', ')}: the data it needs did not arrive in time.` : 'Every driver’s chance of every place appears here with the first race forecast.'}</Waiting>
    </div></section>
}

const EmptySmall = ({ pole }: { pole: boolean }) => <section className="card flex flex-col"><header className="card-head"><div><p className="eyebrow">{pole ? 'Qualifying forecast' : 'Title forecast'}</p><h2>{pole ? 'Who takes pole' : 'Who becomes champion'}</h2></div></header>
  <div className="relative mt-2 flex-1 grid">
    {pole ? <svg className="w-full h-full min-h-64" viewBox="0 0 600 256" preserveAspectRatio="none" aria-hidden="true">{[0, 1, 2, 3, 4].map(i => <rect key={i} x="0" y={i * 52} width="600" height="48" rx="10" className="fill-ink" opacity={.07 - i * .01}/>)}</svg>
      : <div className="content-start gap-5 grid" aria-hidden="true"><i className="h-14.5 rounded-[10px] bg-ink/7"/>{[0, 1, 2, 3].map(i => <i key={i} className="h-6 rounded-[8px] bg-ink/4"/>)}</div>}
    <Waiting>{pole ? 'The chance of pole, session by session, appears here with the first qualifying forecast.' : 'Every driver’s chance of the title, and how each winner here would change it, appears here with the first title forecast.'}</Waiting>
  </div></section>

/** Who takes pole: the chance after every session, as bands. `first`: who stands first in qualifying while it runs. */
export function PoleForecast({ forecast, shades, season, frozen, first }: { forecast?: WeekendForecast | null; shades: Shades; season: number; frozen: boolean; first?: string }) {
  const [sky, setSky] = useState<Sky>()
  const made = forecast?.qualifying.filter(m => m.state === 'made') ?? [], m = made.at(-1), v = versionOf(m, sky)
  if (!m || !v) return <EmptySmall pole/>
  const who = new Map(forecast!.drivers.map(d => [d.id, d])), W = 285, H = 330
  const bands = v.drivers.slice(0, 8), chance = (x: Moment, id: string) => versionOf(x, sky)!.drivers.find(d => d.id === id)?.win ?? 0
  // one forecast alone is as wide as the picture
  const steps = made.length > 1 ? made : [m, m], x = steps.map((_, j) => j * W / (steps.length - 1))
  const edges = [steps.map(() => 0)]
  for (const b of bands) edges.push(edges.at(-1)!.map((y, j) => y + chance(steps[j], b.id) * H))
  const run = (p: [number, number][]) => p.slice(1).map((q, i) => { const mid = (p[i][0] + q[0]) / 2; return `C${mid} ${p[i][1]} ${mid} ${q[1]} ${q[0]} ${q[1]}` }).join('')
  const band = (i: number) => { const a = x.map((v, j): [number, number] => [v, edges[i][j]]), b = x.map((v, j): [number, number] => [v, edges[i + 1][j]]).reverse(); return `M${a[0]}${run(a)}L${b[0]}${run(b)}Z` }
  return <Card className="flex flex-col" eyebrow={`Qualifying forecast${frozen ? ' · frozen when qualifying began' : ''}`} title="Who takes pole"
    actions={<span className="chip" {...tip({ who: when(m), text: `Made ${dayTime(m.issued_at!)}` })}>{issued(m)}</span>}
    table={sheet(v.drivers, { Driver: d => who.get(d.id)!.name, Team: d => teamDisplayName(who.get(d.id)!.team, season), ...Object.fromEntries(made.map(s => [`${s.short} (%)`, (d: Chances) => chance(s, d.id) * 100])) })}>
    <div className="mt-3 gap-6.5 grid grid-cols-[minmax(0,285fr)_minmax(0,290fr)] upto-760:grid-cols-1">
      <div><div className="relative h-82.5 overflow-hidden rounded-[14px] bg-ink/6">
        <svg className="absolute inset-0 size-full" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="The chance of pole after each session">
          {bands.map((b, i) => <path key={b.id} d={band(i)} className="tint fill-(--series) stroke-(--card-solid,#0e1016)" strokeWidth="2" vectorEffect="non-scaling-stroke" style={paint(who.get(b.id)!, season, shades)} {...tip({ who: who.get(b.id)!.name, rows: made.map(s => [s.short, `${percent(chance(s, b.id), 1)} %`] as const) })}/>)}
          {made.length > 2 && x.slice(1, -1).map(v => <path key={v} d={`M${v} 0V${H}`} className="stroke-white" opacity=".16" vectorEffect="non-scaling-stroke"/>)}</svg>
        {bands.map((b, i) => { const a = edges[i].at(-1)!, z = edges[i + 1].at(-1)!; return z - a > 40 && <span key={b.id} className={`tint absolute right-3 -translate-y-1/2 text-[24px] font-light tabular-nums pointer-events-none ${INK}`} style={{ ...paint(who.get(b.id)!, season, shades), top: (a + z) / 2 }}>{percent(b.win, 1)} %</span> })}</div>
        <div className="relative mt-2 h-4.5 text-muted text-[12px]" aria-hidden="true">{made.map((s, j) => <span key={s.route} className={`absolute whitespace-nowrap ${j === made.length - 1 ? 'text-ink font-bold' : ''} ${j === 0 && made.length > 1 ? '' : j === made.length - 1 ? '-translate-x-full' : '-translate-x-1/2'}`} style={{ left: `${made.length > 1 ? j / (made.length - 1) * 100 : 100}%` }}>{s.short}</span>)}</div></div>
      <ol className="[&&]:list-none">{v.drivers.slice(0, 10).map(c => { const d = who.get(c.id)!; return <li key={c.id} className="tint h-8.5 gap-2.5 grid grid-cols-[4px_minmax(0,1fr)_auto] items-center text-[13.5px]" style={paint(d, season, shades)}>
        <i className="h-4.5 rounded-xs bg-(color:--series)" aria-hidden="true"/><b className="truncate">{d.short}{first === d.code && <span className="ml-2 px-1.75 py-0.75 rounded-[6px] bg-[rgb(255_60_90/25%)] text-[#ff9caf] light:text-[#c8102e] text-[10.5px]">now P1</span>}</b><b className="tabular-nums">{percent(c.win, 1)} %</b></li> })}</ol>
    </div>
    <div className="mt-3 gap-x-5 gap-y-2 flex flex-wrap items-center justify-between"><p className="text-muted text-[12.5px]">{made.length > 1 ? 'A band is as wide as the chance was after each session.' : 'A band is as wide as the chance.'}</p><SkyChoice m={m} sky={sky} set={setSky}/></div>
    <span className="mt-auto"/><Method m={poleForecast} notes={missing(forecast!.qualifying)}/>
  </Card>
}

/** Who becomes champion, and what each likely winner of the next race makes of it. */
export function TitleForecast({ chances, shades, season, round, day }: { chances?: TitleChances | null; shades: Shades; season: number; round?: number | null; day: string }) {
  if (!chances) return <EmptySmall pole={false}/>
  const named = chances.drivers.filter((d, i) => i < 5 && d.chance >= .02), who = new Map<string, Driver>(chances.drivers.map(d => [d.id, d])), decided = titleDecided(chances.drivers)
  const title = (p: number, digits?: number) => titlePercent(p, decided, digits)
  const bar = (of: (id: string) => number, big: boolean) => { const rest = 1 - named.reduce((a, d) => a + of(d.id), 0)
    return <div className={`gap-0.5 flex overflow-hidden ${big ? 'h-14.5 rounded-[10px]' : 'h-6 rounded-[8px]'}`}>{named.map(d => of(d.id) > 0 && <i key={d.id} className={`tint min-w-0 grid place-items-center not-italic tabular-nums bg-(color:--series) ${INK} ${big ? 'text-[17px]' : 'text-[12.5px] font-[650]'} transition-[flex-grow] duration-440 motion-reduce:transition-none`} style={{ ...paint(d, season, shades), flex: `${of(d.id)} 1 0` }}
      {...tip({ who: d.name, big: `${title(of(d.id), 1)} %`, say: 'chance of the title' })}>{of(d.id) >= (big ? .06 : .1) ? title(of(d.id), 0) + (big ? ' %' : '') : ''}</i>)}
      {rest > .002 && <i className="min-w-0 bg-ink/12" style={{ flex: `${rest} 1 0` }} {...tip({ who: 'All others', big: `${percent(rest, 1)} %`, say: 'chance of the title' })}/>}</div> }
  const after = !decided && chances.next?.round === round ? chances.if_wins.slice(0, 4) : []
  return <Card className="flex flex-col" eyebrow="Title forecast · every race left, simulated" title="Who becomes champion"
    actions={<span className="chip" {...tip({ who: chances.as_of ? `After the ${chances.as_of.name}` : 'Before the season', text: `Made ${dayTime(chances.issued_at)} from ${chances.simulated_seasons.toLocaleString()} simulated ends of the season` })}>{chances.as_of ? `Issued after round ${chances.as_of.round}` : 'Issued before the season'}</span>}
    table={sheet(chances.drivers, { Driver: d => d.name, Team: d => teamDisplayName(d.team, season), Points: d => d.points, 'Title (%)': d => !decided && d.chance > .99 ? 'over 99' : d.chance * 100, 'Points at the end, on average': d => d.final })}>
    <div className="mt-3">{bar(id => chances.drivers.find(d => d.id === id)!.chance, true)}</div>
    <ul className="mt-3 mb-5 gap-x-5 gap-y-1.5 flex flex-wrap text-[13px] font-[650] [&&]:list-none">{named.map(d => <li key={d.id} className="tint gap-1.75 flex items-center" style={paint(d, season, shades)}><i className="size-2.25 rounded-[3px] bg-(color:--series)" aria-hidden="true"/>{d.short}</li>)}
      {named.reduce((a, d) => a - d.chance, 1) > .002 && <li className="gap-1.75 flex items-center text-muted"><i className="size-2.25 rounded-[3px] bg-ink/12" aria-hidden="true"/>Others</li>}</ul>
    {after.length > 0 && <><h3 className="mb-1.5 text-[14px] font-bold">And after {day}, if</h3>
      {after.map(w => <div key={w.id} className="h-11.75 gap-3.5 grid grid-cols-[134px_minmax(0,1fr)] upto-760:grid-cols-[104px_minmax(0,1fr)] items-center border-t border-line text-[13.5px] font-[650]" {...tip({ who: `${who.get(w.id)?.name ?? w.id} wins`, big: `${percent(w.chance)} %`, say: 'chance of that' })}><span className="truncate">{who.get(w.id)?.short ?? family(w.id)} wins</span>{bar(id => w.titles.find(t => t.id === id)?.chance ?? 0, false)}</div>)}</>}
    <span className="mt-auto"/><Method m={titleForecast}/>
  </Card>
}
