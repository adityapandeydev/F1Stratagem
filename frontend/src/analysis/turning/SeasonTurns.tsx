import { useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { api } from '../../api/client'
import type { TurningPointSeason } from '../../api/types/turning-point-season'
import { useApi } from '../../api/useApi'
import { Segments } from '../../championship/Segments'
import { raceCode } from '../../championship/season'
import { turningSeason } from '../../methods/race'
import type { RaceSummary } from '../../api/types/season-races'
import { sheet } from '../../share/sheet'
import { Card } from '../../ui/Card'
import { Frames } from '../../ui/Frames'
import { Method } from '../../ui/Method'
import { tip } from '../../ui/tip'
import { useWidth } from '../../ui/width'
import { CarPicture } from '../RaceCar'
import { shorts } from '../strike/figures'
import { paint, pct, race, said, THIN, when, type Who } from './figures'

type Turned = TurningPointSeason['races'][number]
const ORDERS = ['Calendar', 'Latest turn first'] as const
/** The first season with chances. */
export const CHANCES = 1996
const share = (r: Turned) => r.turn / r.laps
const link = (year: number, round: number) => `/analysis/${year}/race-story?race=${round}`

/** A season: who was the favourite when in every race, and the lap each one turned on. */
export function SeasonTurns({ year, races }: { year: number; races: RaceSummary[] }) {
  const state = useApi(signal => api.turningPoints(year, signal), [year])
  if (state.status === 'loading') return <Frames of="turning-season"/>
  if (state.status === 'error') return <Card className="champ-full" eyebrow="Turning point" title={`${year}`}><p className="mt-3 text-muted text-[14px]">The chances of {year} are not worked out yet.</p></Card>
  return <Season d={state.data} races={races}/>
}

/** Teammates in the shades of their team: the one who was the favourite for more laps of the season has its own colour. */
function shaded(d: TurningPointSeason): TurningPointSeason {
  const laps = new Map<string, { team: string; n: number }>()
  for (const f of d.races.flatMap(r => r.favourites)) { const x = laps.get(f.driver.id) ?? { team: f.team.id, n: 0 }; x.n += f.to - f.from; laps.set(f.driver.id, x) }
  const step = <W extends Who>(w: W): W => { const me = laps.get(w.driver.id); return { ...w, step: me ? [...laps].filter(([id, x]) => id !== w.driver.id && x.team === me.team && (x.n > me.n || x.n === me.n && id < w.driver.id)).length : 0 } }
  const turned = (r: Turned): Turned => ({ ...r, winner: step(r.winner), favourites: r.favourites.map(step) }), f = d.facts
  return { ...d, races: d.races.map(turned), facts: f && { latest: f.latest && turned(f.latest), never: f.never && step(f.never), lost: f.lost && { ...f.lost, driver: step(f.lost.driver) }, surprise: f.surprise && { ...f.surprise, driver: step(f.surprise.driver) } } }
}

function Season({ d: given, races }: { d: TurningPointSeason; races: RaceSummary[] }) {
  const d = useMemo(() => shaded(given), [given])
  const [order, setOrder] = useState<typeof ORDERS[number]>(ORDERS[0])
  const names = shorts([...new Map(d.races.flatMap(r => [r.winner, ...r.favourites]).map(w => [w.driver.id, w.driver])).values()]), n = d.races.length
  const list = order === ORDERS[0] ? d.races : [...d.races].sort((a, b) => share(b) - share(a) || a.round - b.round)
  const codes = new Map(races.map(r => [r.event.round, raceCode(r.event)]))
  const title = !n ? 'No race with chances yet' : d.early === n ? `Every race had turned before half distance` : d.early * 2 >= n ? `${d.early} of ${n} races had turned before half distance` : `${n - d.early} of ${n} races were still open at half distance`
  const table = sheet(d.races, { Round: r => r.round, Race: r => r.name, Laps: r => r.laps, 'Turned on lap': r => r.turn || null, Winner: r => r.winner.driver.name, Team: r => r.winner.team.name, Favourites: r => r.favourites.map(f => `${f.driver.name} (${f.from}–${f.to})`).join(', ') })
  return <Card className="champ-full" eyebrow="Turning point" title={title} table={table} actions={n > 1 && <Segments label="Order" options={ORDERS} value={order} change={setOrder}/>}>
    <Facts d={d} name={id => names.get(id)}/>
    <Lanes list={list} season={d.season} names={names} codes={codes}/>
    <Method m={turningSeason} lead="A bar is one race; its colour is the driver most likely to win at that moment. The white mark is the turn. Click a race to open it." notes={d.none.map(x => [race(x.name), x.reason] as const)}/>
  </Card>
}

function Fact({ label, big, say, who, season, to }: { label: string; big: string; say: string; who: Who; season: number; to?: string }) {
  const body: ReactNode = <><CarPicture season={season} className="absolute -right-4 top-3 w-28 upto-700:hidden"/>
    <span className="eyebrow relative block">{label}</span><span className={`${THIN} relative mt-3 -mb-1 block truncate py-1.5 text-[34px] upto-1280:text-[29px] upto-700:mt-3.5 upto-700:text-[24px]`}>{big}</span><span className="relative mt-1.75 block text-muted text-[12.5px] leading-[1.35] upto-700:text-[11.5px]">{say}</span></>
  const box = 'tint relative block h-full min-h-29.5 overflow-hidden rounded-[20px] border border-[color-mix(in_srgb,var(--series)_45%,var(--line))] bg-surface-2 bg-[linear-gradient(135deg,color-mix(in_srgb,var(--series)_32%,transparent),color-mix(in_srgb,var(--series)_4%,transparent)_72%)] px-5 pt-3.75 pb-3.5 text-ink no-underline upto-700:rounded-2xl upto-700:px-3.25'
  return <li data-driver={who.driver.id}>{to ? <Link to={to} style={paint(who, season)} className={`${box} transition-[border-color] duration-200 hover:border-(--series)`}>{body}</Link> : <div style={paint(who, season)} className={box}>{body}</div>}</li>
}

function Facts({ d, name }: { d: TurningPointSeason; name: (id: string) => string | undefined }) {
  const f = d.facts
  if (!f) return null
  const last = (w: Who) => name(w.driver.id) ?? w.driver.name.split(' ').at(-1)!
  return <ul className="mb-6.5 grid grid-cols-4 gap-3 upto-1100:grid-cols-2 upto-700:gap-2">
    {f.latest && <Fact label="Latest turn" big={race(f.latest.name)} say={`lap ${f.latest.turn} of ${f.latest.laps}, to ${last(f.latest.winner)}`} who={f.latest.winner} season={d.season} to={link(d.season, f.latest.round)}/>}
    {f.never && <Fact label="Never in doubt" big={`${d.never} of ${d.races.length}`} say={`favourite from start to flag${f.never.races > 1 ? `, ${f.never.races === 2 ? 'twice' : f.never.races + ' times'} ${last(f.never)}` : ''}`} who={f.never} season={d.season}/>}
    {f.lost && <Fact label="Biggest lost win" big={pct(f.lost.chance)} say={`${last(f.lost.driver)} at the ${race(f.lost.name)}, ${when(f.lost.lap)}`} who={f.lost.driver} season={d.season} to={link(d.season, f.lost.round)}/>}
    {f.surprise && <Fact label="Biggest surprise" big={race(f.surprise.name)} say={`${last(f.surprise.driver)} won with ${said(f.surprise.chance)} at the start`} who={f.surprise.driver} season={d.season} to={link(d.season, f.surprise.round)}/>}
  </ul>
}

const ROW = 'grid grid-cols-[46px_minmax(0,172px)_minmax(0,1fr)_54px_minmax(0,112px)_92px] items-center gap-x-3 upto-1100:grid-cols-[40px_minmax(0,1fr)_minmax(0,112px)_76px] upto-700:grid-cols-[34px_minmax(0,1fr)_minmax(0,76px)] upto-700:gap-x-2'

function Lanes({ list, season, names, codes }: { list: Turned[]; season: number; names: Map<string, string>; codes: Map<number, string> }) {
  const [el, W] = useWidth<HTMLSpanElement>(120, 1200, 2)
  return <div>
    <div className={`${ROW} mb-1.5 text-muted text-[12.5px]`} aria-hidden="true"><span className="upto-1100:hidden"/><span/>
      <span ref={el} className="relative h-4.5"><span className="absolute left-0">start</span><span className="absolute left-1/2 -translate-x-1/2">{W > 220 ? 'half distance' : 'half'}</span><span className="absolute right-0">flag</span></span></div>
    <ul>{list.map(r => <li key={r.event_key}><Link to={link(season, r.round)} data-driver={r.winner.driver.id} aria-label={`${r.name}: ${r.winner.driver.name}, ${r.turn ? `from lap ${r.turn} of ${r.laps}` : 'the favourite from the start'}`} className={`${ROW} group -mx-2 rounded-lg px-2 text-ink no-underline transition-colors duration-150 hover:bg-surface-hover`}>
      <span className="text-muted text-[12px] font-[650] tracking-[.06em]">{codes.get(r.round)}</span>
      <span className="truncate text-[14px] font-[620] upto-1100:hidden">{race(r.name)}</span>
      <span className="relative flex h-8.5 items-center bg-[linear-gradient(90deg,transparent_calc(50%-.5px),var(--line)_calc(50%-.5px),var(--line)_calc(50%+.5px),transparent_calc(50%+.5px))] upto-700:h-7">
        {r.favourites.map((f, i) => { const last = i === r.favourites.length - 1, w = (f.to - f.from) / r.laps * W, name = names.get(f.driver.id)!
          return <span key={i} style={{ ...paint(f, season), left: `${f.from / r.laps * 100}%`, width: `max(3px, calc(${(f.to - f.from) / r.laps * 100}% - 2px))` }} {...tip({ who: f.driver.name, side: race(r.name), big: `Laps ${Math.max(1, f.from)} to ${f.to}`, say: 'the likeliest winner', rows: [['Turned', r.turn ? `on lap ${r.turn} of ${r.laps}` : 'never: the favourite from the start']] })}
            className={`tint absolute h-5 overflow-hidden rounded-[6px] upto-700:h-4 ${last ? 'bg-(--series)' : 'bg-[color-mix(in_srgb,var(--series)_52%,var(--surface-2))]'}`}>
            {w > name.length * 7 + 22 && <b className={`block pl-2.5 text-[11.5px] leading-5 whitespace-nowrap ${last ? '[color:var(--ink-dark)] light:[color:var(--ink-light)]' : 'text-ink'} upto-700:text-[10.5px] upto-700:leading-4`}>{name}</b>}</span> })}
        {r.turn > 0 && <i className="absolute h-7 w-0.75 rounded-[2px] bg-ink shadow-[0_0_0_2px_var(--canvas)] upto-700:h-5.5" style={{ left: `calc(${r.turn / r.laps * 100}% - 1.5px)` }}/>}</span>
      <span className="tint upto-1100:hidden" style={paint(r.winner, season)}><CarPicture season={season} className="block w-13"/></span>
      <b className="truncate text-[14px] font-[680] upto-700:text-[12px]">{names.get(r.winner.driver.id)}</b>
      <span className="text-right text-muted text-[12.5px] whitespace-nowrap upto-700:hidden">{r.turn ? `lap ${r.turn} of ${r.laps}` : 'from the start'}</span></Link></li>)}</ul>
  </div>
}
