import { code } from '../analysis/picked'
import { useRef, useState } from 'react'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import type { AllTimeDriver, AllTimeMark, RatingsAllTime } from '../api/types/ratings-all-time'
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
import { allTimePicture, allTimePlaces } from './pictures'
import { two, whole } from './RatingsViews'

/* One rating for a whole career: the best three as cards, the others as rows that open. Every figure comes from the API. */

const BY = ['Peak', 'Current'] as const
export type By = typeof BY[number]
const TOP = 3, FIRST = 20, MORE = 20
/** The average driver on the grid. */
const AVERAGE = 1500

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
export const nowName = (d: AllTimeDriver) => d.racing ? 'Current' : 'Final'
export const peakTeam = (d: AllTimeDriver) => teamDisplayName(d.peak.team.name, d.peak.season)
/** How far the last rating is below the peak, in the whole points shown: it can never be above it. */
const below = (d: AllTimeDriver) => Math.round(d.peak.rating) - Math.round(d.now.rating)
export const gapSaid = (d: AllTimeDriver) => d.below_peak === 0 ? 'at the peak' : below(d) ? `${below(d)} below the peak` : 'just below the peak'
const range = (m: AllTimeMark) => `${whole(m.lo)}–${whole(m.hi)}`

type Scale = { lo: number; hi: number; x: (v: number) => number }

/** The peak and the last rating on one line, with the average driver marked; opened, the likely range of the peak behind it. */
function Rail({ d, scale: { x }, open }: { d: AllTimeDriver; scale: Scale; open: boolean }) {
  const p = x(d.peak.rating), n = x(d.now.rating)
  return <span className="block relative h-4.5" role="img" aria-label={`Peak ${whole(d.peak.rating)}, ${nowName(d).toLowerCase()} ${whole(d.now.rating)}, ${gapSaid(d)}`}
    {...tip({ who: d.driver.name, side: years(d), rows: [['Peak', whole(d.peak.rating)], [nowName(d), whole(d.now.rating)]], foot: `${gapSaid(d)} · the thin mark is ${AVERAGE}, the average driver` })}>
    <i className="absolute inset-x-0 top-1.75 h-1 rounded-[2px] bg-ink-9"/>
    {open && <i className="absolute top-1.25 h-2 rounded-[4px] bg-(--series) opacity-35" style={{ left: `${x(d.peak.lo)}%`, width: `${x(d.peak.hi) - x(d.peak.lo)}%` }}/>}
    <i className="absolute top-1.75 h-1 rounded-[2px] bg-(--series) opacity-60" style={{ left: `${n}%`, width: `${p - n}%` }}/>
    <i className="absolute top-0.75 h-3 w-px bg-muted" style={{ left: `${x(AVERAGE)}%` }}/>
    <i className="absolute top-0.75 size-3 -ml-1.5 rounded-full border-[2.5px] border-ink bg-canvas" style={{ left: `${n}%` }}/>
    <i className="absolute top-0.75 size-3 -ml-1.5 rounded-full bg-(--series)" style={{ left: `${p}%`, ...(d.below_peak === 0 ? { transform: 'scale(.62)' } : {}) }}/>
  </span>
}

type Fact = readonly [label: string, value: string | number, side?: string]
const Facts = ({ of }: { of: Fact[] }) => <dl className="grid content-start">{of.map(([label, value, side], i) =>
  <div key={i} className="py-2 gap-3 flex justify-between items-baseline border-b border-line last:border-b-0 text-[13px]"><dt className="text-muted">{label}</dt>
    <dd className="m-0 text-right font-[650] tabular-nums">{value}{side && <small className="ml-1.5 text-muted text-[12px] font-normal">{side}</small>}</dd></div>)}</dl>

const peakFacts = (d: AllTimeDriver): Fact[] => [['Peak', two(d.peak.rating)], ['Reached', reached(d.peak)], ['Likely range', range(d.peak)]]
const nowFacts = (d: AllTimeDriver): Fact[] => [[nowName(d), two(d.now.rating), d.below_peak === 0 ? 'at the peak' : `${two(d.below_peak)} below`],
  ['After', reached(d.now), d.racing ? undefined : 'the last race'], ['Likely range', range(d.now)]]
const raceFacts = (d: AllTimeDriver, place?: Fact): Fact[] => [...place ? [place] : [], ['Races', d.races, `${d.finished} finished`], ['Own mistakes', d.own_mistakes], ['Collisions', d.collisions], ["Not the driver's doing", d.not_own]]

const Chevron = ({ up }: { up: boolean }) => <svg className={`flex-none transition-transform duration-180 motion-reduce:transition-none ${up ? 'rotate-180' : ''}`} aria-hidden="true" width="14" height="14" viewBox="0 0 16 16"><path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"/></svg>

const FIGURE = 'px-3.5 pt-3 pb-2.75 gap-0.75 rounded-[14px] border grid content-between min-w-0'
function Figure({ label, value, side, lit, first }: { label: string; value: number; side: string; lit: boolean; first: boolean }) {
  return <div className={`${FIGURE} ${lit ? 'bg-surface border-[color-mix(in_srgb,var(--series)_45%,var(--line))]' : 'border-line'}`}>
    <small className="text-muted text-[10px] tracking-[.12em] uppercase">{label}</small>
    <b className={`font-light tracking-[-.04em] leading-[1.05] tabular-nums ${lit ? `text-ink ${first ? 'text-[54px] upto-1200:text-[46px]' : 'text-[46px]'}` : 'text-muted text-[38px]'}`}>{whole(value)}</b>
    <small className="text-muted text-[12px]">{side}</small></div>
}

function TopCard({ d, rank, by, scale, open, toggle, place }: { d: AllTimeDriver; rank: number; by: By; scale: Scale; open: boolean; toggle: () => void; place?: Fact }) {
  const first = rank === 1
  return <article style={colour(d.peak.team.name, d.peak.season)} className={`tint rounded-[24px] border relative [background:linear-gradient(160deg,color-mix(in_srgb,var(--series)_16%,transparent),transparent_55%),var(--glass)] ${first
    ? 'px-6 pt-6.5 pb-4.5 border-[color-mix(in_srgb,var(--series)_55%,transparent)] [box-shadow:0_0_60px_-18px_color-mix(in_srgb,var(--series)_70%,transparent),var(--card-shadow)] upto-1000:order-first' : 'px-5.5 pt-5 pb-4 border-line shadow-(--card-shadow)'}`}>
    <header className="gap-3.5 grid grid-cols-[auto_minmax(0,1fr)] items-start">
      <span className="px-2.25 py-2 rounded-[14px] grid content-between w-18.5 h-21.5 bg-[linear-gradient(150deg,var(--series),color-mix(in_srgb,var(--series)_55%,#000))] text-white"><small className="text-[10.5px] font-extrabold tracking-[.1em]">{code(d.driver.name)}</small><b className="justify-self-end text-[40px] leading-[.9] font-extrabold tracking-[-.04em]">{rank}</b></span>
      <div className="rt-who"><p className="eyebrow">{years(d)}</p><h3 className={`leading-[1.08] font-[750] tracking-[-.02em] ${first ? 'text-[26px]' : 'text-[22px]'}`}>{d.driver.name}</h3>
        <p>Peak with {peakTeam(d)} · {d.races} races</p></div>
    </header>
    <div className="my-4 gap-2.5 grid grid-cols-2">
      <Figure label="Peak" value={d.peak.rating} side={reached(d.peak)} lit={by === 'Peak'} first={first}/>
      <Figure label={nowName(d)} value={d.now.rating} side={gapSaid(d)} lit={by === 'Current'} first={first}/>
    </div>
    <Rail d={d} scale={scale} open={open}/>
    {open && <div className="mt-3.5 pt-1 border-t border-line"><Facts of={[...peakFacts(d), ...nowFacts(d), ...raceFacts(d, place)]}/></div>}
    <button type="button" aria-expanded={open} onClick={toggle} className="mt-4 -ml-2 px-2 py-1.5 gap-1.5 inline-flex items-center rounded-[8px] text-muted text-[12.5px] cursor-pointer hover:text-ink hover:bg-surface-hover">{open ? 'Less' : 'More'}<Chevron up={open}/></button>
  </article>
}

const COLS = 'gap-x-3.5 grid grid-cols-[30px_minmax(220px,1.25fr)_96px_52px_112px_112px_minmax(150px,1.2fr)_130px_16px] items-center pl-2 pr-3 upto-1200:grid-cols-[30px_minmax(170px,1.25fr)_96px_104px_104px_minmax(110px,1fr)_16px] upto-760:gap-x-2.5 upto-760:grid-cols-[22px_minmax(0,1fr)_44px_58px_14px]'
const WIDE = 'upto-1200:hidden', MID = 'upto-760:hidden'

function Row({ d, rank, by, scale, open, toggle, place }: { d: AllTimeDriver; rank: number; by: By; scale: Scale; open: boolean; toggle: () => void; place?: Fact }) {
  const figure = (on: boolean) => `text-right text-[18px] tracking-[-.02em] tabular-nums whitespace-nowrap ${on ? 'text-ink' : 'text-muted font-light'}`
  const small = 'ml-1.75 text-muted text-[11.5px] tracking-normal font-normal upto-760:block upto-760:ml-0 upto-760:text-[10.5px]'
  return <li className={`tint mb-1 rounded-[10px] ${open ? 'bg-ink-9' : 'bg-surface'}`} style={colour(d.peak.team.name, d.peak.season)}>
    <button type="button" aria-expanded={open} onClick={toggle} className={`${COLS} w-full min-h-10 rounded-[10px] text-left text-[13px] cursor-pointer hover:bg-surface-hover upto-760:min-h-13.5 upto-760:py-1.5`}>
      <span className="text-right text-muted tabular-nums">{rank}</span>
      <span className="gap-2.25 flex items-center min-w-0"><i className="flex-none w-0.75 h-4.25 rounded-[2px] bg-(--series)"/><b className="font-[650] truncate upto-760:whitespace-normal upto-760:leading-tight">{d.driver.name}</b><small className={`${MID} text-muted text-[11.5px] whitespace-nowrap`}>{peakTeam(d)}</small></span>
      <small className={`${MID} text-muted text-[12px] whitespace-nowrap`}>{years(d)}</small>
      <span className={`${WIDE} text-right tabular-nums`}>{d.races}</span>
      <span className={figure(by === 'Peak')}>{whole(d.peak.rating)}<small className={small}>{d.peak.season}</small></span>
      <span className={figure(by === 'Current')}>{whole(d.now.rating)}<small className={small}><span className={MID}>{d.racing ? 'now' : 'final'}</span><span className="hidden upto-760:inline">{below(d) ? `${below(d)} below` : 'at peak'}</span></small></span>
      <span className={MID}><Rail d={d} scale={scale} open={open}/></span>
      <small className={`${WIDE} text-muted text-[12px] whitespace-nowrap`}>{gapSaid(d)}</small>
      <span className="text-muted"><Chevron up={open}/></span>
    </button>
    {open && <div className="pt-1 pb-3 pl-14 pr-6 gap-8.5 grid grid-cols-[1fr_1fr_1.1fr] upto-1000:grid-cols-[1fr] upto-1000:gap-0 upto-760:px-3.5"><Facts of={peakFacts(d)}/><Facts of={nowFacts(d)}/><Facts of={raceFacts(d, place)}/></div>}
  </li>
}

const KEY = 'gap-1.75 inline-flex items-center'

export function AllTime({ state }: { state: ReturnType<typeof useAllTime> }) {
  if (state.status === 'error') return state.error.status === 404 ? <Card><Empty>{state.error.message}</Empty></Card> : <ErrorState message="The all-time rating could not be loaded." retry={() => location.reload()}/>
  if (state.status === 'loading' || !state.data) return <Frames of="ratings-all-time"/>
  return <Ranking data={state.data}/>
}

function Ranking({ data }: { data: RatingsAllTime }) {
  const [by, setBy] = useState<By>('Peak')
  const [racing, setRacing] = useState(false)
  const [cards, setCards] = useState(false)
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const [most, setMost] = useState(FIRST)
  const at = (d: AllTimeDriver) => by === 'Peak' ? d.peak.rating : d.now.rating
  const order = [...data.drivers].sort((a, b) => at(b) - at(a)), all = racing ? order.filter(d => d.racing) : order
  // one scale for everybody, so a line never changes with the filter
  const lo = Math.floor(Math.min(...data.drivers.map(d => d.now.rating)) / 50) * 50, hi = Math.ceil(Math.max(...data.drivers.map(d => d.peak.hi)) / 50) * 50
  const scale: Scale = { lo, hi, x: v => Math.max(0, Math.min(100, (v - lo) / (hi - lo) * 100)) }
  const place = (d: AllTimeDriver): Fact | undefined => racing ? ['Of all time', `No. ${order.indexOf(d) + 1}`, `of ${order.length}`] : undefined
  const rows = all.slice(TOP, most), left = all.length - Math.max(most, TOP)
  const flip = (id: string) => setOpen(s => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n })
  const head = (on: boolean) => `text-right ${on ? 'text-ink' : ''}`
  const table = sheet(all, { Place: (_, i) => i + 1, Driver: d => d.driver.name, 'From season': d => d.first_season, 'To season': d => d.last_season, 'Still racing': d => d.racing,
    Peak: d => d.peak.rating, 'Peak reached': d => reached(d.peak), 'Team at the peak': peakTeam, 'Peak likely from': d => d.peak.lo, 'Peak likely to': d => d.peak.hi,
    'Current or final': d => d.now.rating, After: d => reached(d.now), 'Likely from': d => d.now.lo, 'Likely to': d => d.now.hi, 'Below the peak': d => d.below_peak,
    Races: d => d.races, Finished: d => d.finished, 'Own mistakes': d => d.own_mistakes, Collisions: d => d.collisions, "Not the driver's doing": d => d.not_own })
  const share = allTimePicture({ drivers: all, by, racing: racing ? data.season : null, after: `After the ${gp(data.race)} ${data.season}` })
  return <>
    {/* one share button for the whole page, beside its switches: the picture and the table are of what is selected when it is pressed */}
    <CardKit label={`Share ${allTimePlaces(all.length)}`} share={share} table={table}>{tools =>
      <div data-share="All-time rating" data-method={ratingsAllTime.id} className="gap-x-6.5 gap-y-3 flex flex-wrap items-center">
        <div className="gap-3 flex items-center text-muted text-[13px]">Rank by<Segments label="Rank by" options={BY} value={by} change={setBy}/></div>
        <label className="gap-2 inline-flex items-center text-muted text-[13px]"><input type="checkbox" checked={racing} onChange={e => setRacing(e.target.checked)}/> Racing in {data.season} only</label>
        <div className="ml-auto upto-760:w-full">{tools}</div>
      </div>}</CardKit>
    <div className="mt-1.5 gap-4.5 grid grid-cols-3 items-end upto-1000:grid-cols-[1fr]">{[all[1], all[0], all[2]].filter(Boolean).map(d =>
      <TopCard key={d.driver.id} d={d} rank={all.indexOf(d) + 1} by={by} scale={scale} open={cards} toggle={() => setCards(!cards)} place={place(d)}/>)}</div>
    <p className="-mt-1.5 gap-x-4.5 gap-y-1.5 flex flex-wrap justify-end text-muted text-[11.5px] upto-1000:justify-start"><span className={KEY}><i className="size-2.5 rounded-full bg-muted"/>peak</span>
      <span className={KEY}><i className="size-2.5 rounded-full border-2 border-ink"/>current or final, never above the peak</span><span className={KEY}><i className="w-px h-3 bg-muted"/>{AVERAGE}, the average driver</span>
      {(cards || open.size > 0) && <span className={KEY}><i className="w-5.5 h-1.5 rounded-[3px] bg-muted opacity-45"/>likely range of the peak</span>}</p>
    <Card eyebrow={racing ? `Racing in ${data.season}, with 25 races or more` : 'Every driver with 25 races or more'} title={by === 'Peak' ? 'Ranked by peak rating' : 'Ranked by current rating'} share={false}>
      {rows.length > 0 && <div className={`${COLS} pb-2 text-muted text-[10px] font-bold tracking-[.12em] uppercase whitespace-nowrap upto-760:hidden`}><span className="text-right">#</span><span>Driver, team at the peak</span><span>Years</span><span className={`${WIDE} text-right`}>Races</span>
        <span className={head(by === 'Peak')}>Peak{by === 'Peak' && ' ↓'}</span><span className={head(by === 'Current')}>Current{by === 'Current' && ' ↓'}</span><span>{lo} to {hi}</span><span className={WIDE}/><span/></div>}
      <ol data-least="700">{rows.map((d, i) => <Row key={d.driver.id} d={d} rank={i + TOP + 1} by={by} scale={scale} open={open.has(d.driver.id)} toggle={() => flip(d.driver.id)} place={place(d)}/>)}</ol>
      {all.length > FIRST && <button type="button" onClick={() => setMost(left > 0 ? most + MORE : FIRST)}
        className="px-5 py-2.5 mx-auto mt-4 rounded-pill border border-line block bg-surface text-ink text-[13px] font-[650] cursor-pointer hover:bg-pressed">{left > 0 ? 'Show more' : 'Show fewer'}</button>}
      <Method m={ratingsAllTime} lead="Click a driver for the exact figures and the likely range." notes={[
        ['Drivers without a place', `${data.unranked} drivers with fewer than 25 races are not listed: too few to say how good they were. They count as opponents all the same.`],
        ['Indianapolis 500', 'It counted for the championship from 1950 to 1960, with other drivers and other cars than the rest of the season, so it is left out.']]}/>
    </Card>
  </>
}
