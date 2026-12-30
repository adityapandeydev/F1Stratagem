import { useState, type CSSProperties, type ReactNode } from 'react'
import { surname } from '../analysis/picked'
import type { CalendarSimulation, SimulatedRace, SimulatedYear } from '../api/types/calendar-simulation'
import { useApi } from '../api/useApi'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { calendarSimulation } from '../methods/other'
import { sheet } from '../share/sheet'
import { inkOn, teamDisplayName } from '../theme/teamColours'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { usePhone } from '../ui/phone'
import { Empty, ErrorState, Loading } from '../ui/States'
import { tip } from '../ui/tip'
import { calendarApi, weekendLabel, weekendMonthName } from './builderApi'
import { short } from './names'
import type { Race, Venues } from './plan'

/* A fan calendar raced with today's cars and drivers: who would win it, who would win where, which teams it suits and when the title
   is decided. All figures come from the API; nothing is worked out here. */

const chance = (v: number) => v > 0 && v < .005 ? '<1 %' : v < 1 && v > .995 ? '>99 %' : Math.round(v * 100) + ' %'
const inHundred = (v: number) => Math.round(v * 100)
const GOLD = 'text-[#f7bd3a] light:text-[#9a6500]'
const GOLD_LINE = 'border-[#f7bd3a] light:border-[#b87900]'

export type YearRaces = { year: number; races: Race[] }

/** The simulation of some years; the earlier one stays while a change is worked out. */
export const useSimulation = (years: YearRaces[]) => {
  const seasons = years.filter(y => y.races.length > 0).map(y => ({ year: y.year, races: y.races.map(r => ({ circuit: r.circuit, weekend: r.weekend })) }))
  return useApi<CalendarSimulation | null>(signal => seasons.length ? calendarApi.simulate({ seasons }, signal) : Promise.resolve(null), [JSON.stringify(seasons)])
}
export type SimulationState = ReturnType<typeof useSimulation>

type Look = { style: CSSProperties; code: string; name: string }
/** Each driver's colour: the team's, lighter for the second of a team. */
function looks(y: SimulatedYear, season: number): Map<string, Look> {
  const seen = new Map<string, number>(), out = new Map<string, Look>()
  for (const d of y.drivers) {
    const team = d.team?.name, step = team ? seen.get(team) ?? 0 : 0
    if (team) seen.set(team, step + 1)
    out.set(d.driver.id, { code: d.code, name: d.driver.name, style: { ...colour(team, season, step),
      '--ink-dark': team ? inkOn(team, season, 'dark', step) : '#0b0c10', '--ink-light': team ? inkOn(team, season, 'light', step) : '#fff' } as CSSProperties })
  }
  return out
}
const estimatedIn = (races: SimulatedRace[]) => races.filter(r => r.estimated).length

/** The four cards of one year, or why there are none. */
export function SimulatedSeason({ state, year, venues, pick }: { state: SimulationState; year: number; venues: Venues; pick?: ReactNode }) {
  if (state.status === 'loading') return <Card share={false} eyebrow={`Year ${year}`} title="Who would win it"><Loading shape="lanes" rows={8}/></Card>
  if (state.status === 'error') return <Card share={false} eyebrow={`Year ${year}`} title="Who would win it">
    {state.error.code === 'not_simulated' ? <Empty>{state.error.message}</Empty> : <ErrorState message="The simulated season could not be loaded." retry={() => location.reload()}/>}</Card>
  const s = state.data, y = s?.years.find(x => x.year === year)
  if (!s || !y || !y.drivers.length) return <Card share={false} eyebrow={`Year ${year}`} title="Who would win it"><Empty>{y ? 'No race of this year could be simulated: the climate closes every weekend it uses.' : 'No race in this year yet.'}</Empty></Card>
  const look = looks(y, s.season)
  return <div className={`grid grid-cols-[minmax(0,1fr)] gap-(--section-gap)${state.stale ? ' opacity-55 transition-[opacity] duration-200' : ''}`}>
    <Winners s={s} y={y} look={look} venues={venues} pick={pick}/>
    <Where y={y} look={look} venues={venues}/>
    <div className="grid grid-cols-2 gap-(--section-gap) [&>.card]:min-w-0 upto-980:grid-cols-[minmax(0,1fr)]">
      <Suits s={s} y={y}/>
      <Decided y={y} venues={venues}/>
    </div>
  </div>
}

const kinds = ['Drivers', 'Teams'] as const
const SHOWN = 8

function Winners({ s, y, look, venues, pick }: { s: CalendarSimulation; y: SimulatedYear; look: Map<string, Look>; venues: Venues; pick?: ReactNode }) {
  const [kind, setKind] = useState<typeof kinds[number]>('Drivers'), [all, setAll] = useState(false)
  const rows = kind === 'Drivers'
    ? y.drivers.map(d => ({ ...d, id: d.driver.id, name: surname(d.driver.name), full: d.driver.name, under: d.team ? teamDisplayName(d.team.name, s.season) : '', style: look.get(d.driver.id)!.style }))
    : y.teams.map(t => { const name = teamDisplayName(t.team.name, s.season); return { ...t, id: t.team.id, name, full: name, under: '', style: colour(t.team.name, s.season) } })
  const best = rows[0], last = y.races.at(-1)!, top = Math.max(...rows.map(r => r.points_hi)) * (usePhone() ? 1.2 : 1.1), most = Math.max(...rows.map(r => r.title), .01)
  const x = (v: number) => `${v / top * 100}%`, round = Number(s.as_of_event.slice(5)), estimated = estimatedIn(y.races)
  const cols = 'grid grid-cols-[22px_4px_170px_150px_minmax(0,1fr)_48px] gap-x-3 items-center upto-1100:grid-cols-[22px_4px_140px_110px_minmax(0,1fr)_40px] upto-700:grid-cols-[18px_4px_minmax(0,1fr)_96px_36px]'
  return <Card eyebrow={`Year ${y.year} · ${y.races.length} race${y.races.length === 1 ? '' : 's'} · ${s.seasons.toLocaleString('en')} simulated seasons`} title="Who would win it"
    actions={<><Segments label="Drivers or teams" options={kinds} value={kind} change={k => { setKind(k); setAll(false) }}/>{pick}</>}
    table={sheet(rows, { [kind === 'Drivers' ? 'Driver' : 'Team']: r => r.full, ...(kind === 'Drivers' ? { Team: (r: typeof rows[number]) => r.under } : {}), 'Champion (%)': r => +(r.title * 100).toFixed(1), 'Points, average': r => +r.points.toFixed(1), 'Points, low': r => r.points_lo, 'Points, high': r => r.points_hi, 'Wins, average': r => +r.wins.toFixed(2) })}>
    <div className="mt-2 grid grid-cols-[minmax(0,280px)_minmax(0,1fr)] gap-x-10 gap-y-6 upto-900:grid-cols-[minmax(0,1fr)]">
      <div className="tint" style={best.style}>
        <p className="eyebrow">Most often champion</p>
        <p className="my-2 -ml-1 text-(color:--series) text-[92px] font-extralight leading-none tracking-[-.045em] tabular-nums upto-700:text-[72px]">{inHundred(best.title)}<span className="text-[38px]">%</span></p>
        <h3 className="text-[24px] font-bold leading-tight tracking-[-.02em]">{best.full}</h3>
        <p className="mt-2 text-muted text-[13.5px] leading-normal">Champion in {inHundred(best.title)} of every 100 seasons.{kind === 'Drivers' && y.races.length > 1 && <> The title is still open at the last race in {inHundred(last.decided)} of 100.</>}</p>
        <p className="mt-2 text-muted text-[13.5px] leading-normal">With the cars and drivers of today: every race up to round {round} of {s.season}.</p>
      </div>
      <div className="min-w-0">
        <div className={`${cols} pb-2 text-quiet text-[11.5px] font-[650]`}><span/><span/><span>{kind === 'Drivers' ? 'Driver' : 'Team'}</span><span>Champion</span><span className="upto-700:hidden">Points, eight seasons in ten inside the bar</span><span className="text-right">Wins</span></div>
        {(all ? rows : rows.slice(0, SHOWN)).map((r, i) => <div key={r.id} {...{ [kind === 'Drivers' ? 'data-driver' : 'data-team']: r.id }} className={`tint ${cols} min-h-10.75 border-t border-line text-[14.5px] upto-700:py-2`} style={r.style}
          {...tip({ who: r.full, side: r.under || undefined, rows: [['Champion', chance(r.title)], ['Points', `${Math.round(r.points)} on average`], ['Eight in ten', `${Math.round(r.points_lo)} to ${Math.round(r.points_hi)}`], ['Wins', `${r.wins.toFixed(1)} a season`]] })}>
          <span className="text-quiet tabular-nums">{i + 1}</span><i className="h-5.25 rounded-[2px] bg-(color:--series)"/>
          <b className="min-w-0 truncate font-[650]">{r.name}{r.under && <small className="ml-1.75 text-muted text-[12px] font-[450] upto-700:hidden">{r.under}</small>}</b>
          <span className="flex items-center gap-2 tabular-nums"><i className="h-2 rounded-[5px] bg-(color:--series)" style={{ width: `${r.title / most * 58}%` }}/><b className="whitespace-nowrap text-[14px] font-semibold">{r.title === 0 ? '0 %' : chance(r.title)}</b></span>
          <span className="relative h-5.5 upto-700:order-last upto-700:col-[3/-1] upto-700:mt-1" aria-label={`${Math.round(r.points)} points on average, ${Math.round(r.points_lo)} to ${Math.round(r.points_hi)}`}>
            <i className="absolute inset-x-0 top-1/2 h-px bg-line"/><i className="absolute top-1/2 h-2 -translate-y-1/2 rounded-[5px] bg-(color:--series) opacity-50" style={{ left: x(r.points_lo), width: `max(4px, calc(${x(r.points_hi)} - ${x(r.points_lo)}))` }}/>
            <i className="absolute top-1/2 -ml-0.5 h-3.5 w-1 -translate-y-1/2 rounded-[2px] bg-ink" style={{ left: x(r.points) }}/>
            <b className="absolute top-1/2 -translate-y-1/2 text-[12.5px] font-[650] tabular-nums" style={{ left: `calc(${x(r.points_hi)} + 10px)` }}>{Math.round(r.points)}</b></span>
          <span className="text-right tabular-nums">{r.wins.toFixed(1)}</span>
        </div>)}
        {rows.length > SHOWN && <button type="button" className="mt-1 border-t border-line w-full py-3 text-left pl-12.5 text-muted text-[13.5px] font-semibold hover:text-ink cursor-pointer" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Only the first eight' : `All ${rows.length} ${kind.toLowerCase()}`} {all ? '▴' : '▾'}</button>}
      </div>
    </div>
    <Method m={calendarSimulation} lead={<>A what-if, not a forecast of a real season. No sprints; rain changes qualifying only.</>} notes={[
      estimated > 0 && [`${estimated} of ${y.races.length} races estimated`, `No race there since 2018, so each counts as an average circuit: ${y.races.filter(r => r.estimated).map(r => short(venues.get(r.circuit), r.circuit)).join(', ')}.`],
      y.missing.length > 0 && ['Races left out', `Snow or frost closes the weekend: ${y.missing.map(r => short(venues.get(r.circuit), r.circuit)).join(', ')}.`]]}/>
  </Card>
}

const NAMED = 7

function Where({ y, look, venues }: { y: SimulatedYear; look: Map<string, Look>; venues: Venues }) {
  const phone = usePhone(), named = y.drivers.slice(0, NAMED).map(d => d.driver.id), estimated = estimatedIn(y.races)
  // the favourite first, then the others always in the same order, everyone else together at the end
  const parts = (r: SimulatedRace) => {
    const fav = r.winners[0], of = (id: string) => r.winners.find(w => w.driver === id)?.chance ?? 0
    const others = named.filter(id => id !== fav?.driver).map(id => ({ driver: id, chance: of(id) })), rest = 1 - (fav?.chance ?? 0) - others.reduce((t, o) => t + o.chance, 0)
    return { fav, others, rest: Math.max(0, rest) }
  }
  const label = (r: SimulatedRace) => ({ who: short(venues.get(r.circuit), r.circuit), side: weekendLabel(r.weekend),
    rows: r.winners.slice(0, 5).map(w => [look.get(w.driver)?.name ?? w.driver, chance(w.chance)] as const), foot: `${r.estimated ? 'Estimated: no race here since 2018 · ' : ''}${chance(r.wet_qualifying)} chance of a wet qualifying` })
  const code = (r: SimulatedRace) => venues.get(r.circuit)?.code || short(venues.get(r.circuit), r.circuit).slice(0, 3).toUpperCase()
  return <Card eyebrow={`Year ${y.year} · race by race`} title="Who would win where"
    actions={estimated > 0 && <span className="inline-flex h-8.5 items-center gap-2 rounded-pill border border-line px-3 text-[12.5px] font-semibold text-muted"><i className={`size-3.25 rounded-[4px] border-[1.5px] border-dashed ${GOLD_LINE}`}/><span><b className="text-ink">{estimated} of {y.races.length}</b> races estimated</span></span>}
    table={sheet(y.races, { Race: (_, i) => i + 1, Circuit: r => short(venues.get(r.circuit), r.circuit), Weekend: r => weekendLabel(r.weekend), Estimated: r => r.estimated ? 'yes' : 'no', 'Wet qualifying (%)': r => Math.round(r.wet_qualifying * 100),
      ...Object.fromEntries(y.drivers.filter(d => y.races.some(r => (r.winners.find(w => w.driver === d.driver.id)?.chance ?? 0) >= .005)).map(d => [`${d.driver.name} wins (%)`, (r: SimulatedRace) => +((r.winners.find(w => w.driver === d.driver.id)?.chance ?? 0) * 100).toFixed(1)])) })}>
    {phone ? <ul className="mt-2 grid gap-2">{y.races.map(r => { const p = parts(r), f = p.fav && look.get(p.fav.driver)
        return <li key={r.weekend} className={`grid gap-2 rounded-xl border px-2 py-2 ${r.estimated ? `border-dashed ${GOLD_LINE}` : 'border-transparent'}`} {...tip(label(r))}>
          <span className="flex items-baseline gap-2 text-[13.5px]"><b className="font-[650]">{short(venues.get(r.circuit), r.circuit)}</b><small className="text-muted text-[12px]">{weekendMonthName(r.weekend).slice(0, 3)}</small>{r.estimated && <small className={`ml-auto text-[11.5px] font-bold ${GOLD}`}>estimated</small>}</span>
          <span className="flex h-6.5 gap-0.5">{p.fav && f && <i className="tint grid min-w-15 place-items-center rounded-[6px] bg-(color:--series) text-(color:--ink-dark) light:text-(color:--ink-light) not-italic text-[11.5px] font-bold" style={{ ...f.style, flexGrow: p.fav.chance * 100, flexBasis: 0 }}>{f.code} {chance(p.fav.chance)}</i>}
            {p.others.filter(o => o.chance > 0).map(o => <i key={o.driver} className="tint rounded-[3px] bg-(color:--series) opacity-42" style={{ ...look.get(o.driver)!.style, flexGrow: o.chance * 100, flexBasis: 0 }}/>)}<i className="rounded-[3px] bg-quiet opacity-45" style={{ flexGrow: p.rest * 100, flexBasis: 0 }}/></span>
        </li> })}</ul>
      : <div data-least="860" className="mt-3 grid gap-0.5" style={{ gridTemplateColumns: `repeat(${y.races.length}, minmax(0, 1fr))` }}>{y.races.map((r, i) => { const p = parts(r), f = p.fav && look.get(p.fav.driver)
        return <div key={r.weekend} role="img" aria-label={`${short(venues.get(r.circuit), r.circuit)}: ${f?.name ?? 'nobody'} wins most often, ${chance(p.fav?.chance ?? 0)}${r.estimated ? '; estimated' : ''}`} className="grid min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[20px_auto] cursor-default" {...tip(label(r))}>
          <small className={`${i === 0 ? 'justify-self-start' : i === y.races.length - 1 ? 'justify-self-end' : 'justify-self-center'} whitespace-nowrap text-[10px] font-bold leading-none upto-1250:text-[8.5px] ${GOLD}`}>{r.estimated ? 'estimated' : ''}</small>
          <div className={`grid grid-cols-[minmax(0,1fr)] rounded-xl border-[1.5px] px-[3px] pt-[3px] pb-2 ${r.estimated ? `border-dashed ${GOLD_LINE}` : 'border-transparent'}`}>
            <span className="flex h-75 flex-col gap-0.5">{p.fav && f && <i className="tint grid content-start justify-items-center rounded-lg bg-(color:--series) pt-2 text-(color:--ink-dark) light:text-(color:--ink-light) not-italic leading-[1.3] tabular-nums" style={{ ...f.style, flexGrow: p.fav.chance * 100, flexBasis: 0, minHeight: 44 }}>
                <b className="text-[13.5px] font-extrabold upto-1250:text-[11px]">{f.code}</b><span className="text-[12px] font-[650] upto-1250:text-[10px]">{chance(p.fav.chance).replace(' ', '')}</span></i>}
              {p.others.filter(o => o.chance > 0).map(o => <i key={o.driver} className="tint rounded-[3px] bg-(color:--series) opacity-42" style={{ ...look.get(o.driver)!.style, flexGrow: o.chance * 100, flexBasis: 0 }}/>)}
              <i className="rounded-[3px] bg-quiet opacity-45" style={{ flexGrow: p.rest * 100, flexBasis: 0 }}/></span>
            <b className="mt-2 text-center text-[12.5px] font-bold upto-1250:text-[10.5px]">{code(r)}</b><small className="text-center text-[11px] text-muted">{weekendMonthName(r.weekend).slice(0, 3)}</small>
          </div></div> })}</div>}
    <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2 text-[12.5px] text-muted">{named.map(id => <span key={id} className="tint flex items-center gap-2" style={look.get(id)!.style}><i className="size-2.75 rounded-[3px] bg-(color:--series)"/>{surname(look.get(id)!.name)}</span>)}
      <span className="flex items-center gap-2"><i className="size-2.75 rounded-[3px] bg-quiet opacity-45"/>everyone else</span></div>
    <Method m={calendarSimulation} lead={<>The favourite on top with the chance to win.{estimated > 0 && <> <b className={GOLD}>Estimated</b>: no race there since 2018, so it counts as an average circuit for passing, tyres and safety cars.</>}</>}/>
  </Card>
}

function Suits({ s, y }: { s: CalendarSimulation; y: SimulatedYear }) {
  const rows = y.teams.filter(t => t.gain != null).map(t => ({ ...t, name: teamDisplayName(t.team.name, s.season), gain: t.gain! })).sort((a, b) => b.gain - a.gain)
  const most = Math.max(...rows.map(r => Math.abs(r.gain)), 1), margin = Math.max(...rows.map(r => r.gain_margin ?? 0), 0)
  const said = (v: number) => { const n = Math.round(Math.abs(v)); return n === 0 ? '0' : `${v > 0 ? '+' : '−'}${n}` }
  return <Card eyebrow={`Year ${y.year} · against the ${s.season} calendar, same cars`} title="Who this calendar suits" className="flex flex-col"
    table={rows.length ? sheet(rows, { Team: r => r.name, 'Points against the real calendar': r => +r.gain.toFixed(1), 'By chance alone up to': r => +(r.gain_margin ?? 0).toFixed(1) }) : false} share={rows.length > 0}>
    {!rows.length ? <Empty>The {s.season} calendar has not been simulated.</Empty> : <ul className="mt-1 grid gap-1">{rows.map(r => <li key={r.team.id} data-team={r.team.id} className="tint grid min-h-8 grid-cols-[4px_minmax(96px,150px)_minmax(0,1fr)_minmax(0,1fr)] items-center gap-x-2 text-[14.5px]" style={colour(r.team.name, s.season)}
        {...tip({ who: r.name, big: `${said(r.gain)} points`, say: `against ${y.races.length} races of the real calendar`, foot: `by chance alone up to ±${(r.gain_margin ?? 0).toFixed(1)}` })}>
      <i className="h-4.75 rounded-[2px] bg-(color:--series)"/><b className="truncate font-[650]">{r.name}</b>
      {[-1, 1].map(side => { const on = side > 0 ? r.gain >= 0 : r.gain < 0, bar = <i key="b" className={`h-4.75 min-w-0.5 rounded-[6px] opacity-85 ${Math.round(r.gain) === 0 ? 'bg-line' : side > 0 ? 'bg-better' : 'bg-worse'}`} style={{ width: `${Math.abs(r.gain) / most * 72}%` }}/>
        return <span key={side} className={`flex items-center gap-2 tabular-nums ${side < 0 ? 'justify-end -mr-2.5' : ''}`}>{on && (side < 0 ? <><b className="text-[13.5px] font-[650]">{said(r.gain)}</b>{bar}</> : <>{bar}<b className="text-[13.5px] font-[650]">{said(r.gain)}</b></>)}</span> })}
    </li>)}</ul>}
    <div className="mt-auto"><Method m={calendarSimulation} lead={rows.length ? `Points a team wins or loses over the season because of the circuits chosen. Up to ${Math.max(1, Math.round(margin))} either way can be chance.` : undefined}/></div>
  </Card>
}

function Decided({ y, venues }: { y: SimulatedYear; venues: Venues }) {
  const n = y.races.length, first = y.races.findIndex(r => r.decided >= .005), from = Math.max(0, Math.min(n - 10, first < 0 ? n - 1 : first)), shown = y.races.slice(from), most = Math.max(...shown.map(r => r.decided), .01), last = y.races[n - 1]
  return <Card eyebrow={`Year ${y.year} · the title fight`} title="When the title is decided" className="flex flex-col"
    table={sheet(y.races, { Race: (_, i) => i + 1, Circuit: r => short(venues.get(r.circuit), r.circuit), 'Title decided here (%)': r => +(r.decided * 100).toFixed(1) })}>
    <div className="mt-1 grid flex-1 min-h-75 gap-1" style={{ gridTemplateColumns: `repeat(${shown.length}, minmax(0, 1fr))` }}>{shown.map(r => { const end = r === last, name = short(venues.get(r.circuit), r.circuit)
      return <div key={r.weekend} className="grid grid-rows-[minmax(0,1fr)_auto] justify-items-center gap-2" {...tip({ who: name, side: weekendLabel(r.weekend), big: chance(r.decided), say: end ? 'of the seasons go to this last race' : 'of the seasons are decided here' })}>
        <span className="flex w-full flex-col items-center justify-end gap-2"><b className="text-[13.5px] font-[650] tabular-nums whitespace-nowrap upto-700:text-[10.5px]">{r.decided >= .005 ? chance(r.decided) : ''}</b>
          <i className={`w-[76%] min-h-0.5 rounded-lg ${end ? 'bg-[#f7bd3a] light:bg-[#d99a12]' : 'bg-ink opacity-50'}`} style={{ height: `${r.decided / most * 86}%` }}/></span>
        <b className="text-[12.5px] font-[650] upto-700:text-[9.5px]">{venues.get(r.circuit)?.code || name.slice(0, 3).toUpperCase()}</b></div> })}</div>
    <p className="mt-2 text-center text-[12px] text-muted">the race after which nobody can catch the leader</p>
    <Method m={calendarSimulation} lead={`${inHundred(last.decided)} of 100 seasons go to the last race.`}/>
  </Card>
}

/** In the builder: who would win the season as it stands, following every change; the whole result opens under it. */
export function BuilderSimulation({ years, year, venues }: { years: YearRaces[]; year: number; venues: Venues }) {
  const state = useSimulation(years), [open, setOpen] = useState(false)
  if (state.status === 'ok' && !state.data) return null
  const s = state.status === 'ok' ? state.data : null, y = s?.years.find(x => x.year === year), best = y?.drivers[0]
  if (!s || !y || !best) return <SimulatedSeason state={state} year={year} venues={venues}/>
  const look = looks(y, s.season), estimated = estimatedIn(y.races), shown = y.drivers.filter(d => d.title >= .02).slice(0, NAMED), rest = 1 - shown.reduce((t, d) => t + d.title, 0)
  return <>
    <Card eyebrow={`If Year ${year} were raced today`} title={`${surname(best.driver.name)}, ${inHundred(best.title)} seasons in 100`} table={false} share={false}>
      <div className={`mt-1 flex h-8.5 gap-0.5 overflow-hidden rounded-xl${state.status === 'ok' && state.stale ? ' opacity-55' : ''}`}>{shown.map(d => { const l = look.get(d.driver.id)!
        return <span key={d.driver.id} className="tint grid min-w-0 place-items-center overflow-hidden whitespace-nowrap bg-(color:--series) text-(color:--ink-dark) light:text-(color:--ink-light) text-[12.5px] font-extrabold" style={{ ...l.style, flexGrow: d.title * 100, flexBasis: 0 }}
          {...tip({ who: d.driver.name, big: chance(d.title), say: 'champion' })}>{d.title > .065 && <span className="upto-700:text-[10px]">{l.code} {inHundred(d.title)}</span>}</span> })}
        {rest > .001 && <span className="bg-quiet opacity-45" style={{ flexGrow: rest * 100, flexBasis: 0 }} {...tip({ who: 'Everyone else', big: chance(rest), say: 'champion' })}/>}</div>
      <p className="mt-3 flex flex-wrap items-center gap-x-2 text-[13px] text-muted">Follows every change you make · {estimated ? `${estimated} of ${y.races.length} races estimated` : `${y.races.length} race${y.races.length === 1 ? '' : 's'}`} ·
        <button type="button" className="font-[650] text-ink cursor-pointer hover:underline" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'close the season' : 'see the whole season'}</button></p>
    </Card>
    {open && <SimulatedSeason state={state} year={year} venues={venues}/>}
  </>
}
