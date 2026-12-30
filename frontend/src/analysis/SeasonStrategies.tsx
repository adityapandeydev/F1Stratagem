import { Frames } from '../ui/Frames'
import { useState, type CSSProperties } from 'react'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Method, type Note } from '../ui/Method'
import { Empty } from '../ui/States'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { pitCrews, undercutOdds } from '../methods/race'
import { HeatLegend } from './HeatLegend'
import { count } from './Tyre'
import { CircuitLine, Dots, Road, ShareBar, Works, rate } from './StopRoad'
import { FirstStop, StopCost } from './StopTracks'
import { Segments } from '../championship/Segments'
import { sheet } from '../share/sheet'
import { usePhone } from '../ui/phone'
import { of, signed } from './Undercuts'
import type { RaceSummary } from '../api/types/season-races'
import type { PitCrew, SeasonPitStops } from '../api/types/season-pit-stops'
import type { SeasonUndercuts, Share } from '../api/types/season-undercuts'
import { tip } from '../ui/tip'

const h3 = 'mb-3 text-[14.5px] font-[650]'
const h3Small = 'ml-2 text-muted text-[12.5px] font-[450]'
const AMBER = 'bg-[#d98a00] light:bg-[#c27a00]'
const vs = (v: number) => (Math.abs(v) < .005 ? '' : v < 0 ? '−' : '+') + Math.abs(v).toFixed(2)

/** A season's pit stops and undercuts: the crews, when an undercut works, and both race by race. */
export function SeasonStrategies({ year, races }: { year: number; races: RaceSummary[] }) {
  const pits = useApi(signal => api.seasonPitStops(year, signal), [year])
  const cuts = useApi(signal => api.seasonUndercuts(year, signal), [year])
  if (pits.status === 'loading' || cuts.status === 'loading') return <Frames of="strategies" year={year}/>
  if (pits.status === 'error') return <Card className="champ-full" title="Pit stops"><Empty>{year < 2018
    ? 'Pit stops are measured from 2018, when full lap data starts.' : 'No pit stops of this season measured yet.'}</Empty></Card>
  return <>
    {pits.data.crews.crews.length > 0 && <Crews d={pits.data}/>}
    {cuts.status === 'ok' && <Undercuts d={cuts.data}/>}
    <div className="pace-pair"><StopCost d={pits.data} races={races}/>{cuts.status === 'ok' && <FirstStop d={cuts.data} pits={pits.data} races={races}/>}</div>
  </>
}

const FROM = -2, TO = 10
const x = (v: number) => (Math.min(TO, Math.max(FROM, v)) - FROM) / (TO - FROM) * 100
const crewRow = 'gap-x-4 grid grid-cols-[150px_minmax(0,1fr)_84px_104px_84px] items-center tabular-nums upto-1000:grid-cols-[118px_minmax(0,1fr)_72px_76px_60px] upto-1000:gap-x-3 upto-760:grid-cols-[minmax(0,1fr)_auto_auto] upto-760:gap-y-1'

/** Every crew's stops as dots against the typical stop of their race, its record since 2018 and its share of slow stops. */
function Crews({ d }: { d: SeasonPitStops }) {
  const c = d.crews, left = [c.penalties && `${c.penalties} with a penalty served`, c.early && `${c.early} in the first three laps`,
    c.second_cars && `${c.second_cars} behind a teammate`, c.repairs && `${c.repairs} over ${c.repairs_over_s} s`].filter(Boolean)
  const notes: (Note | false)[] = [
    left.length > 0 && [`Stops left out in ${d.season}`, `${left.join(', ')}. Their time is not the crew's work.`],
    ['Some slow stops are not the crew', 'A new front wing or a car held for traffic also takes time, and the timing data does not say so.'],
    c.crews.some(t => t.slow_share.n < c.min_stops) && ['Too few stops', `A crew's share of slow stops is placed once it has made ${c.min_stops} stops.`],
  ]
  return <Card className="champ-full" eyebrow="Pit crews" title={`The quickest crew: ${teamDisplayName(c.crews[0].team.name, d.season)}`}>
    <div className="mb-3 gap-x-4 gap-y-2 flex flex-wrap text-muted text-[12.5px] [&>span]:inline-flex [&>span]:items-center [&>span]:gap-2">
      <span><i className="size-2.25 rounded-circle bg-[color-mix(in_srgb,var(--muted)_70%,transparent)]"/>One stop</span>
      <span><i className={`size-2.25 rounded-circle ${AMBER}`}/>Slow stop: over {c.slow_over_s} s more than typical</span>
      <span><i className="w-0.75 h-3.5 rounded-[2px] bg-ink"/>The crew's typical stop</span></div>
    <div className={`${crewRow} min-h-6.5 text-muted text-[11.5px]`}>
      <span className="upto-760:hidden"/><span className="relative h-4 upto-760:col-span-3">{[-2, 0, 2, 4, 6, 8, 10].map(v =>
        <span key={v} className="absolute transform-[translateX(-50%)] whitespace-nowrap" style={{ left: `${x(v)}%` }}>{v ? `${v > 0 ? '+' : '−'}${Math.abs(v)} s` : 'typical'}</span>)}</span>
      <span className="text-right upto-760:hidden">Typical stop</span><span className="text-right upto-760:hidden">Slow stops</span><span className="text-right upto-760:hidden" {...tip({ who: 'Time lost', text: 'What the slow stops took over the typical stop, added up.' })}>Time lost</span></div>
    {c.crews.map(t => <div key={t.team.id} data-team={t.team.id} className={`tint ${crewRow} min-h-10 border-t border-t-line text-[14px] upto-760:py-2`} style={colour(t.team.name, d.season)}>
      <span className="gap-2 flex items-center min-w-0 font-[650]"><i className="flex-none w-1 h-5 rounded-[3px] bg-(color:--series)"/><span className="truncate">{teamDisplayName(t.team.name, d.season)}</span></span>
      <span className="relative h-6.5 upto-760:row-[2] upto-760:col-span-3">
        <span className="inset-y-0 absolute border-l border-l-[color-mix(in_srgb,var(--muted)_45%,transparent)]" style={{ left: `${x(0)}%` }}/>
        {[...t.stops].sort((a, b) => a.vs_s - b.vs_s).map(s => <i key={s.round + s.driver + s.lap} {...tip({ who: `Lap ${s.lap}`, side: `${s.driver} · ${s.race}`, big: `${vs(s.vs_s)} s`, say: 'against a typical stop', flag: s.slow ? 'Slow stop' : undefined })}
          className={`top-[50%] absolute size-2.25 rounded-circle [translate:-50%_-50%] ${s.slow ? `${AMBER} [box-shadow:0_0_0_2px_var(--canvas)]` : 'bg-(color:--series) opacity-50'}`} style={{ left: `${x(s.vs_s)}%` }}/>)}
        <span className="inset-y-px absolute w-0.75 rounded-[2px] bg-ink [translate:-50%_0] [box-shadow:0_0_0_1.5px_var(--canvas)]" style={{ left: `${x(t.typical_s)}%` }}/></span>
      <b className="text-right font-bold">{vs(t.typical_s)} s</b>
      <span className="text-right"><b className="font-bold">{t.slow || 'none'}</b> <small className="text-muted text-[12px]">{t.slow ? 'of' : 'in'} {t.stops.length}</small></span>
      <span className="text-right upto-760:hidden">{t.slow ? `${Math.round(t.lost_s)} s` : '–'}</span>
    </div>)}
    <div className="mt-8 gap-12 grid grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] upto-1000:grid-cols-[minmax(0,1fr)] upto-1000:gap-8">
      <CrewYears crews={c.crews} year={d.season}/>
      <SlowShare d={d}/>
    </div>
    <Method m={pitCrews} lead="Time in the pit lane under green, not the time standing still. Stops that took long for another reason are left out." notes={notes}/>
  </Card>
}

/** Each crew's typical stop in every season since 2018, coloured as the site's other matrices: teal quicker, rose slower, the season's
 *  quickest crew outlined. */
function CrewYears({ crews, year }: { crews: PitCrew[]; year: number }) {
  const years = Array.from({ length: year - 2017 }, (_, i) => 2018 + i)
  const best = new Map(years.map(y => [y, Math.min(...crews.flatMap(c => c.seasons.filter(s => s.season === y).map(s => s.typical_s)))]))
  return <section>
    <div className="gap-x-4 gap-y-2 mb-1 flex flex-wrap items-baseline justify-between"><h3 className={h3}>Typical stop since 2018<small className={h3Small}>seconds against the typical stop of each race</small></h3>
      <HeatLegend none={false} worse="slower"/></div>
    <table className="tg-table vt cf-matrix border-separate w-full table-fixed [border-spacing:4px] upto-760:[border-spacing:2px]">
      <thead><tr><th className="border-0 w-31 p-0 upto-760:w-19"><span className="sr-only">Crew</span></th>{years.map(y => <th key={y} className="border-0 [&&]:p-0 [&&]:text-center tracking-normal text-[11.5px] upto-760:text-[10px]">
        <span className="upto-760:hidden">{y}</span><span className="hidden upto-760:inline">’{String(y).slice(2)}</span></th>)}</tr></thead>
      <tbody>{crews.map(c => <tr key={c.team.id} data-team={c.team.id}>
        <td className="[&&]:px-0 [&&&]:h-9 [&&&]:w-31 [&&]:bg-transparent font-[650] text-[12.5px] truncate upto-760:[&&&]:w-19 upto-760:text-[11px]">{teamDisplayName(c.team.name, year)}</td>
        {years.map(y => { const s = c.seasons.find(s => s.season === y)
          return s ? <td key={y} className={'fl-num v-heat' + (s.typical_s > 0 ? ' worse' : '') + (s.typical_s === best.get(y) ? ' fl-best' : '') + ' [&&&]:h-9 upto-760:[&&&]:text-[10px]'} style={{ '--h': Math.min(1, Math.abs(s.typical_s) / .7) } as CSSProperties}
            {...tip({ who: teamDisplayName(s.team.name, y), side: String(y), big: `${vs(s.typical_s)} s`, say: 'their usual stop against all crews', foot: count(s.stops, 'stop') })}>{vs(s.typical_s).replace('0.', '.')}</td>
            : <td key={y} className="[&&&]:h-9 [&&]:p-0 [&&]:bg-transparent [&&]:text-center text-muted" {...tip({ who: String(y), why: 'The team did not race that season.' })}>–</td> })}
      </tr>)}</tbody>
    </table>
  </section>
}

const listGrid = 'gap-3 grid grid-cols-[124px_minmax(0,1fr)_76px] items-center tabular-nums upto-700:grid-cols-[96px_minmax(0,1fr)_72px]'
const listRow = `${listGrid} min-h-7 text-[13.5px]`
const listHead = `${listGrid} min-h-5.5 text-muted text-[11.5px]`

/** A rate as a dot on its 80 % range; `at` turns a rate (0 to 1) into a place on the line, `mark` draws a line to compare with. */
function Range({ s, at, mark, fill }: { s: Share; at: (v: number) => number; mark: number; fill: string }) {
  return <span className="relative h-4.5">
    <span className="-inset-y-1.25 absolute border-l border-l-[color-mix(in_srgb,var(--muted)_55%,transparent)]" style={{ left: `${at(mark)}%` }}/>
    <i className={`top-1.75 absolute h-1 rounded-[3px] opacity-38 ${fill}`} style={{ left: `${at(s.low)}%`, width: `${at(s.high) - at(s.low)}%` }}/>
    <i className={`top-[50%] absolute size-2.75 rounded-circle [translate:-50%_-50%] ${fill}`} style={{ left: `${at(s.k / s.n)}%` }}/></span>
}

const scaleText = 'absolute whitespace-nowrap'

function SlowShare({ d }: { d: SeasonPitStops }) {
  const c = d.crews, all = c.slow_share, placed = c.crews.filter(t => t.slow_share.n >= c.min_stops).sort((a, b) => rate(a.slow_share) - rate(b.slow_share)), few = c.crews.filter(t => t.slow_share.n < c.min_stops)
  const top = Math.max(.12, Math.ceil(Math.max(0, ...placed.map(t => t.slow_share.high)) * 50) / 50), at = (v: number) => Math.min(100, v / top * 100)
  return <section>
    <h3 className={h3}>Slow stops since 2018<small className={h3Small}>share of all its stops; the bar is the range it could really be</small></h3>
    {placed.length > 0 && <div className={listHead}><span/><span className="relative h-4"><span className={scaleText}>0%</span>
      <span className={`${scaleText} transform-[translateX(-50%)]`} style={{ left: `${at(all.k / all.n)}%` }}>all crews {rate(all).toFixed(0)}%</span><span className={`${scaleText} right-0`}>{Math.round(top * 100)}%</span></span><span className="text-right">Slow stops</span></div>}
    {placed.map(t => <div key={t.team.id} data-team={t.team.id} className={listRow} {...tip({ who: teamDisplayName(t.team.name, d.season), big: `${rate(t.slow_share).toFixed(1)} %`, say: `slow stops: ${t.slow_share.k} of ${t.slow_share.n}`, range: { at: t.slow_share.k / t.slow_share.n, lo: t.slow_share.low, hi: t.slow_share.high }, foot: `could really be ${(t.slow_share.low * 100).toFixed(1)} to ${(t.slow_share.high * 100).toFixed(1)} %`, tone: '#f2a900' })}><span className="truncate">{teamDisplayName(t.team.name, d.season)}</span>
      <Range s={t.slow_share} at={at} mark={all.k / all.n} fill={AMBER}/><span className="text-right">{rate(t.slow_share).toFixed(1)}% <small className="text-muted text-[12px]">{t.slow_share.k}</small></span></div>)}
    {few.map(t => <div key={t.team.id} data-team={t.team.id} className={listRow}><span className="truncate">{teamDisplayName(t.team.name, d.season)}</span><small className="col-span-2 text-muted text-[12px]">too few stops to place: {t.slow_share.k} slow of {t.slow_share.n}</small></div>)}
  </section>
}

/** When stopping first works: by the gap, by how long the other car stays out, by circuit; and each team's season. */
function Undercuts({ d }: { d: SeasonUndercuts }) {
  const [view, setView] = useState<'Map' | 'List'>('Map'), phone = usePhone(), map = view === 'Map' && !phone
  const o = d.odds, at = (v: number) => v * 100, waits = o.waits.filter(b => b.worked.n), grows = waits.length > 1 && rate(waits[waits.length - 1].worked) > rate(waits[0].worked)
  const notes: (Note | false)[] = [
    ['Pairs with a penalty', 'A pair in which a car served a penalty at its stop is left out: the penalty decides it, not the undercut.'],
    o.few > 0 && ['Circuits not listed', `${count(o.few, 'circuit')} had fewer than ${o.min_tried} undercuts.`],
  ]
  const share = (what: string, name: string, s: { k: number; n: number }) => ({ what, name, s })
  const table = sheet([share('All', 'stopping first', o.undercuts), share('All', 'staying out', o.overcuts), ...o.gaps.map(b => share('Stopping first, by the gap', `${b.from} to ${b.to} s behind`, b.worked)), ...o.waits.map(b => share('Stopping first, by how long the car ahead stays out', count(b.from, 'lap'), b.worked)),
    ...o.circuits.map(c => share('Stopping first, by circuit', c.place || c.code, c.worked)), ...d.teams.flatMap(t => [share(`Stopping first in ${d.season}`, teamDisplayName(t.team.name, d.season), { k: t.undercuts_worked, n: t.undercuts }), share(`Staying out in ${d.season}`, teamDisplayName(t.team.name, d.season), { k: t.overcuts_worked, n: t.overcuts })])],
  { '': r => r.what, Of: r => r.name, Worked: r => r.s.k, Tried: r => r.s.n, 'Worked (%)': r => r.s.n ? Number(rate(r.s).toFixed(1)) : null })
  const team = 'grid items-center gap-x-4 grid-cols-[124px_minmax(0,1fr)_minmax(0,1.15fr)_64px] upto-560:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] upto-560:gap-y-0.5'
  return <Card className="champ-full" eyebrow="Undercut and overcut · since 2018" title="Stop first, or stay out?" table={table}
    actions={o.undercuts.n > 0 && <Works first={`${rate(o.undercuts).toFixed(0)} %`} stay={`${rate(o.overcuts).toFixed(0)} %`}/>}>
    {!o.undercuts.n ? <Empty>No undercuts yet.</Empty> : <Road bands={o.gaps}/>}
    <div className="mt-6 grid grid-cols-[minmax(0,.58fr)_minmax(0,1fr)] gap-12 upto-1000:grid-cols-[minmax(0,1fr)] upto-1000:gap-8">
      <section><h3 className="mb-4 text-[15px] font-bold">{grows ? 'The longer the car ahead stays out, the better' : 'How long the car ahead stays out'}</h3>
        <ol className="grid gap-3">{o.waits.map(b => <ShareBar key={b.from} label={count(b.from, 'lap')} s={b.worked}/>)}</ol>
        <p className="mt-3 text-[12.5px] text-muted">Laps until the car ahead stops too. The line marks half.</p></section>
      <section>
        <div className={`${team} pb-2 text-[12px] text-muted items-end`}><h3 className="text-[15px] font-bold text-ink">In {d.season}</h3><span {...tip({ who: 'Stopped first', text: 'The undercut: the car behind stopped first, and was ahead once both had stopped.' })}>stopped first</span><span {...tip({ who: 'Stayed out', text: 'The overcut: the car behind stopped later, and was ahead once both had stopped.' })}>stayed out</span><span className="text-right upto-560:row-start-1 upto-560:col-start-2" {...tip({ who: 'Made up by stopping first', text: "The median seconds made up in the pairs where this team's car stopped first." })}>made up</span></div>
        <ol>{d.teams.map((t, i) => <li key={t.team.id} data-team={t.team.id} className={`tint ${team} min-h-9 border-t border-line text-[13px] upto-560:py-1.5`} style={{ ...colour(t.team.name, d.season), '--i': Math.min(i, 24) } as CSSProperties}
          {...tip({ who: teamDisplayName(t.team.name, d.season), rows: [['Stopped first, worked', of(t.undercuts_worked, t.undercuts)], ['Stayed out, worked', of(t.overcuts_worked, t.overcuts)], ['Made up by stopping first', t.gain_s != null ? signed(t.gain_s) : '–']], foot: `${count(t.first_stops, 'pair')} in which its car stopped first` })}>
          <span className="pace-team min-w-0"><i className="flex-none"/><span className="truncate">{teamDisplayName(t.team.name, d.season)}</span></span><Dots k={t.undercuts_worked} n={t.undercuts}/><Dots k={t.overcuts_worked} n={t.overcuts}/>
          <b className="text-right tabular-nums upto-560:row-start-1 upto-560:col-start-2">{t.gain_s != null ? signed(t.gain_s) : '–'}</b></li>)}</ol>
      </section>
    </div>
    <div className="mt-8 flex flex-wrap items-center justify-between gap-3"><h3 className="text-[15px] font-bold">Where stopping first works</h3>{!phone && o.circuits.length > 0 && <Segments label="Circuits as" options={['Map', 'List'] as const} value={view} change={setView}/>}</div>
    {!o.circuits.length ? <Empty>No circuit has had {o.min_tried} undercuts yet.</Empty> : map ? <CircuitLine circuits={o.circuits}/>
      : <div className="mt-3 columns-2 gap-12 upto-1000:columns-1 *:break-inside-avoid">{o.circuits.map(c => <div key={c.code} className={listRow} {...tip({ who: c.place || c.code, big: `${rate(c.worked).toFixed(0)} %`, say: `of undercuts worked: ${c.worked.k} of ${c.worked.n}`, foot: `could really be ${(c.worked.low * 100).toFixed(0)} to ${(c.worked.high * 100).toFixed(0)} %` })}><span className="truncate">{c.place || c.code}</span><Range s={c.worked} at={at} mark={.5} fill={rate(c.worked) >= 50 ? 'bg-better' : 'bg-worse'}/>
        <span className="text-right">{c.worked.k} <small className="text-muted text-[12px]">of {c.worked.n}</small></span></div>)}</div>}
    <Method m={undercutOdds} lead="Cars within 3 s of each other, both stopping under green within five laps. A filled dot worked." notes={notes}/>
  </Card>
}
