import type { CSSProperties } from 'react'
import { Link } from 'react-router'
import { code } from '../analysis/picked'
import { count } from '../analysis/Tyre'
import type { Achiever, PodiumPlace, RaceSummary } from '../api/types/season-races'
import type { Weekend } from '../api/types/season-calendar'
import { raceCode } from '../championship/season'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { Drawing } from '../ui/Drawing'
import { usePhone } from '../ui/phone'
import { tip } from '../ui/tip'
import { fullName, shortDate, shortName } from './shared'

const TILE = 'px-3 pt-2.5 pb-3 rounded-[18px] border border-line grid content-start h-full bg-surface'
const ENTER = 'animate-[tile-enter_460ms_cubic-bezier(.2,.8,.2,1)_calc(var(--i)_*_28ms)_backwards] [&&]:motion-reduce:animate-none'
const HEIGHT = ['h-18.5', 'h-13.5', 'h-10']

const short = (d: PodiumPlace['driver']) => d.code || code(d.family_name)
/** Podium places by position: in the 1950s several drivers could share a car and its place. */
const at = (podium: PodiumPlace[], place: number) => podium.filter(p => p.position === place)

/** Who won how many, widest first. */
export function WinsBar({ races, year }: { races: RaceSummary[]; year: number }) {
  const by = new Map<string, { name: string; code: string; team: string; races: string[] }>()
  for (const r of races) for (const p of at(r.podium, 1)) {
    const w = by.get(p.driver.id) ?? { name: p.driver.family_name, code: short(p.driver), team: '', races: [] }
    by.set(p.driver.id, { ...w, team: p.constructor.name, races: [...w.races, shortName(r.event.name)] })
  }
  const list = [...by.values()].sort((a, b) => b.races.length - a.races.length)
  const phone = usePhone()
  return <div className="mt-2 mb-4 gap-1.25 flex upto-700:flex-wrap">{list.map(w => { const n = w.races.length, wide = n / races.length > (phone ? .4 : .11)
    return <div key={w.name + w.code} style={{ ...colour(w.team, year), flex: `${n} 1 ${wide ? 0 : 64}px` }} {...tip({ who: w.name, side: teamDisplayName(w.team, year), big: count(n, 'win'), text: w.races.join(', ') })}
      className="tint px-3 h-11 min-w-16 gap-1.75 flex items-center overflow-hidden rounded-xl text-white whitespace-nowrap bg-[linear-gradient(90deg,var(--series),color-mix(in_srgb,var(--series)_55%,#0b0c10))]">
      <b className="text-[20px] font-[300] tabular-nums">{n}</b><span className="truncate text-[12.5px] font-[650]">{wide ? w.name : w.code}{n / races.length > .3 && ' wins'}</span></div> })}</div>
}

/** One race: the circuit, the podium in team colours, pole and fastest lap; it opens the race. */
export function RaceTile({ race, year, index }: { race: RaceSummary; year: number; index: number }) {
  const e = race.event
  const first = (label: string, a: Achiever | null, right?: boolean) => <span className={right ? 'grid text-right' : 'grid'}><small className="text-muted text-[10.5px]">{label}</small>
    {a ? <b className={`tint text-[12.5px] ${right ? 'text-(--fastest)' : ''}`} style={colour(a.constructor.name, year)} {...tip({ who: fullName(a.driver), side: teamDisplayName(a.constructor.name, year), say: label, big: a.time ?? undefined })}>{!right && <i className="mr-1.25 size-1.75 inline-block rounded-circle bg-(color:--series) align-[1px]"/>}{short(a.driver)}</b>
      : <span className="text-muted" {...tip({ who: 'Not published', why: `No ${label} published for this race.` })}>–</span>}</span>
  return <li className={ENTER} style={{ '--i': Math.min(index, 30) } as CSSProperties}>
    <Link to={`/history/seasons/${year}/${e.round}`} aria-label={`${e.name}, round ${e.round}`} className={`${TILE} [transition:transform_.22s_cubic-bezier(.2,.8,.2,1),border-color_.22s,background_.22s] hover:border-[color-mix(in_srgb,var(--text)_18%,var(--line))] hover:bg-pressed hover:transform-[translateY(-2px)]`}>
      <span className="gap-1.5 flex items-center text-[13px]" {...tip({ who: shortName(e.name), side: `round ${e.round}`, go: 'open the race' })}><b className="font-extrabold">{raceCode(e)}</b>
        {e.has_sprint && <i className="size-3.5 grid place-items-center rounded-circle bg-[#e8b93c] text-[#0a0b0e] text-[9px] not-italic font-extrabold">S</i>}<span className="ml-auto text-muted text-[11.5px]">{shortDate(e.date)}</span></span>
      <Drawing id={race.drawing} className="[&&]:mx-auto [&&]:my-1.5 [&&]:h-16 [&&]:w-24 [&&]:aspect-auto [&&]:bg-ink"/>
      <span className="gap-0.5 grid grid-cols-3 items-end h-24 border-b border-line">{[2, 1, 3].map(place => { const who = at(race.podium, place)
        return !who.length ? <span key={place}/> : <span key={place} className="tint grid text-center" style={colour(who[0].constructor.name, year)} {...tip({ who: who.map(p => fullName(p.driver)).join(' and '), side: teamDisplayName(who[0].constructor.name, year), say: ['won', 'second', 'third'][place - 1] })}>
          <b className={place === 1 ? 'text-[13.5px] font-extrabold' : 'text-[12px] font-[650]'}>{short(who[0].driver)}{who.length > 1 && <small className="text-muted">+{who.length - 1}</small>}</b>
          <span className={`pt-1 mx-px rounded-t-[7px] text-white font-[300] ${HEIGHT[place - 1]} ${place === 1 ? 'text-[19px] bg-[linear-gradient(var(--series),color-mix(in_srgb,var(--series)_24%,var(--surface)))]' : 'text-[14px] bg-[linear-gradient(color-mix(in_srgb,var(--series)_72%,#0b0c10),color-mix(in_srgb,var(--series)_18%,var(--surface)))]'}`}>{place}</span></span> })}</span>
      <span className="mt-2 gap-2 grid grid-cols-2">{first('pole', race.pole)}{first('fastest lap', race.fastest_lap, true)}</span>
    </Link>
  </li>
}

/** A weekend without published results: still to run, or run with results still to come. */
export const ComingTile = ({ w, index }: { w: Weekend; index: number }) => <li className={`${TILE} ${ENTER}`} style={{ '--i': Math.min(index, 30) } as CSSProperties} {...tip({ who: shortName(w.name), side: `round ${w.round}` })}>
  <span className="flex text-[13px]"><b className="text-muted font-extrabold">{w.circuit.code}</b><span className="ml-auto text-muted text-[11.5px]">{shortDate(w.date)}</span></span>
  <Drawing id={w.circuit.drawing} className="[&&]:mx-auto [&&]:my-1.5 [&&]:h-16 [&&]:w-24 [&&]:aspect-auto [&&]:bg-quiet"/>
  <span className="h-24 grid place-items-center text-quiet text-[12px]">{w.status === 'upcoming' ? 'still to come' : 'results to come'}</span>
</li>
