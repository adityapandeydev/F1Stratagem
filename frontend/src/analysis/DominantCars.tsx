import { useMemo, useRef, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import type { DominantCars, DominantLead, DominantSeason, DominantSession } from '../api/types/dominant-cars'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { dominantRoad } from '../methods/car'
import { sheet } from '../share/sheet'
import { teamDisplayName } from '../theme/teamColours'
import { Card } from '../ui/Card'
import { Frames } from '../ui/Frames'
import { Method, type Note } from '../ui/Method'
import { Empty, ErrorState } from '../ui/States'
import { tip } from '../ui/tip'
import { useWidth } from '../ui/width'
import { ReignCard } from './DominantReigns'
import { SeasonCard } from './DominantSeason'
import { WinsCard } from './DominantWins'
import { CarPicture, RaceCar } from './RaceCar'
import { runs } from './picked'
import { ordinal } from './Tyre'

/* The best car of every season since 1950, its drivers taken out: how much clear road it had to the others, how long each reign lasted, one
   season race by race, and whether the best car won. Every figure comes from the API, in usual gaps between two teammates (written 1×). */

export const times = (v: number, d = 1) => (Number(v.toFixed(d)) < 0 ? '−' : '') + Math.abs(v).toFixed(d) + '×'
export const carName = (s: DominantSeason) => teamDisplayName(s.car.name, s.season)
export const teamIn = (t: { name: string }, season: number) => teamDisplayName(t.name, season)
/** The colour a car is drawn in, with its season's team. */
export const paint = (name: string, season: number) => ({ className: 'tint', style: colour(name, season) })
/** Why a lead has no figure in a session. */
export const NO_QUALIFYING = 'Qualifying is not used from 2003 to 2005: one lap with race fuel on board, in running order.'

const MEASURES = ['To the second best', 'To the middle car'] as const
type Measure = typeof MEASURES[number]
const LISTS = ['The top ten', 'All seasons'] as const

export function DominantCarsView() {
  const all = useApi(signal => api.dominantCars(signal), [])
  if (all.status === 'loading') return <Frames of="dominant-cars"/>
  if (all.status === 'error') return <Card>{all.error.status === 404 ? <Empty>The best cars of the seasons are not measured yet.</Empty>
    : <ErrorState message="The cars could not be loaded." retry={() => location.reload()}/>}</Card>
  return <Cars d={all.data}/>
}

function Cars({ d }: { d: DominantCars }) {
  const [search, setSearch] = useSearchParams()
  const [measure, setMeasure] = useState<Measure>(MEASURES[0])
  const top = useRef<HTMLDivElement>(null)
  const by = useMemo(() => new Map(d.seasons.map(s => [s.season, s])), [d])
  const set = (changes: Record<string, string>) => setSearch(q => { const n = new URLSearchParams(q); for (const [k, v] of Object.entries(changes)) n.set(k, v); return n }, { replace: true, preventScrollReset: true })
  const first = d.seasons.find(s => s.place === 1)!
  // the most dominant car, and the most dominant one of another team
  const other = [...d.seasons].sort((a, b) => a.place - b.place).find(s => s.car.id !== first.car.id)
  const asked = (search.get('road')?.split(',').map(Number) ?? []).filter((y, i, l) => by.has(y) && l.indexOf(y) === i).slice(0, 2)
  const road = asked.length ? asked : [first.season, ...(other ? [other.season] : [])]
  /** A car picked goes onto the road in place of the one that has been there longer; one that is there leaves. */
  const pick = (y: number) => set({ road: (road.includes(y) ? road.length > 1 ? road.filter(x => x !== y) : road : [...road, y].slice(-2)).join(',') })
  const toRoad = (y: number) => { if (!road.includes(y)) pick(y); top.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }
  const last = d.seasons[d.seasons.length - 1].season, wanted = Number(search.get('season'))
  const season = by.has(wanted) ? wanted : last
  return <>
    <div ref={top} className="scroll-mt-24"><RoadCard d={d} road={road} pick={pick} measure={measure} setMeasure={setMeasure}/></div>
    <ReignCard d={d} road={road} toRoad={toRoad}/>
    <SeasonCard d={d} season={season} setSeason={y => set({ season: String(y) })}/>
    <WinsCard d={d} toRoad={toRoad} toSeason={y => { set({ season: String(y) }); document.getElementById('dominant-season')?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }}/>
  </>
}

/** Seasons in which too few drivers could be taken out of their cars. */
export const drivenNote = (seasons: DominantSeason[]): Note | false => {
  const ys = seasons.filter(s => s.as_driven).map(s => s.season)
  return ys.length > 0 && ['Cars as driven', `${runs(ys)}: too few drivers can be compared through teammates to take them all out of the figures, so good drivers still help their car there.`]
}

// ---- the road --------------------------------------------------------------------------------

const lead = (s: DominantSeason, m: Measure): DominantLead => m === MEASURES[0] ? s.lead : s.middle
const place = (s: DominantSeason, m: Measure) => m === MEASURES[0] ? s.place : s.middle_place

function RoadCard({ d, road, pick, measure, setMeasure }: { d: DominantCars; road: number[]; pick: (y: number) => void; measure: Measure; setMeasure: (m: Measure) => void }) {
  const [list, setList] = useState<typeof LISTS[number]>(LISTS[0])
  const order = useMemo(() => [...d.seasons].sort((a, b) => place(a, measure) - place(b, measure)), [d, measure])
  const n = d.seasons.length, shown = order.filter(s => road.includes(s.season)), one = order[0]
  return <Card eyebrow="The car alone, its drivers taken out" title={measure === MEASURES[0] ? `No car had more clear road than the ${one.season} ${carName(one)}` : `No car was further from the middle of the field than the ${one.season} ${carName(one)}`}
    actions={<Segments label="Measured" options={MEASURES} value={measure} change={setMeasure}/>} table={sheet(order, COLUMNS)}>
    <div className="grid gap-2.5">{shown.map((s, i) => <Stage key={i} s={s} measure={measure} of={n}/>)}</div>
    <div className="mt-6 mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5">
      <h3 className="text-[15px] font-[650]">{list === LISTS[0] ? 'The ten most dominant' : `All ${n} seasons`}<span className="ml-2 text-muted text-[12.5px] font-normal">pick any two to put them on the road</span></h3>
      <Segments label="List" options={LISTS} value={list} change={setList}/>
    </div>
    {list === LISTS[0] ? <ul className="grid grid-cols-5 gap-2.5 upto-900:grid-cols-2">{order.slice(0, 10).map(s => <li key={s.season}><Tile s={s} measure={measure} on={road.includes(s.season)} pick={pick}/></li>)}</ul>
      : <Everyone order={order} measure={measure} road={road} pick={pick}/>}
    <Method m={dominantRoad} lead={`1× is the usual gap between two teammates at the time, so all seasons from ${d.seasons[0].season} to ${d.seasons[d.seasons.length - 1].season} are on one scale.`} notes={[drivenNote(d.seasons),
      ['2003 to 2005', 'Qualifying was one lap with race fuel on board, in running order, so those seasons rest on the race alone.'],
      list === LISTS[1] && ['A minus in one session', 'Another car was better there; the season’s best car is the best of qualifying and race together.']]}/>
  </Card>
}

const RATIO = (n: number, of: number) => `${n} of ${of}`
const COLUMNS = {
  Place: (s: DominantSeason) => s.place, Season: (s: DominantSeason) => s.season, Car: carName, 'Lead over the second best (usual teammate gaps)': (s: DominantSeason) => s.lead.x,
  'Likely from': (s: DominantSeason) => s.lead.lo, 'Likely to': (s: DominantSeason) => s.lead.hi, 'Second best': (s: DominantSeason) => teamIn(s.second, s.season), 'Lead over the middle car': (s: DominantSeason) => s.middle.x,
  'Lead in qualifying': (s: DominantSeason) => s.qualifying?.x, 'Lead in qualifying (%)': (s: DominantSeason) => s.qualifying?.pct, 'Lead in the race': (s: DominantSeason) => s.race?.x, 'Lead in the race (%)': (s: DominantSeason) => s.race?.pct,
  'Races won': (s: DominantSeason) => s.wins, Races: (s: DominantSeason) => s.races, 'Chance it was the best car (%)': (s: DominantSeason) => s.p_best * 100, 'Drivers’ champion': (s: DominantSeason) => s.champion.name,
  'Champion’s team': (s: DominantSeason) => teamIn(s.champion_team, s.season), 'As driven': (s: DominantSeason) => s.as_driven }

/** One season: its cars on the road, and beside it what it comes to. */
function Stage({ s, measure, of }: { s: DominantSeason; measure: Measure; of: number }) {
  const l = lead(s, measure), session = (x: DominantSession | null | undefined, name: string) => x ? `${name} ${times(x.x)}` : ''
  const parts = [session(s.qualifying, 'qualifying'), session(s.race, 'race')].filter(Boolean).join(' · ')
  return <article {...paint(s.car.name, s.season)} className="tint grid grid-cols-[minmax(0,1fr)_316px] overflow-hidden rounded-[18px] border border-line upto-1100:grid-cols-[minmax(0,1fr)_260px] upto-900:grid-cols-1"
    aria-label={`${carName(s)} ${s.season}: ${times(l.x)} clear`}>
    <Road s={s} measure={measure}/>
    <div className="grid content-center border-l border-line bg-[linear-gradient(115deg,color-mix(in_srgb,var(--series)_24%,transparent),transparent_62%)] px-5.5 py-5 upto-900:border-l-0 upto-900:border-t">
      <p className="eyebrow">{ordinal(place(s, measure))} of {of} · {s.season}</p>
      <h3 className="mt-1 text-[21px] font-bold tracking-[-.02em]">{carName(s)} {s.season}</h3>
      <p className="mt-2 mb-1 text-[62px] font-[250] leading-none tracking-[-.04em] tabular-nums upto-1100:text-[50px]" {...tip({ who: `${carName(s)} ${s.season}`, big: times(l.x), say: measure === MEASURES[0] ? `clear of ${teamIn(s.second, s.season)}` : 'clear of the middle car', range: { at: l.x, lo: l.lo, hi: l.hi }, foot: 'likely range (80 %)' })}>{times(l.x)}</p>
      <p className="text-muted text-[14px]">clear of {measure === MEASURES[0] ? teamIn(s.second, s.season) : 'the middle car'}{measure === MEASURES[0] && parts && ` · ${parts}`}</p>
      <div className="mt-3 flex gap-0.75" aria-hidden="true">{Array.from({ length: s.races }, (_, i) => <i key={i} className={`h-3.25 flex-1 rounded-[3px] ${i < s.wins ? 'bg-(--series)' : 'bg-ink-12'}`}/>)}</div>
      <p className="mt-1.75 text-muted text-[12.5px]"><b className="text-ink">{RATIO(s.wins, s.races)}</b> races won</p>
    </div>
  </article>
}

/** Room a car's drawing takes on the road, in its own units. */
const CAR_LONG = 126
/** The lane of every car, the best in the middle: the nearest free one, so that no car stands on another. */
function lanes(xs: number[], long: number): number[] {
  const tail = [Infinity, Infinity, Infinity]
  return xs.map((x, i) => {
    let k = 0
    if (i) { const free = [1, 2, 0].filter(j => tail[j] > x + 12); k = free.length ? free[(i - 1) % free.length] : tail.indexOf(Math.max(...tail)) }
    tail[k] = x - long
    return k
  })
}

function Road({ s, measure }: { s: DominantSeason; measure: Measure }) {
  const [el, W] = useWidth<HTMLDivElement>(280, 1200, 2)
  const small = W < 560, H = small ? 214 : 270, T = 16, B = H - 26, mid = (T + B) / 2, k = small ? .58 : W < 800 ? .78 : .93, long = CAR_LONG * k
  const mode = measure === MEASURES[0], shown = mode ? 5.2 : 7.4, X0 = W - (small ? 34 : 82), P = (X0 - long * .55) / shown
  const X = (behind: number) => X0 - behind * P, gap = lead(s, measure).x, x2 = X(gap), step = small && !mode ? 2 : 1
  const cars = s.cars.map(c => ({ ...c, x: X(c.behind) })), there = cars.filter(c => c.x > long * .35), lane = lanes(there.map(c => c.x), long), at = small ? [2, -48, 52] : [2, -62, 66]
  const move = 'transition-transform duration-900 ease-[cubic-bezier(.2,.8,.2,1)] motion-reduce:transition-none'
  // the figure stands between the two cars, or above the road's arrow when there is no room
  const room = gap * P - long - 40, wide = small ? 64 : 100
  return <div ref={el} className="min-w-0 bg-[#090b10]">
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} data-own-motion="" className="block [&_text]:fill-[#b0b3bf] [&_text]:text-[11.5px]" role="img"
      aria-label={`${s.season}: ${cars.map(c => `${teamIn(c.team, s.season)} ${c.behind ? times(c.behind) + ' behind' : 'best car'}`).join(', ')}`}>
      <defs>
        <linearGradient id={`road-${s.season}`}><stop stopColor="#090b10"/><stop offset=".16" stopColor="#1b1e25"/><stop offset="1" stopColor="#20232b"/></linearGradient>
        <linearGradient id={`clear-${s.season}`}><stop style={{ stopColor: 'var(--series)' }} stopOpacity=".03"/><stop offset=".62" style={{ stopColor: 'var(--series)' }} stopOpacity=".42"/><stop offset="1" style={{ stopColor: 'var(--series)' }} stopOpacity=".06"/></linearGradient>
        <linearGradient id={`dark-${s.season}`}><stop stopColor="#090b10"/><stop offset="1" stopColor="#090b10" stopOpacity="0"/></linearGradient>
        <filter id={`glow-${s.season}`} x="-50%" y="-150%" width="200%" height="400%"><feGaussianBlur stdDeviation="7"/></filter>
        <pattern id={`kerb-${s.season}`} width="36" height="7" patternUnits="userSpaceOnUse"><rect width="18" height="7" fill="#c8cbd4"/><rect x="18" width="18" height="7" fill="#b3202f"/></pattern>
      </defs>
      <rect y={T} width={W} height={B - T} fill={`url(#road-${s.season})`}/>
      <rect y={T - 7} width={W} height="7" fill={`url(#kerb-${s.season})`} opacity=".55"/><rect y={B} width={W} height="7" fill={`url(#kerb-${s.season})`} opacity=".55"/>
      {Array.from({ length: Math.round(W / 7) }, (_, i) => <path key={i} d={`M${i * 7919 % W} ${T + 4 + i * 4111 % (B - T - 8)}h${14 + i % 31}`} stroke="#fff" strokeOpacity=".022"/>)}
      {Array.from({ length: Math.floor(shown / step) + 1 }, (_, i) => i * step).map(n => <g key={n}>
        <path d={`M${X(n)} ${T}V${B}`} stroke="#fff" strokeOpacity={n ? .17 : .55} strokeWidth={n ? 1.5 : 2.5} strokeDasharray={n ? '7 7' : undefined}/>
        <text x={X(n)} y={H - 4} textAnchor="middle">{n ? n + '×' : 'best car'}</text></g>)}
      <rect x={x2} y={T} width={Math.max(0, X0 - x2)} height={B - T} fill={`url(#clear-${s.season})`} className="transition-[x,width] duration-900 ease-[cubic-bezier(.2,.8,.2,1)] motion-reduce:transition-none"/>
      {!mode && <path d={`M${x2} ${T}V${B}`} stroke="#fff" strokeOpacity=".5" strokeDasharray="2 5" strokeWidth="2"/>}
      {gap * P > 26 && <path d={`M${x2 + 3} ${B - 13}H${X0 - 3}M${x2 + 10} ${B - 18}l-7 5l7 5M${X0 - 10} ${B - 18}l7 5l-7 5`} fill="none" stroke="#fff" strokeWidth="1.5"/>}
      {mode && gap * P > long + 80 && [-9, -1, 9, 17].map(y => <path key={y} d={`M${X0 - long - 3} ${mid + y}h${-Math.min(66, room / 4) + Math.abs(y - 4) * 2}`} style={{ stroke: 'var(--series)' }} strokeOpacity=".55" strokeWidth="2" strokeLinecap="round"/>)}
      {[...there].map((c, i) => ({ c, i })).reverse().map(({ c, i }) => <g key={c.team.id} {...paint(c.team.name, s.season)}>
        <g className={move} style={{ transform: `translate(${c.x}px, ${mid + at[lane[i]]}px)` }}
          {...tip({ who: `${teamIn(c.team, s.season)} ${s.season}`, big: i ? times(c.behind, 2) : 'Best car', say: i ? 'behind the best car' : undefined, rows: [['Races won', RATIO(c.wins, s.races)]] })}>
          <ellipse cx={-55 * k} cy={5 * k} rx={62 * k} ry={21 * k} style={{ fill: i ? '#000' : 'var(--series)' }} opacity={i ? .5 : .6} filter={`url(#glow-${s.season})`}/>
          <g transform={`scale(${k})`} opacity={i > 3 ? .7 : 1}><RaceCar season={s.season}/></g>
          {(!small || i < 4) && <text x={-54 * k} y={-(i ? 27 : 30) * k - 2} textAnchor="middle" className={i < 2 ? '[&&]:fill-[#f5f6f8] font-[650]' : ''} style={{ fontSize: small ? 10.5 : i ? 12 : 13.5 }}>{teamIn(c.team, s.season)}</text>}
        </g></g>)}
      {gap > .02 && !mode && <text x={(x2 + X0) / 2} y={B - 6} textAnchor="middle" className="[&&]:fill-white pointer-events-none font-[650] [paint-order:stroke] stroke-[#15181e] stroke-[5px]" style={{ fontSize: small ? 15 : 19 }}>{times(gap)}</text>}
      {gap > .02 && mode && <text x={room > wide ? x2 + 20 + room / 2 : (x2 + X0) / 2} y={room > wide ? mid + 18 : T + 30} textAnchor="middle" className="[&&]:fill-white pointer-events-none font-[250] tracking-[-.04em]" style={{ fontSize: room > wide ? small ? 32 : 46 : 24 }}>{times(gap)}</text>}
      <rect y={T - 7} width={Math.min(150, W * .16)} height={B - T + 14} fill={`url(#dark-${s.season})`} className="pointer-events-none"/>
      {there.length < cars.length && X(Math.floor(shown / step) * step) > 116 && <text x="12" y={H - 4}>{cars.length - there.length} more behind</text>}
    </svg>
  </div>
}

function Tile({ s, measure, on, pick }: { s: DominantSeason; measure: Measure; on: boolean; pick: (y: number) => void }) {
  const l = lead(s, measure)
  return <button type="button" aria-pressed={on} onClick={() => pick(s.season)} style={colour(s.car.name, s.season)}
    className={`tint relative block h-35.5 w-full cursor-pointer overflow-hidden rounded-[16px] border px-4 pt-3.5 text-left bg-[linear-gradient(160deg,color-mix(in_srgb,var(--series)_17%,transparent),var(--surface-2)_62%)] transition-[border-color,box-shadow] duration-200 ${on ? 'border-(--series) shadow-[0_0_0_1px_var(--series)]' : 'border-line hover:border-ink-34'}`}>
    <CarPicture season={s.season} className="absolute -right-3.5 top-3 w-37 upto-1100:w-32 upto-700:w-28"/>
    <span className="eyebrow absolute left-4 top-3.75">{place(s, measure)}</span>
    <span className="absolute inset-x-4 bottom-11.5 truncate text-[14.5px] font-[650]">{carName(s)} <span className="font-medium text-muted">{s.season}</span></span>
    <span className="absolute bottom-3 left-4 text-[29px] font-[250] leading-none tracking-[-.04em] tabular-nums">{times(l.x)}</span>
    <span className="absolute right-3.5 bottom-3.75 text-muted text-[11.5px] tabular-nums upto-700:right-2.5 upto-700:text-[10px]">likely {l.lo.toFixed(1)}–{l.hi.toFixed(1)}</span>
  </button>
}

// ---- every season ----------------------------------------------------------------------------

type Sort = 'place' | 'season' | 'qualifying' | 'race' | 'won' | 'best'
const SORTS: Record<Sort, (s: DominantSeason, m: Measure) => number> = { place: (s, m) => -place(s, m), season: s => s.season, qualifying: s => s.qualifying?.x ?? -99, race: s => s.race?.x ?? -99, won: s => s.win_share, best: s => s.p_best }
const GRID = 'grid grid-cols-[34px_104px_minmax(130px,1.1fr)_minmax(150px,1.5fr)_84px_minmax(90px,.9fr)_72px_60px_minmax(118px,1fr)_62px_minmax(120px,1fr)] items-center gap-x-3 upto-1180:grid-cols-[34px_92px_minmax(120px,1.1fr)_minmax(130px,1.4fr)_minmax(90px,.9fr)_72px_60px_110px] upto-900:grid-cols-[26px_minmax(0,1fr)_64px_66px] upto-900:gap-x-2.5'
/** Only on a wide window; from a small laptop up. */
const WIDE = 'upto-1180:hidden', MID = 'upto-900:hidden'

function Everyone({ order, measure, road, pick }: { order: DominantSeason[]; measure: Measure; road: number[]; pick: (y: number) => void }) {
  const [sort, setSort] = useState<Sort>('place')
  const rows = useMemo(() => [...order].sort((a, b) => SORTS[sort](b, measure) - SORTS[sort](a, measure) || place(a, measure) - place(b, measure)), [order, sort, measure])
  const most = Math.max(...order.map(s => lead(s, measure).hi))
  const Head = ({ by, children, className = '', say }: { by?: Sort; children: ReactNode; className?: string; say?: string }) => by
    ? <button type="button" aria-pressed={sort === by} onClick={() => setSort(by)} {...(say ? tip(say) : {})} className={`cursor-pointer text-left hover:text-ink ${sort === by ? 'text-ink' : ''} ${className}`}>{children}{sort === by && ' ↓'}</button>
    : <span className={className} {...(say ? tip(say) : {})}>{children}</span>
  return <div>
    <div className={`${GRID} border-b border-line px-3 pb-2.5 text-muted text-[11.5px] font-[650]`}>
      <Head by="place">#</Head><Head by="season" className={`${MID} col-span-2`}>Season and car</Head><span className="hidden upto-900:block">Season and car</span>
      <Head by="place">{measure === MEASURES[0] ? 'Ahead by' : 'Ahead of the middle'}</Head><Head className={WIDE} say="The lead lies in this range with 80 % certainty">Likely</Head><Head className={MID}>Second best</Head>
      <Head by="qualifying" className={MID} say="The lead over the best other car in qualifying">Qualifying</Head><Head by="race" className={MID} say="The lead over the best other car in the race">Race</Head>
      <Head by="won">Races won</Head><Head by="best" className={`${WIDE} [&&]:text-right`} say="The chance that it really was the best car of its season">Best car</Head><Head className={WIDE}>Champion</Head>
    </div>
    <ol>{rows.map(s => { const l = lead(s, measure), on = road.includes(s.season), at = (v: number) => Math.max(0, v) / most * 100
      return <li key={s.season}><button type="button" aria-pressed={on} onClick={() => pick(s.season)} style={colour(s.car.name, s.season)}
        className={`tint ${GRID} w-full cursor-pointer border-b border-line px-3 py-2 text-left text-[13.5px] tabular-nums transition-colors duration-150 hover:bg-surface-hover ${on ? 'bg-[linear-gradient(90deg,color-mix(in_srgb,var(--series)_24%,transparent),transparent_70%)] shadow-[inset_3px_0_0_var(--series)]' : ''}`}>
        <span className="text-muted">{place(s, measure)}</span>
        <CarPicture season={s.season} className={`w-full ${MID}`}/>
        <span className="min-w-0"><b className="block truncate font-[650]">{carName(s)}{s.as_driven && <sup className="ml-0.5 text-muted" {...tip({ who: 'As driven', text: 'Too few drivers could be taken out of their cars that season.' })}>*</sup>}</b>
          <small className="block truncate text-muted text-[12px]">{s.season}</small></span>
        <span className="flex items-center gap-2.5 upto-900:justify-end" {...tip({ who: `${carName(s)} ${s.season}`, big: times(l.x, 2), say: measure === MEASURES[0] ? `ahead of ${teamIn(s.second, s.season)}` : 'ahead of the middle car', range: { at: l.x, lo: l.lo, hi: l.hi }, foot: 'likely range (80 %)' })}>
          <span className={`relative h-3.5 min-w-0 flex-1 ${MID}`}><i className="absolute inset-y-0 left-0 rounded-r-[5px] bg-[linear-gradient(90deg,color-mix(in_srgb,var(--series)_25%,transparent),var(--series))]" style={{ width: at(l.x) + '%' }}/>
            <i className="absolute top-1/2 h-px bg-ink-62" style={{ left: at(l.lo) + '%', width: at(l.hi) - at(l.lo) + '%' }}/></span>
          <b className="w-11 flex-none text-right text-[15px] font-[680]">{times(l.x, 2)}</b></span>
        <span className={`text-muted text-[12.5px] ${WIDE}`}>{l.lo.toFixed(1)}–{l.hi.toFixed(1)}</span>
        <span className={`truncate ${MID}`}>{teamIn(s.second, s.season)}</span>
        <Lead x={s.qualifying} why={s.qualifying ? undefined : NO_QUALIFYING}/><Lead x={s.race}/>
        <span className="flex items-center gap-2 upto-900:justify-end"><span className={`h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-ink-8 ${MID}`}><i className="block h-full rounded-full bg-ink-45" style={{ width: s.win_share * 100 + '%' }}/></span>
          <span className="flex-none whitespace-nowrap">{RATIO(s.wins, s.races)}</span></span>
        <span className={`text-right ${WIDE}`}>{s.p_best > .995 ? '99+' : Math.round(s.p_best * 100)} %</span>
        <span className={`truncate ${WIDE}`}>{s.champion.name.split(' ').slice(-1)[0]} {s.title ? <span className="text-muted text-[12px]">in this car</span> : <span className="text-muted text-[12px]">{teamIn(s.champion_team, s.season)}</span>}</span>
      </button></li> })}</ol>
  </div>
}

const Lead = ({ x, why }: { x: DominantSession | null; why?: string }) => <span className={`${MID} ${x ? '' : 'text-muted'}`} {...tip(x ? { big: times(x.x, 2), say: x.x < 0 ? 'behind the best car there' : 'ahead of the best other car there', foot: `${Math.abs(x.pct).toFixed(2)} % of a lap` } : { why: why ?? 'Not used in this season.' })}>{x ? times(x.x) : '–'}</span>
