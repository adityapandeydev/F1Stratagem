import { useMemo, useState, type CSSProperties } from 'react'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import type { SameCar as Answer } from '../api/types/same-car'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { sameCar } from '../methods/drivers'
import { sheet } from '../share/sheet'
import { teamColourByName, teamDisplayName } from '../theme/teamColours'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { Empty, ErrorState, Loading } from '../ui/States'
import { tip } from '../ui/tip'
import { useWidth } from '../ui/width'
import { runs, surname, type Picked } from './picked'
import { CarPicture, RaceCar } from './RaceCar'
import { shorts } from './strike/figures'
import { ordinal } from './Tyre'

/* The same car with an average driver in it: of every winner since 1996 how many of the wins that driver would have taken, and how many the winner
   added, on a road. Every figure comes from the API. */

type Line = Answer['careers'][number]
const VIEWS = ['Careers', 'Seasons'] as const
type View = typeof VIEWS[number]
const LANES = 3, GREY = '#aab0bd'
const keyOf = (x: Line, view: View) => view === 'Careers' ? x.driver.id : `${x.driver.id}-${x.last}`
const added = (x: Line) => x.wins - Math.round(x.average)
const signed = (n: number) => n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0'
/** The likely range of the wins added, in whole wins. */
const likely = (x: Line) => { const [a, b] = [Math.round(x.wins - x.high), Math.round(x.wins - x.low)], t = (n: number) => n < 0 ? signed(n) : String(n); return a === b ? t(a) : `${t(a)} to ${t(b)}` }
const span = (x: Line, short = false) => x.first === x.last ? String(x.first) : `${x.first}–${short ? String(x.last).slice(2) : x.last}`
const paint = (x: Line) => colour(x.team.name, x.last)
const told = (x: Line, view: View) => ({ who: x.driver.name, side: view === 'Careers' ? span(x) : String(x.last), big: signed(added(x)), say: 'wins the driver added',
  rows: [['Won', `${x.wins} of ${x.starts}`, 'var(--series)'], ['An average driver', x.average.toFixed(1), GREY], ['Likely', `${x.low.toFixed(1)} to ${x.high.toFixed(1)}`]] as [string, string, string?][], foot: '80 % range' })

export function SameCarCard({ picks }: { picks: Picked[] }) {
  const all = useApi(signal => api.sameCar(signal), [])
  if (all.status === 'ok') return <Roads d={all.data} picks={picks}/>
  return <Card eyebrow="The same car, with an average driver in it" title="Same car" share={false}>{all.status === 'loading' ? <Loading shape="bars"/>
    : all.error.status === 404 ? <Empty>The wins are not worked out yet.</Empty> : <ErrorState message="The wins could not be loaded." retry={() => location.reload()}/>}</Card>
}

function Roads({ d, picks }: { d: Answer; picks: Picked[] }) {
  const [view, setView] = useState<View>('Careers')
  const [full, setFull] = useState(false)
  // who is on the road: the champions picked on the page until someone is picked here, and again when the page's choice changes
  const ids = picks.map(p => p.d.driver.id), asked = ids.join()
  const [own, setOwn] = useState<{ of: string; on: Partial<Record<View, string[]>> }>({ of: asked, on: {} })
  const lines = view === 'Careers' ? d.careers : d.seasons
  const given = useMemo(() => {
    const first = asked.split(',').flatMap(id => lines.find(x => x.driver.id === id) ?? [])
    return (first.length ? first : lines.slice(0, LANES)).map(x => keyOf(x, view))
  }, [asked, lines, view])
  const road = own.of === asked ? own.on[view] ?? given : given
  const shown = lines.filter(x => road.includes(keyOf(x, view)))
  const pick = (x: Line) => { const k = keyOf(x, view), next = road.includes(k) ? road.length > 1 ? road.filter(y => y !== k) : road : [...road, k].slice(-LANES)
    setOwn({ of: asked, on: { ...(own.of === asked ? own.on : {}), [view]: next } }) }
  const names = shorts([...new Map([...shown, ...(full ? [] : lines.slice(0, 10))].map(x => [x.driver.id, x.driver])).values()]), one = shown[0], who = surname(one.driver.name), avg = Math.round(one.average)
  const title = `${view === 'Careers' ? `An average driver in ${who}’s cars` : `In ${one.last} an average driver in ${who}’s car`} wins ${avg === one.wins ? `${avg} as well` : `${avg}, not\u00a0${one.wins}`}`
  const most = Math.max(...shown.map(x => Math.max(x.wins, x.high, 3)))
  const lists = ['The top ten', view === 'Careers' ? `All ${lines.length} winners` : `All ${lines.length} seasons`]
  const missing = picks.filter(p => !d.careers.some(x => x.driver.id === p.d.driver.id))
  return <Card eyebrow={`The same car since ${d.first_season}, with an average driver in it`} title={title} actions={<Segments label="Show" options={VIEWS} value={view} change={setView}/>} table={sheet(lines, COLUMNS)}>
    <div data-alone="" data-screen={full ? '' : undefined} className="grid gap-2">{shown.map((x, i) => <Stage key={i} x={x} view={view} name={names.get(x.driver.id) ?? surname(x.driver.name)} of={lines.length} most={most}/>)}</div>
    <div data-screen={full ? undefined : ''} className="mt-6 mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <h3 className="text-[15px] font-[650]">{full ? view === 'Careers' ? 'Every winner' : 'Every season with a win' : view === 'Careers' ? 'The ten who added most' : 'The ten seasons that added most'}<span data-screen="" className="ml-2 text-muted text-[12.5px] font-normal">pick any to put it on the road</span></h3>
      <Segments label="List" options={lists} value={lists[Number(full)]} change={v => setFull(v === lists[1])}/>
    </div>
    {full ? <Everyone lines={lines} view={view} road={road} pick={pick}/>
      : <ul data-screen="" className="grid grid-cols-5 gap-2 upto-900:grid-cols-2">{lines.slice(0, 10).map(x => <li key={keyOf(x, view)}><Tile x={x} view={view} name={names.get(x.driver.id) ?? ''} on={road.includes(keyOf(x, view))} pick={pick}/></li>)}</ul>}
    <Method m={sameCar} c={{ from: d.first_season }} lead="A “what if”, not a fact: rivals and cars as they were, only the driver changed. The pale band is the likely range."
      notes={[missing.length > 0 && [missing.map(p => p.d.driver.name).join(', '), `No win since ${d.first_season}. Before that no driver’s race skill is measured.`],
        ...shown.filter(x => x.earlier > 0).map(x => [x.driver.name, `${x.earlier} earlier win${x.earlier > 1 ? 's are' : ' is'} left out: race skill is measured from ${d.first_season}.`] as const)]}/>
  </Card>
}

const COLUMNS = {
  Place: (x: Line) => x.place, Driver: (x: Line) => x.driver.name, Seasons: (x: Line) => span(x), Team: (x: Line) => runsOfTeams(x), Starts: (x: Line) => x.starts, Won: (x: Line) => x.wins, 'An average driver wins': (x: Line) => x.average,
  'Likely from': (x: Line) => x.low, 'Likely to': (x: Line) => x.high, 'Wins the driver added': (x: Line) => x.wins - x.average, 'Wins before, not measured': (x: Line) => x.earlier || null }
/** "McLaren 2007–2010, 2012": the teams the wins were taken with. */
const runsOfTeams = (x: Line) => { const by = new Map<string, number[]>(); for (const w of x.won) { const n = teamDisplayName(w.team, w.season); by.set(n, [...by.get(n) ?? [], w.season]) }
  return [...by].map(([t, ys]) => x.first === x.last ? t : `${t} ${runs(ys)}`).join(', ') }

/** One driver: the road, and beside it what it comes to. */
function Stage({ x, view, name, of, most }: { x: Line; view: View; name: string; of: number; most: number }) {
  const avg = Math.round(x.average)
  return <article {...{ className: 'tint grid grid-cols-[minmax(0,1fr)_316px] overflow-hidden rounded-2xl border border-line upto-1100:grid-cols-[minmax(0,1fr)_260px] upto-900:grid-cols-1', style: paint(x) }} data-driver={x.driver.id}
    aria-label={`${x.driver.name}: ${x.wins} wins, an average driver ${avg}`}>
    <Road x={x} view={view} name={name} most={most}/>
    <div className="grid content-center border-l border-line bg-[linear-gradient(115deg,color-mix(in_srgb,var(--series)_24%,transparent),transparent_62%)] px-6 py-4 upto-900:border-l-0 upto-900:border-t">
      <p className="eyebrow">{ordinal(x.place)} of {of}{view === 'Seasons' && ' seasons'}</p>
      <h3 className="mt-1 text-[21px] font-bold tracking-[-.02em]">{x.driver.name}{view === 'Seasons' && ` ${x.last}`}</h3>
      <p className="mt-2 mb-1 text-[62px] font-[250] leading-none tracking-[-.04em] tabular-nums upto-1100:text-[50px]" {...tip(told(x, view))}>{signed(added(x))}</p>
      <p className="text-muted text-[14px]">wins the driver added · <span className="whitespace-nowrap">likely {likely(x)}</span></p>
      <p className="mt-2 text-muted text-[12.5px]"><b className="text-ink">{x.wins} won</b> · {avg} by an average driver{x.earlier > 0 && <> · <span className="whitespace-nowrap">{x.earlier} earlier win{x.earlier > 1 ? 's' : ''}</span> not measured</>}</p>
    </div>
  </article>
}

const MOVE = 'transition-transform duration-900 ease-[cubic-bezier(.2,.8,.2,1)] motion-reduce:transition-none'
/** Two lanes of wins: the driver's own on top, under it the same car with an average driver; between the noses of the two what the driver added. */
function Road({ x, view, name, most }: { x: Line; view: View; name: string; most: number }) {
  const [el, W] = useWidth<HTMLDivElement>(240, 1400, 2)
  const small = W < 480, H = small ? 190 : 196, T = 16, B = H - 26, M = (T + B) / 2, k = small ? .5 : W < 800 ? .76 : .88, long = 117 * k
  const X0 = small ? 62 : long + 96, P = (W - X0 - (small ? 16 : 34)) / most, X = (wins: number) => X0 + wins * P
  const step = [1, 2, 5, 10, 25, 50].find(s => s * P >= (small ? 42 : 90)) ?? 50, tile = small ? 18 : 26, wide = P > 6
  const up = T + (B - T) * (small ? .33 : .29), low = T + (B - T) * (small ? .81 : .73), id = `same-${x.driver.id}-${view === 'Careers' ? '' : x.last}`
  const own = teamColourByName(x.team.name, x.last, 'dark'), tiles = x.won.flatMap(w => Array.from({ length: w.wins }, () => w))
  const win = { rx: wide ? 2.5 : 1, height: tile }, inset = wide ? .9 : .3, width = (part = 1) => Math.max(.5, part * P - 2 * inset)
  // the gap lies ahead of the car that is behind: the average driver's, or the winner's own
  const ahead = x.average <= x.wins, lane = ahead ? low : up, [a, b] = ahead ? [x.average, x.wins] : [x.wins, x.average], edge = X(ahead ? Math.min(x.high, x.wins) : Math.max(x.low, x.wins)), [from, to] = ahead ? [edge, X(b)] : [X(a), edge]
  const room = to - from, fits = room > (small ? 46 : 76)
  const car = (at: number, y: number, paint: string) => <g className={MOVE} style={{ transform: `translate(${at}px, ${y}px)`, '--series': paint } as CSSProperties}>
    <ellipse cx={-55 * k} cy={5 * k} rx={62 * k} ry={21 * k} fill={paint === GREY ? '#000' : paint} opacity=".55" filter={`url(#${id}-glow)`}/><g transform={`scale(${k})`}><RaceCar season={x.last}/></g></g>
  return <div ref={el} className="min-w-0 grid items-center bg-[#090b10]">
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" data-own-motion="" className="block h-auto [&_text]:fill-[#b0b3bf] [&_text]:text-[11.5px]" role="img" aria-label={`${name}: ${x.wins} wins; an average driver in the same cars ${x.average.toFixed(1)}`} {...tip(told(x, view))}>
      <defs>
        <linearGradient id={`${id}-road`}><stop stopColor="#12141a"/><stop offset="1" stopColor="#20232b"/></linearGradient>
        <linearGradient id={`${id}-gap`}><stop stopColor={own} stopOpacity=".06"/><stop offset="1" stopColor={own} stopOpacity=".5"/></linearGradient>
        <filter id={`${id}-glow`} x="-50%" y="-150%" width="200%" height="400%"><feGaussianBlur stdDeviation="7"/></filter>
        <pattern id={`${id}-kerb`} width="36" height="7" patternUnits="userSpaceOnUse"><rect width="18" height="7" fill="#c8cbd4"/><rect x="18" width="18" height="7" fill="#b3202f"/></pattern>
      </defs>
      <rect y={T} width={W} height={B - T} fill={`url(#${id}-road)`}/>
      <rect y={T - 7} width={W} height="7" fill={`url(#${id}-kerb)`} opacity=".55"/><rect y={B} width={W} height="7" fill={`url(#${id}-kerb)`} opacity=".55"/>
      {Array.from({ length: Math.round(W / 7) }, (_, i) => <path key={i} d={`M${i * 7919 % W} ${T + 4 + i * 4111 % (B - T - 8)}h${14 + i % 31}`} stroke="#fff" strokeOpacity=".022"/>)}
      <path d={`M${X0} ${M}H${W}`} stroke="#fff" strokeOpacity=".2" strokeWidth="1.5" strokeDasharray="16 12"/>
      {Array.from({ length: Math.floor(most / step) + 1 }, (_, i) => i * step).map(n => <g key={n}>
        <path d={`M${X(n)} ${T}V${B}`} stroke="#fff" strokeOpacity={n ? .15 : .55} strokeWidth={n ? 1.5 : 2.5} strokeDasharray={n ? '7 7' : undefined}/><text x={X(n)} y={H - 3} textAnchor="middle">{n || '0 wins'}</text></g>)}
      {tiles.map((w, i) => <rect key={i} x={X(i) + inset} y={up - tile / 2} width={width()} {...win} fill={teamColourByName(w.team, w.season, 'dark')} opacity=".9"/>)}
      <rect x={X(a)} y={ahead ? M + 1 : T} width={X(b) - X(a)} height={(B - T) / 2 - 1} fill={`url(#${id}-gap)`}/>
      <rect x={X(x.low)} y={low - tile / 2 - 9} width={Math.max(2, X(x.high) - X(x.low))} height={tile + 18} rx="9" fill="#fff" opacity=".09"/>
      {Array.from({ length: Math.ceil(x.average) }, (_, i) => <rect key={i} x={X(i) + inset} y={low - tile / 2} width={width(Math.min(1, x.average - i))} {...win} fill={GREY} opacity=".5"/>)}
      <path d={`M${X(x.wins)} ${T}V${B}`} stroke="#fff" strokeOpacity=".75" strokeWidth="2"/>
      {car(X(x.wins), up, own)}{car(X(x.average), low, GREY)}
      {room > 34 && <path d={`M${from + 8} ${(ahead ? B : M) - 11}H${to - 5}m-7 -5l7 5l-7 5M${from + 15} ${(ahead ? B : M) - 16}l-7 5l7 5`} fill="none" stroke="#fff" strokeWidth="1.5"/>}
      <text x={fits ? (from + to) / 2 : X(b) + 12} y={small ? lane - 1 : lane + 11} textAnchor={fits ? 'middle' : 'start'} className="[&&]:fill-white pointer-events-none font-[250] tracking-[-.04em]" style={{ fontSize: small ? 26 : 42 }}>{signed(added(x))}</text>
      {(small ? [[name, T + 15, 1], ['Average driver', M + 15, 0]] as const : [[name, up + 5, 1], ['Average', low - 2, 0], ['driver', low + 15, 0]] as const).map(([t, y, me]) =>
        <text key={t} x={small ? 8 : 18} y={y} className={`font-[640] pointer-events-none ${me ? '[&&]:fill-[#f5f6f8]' : '[&&]:fill-[#c9ccd6]'}`} style={{ fontSize: small ? 11 : me && name.length < 11 ? 14 : 12.5 }}>{t}</text>)}
    </svg>
  </div>
}

function Tile({ x, view, name, on, pick }: { x: Line; view: View; name: string; on: boolean; pick: (x: Line) => void }) {
  const avg = Math.round(x.average)
  return <button type="button" aria-pressed={on} onClick={() => pick(x)} style={paint(x)} data-driver={x.driver.id}
    className={`tint relative block h-35.5 w-full cursor-pointer overflow-hidden rounded-2xl border px-4 pt-3 text-left bg-[linear-gradient(160deg,color-mix(in_srgb,var(--series)_17%,transparent),var(--surface-2)_62%)] transition-[border-color,box-shadow] duration-200 ${on ? 'border-(--series) shadow-[0_0_0_1px_var(--series)]' : 'border-line hover:border-ink-34'}`}>
    <CarPicture season={x.last} className="absolute -right-3.5 top-3 w-37 upto-1100:w-32 upto-700:w-28"/>
    <span className="eyebrow absolute left-4 top-3.75">{x.place}</span>
    <span className="absolute inset-x-4 bottom-11.5 truncate text-[14.5px] font-[650]">{name} <span className="font-medium text-muted">{view === 'Seasons' ? x.last : <><span className="upto-1280:hidden">{span(x)}</span><span className="hidden upto-1280:inline upto-700:hidden">{span(x, true)}</span></>}</span></span>
    <span className="absolute bottom-3 left-4 text-[29px] font-[250] leading-none tracking-[-.04em] tabular-nums">{signed(added(x))}</span>
    <span className="absolute right-3.5 bottom-3.75 text-muted text-[11.5px] tabular-nums upto-700:right-2.5 upto-700:text-[10px]"><span className="upto-700:hidden">{x.wins} won, average {avg}</span><span className="hidden upto-700:inline">{avg} → {x.wins}</span></span>
  </button>
}

// ---- everyone ----------------------------------------------------------------------------------

const SORTS = { place: (x: Line) => -x.place, wins: (x: Line) => x.wins, average: (x: Line) => x.average, share: (x: Line) => x.average / x.wins }
const GRID = 'grid grid-cols-[34px_104px_minmax(150px,1fr)_minmax(180px,2.4fr)_56px_92px_96px_104px] items-center gap-x-3 upto-1180:grid-cols-[34px_92px_minmax(130px,1fr)_minmax(120px,1.6fr)_48px_84px_84px] upto-900:grid-cols-[22px_minmax(0,1fr)_32px_58px_52px] upto-900:gap-x-1.5 upto-900:px-1!'
const WIDE = 'upto-1180:hidden', MID = 'upto-900:hidden'

function Everyone({ lines, view, road, pick }: { lines: Line[]; view: View; road: string[]; pick: (x: Line) => void }) {
  const [sort, setSort] = useState<keyof typeof SORTS>('place')
  const rows = useMemo(() => [...lines].sort((a, b) => SORTS[sort](b) - SORTS[sort](a) || a.place - b.place), [lines, sort])
  const most = Math.max(...lines.map(x => Math.max(x.wins, x.high))), names = useMemo(() => shorts([...new Map(lines.map(x => [x.driver.id, x.driver])).values()]), [lines])
  const head = (by: keyof typeof SORTS, words: string, className = '') => <button type="button" aria-pressed={sort === by} onClick={() => setSort(by)} className={`cursor-pointer hover:text-ink ${sort === by ? 'text-ink' : ''} ${className}`}>{words}{sort === by && ' ↓'}</button>
  return <div>
    <div className={`${GRID} border-b border-line px-3 pb-2 text-muted text-[11.5px] font-[650]`}>
      <span>#</span><span className={`${MID} col-span-2`}>Driver</span><span className="hidden upto-900:block">Driver</span><span className={MID}>Won, and how far an average driver gets</span>
      {head('wins', 'Won', 'text-right')}{head('average', 'Average', 'text-right')}{head('place', 'Added', 'text-right')}<span className={`text-right ${WIDE}`}>Likely</span>
    </div>
    <ol>{rows.map(x => { const k = keyOf(x, view), on = road.includes(k), at = (v: number) => v / most * 100 + '%'
      return <li key={k} data-driver={x.driver.id}><button type="button" aria-pressed={on} onClick={() => pick(x)} style={paint(x)} {...tip(told(x, view))}
        className={`tint ${GRID} w-full cursor-pointer border-b border-line px-3 py-2 text-left text-[13.5px] tabular-nums transition-colors duration-150 hover:bg-surface-hover ${on ? 'bg-[linear-gradient(90deg,color-mix(in_srgb,var(--series)_24%,transparent),transparent_70%)] shadow-[inset_3px_0_0_var(--series)]' : ''}`}>
        <span className="text-muted">{x.place}</span><CarPicture season={x.last} className={`w-full ${MID}`}/>
        <span className="min-w-0"><b className="block truncate font-[650]"><span className="upto-900:hidden">{x.driver.name}</span><span className="hidden upto-900:inline">{names.get(x.driver.id)}</span></b><small className="block truncate text-muted text-[12px]">{view === 'Seasons' ? `${x.last} · ${teamDisplayName(x.team.name, x.last)}` : span(x)}</small></span>
        <span className={`relative h-5 ${MID}`}><i className="absolute inset-y-0.75 left-0 rounded-r-[5px] bg-[linear-gradient(90deg,color-mix(in_srgb,var(--series)_35%,transparent),var(--series))]" style={{ width: at(x.wins) }}/>
          <i className="absolute inset-y-1.75 left-0 rounded-r-[3px] bg-ink opacity-55" style={{ width: at(x.average) }}/><i className="absolute top-1/2 h-px bg-ink-62" style={{ left: at(x.low), width: at(x.high - x.low) }}/></span>
        <span className="text-right">{x.wins}</span><span className="text-right">{x.average.toFixed(1)}</span><b className="text-right text-[15px] font-[680]">{signed(added(x))}</b>
        <span className={`text-right text-muted text-[12.5px] ${WIDE}`}>{likely(x)}</span>
      </button></li> })}</ol>
  </div>
}
