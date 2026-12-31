import { useId, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { api } from '../../api/client'
import type { ChanceExtreme, Comebacks } from '../../api/types/comebacks'
import { useApi } from '../../api/useApi'
import { Segments } from '../../championship/Segments'
import { colour } from '../../championship/standings'
import { comebacks as method, whenDecided } from '../../methods/history'
import { sheet } from '../../share/sheet'
import { teamDisplayName } from '../../theme/teamColours'
import { Card } from '../../ui/Card'
import { Frames } from '../../ui/Frames'
import { Method } from '../../ui/Method'
import { Empty, ErrorState } from '../../ui/States'
import { tip } from '../../ui/tip'
import { useWidth } from '../../ui/width'
import { surname } from '../picked'
import { CarPicture, RaceCar } from '../RaceCar'
import { ordinal } from '../Tyre'
import { alone, Flag, near, NIGHT, nth, paint, pct, race, said, THIN, when } from './figures'

const LISTS = ['Comebacks', 'Lost wins'] as const
type List = typeof LISTS[number]
const TEN = 'The top ten'
/** Rows of the whole list shown at once. */
const PAGE = 60
const key = (x: ChanceExtreme) => `${x.event_key}.${x.driver.driver.id}`
const who = (x: ChanceExtreme) => surname(x.driver.driver.name)
const story = (event: string) => `/analysis/${event.slice(0, 4)}/race-story?race=${Number(event.slice(5))}`
/** "last after lap 39", "started 14th". */
const standing = (x: ChanceExtreme) => !x.lap ? x.grid ? `started ${ordinal(x.grid)}` : 'started from the pits' : `${x.place === x.running ? 'last' : ordinal(x.place ?? x.running)} ${when(x.lap)}`
const ended = (x: ChanceExtreme) => x.finish ? `finished ${ordinal(x.finish)}` : 'did not finish'

export function ComebacksView() {
  const all = useApi(signal => api.comebacks(signal), [])
  if (all.status === 'loading') return <Frames of="comebacks"/>
  if (all.status === 'error') return <Card>{all.error.status === 404 ? <Empty>The chances are not worked out yet.</Empty> : <ErrorState message="The races could not be loaded." retry={() => location.reload()}/>}</Card>
  return <><Races d={all.data}/><Decided d={all.data}/></>
}

function Races({ d }: { d: Comebacks }) {
  const [search, setSearch] = useSearchParams(), top = useRef<HTMLDivElement>(null)
  const list: List = search.get('list') === 'lost' ? LISTS[1] : LISTS[0], lost = list === LISTS[1], order = lost ? d.lost : d.comebacks
  const [show, setShow] = useState<string>(TEN), whole = `All ${order.length}`, open = show !== TEN
  const place = useMemo(() => new Map(order.map((x, i) => [key(x), i + 1])), [order])
  const asked = (search.get('races')?.split(',') ?? []).filter((k, i, l) => place.has(k) && l.indexOf(k) === i).slice(0, 2)
  // the races asked for, else the first two of the list
  const picks = asked.length ? asked : order.slice(0, 2).map(key), stage = picks.map(k => order[place.get(k)! - 1])
  const set = (changes: Record<string, string | null>) => setSearch(q => { const n = new URLSearchParams(q); for (const [k, v] of Object.entries(changes)) if (v) n.set(k, v); else n.delete(k); return n }, { replace: true, preventScrollReset: true })
  /** A race picked takes the place of the one that has stood there longer; one that is there leaves. */
  const pick = (k: string) => { set({ races: (picks.includes(k) ? picks.length > 1 ? picks.filter(x => x !== k) : picks : [...picks, k].slice(-2)).join(',') }); if (open && !picks.includes(k)) top.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }
  const first = order[0], seventy = near(d.checks, .7)
  const title = lost ? `${who(first)} had the ${race(first.name, first.season)} at ${said(first.chance)} and ${first.finish ? `finished ${nth(first.finish)}` : 'went out'}`
    : `${who(first)} won from ${first.lap && first.place === first.running ? 'last' : first.lap && first.place ? nth(first.place) : nth(first.grid || first.running)} place and a chance ${first.chance < .0001 ? said(first.chance) : 'of ' + said(first.chance)}`
  const table = sheet(order, { Place: (_, i) => i + 1, Driver: x => x.driver.driver.name, Team: x => x.driver.team.name, Race: x => x.name, Season: x => x.season, [lost ? 'Highest chance (%)' : 'Lowest chance (%)']: x => x.chance * 100, 'After lap': x => x.lap, Laps: x => x.laps, 'Place then': x => x.place, Started: x => x.grid || null, Finished: x => x.finish })
  return <Card eyebrow={lost ? 'From the highest chance to a lost win' : 'From the lowest chance to the win'} title={title} table={table}
    actions={<Segments label="List" options={LISTS} value={list} change={l => { set({ list: l === LISTS[1] ? 'lost' : null, races: null }); setShow(TEN) }}/>}>
    <div ref={top} className="grid scroll-mt-28 gap-2">{stage.map((x, i) => <Stage key={i} x={x} place={place.get(key(x))!} of={order.length} lost={lost}/>)}</div>
    <div className="mt-6 mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <h3 className="text-[15.5px] font-[720]">{open ? lost ? `Every driver who had it at 50 % or more and lost it` : `Every winner since ${d.from}` : lost ? 'The ten biggest lost wins' : 'The ten biggest comebacks'}<span data-screen="" className="ml-2 text-muted text-[13.5px] font-normal">pick any two</span></h3>
      <Segments label="Races" options={[TEN, whole]} value={open ? whole : TEN} change={setShow}/></div>
    {open ? <Everyone key={list} order={order} picks={picks} pick={pick}/> : <ul className="grid grid-cols-5 gap-2.5 upto-900:grid-cols-2 upto-700:gap-2">{order.slice(0, 10).map((x, i) => <li key={key(x)}><Tile x={x} place={i + 1} lost={lost} on={picks.includes(key(x))} pick={() => pick(key(x))}/></li>)}</ul>}
    <Method m={method} c={{ said: seventy && Math.round(seventy.said * 100), won: seventy && Math.round(seventy.won * 100), races: d.races }} lead={lost ? 'The driver’s chance after every lap, and its highest point. Click a race to put it on top.' : 'The winner’s chance after every lap, and its lowest point. Click a race to put it on top.'} notes={[
      !lost && ['Very small chances', 'Below a tenth of a percent the figure is rough: such wins are too few to tell one in a thousand from one in ten thousand. The order of the first few races is less certain than the order below them.'],
      ['Races before 2018', 'Only lap times and pit stops are known for them, not the state of the track, so their chances are a little less certain.'],
    ]}/>
  </Card>
}

function Tile({ x, place, on, pick, lost }: { x: ChanceExtreme; place: number; on: boolean; pick: () => void; lost: boolean }) {
  return <button type="button" aria-pressed={on} onClick={pick} data-driver={x.driver.driver.id} style={paint(alone(x.driver), x.season)}
    className={`tint relative block h-35.5 upto-1280:h-39 w-full cursor-pointer overflow-hidden rounded-2xl border text-left bg-surface-2 bg-[linear-gradient(135deg,color-mix(in_srgb,var(--series)_30%,transparent),color-mix(in_srgb,var(--series)_4%,transparent)_72%)] transition-[border-color,box-shadow] duration-200 ${on ? 'border-(--series) shadow-[0_0_0_1px_var(--series)]' : 'border-line hover:border-ink-34'}`}>
    <CarPicture season={x.season} className="absolute -right-3.5 top-3 w-33 upto-1280:w-28 upto-700:w-26"/>
    <span className="eyebrow absolute left-4 top-3.75">{place}</span>
    <span className="absolute inset-x-4 bottom-11.5 truncate text-[14.5px] font-[660] upto-1280:bottom-13 upto-700:text-[13px]">{who(x)} <span className="font-[480] text-muted upto-1280:block upto-700:text-[12px]">{race(x.name)} {x.season}</span></span>
    <span className={`${THIN} absolute bottom-3.25 left-4 text-[29px] upto-700:text-[23px]`}>{pct(x.chance)}</span>
    <span className="absolute right-3.5 bottom-3.75 text-muted text-[11.5px] upto-1280:hidden">{lost ? ended(x) : standing(x)}</span>
  </button>
}

/** The whole list, in columns read from top to bottom. */
function Everyone({ order, picks, pick }: { order: ChanceExtreme[]; picks: string[]; pick: (k: string) => void }) {
  const [n, setN] = useState(PAGE)
  return <>
    <ol className="columns-3 gap-6 upto-1280:columns-2 upto-700:columns-1">{order.slice(0, n).map((x, i) => { const on = picks.includes(key(x))
      return <li key={key(x)} className="break-inside-avoid"><button type="button" aria-pressed={on} onClick={() => pick(key(x))} data-driver={x.driver.driver.id} style={paint(alone(x.driver), x.season)}
        {...tip({ who: x.driver.driver.name, side: teamDisplayName(x.driver.team.name, x.season), big: pct(x.chance), say: standing(x), rows: [['Started', x.grid ? ordinal(x.grid) : 'from the pits'], ['Finished', x.finish ? ordinal(x.finish) : 'not classified']], go: on ? undefined : 'put it on top' })}
        className={`tint grid w-full cursor-pointer grid-cols-[34px_4px_minmax(0,1fr)_auto] items-center gap-x-2.5 rounded-lg px-2 py-1.75 text-left text-[13.5px] transition-colors duration-150 ${on ? 'bg-[color-mix(in_srgb,var(--series)_24%,transparent)]' : 'hover:bg-surface-hover'}`}>
        <span className="text-right text-muted text-[12px] tabular-nums">{i + 1}</span><i className="h-4 rounded-[2px] bg-(--series)"/><span className="truncate"><b className="font-[650]">{who(x)}</b> <span className="text-muted">{race(x.name)} {x.season}</span></span><b className="font-[600] tabular-nums">{pct(x.chance)}</b></button></li> })}</ol>
    {n < order.length && <button type="button" data-screen="" onClick={() => setN(n + PAGE * 2)} className="px-4 py-2 mx-auto mt-3 rounded-[99px] border border-line block bg-surface text-ink text-[13px] font-[650] cursor-pointer hover:bg-pressed">Show {Math.min(PAGE * 2, order.length - n)} more</button>}
  </>
}

/** One race: the driver's chance after every lap, its lowest or highest point marked, and beside it what it comes to. */
function Stage({ x, place, of, lost }: { x: ChanceExtreme; place: number; of: number; lost: boolean }) {
  return <article data-driver={x.driver.driver.id} style={paint(alone(x.driver), x.season)} aria-label={`${x.driver.driver.name}, ${x.name} ${x.season}: ${pct(x.chance)} ${when(x.lap)}`} className="tint grid grid-cols-[minmax(0,1fr)_316px] overflow-hidden rounded-2xl border border-line upto-1100:grid-cols-[minmax(0,1fr)_260px] upto-900:grid-cols-1">
    <Curve x={x} lost={lost}/>
    <div className="grid content-center border-l border-line bg-[linear-gradient(115deg,color-mix(in_srgb,var(--series)_26%,transparent),transparent_64%)] px-6 py-4 upto-900:border-l-0 upto-900:border-t">
      <p className="eyebrow">{ordinal(place)} of {of} · {x.season}</p>
      <h3 className="mt-1 text-[21px] font-bold tracking-[-.02em]">{x.driver.driver.name}</h3>
      <p className="text-muted text-[14px]">{race(x.name)} · {teamDisplayName(x.driver.team.name, x.season)}</p>
      <p className={`${THIN} mt-3 mb-2 text-[56px] upto-1100:text-[46px]`}>{pct(x.chance)}</p>
      <p className="text-muted text-[14px]">{lost ? `chance at the best moment, ${ended(x)}` : 'chance at the worst moment'}</p>
      <Link data-screen="" to={story(x.event_key)} className="mt-3 justify-self-start text-ink text-[13px] font-[650] no-underline hover:underline">Open the race →</Link>
    </div>
  </article>
}

function Curve({ x, lost }: { x: ChanceExtreme; lost: boolean }) {
  const state = useApi(signal => api.turningPoint(x.event_key, signal), [x.event_key])
  const [el, W] = useWidth<HTMLDivElement>(260, 1300, 2), id = 'curve' + useId().replace(/[^a-zA-Z0-9]/g, '')
  const phone = W < 560, H = 236, top = 26, B = H - 30, L = phone ? 40 : 48, R = phone ? 84 : 128, N = x.laps, X = (l: number) => L + l / N * (W - L - R), Y = (v: number) => B - v * (B - top)
  const ready = state.status === 'ok' && state.data.event.event_key === x.event_key, line = ready ? state.data.drivers.find(y => y.driver.id === x.driver.driver.id)?.chances ?? [] : [], last = line.length - 1
  const path = line.map((v, l) => `${X(l).toFixed(1)} ${Y(v).toFixed(1)}`).join('L'), px = X(x.lap), py = Y(x.chance), side = px < L + 90 ? 'start' : px > X(N) - 90 ? 'end' : 'middle', high = x.chance > .5
  // the figure stands clear of the line: above a low point, under a high one
  const say = high ? Math.min(B - 26, py + 64) : Math.min(...line.slice(Math.max(0, x.lap - Math.ceil(70 / (X(1) - X(0)))), x.lap + Math.ceil(70 / (X(1) - X(0)))).map(Y), Y(.38)) - 26, k = phone ? .52 : .87, ticks = [1, ...Array.from({ length: Math.floor(N / 10) }, (_, i) => (i + 1) * 10).filter(l => N - l > N * (phone ? .12 : .05) && (!phone || l % 20 === 0)), N]
  return <div ref={el} className={`min-w-0 ${NIGHT}`}><svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} data-own-motion="" className="block" role="img" aria-label={`Chance of winning after every lap of the ${x.name} ${x.season}`}>
    <defs><linearGradient id={`${id}-a`} x1="0" x2="0" y1="0" y2="1"><stop style={{ stopColor: 'var(--series)' }} stopOpacity=".72"/><stop offset="1" style={{ stopColor: 'var(--series)' }} stopOpacity=".04"/></linearGradient><linearGradient id={`${id}-b`}><stop stopColor="#090b10"/><stop offset="1" stopColor="#1d2028"/></linearGradient></defs>
    <rect width={W} height={H} fill={`url(#${id}-b)`}/>
    {[0, .5, 1].map(v => <g key={v}><path d={`M${L} ${Y(v)}H${X(N)}`} stroke="#fff" strokeOpacity=".11"/><text x={L - 9} y={Y(v) + 4} textAnchor="end" fontSize="11.5">{v * 100}{v === 1 && !phone ? ' %' : ''}</text></g>)}
    {last > 0 && <><path d={`M${path}L${X(last)} ${B}L${L} ${B}Z`} fill={`url(#${id}-a)`}/><path d={'M' + path} fill="none" stroke="var(--series)" strokeWidth="3" strokeLinejoin="round"/>
      {line.map((v, l) => <rect key={l} x={X(l - .5)} y={top} width={X(1) - X(0)} height={B - top} fill="transparent" {...tip({ who: x.driver.driver.name, side: when(l), big: pct(v), say: 'to win' })}/>)}</>}
    <Flag x={X(N)} y={top - 14} h={B - top + 18} n={phone ? 2 : 3}/>
    {last === N && <g transform={`translate(${X(N) + (phone ? 12 : 18) + 126 * k * .97} ${lost ? Y(0) - 16 : Y(1) + 18}) scale(${k})`} className="[filter:drop-shadow(0_0_9px_var(--series))]"><RaceCar season={x.season}/></g>}
    {last > 0 && last < N && <text x={X(last) + 9} y={B - 8} fontSize="12" className="[&&]:fill-[#f5f6f8]">out</text>}
    {last > 0 && <g className="pointer-events-none"><path d={high ? `M${px} ${py + 9}V${say - 26}` : `M${px} ${py - 9}V${say + 24}`} stroke="#fff" strokeOpacity=".7"/><circle cx={px} cy={py} r="6" fill="var(--series)" stroke="#fff" strokeWidth="2.2"/>
      <text x={px} y={say} textAnchor={side} fontSize="26" className="[&&]:fill-[#f5f6f8] font-[260] tracking-[-.03em] [paint-order:stroke] stroke-[#15181e] stroke-[4px]">{pct(x.chance)}</text><text x={px} y={say + 18} textAnchor={side} fontSize="12.5" className="[&&]:fill-[#d3d6de] [paint-order:stroke] stroke-[#15181e] stroke-[4px]">{standing(x)}</text></g>}
    {ticks.map(l => <text key={l} x={X(l)} y={H - 9} textAnchor="middle" fontSize="11.5">{l === 1 ? 'lap 1' : l}</text>)}
  </svg></div>
}

/** Every season: the middle race's turn as a column, every race as a dot. */
function Decided({ d }: { d: Comebacks }) {
  const [el, W] = useWidth<HTMLDivElement>(260, 1500, 2), id = 'decided' + useId().replace(/[^a-zA-Z0-9]/g, ''), phone = W < 620
  const H = phone ? 270 : 330, L = phone ? 36 : 92, n = d.seasons.length, col = (W - L) / n, Y = (v: number) => H - 34 - v * (H - 62), wide = Math.min(26, col * .66)
  const most = d.seasons.reduce((a, b) => b.middle > a.middle ? b : a)
  const title = most.middle > .5 ? `In ${most.season} most races were still open past half distance` : `In ${most.season} the races stayed open the longest`
  return <Card eyebrow={`${n} seasons`} title={title} table={sheet(d.seasons.flatMap(s => s.turns.map(t => ({ s, t }))), { Season: r => r.s.season, Race: r => r.t.name, Winner: r => r.t.winner, 'Turned on lap': r => r.t.lap || null, Laps: r => r.t.laps, 'Middle race of the season (% of its laps)': r => r.s.middle * 100 })}>
    <div ref={el}><svg viewBox={`0 0 ${W} ${H}`} width="100%" data-own-motion="" className="block">
      {[0, .5, 1].map(v => <g key={v}><path d={`M${L} ${Y(v)}H${W}`} className="stroke-line"/><text x={L - (phone ? 6 : 14)} y={Y(v) + 4} textAnchor="end" className="fill-muted" fontSize={phone ? 11 : 12.5}>{(phone ? ['start', 'half', 'flag'] : ['start', 'half distance', 'flag'])[v * 2]}</text></g>)}
      {d.seasons.map((s, i) => { const x = L + (i + .5) * col, m = s.turns.length
        return <g key={s.season}>
          <linearGradient id={`${id}-${i}`} x1="0" x2="0" y1="0" y2="1" className="tint" style={colour(s.team.name, s.season)}><stop style={{ stopColor: 'var(--series)' }} stopOpacity=".9"/><stop offset="1" style={{ stopColor: 'var(--series)' }} stopOpacity=".14"/></linearGradient>
          <g className="tint" style={colour(s.team.name, s.season)} data-team={s.team.id} {...tip({ who: String(s.season), side: `${m} races`, big: s.middle ? `${Math.round(s.middle * 100)} %` : 'The start', say: s.middle ? 'of the distance, when the middle race turned' : 'the middle race had its winner as the favourite from there', rows: [['Never in doubt', `${s.turns.filter(t => !t.lap).length} of ${m}`], ['Most wins', `${teamDisplayName(s.team.name, s.season)}, ${s.wins}`]] })}>
            <rect x={x - col / 2} y={Y(1)} width={col} height={Y(0) - Y(1)} fill="transparent"/>
            <rect x={x - wide / 2} y={Y(s.middle)} width={wide} height={Math.max(2, Y(0) - Y(s.middle))} rx={Math.min(5, wide / 3)} fill={`url(#${id}-${i})`}/></g>
          {s.turns.map((t, j) => <Link key={t.event_key} to={story(t.event_key)} aria-label={`${t.name} ${s.season}`}><g {...tip({ who: `${race(t.name)} ${s.season}`, big: t.lap ? `Lap ${t.lap}` : 'Never in doubt', say: t.lap ? `of ${t.laps}: from there ${surname(t.winner)} was the favourite` : `${surname(t.winner)} was the favourite from the start`, go: 'open the race' })}>
            <circle cx={x + ((j + .5) / m - .5) * wide * 1.1} cy={Y(t.lap / t.laps)} r={phone ? 3 : 6} fill="transparent"/><circle cx={x + ((j + .5) / m - .5) * wide * 1.1} cy={Y(t.lap / t.laps)} r={phone ? 1.4 : 2.4} className="fill-ink" opacity=".55"/></g></Link>)}
          <path d={`M${x - wide / 2 - 2} ${Y(s.middle)}h${wide + 4}`} className="stroke-ink pointer-events-none" strokeWidth={phone ? 1.6 : 2.5} strokeLinecap="round"/>
          {s.season % (phone ? 5 : col > 38 ? 2 : 4) === 0 && <text x={x} y={H - 10} textAnchor="middle" className="fill-muted" fontSize={phone ? 11 : 12}>{s.season}</text>}
        </g> })}
    </svg></div>
    <Method m={whenDecided} lead="A column ends where the middle race of the season turned, in the colour of the team with the most wins. A dot is one race."/>
  </Card>
}
