import { code, surname } from '../analysis/picked'
import { useRef, useState, type CSSProperties } from 'react'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import type { AllTimeDriver, AllTimeLeader, AllTimeMark, RatingsAllTime } from '../api/types/ratings-all-time'
import { useWidth } from '../ui/width'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { ratingsAllTime } from '../methods/ratings'
import { CardKit } from '../share/Tools'
import { sheet } from '../share/sheet'
import { teamDisplayName } from '../theme/teamColours'
import { Card } from '../ui/Card'
import { Frames } from '../ui/Frames'
import { Method } from '../ui/Method'
import { Empty, ErrorState } from '../ui/States'
import { tip } from '../ui/tip'
import { AVERAGE, careerPaths, CareerLine, peakAt, type Height } from './CareerLine'
import { allTimePicture, allTimePlaces } from './pictures'
import { two, whole } from './RatingsViews'

/* One rating for a whole career: the best three as cards, every career in one chart, the others as rows that open. Every figure comes from the API. */

const BY = ['Peak', 'Current'] as const
export type By = typeof BY[number]
const TOP = 3, FIRST = 20, MORE = 20

/** Loaded when first asked for, then kept. */
export function useAllTime(on: boolean) {
  const asked = useRef(on)
  if (on) asked.current = true
  return useApi(async signal => asked.current ? await api.ratingsAllTime(signal) : null, [asked.current])
}

const gp = (race: string) => race.replace('Grand Prix', 'GP')
export const reached = (m: AllTimeMark) => `${gp(m.race)} ${m.season}`
export const years = (d: AllTimeDriver) => d.racing ? `${d.first_season}–today` : d.first_season === d.last_season ? String(d.last_season) : `${d.first_season}–${d.last_season}`
/** What the last rating is called: a driver who has stopped has a final one. */
const nowName = (d: AllTimeDriver) => d.racing ? 'Current' : 'Final'
const peakTeam = (d: AllTimeDriver) => teamDisplayName(d.peak.team.name, d.peak.season)
/** How far the last rating is below the peak, in the whole points shown: it can never be above it. */
const below = (d: AllTimeDriver) => Math.round(d.peak.rating) - Math.round(d.now.rating)
export const gapSaid = (d: AllTimeDriver) => d.below_peak === 0 ? 'at the peak' : below(d) ? `${below(d)} below the peak` : 'just below the peak'
const range = (m: AllTimeMark) => `${whole(m.lo)}–${whole(m.hi)}`

type Fact = readonly [label: string, value: string | number, side?: string]
const Facts = ({ of }: { of: Fact[] }) => <dl className="grid content-start">{of.map(([label, value, side], i) =>
  <div key={i} className="py-2 gap-3 flex justify-between items-baseline border-b border-line last:border-b-0 text-[13px]"><dt className="text-muted">{label}</dt>
    <dd className="m-0 text-right font-[650] tabular-nums">{value}{side && <small className="ml-1.5 text-muted text-[12px] font-normal">{side}</small>}</dd></div>)}</dl>

const peakFacts = (d: AllTimeDriver): Fact[] => [['Peak', two(d.peak.rating)], ['Reached', reached(d.peak)], ['Likely range', range(d.peak)]]
const nowFacts = (d: AllTimeDriver): Fact[] => [[nowName(d), two(d.now.rating), d.below_peak === 0 ? 'at the peak' : `${two(d.below_peak)} below`],
  ['After', reached(d.now), d.racing ? undefined : 'the last race'], ['Likely range', range(d.now)]]
const raceFacts = (d: AllTimeDriver, place?: Fact): Fact[] => [...place ? [place] : [], ['Races', d.races, `${d.finished} finished`], ['Own mistakes', d.own_mistakes], ['Collisions', d.collisions], ["Not the driver's doing", d.not_own]]

const Chevron = ({ up }: { up: boolean }) => <svg className={`flex-none transition-transform duration-180 motion-reduce:transition-none ${up ? 'rotate-180' : ''}`} aria-hidden="true" width="14" height="14" viewBox="0 0 16 16"><path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"/></svg>

/** The switches of the page, in its heading: what the list and the picture are ranked by, and who is on it. */
export function useCareerList() {
  const [by, setBy] = useState<By>('Peak'), [racing, setRacing] = useState(false)
  return { by, setBy, racing, setRacing }
}
type List = ReturnType<typeof useCareerList>
const ranked = (data: RatingsAllTime, { by, racing }: List) => {
  const at = (d: AllTimeDriver) => by === 'Peak' ? d.peak.rating : d.now.rating
  const order = [...data.drivers].sort((a, b) => at(b) - at(a))
  return { order, all: racing ? order.filter(d => d.racing) : order }
}

export function AllTimeSwitches({ data, list }: { data: RatingsAllTime; list: List }) {
  const { by, setBy, racing, setRacing } = list, { all } = ranked(data, list)
  const table = sheet(all, { Place: (_, i) => i + 1, Driver: d => d.driver.name, 'From season': d => d.first_season, 'To season': d => d.last_season, 'Still racing': d => d.racing,
    Peak: d => d.peak.rating, 'Peak reached': d => reached(d.peak), 'Team at the peak': peakTeam, 'Peak likely from': d => d.peak.lo, 'Peak likely to': d => d.peak.hi,
    'Current or final': d => d.now.rating, After: d => reached(d.now), 'Likely from': d => d.now.lo, 'Likely to': d => d.now.hi, 'Below the peak': d => d.below_peak,
    Races: d => d.races, Finished: d => d.finished, 'Own mistakes': d => d.own_mistakes, Collisions: d => d.collisions, "Not the driver's doing": d => d.not_own })
  const share = allTimePicture({ drivers: all, by, racing: racing ? data.season : null, after: `After the ${gp(data.race)} ${data.season}` })
  // one share button for the whole page: the picture and the table are of what is selected when it is pressed
  return <CardKit label={`Share ${allTimePlaces(all.length)}`} share={share} table={table}>{tools =>
    <div data-share="All-time rating" data-method={ratingsAllTime.id} className="gap-2 flex flex-wrap items-center">
      <Segments label="Rank by" options={BY} value={by} change={setBy}/>
      <button type="button" aria-pressed={racing} onClick={() => setRacing(!racing)} className="px-3.5 min-h-10 rounded-[13px] border border-line text-muted text-[13px] font-semibold whitespace-nowrap cursor-pointer transition-colors duration-150 hover:bg-surface-hover aria-pressed:bg-pressed aria-pressed:text-ink">Racing in {data.season} only</button>
      {tools}
    </div>}</CardKit>
}

export function AllTime({ state, list }: { state: ReturnType<typeof useAllTime>; list: List }) {
  if (state.status === 'error') return state.error.status === 404 ? <Card><Empty>{state.error.message}</Empty></Card> : <ErrorState message="The all-time rating could not be loaded." retry={() => location.reload()}/>
  if (state.status === 'loading' || !state.data) return <Frames of="ratings-all-time"/>
  return <Ranking data={state.data} list={list}/>
}

const THIN = 'font-light tracking-[-.045em] leading-[.9] tabular-nums'
const lined = (d: AllTimeDriver) => tip({ who: d.driver.name, side: years(d), rows: [['Peak', `${whole(d.peak.rating)}, ${reached(d.peak)}`], [nowName(d), whole(d.now.rating)]], foot: `${gapSaid(d)} · dotted: ${AVERAGE}, the average driver` })

/** One of the best three: the rating asked for large, the career rising and falling under it. */
function TopCard({ d, rank, by, height, open, toggle, place }: { d: AllTimeDriver; rank: number; by: By; height: Height; open: boolean; toggle: () => void; place?: Fact }) {
  const first = rank === 1, peak = by === 'Peak', mark = peak ? d.peak : d.now
  const from = d.at[0], to = d.at[d.at.length - 1], end = d.line[d.line.length - 1], y = (v: number) => `${(height.hi - v) / (height.hi - height.lo) * 100}%`
  return <article style={colour(d.peak.team.name, d.peak.season)} className={`tint rounded-[24px] border relative overflow-hidden bg-(image:--glass) ${first
    ? 'border-[color-mix(in_srgb,var(--series)_75%,transparent)] [box-shadow:0_0_70px_-18px_var(--series),var(--card-shadow)] upto-1000:order-first' : 'border-[color-mix(in_srgb,var(--series)_32%,transparent)] shadow-(--card-shadow)'}`}>
    <span aria-hidden="true" className="absolute right-4 -top-4 text-[190px] font-extralight leading-none tracking-[-.08em] text-(--series) opacity-20">{rank}</span>
    <div className="px-6.5 pt-6 relative">
      <h3 className={`font-[750] leading-[1.1] tracking-[-.02em] ${first ? 'text-[28px]' : 'text-[23px]'}`}>{d.driver.name}</h3>
      <p className="mt-1.5 text-muted text-[12.5px]">{years(d)} · {d.races} races</p>
      <p className="mt-4 gap-3.5 flex items-end"><b className={`${THIN} ${first ? 'text-[92px] upto-1200:text-[72px]' : 'text-[70px] upto-1200:text-[58px]'}`}>{whole(mark.rating)}</b>
        <span className="pb-1 text-muted text-[12.5px] leading-[1.5]"><b className="text-ink font-bold">{peak ? 'peak' : nowName(d).toLowerCase()}</b>, {reached(mark)}<br/>{peak ? `with ${peakTeam(d)}` : gapSaid(d)}</span></p>
      <button type="button" aria-expanded={open} onClick={toggle} className="mt-2 -ml-2 px-2 py-1.5 gap-1.5 inline-flex items-center rounded-[8px] text-muted text-[12.5px] cursor-pointer hover:text-ink hover:bg-surface-hover">{open ? 'Less' : 'More'}<Chevron up={open}/></button>
      {open && <div className="mt-1.5 pt-1 border-t border-line"><Facts of={[...peakFacts(d), ...nowFacts(d), ...raceFacts(d, place)]}/></div>}
    </div>
    <div className={`relative ${first ? 'h-62.5' : 'h-54'}`} role="img" aria-label={`Peak ${whole(d.peak.rating)}, ${nowName(d).toLowerCase()} ${whole(d.now.rating)}, ${gapSaid(d)}`} {...lined(d)}>
      <i className="absolute inset-x-0 border-t border-dashed border-ink opacity-25" style={{ top: y(AVERAGE) }}/><small className={`absolute right-4 text-muted text-[10.5px] ${end < AVERAGE ? '-mt-4.5' : 'mt-1'}`} style={{ top: y(AVERAGE) }}>{AVERAGE}</small>
      <CareerLine d={d} from={from} to={to} height={height} width={3} dots={13} average={false} className="ml-6.5 mr-23 h-full"/>
      <span className="absolute w-17 right-2 -mt-3" style={{ top: y(end) }}><b className="block text-[20px] font-light tracking-[-.03em] leading-none tabular-nums">{whole(d.now.rating)}</b><small className="text-muted text-[11px]">{d.racing ? 'now' : 'final'}</small></span>
    </div>
  </article>
}

// ---- every career in one chart

/** Seasons in a row in which one driver was rated highest when the season ended. */
const reigns = (of: AllTimeLeader[]) => of.reduce<AllTimeLeader[][]>((out, l) => { const run = out[out.length - 1]
  if (run && run[0].driver.id === l.driver.id && run[run.length - 1].season === l.season - 1) run.push(l); else out.push([l])
  return out }, [])
const span = (run: AllTimeLeader[]) => run.length > 1 ? `${run[0].season} to ${run[run.length - 1].season}` : String(run[0].season)

function Careers({ data, racing, height: { lo, hi }, find }: { data: RatingsAllTime; racing: boolean; height: Height; find: (name: string) => void }) {
  const [box, W] = useWidth<HTMLDivElement>(620, 2400, 1)
  const best = new Set(data.leaders.map(l => l.driver.id)), lit = (d: AllTimeDriver) => racing ? d.racing : best.has(d.driver.id)
  // of those racing today: from their first season on
  const H = 420, from = racing ? Math.min(...data.drivers.filter(lit).map(d => d.first_season)) : 1950, to = data.season + 1
  const x = (t: number) => (t - from) / (to - from) * W, y = (v: number) => 34 + (hi - v) / (hi - lo) * (H - 34)
  // the highest first, so that a name that has no room is always the lower one's
  const names: { d: AllTimeDriver; x: number; y: number; w: number }[] = []
  for (const d of data.drivers.filter(lit)) {
    const k = peakAt(d), w = (surname(d.driver.name).length + 5) * 7.2, px = x(d.at[k]), py = y(d.line[k])
    // over the peak, else beside it
    const at = [[px, py - 12], [px + w / 2 + 9, py + 4], [px - w / 2 - 9, py + 4]].map(([cx, cy]) => ({ d, w, x: Math.max(w / 2, Math.min(W - w / 2, cx)), y: cy }))
      .find(p => !names.some(n => Math.abs(n.x - p.x) < (n.w + w) / 2 + 6 && Math.abs(n.y - p.y) < 16))
    if (at) names.push(at)
  }
  const team = (d: AllTimeDriver) => colour(d.peak.team.name, d.peak.season), decades = Array.from({ length: to - from }, (_, i) => from + i).filter(t => t % (racing ? 5 : 10) === 0)
  const grid = [1300, 1500, 1700, 1900, 2100].filter(v => v > lo && v < hi)
  return <Card eyebrow="Every career since 1950" title="The best of their time" actions={<p className="text-muted text-[12.5px] upto-760:hidden">Hover a line for its driver, click it to find the driver in the list</p>}
    table={sheet(data.leaders, { Season: l => l.season, 'Rated highest at the end': l => l.driver.name, Team: l => teamDisplayName(l.team.name, l.season), Rating: l => l.rating })}>
    <div ref={box} className="mt-3 overflow-x-auto overflow-y-hidden"><div style={{ width: W }}>
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="block" role="img" aria-label="The rating of every driver after every race since 1950">
        <defs>{data.drivers.filter(lit).map(d => <linearGradient key={d.driver.id} id={`under-${d.driver.id}`} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="var(--series)" stopOpacity=".3" className="tint" style={team(d)}/><stop offset=".8" stopColor="var(--series)" stopOpacity="0" className="tint" style={team(d)}/></linearGradient>)}</defs>
        {grid.map(v => <g key={v}><line x1="0" x2={W} y1={y(v)} y2={y(v)} className="stroke-line"/><text x="0" y={y(v) - 5} className="fill-muted text-[11px]">{v === AVERAGE ? `${v}, the average driver` : v}</text></g>)}
        {data.drivers.filter(d => d.last_season >= from).sort((a, b) => Number(lit(a)) - Number(lit(b)) || a.peak.rating - b.peak.rating).map(d => { const { line, area } = careerPaths(d, x, y, H), on = lit(d)
          return <g key={d.driver.id} className="tint group cursor-pointer" style={team(d)} onClick={() => find(d.driver.name)} {...lined(d)}>
            {on && <path d={area} fill={`url(#under-${d.driver.id})`} className="pointer-events-none"/>}
            <path d={line} className={`fill-none transition-opacity duration-150 ${on ? 'stroke-(--series) stroke-2 opacity-90 group-hover:stroke-[3.5] group-hover:opacity-100' : 'stroke-ink stroke-1 opacity-9 group-hover:stroke-(--series) group-hover:stroke-2 group-hover:opacity-100'}`} strokeLinejoin="round"/>
            <path d={line} className="fill-none stroke-transparent stroke-[9px] [pointer-events:stroke]"/>
          </g> })}
        {names.map(({ d, x: cx, y: cy }) => { const k = peakAt(d)
          return <g key={d.driver.id} className="tint pointer-events-none" style={team(d)}><circle cx={x(d.at[k])} cy={y(d.line[k])} r="4.5" className="fill-(--series) stroke-canvas stroke-2"/>
            <text x={cx} y={cy} textAnchor="middle" className="fill-ink text-[12.5px] font-bold [paint-order:stroke] stroke-canvas stroke-3 [stroke-linejoin:round]">{surname(d.driver.name)} <tspan className="fill-muted font-normal">{whole(d.peak.rating)}</tspan></text></g> })}
      </svg>
      <p className="mt-4 mb-2 text-[13px] font-[650]">Rated highest at the time <span className="text-muted font-normal">when each season ended, among those who raced in it</span></p>
      <div className="relative h-8.5">{reigns(data.leaders.filter(l => l.season >= from)).map(run => { const l = run[run.length - 1], w = x(l.season + 1) - x(run[0].season), name = surname(l.driver.name), own = data.drivers.find(d => d.driver.id === l.driver.id)!
        return <button key={run[0].season} type="button" onClick={() => find(l.driver.name)} style={{ ...team(own), left: x(run[0].season), width: w - 2 } as CSSProperties} aria-label={`${l.driver.name}, ${span(run)}`}
          className={`tint absolute inset-y-0 rounded-[7px] bg-(--series) text-white text-[12px] font-bold truncate cursor-pointer transition-[filter] duration-150 hover:brightness-125 ${racing && !own.racing ? 'opacity-35' : ''}`}
          {...tip({ who: l.driver.name, side: span(run), rows: run.slice(-8).map(r => [`End of ${r.season}`, whole(r.rating)]), foot: run.length > 8 ? 'the last eight seasons of the run' : undefined })}>{name.length * 7.2 + 8 < w ? name : w > 27 ? code(l.driver.name) : ''}</button> })}</div>
      <div className="mt-1.5 relative h-5 text-muted text-[11.5px]">{decades.map(t => <span key={t} className="absolute" style={{ left: x(t) }}>{t}</span>)}</div>
    </div></div>
    <Method m={ratingsAllTime} lead={racing ? `In colour: everyone racing in ${data.season}. A thin line is every other career.` : 'In colour: everyone who was rated highest when a season ended. A thin line is every other career.'}/>
  </Card>
}

// ---- everyone, ranked

const COLS = 'gap-x-4 grid grid-cols-[34px_minmax(190px,250px)_minmax(200px,1fr)_84px_112px_104px_16px] items-center px-2 upto-1000:grid-cols-[30px_minmax(150px,220px)_minmax(120px,1fr)_70px_96px_16px] upto-760:gap-x-2.5 upto-760:grid-cols-[22px_minmax(0,1fr)_46px_58px_14px]'
const WIDE = 'upto-1000:hidden', MID = 'upto-760:hidden'

function Row({ d, rank, by, height, to, open, toggle, place }: { d: AllTimeDriver; rank: number; by: By; height: Height; to: number; open: boolean; toggle: () => void; place?: Fact }) {
  const figure = (on: boolean) => `text-right tracking-[-.03em] font-light tabular-nums whitespace-nowrap ${on ? 'text-ink text-[23px]' : 'text-muted text-[17px]'}`
  const small = 'ml-1.5 text-quiet text-[11px] tracking-normal font-normal upto-760:block upto-760:ml-0 upto-760:text-[10.5px]'
  return <li className={`tint border-t border-line ${open ? 'bg-surface' : ''}`} style={colour(d.peak.team.name, d.peak.season)}>
    <button type="button" aria-expanded={open} onClick={toggle} className={`${COLS} w-full h-13.5 text-left text-[13px] cursor-pointer hover:bg-surface-hover upto-760:h-14`}>
      <span className="text-quiet text-[14px] tabular-nums">{rank}</span>
      <span className="min-w-0 leading-[1.3]"><b className="block text-[14.5px] font-bold truncate">{d.driver.name}</b><small className="block text-quiet text-[12px] truncate">{peakTeam(d)} · {years(d)}</small></span>
      <span className={`${MID} block h-13.5 relative`} role="img" aria-label={`Peak ${whole(d.peak.rating)}, ${nowName(d).toLowerCase()} ${whole(d.now.rating)}, ${gapSaid(d)}`} {...lined(d)}>
        <Decades to={to} lines/><CareerLine d={d} from={1950} to={to} height={height} className="h-full"/></span>
      <span className={figure(by === 'Peak')}>{whole(d.peak.rating)}</span>
      <span className={figure(by === 'Current')}>{whole(d.now.rating)}<small className={small}>{d.racing ? 'now' : 'final'}</small></span>
      <small className={`${WIDE} text-right text-muted text-[12.5px]`}>{d.below_peak === 0 ? 'at the peak' : below(d) || 'under 1'}</small>
      <span className="text-muted"><Chevron up={open}/></span>
    </button>
    {open && <div className="pt-1 pb-3 pl-14 pr-6 gap-8.5 grid grid-cols-[1fr_1fr_1.1fr] upto-1000:grid-cols-[1fr] upto-1000:gap-0 upto-760:px-3.5"><Facts of={peakFacts(d)}/><Facts of={nowFacts(d)}/><Facts of={raceFacts(d, place)}/></div>}
  </li>
}

/** The years over the careers of the list, or their lines behind each. */
const Decades = ({ to, lines }: { to: number; lines?: boolean }) => <>{Array.from({ length: Math.ceil((to - 1950) / 10) }, (_, i) => 1950 + i * 10).map(t =>
  <i key={t} className={`absolute not-italic ${lines ? 'inset-y-0 border-l border-line' : 'text-[11px] tabular-nums'}`} style={{ left: `${(t - 1950) / (to - 1950) * 100}%` }}>{lines ? '' : t}</i>)}</>

function Ranking({ data, list }: { data: RatingsAllTime; list: List }) {
  const { by, racing } = list, { order, all } = ranked(data, list)
  const [cards, setCards] = useState(false)
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const [most, setMost] = useState(FIRST)
  const [sought, setSought] = useState(''), here = useRef<HTMLDivElement>(null)
  // one scale for everybody, so a line never changes with the filter
  const height: Height = { lo: Math.floor(Math.min(...data.drivers.map(d => Math.min(...d.line))) / 50) * 50, hi: Math.ceil(Math.max(...data.drivers.map(d => d.peak.rating)) / 50) * 50 }
  const high: Height = { lo: 1300, hi: height.hi + 40 }
  const place = (d: AllTimeDriver): Fact | undefined => racing ? ['Of all time', `No. ${order.indexOf(d) + 1}`, `of ${order.length}`] : undefined
  const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase(), q = plain(sought.trim())
  const rows = q ? all.filter(d => plain(d.driver.name).includes(q)) : all.slice(TOP, most), left = all.length - Math.max(most, TOP)
  const flip = (id: string) => setOpen(s => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n })
  const find = (name: string) => { if (racing && !data.drivers.find(d => d.driver.name === name)?.racing) list.setRacing(false); setSought(name); here.current?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' }) }
  const head = (on: boolean) => `text-right ${on ? 'text-ink font-bold' : ''}`
  return <>
    <div className="mt-1.5 gap-4.5 grid grid-cols-[1fr_1.14fr_1fr] items-end upto-1000:grid-cols-[1fr]">{[all[1], all[0], all[2]].filter(Boolean).map(d =>
      <TopCard key={d.driver.id} d={d} rank={all.indexOf(d) + 1} by={by} height={high} open={cards} toggle={() => setCards(!cards)} place={place(d)}/>)}</div>
    <Careers data={data} racing={racing} height={height} find={find}/>
    <div ref={here} className="scroll-mt-24"><Card eyebrow={racing ? `Racing in ${data.season}, with 25 races or more` : 'Every driver with 25 races or more'} title={by === 'Peak' ? 'Ranked by peak rating' : 'Ranked by current rating'} share={false}
      actions={<input type="search" value={sought} onChange={e => setSought(e.target.value)} placeholder="Find a driver" aria-label="Find a driver"
        className="px-3.5 rounded-[99px] border border-line w-[min(230px,60vw)] h-9.5 bg-surface text-ink text-[13.5px] [outline:none] transition-[border-color] duration-200 focus:border-[color-mix(in_srgb,var(--text)_35%,var(--line))] focus-visible:[outline:2px_solid_#aab3ff]"/>}>
      {rows.length > 0 && <div className={`${COLS} pb-2 text-quiet text-[11.5px] whitespace-nowrap upto-760:hidden`}><span>#</span><span>Driver, team at the peak</span><span className="block h-4 relative"><Decades to={data.season + 1}/></span>
        <span className={head(by === 'Peak')}>Peak</span><span className={head(by === 'Current')}>Now or final</span><span className={`${WIDE} text-right`}>Below the peak</span><span/></div>}
      {rows.length ? <ol data-least="700">{rows.map(d => <Row key={d.driver.id} d={d} rank={all.indexOf(d) + 1} by={by} height={height} to={data.season + 1} open={open.has(d.driver.id)} toggle={() => flip(d.driver.id)} place={place(d)}/>)}</ol>
        : <Empty>{q ? `No driver with 25 races or more matches “${sought.trim()}”.` : 'Nobody further.'}</Empty>}
      {!q && all.length > FIRST && <button type="button" onClick={() => setMost(left > 0 ? most + MORE : FIRST)}
        className="px-5 py-2.5 mx-auto mt-4 rounded-pill border border-line block bg-surface text-ink text-[13px] font-[650] cursor-pointer hover:bg-pressed">{left > 0 ? 'Show more' : 'Show fewer'}</button>}
      <Method m={ratingsAllTime} lead="Filled dot: the peak. Open dot: now, or the last race. Click a driver for the exact figures and the likely range." notes={[
        ['Drivers without a place', `${data.unranked} drivers with fewer than 25 races are not listed: too few to say how good they were. They count as opponents all the same.`],
        ['Indianapolis 500', 'It counted for the championship from 1950 to 1960, with other drivers and other cars than the rest of the season, so it is left out.']]}/>
    </Card></div>
  </>
}
