import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { api } from '../../api/client'
import type { HeldOffSeason } from '../../api/types/held-off-season'
import type { RaceSummary } from '../../api/types/season-races'
import { useApi } from '../../api/useApi'
import { heldOffSeason } from '../../methods/race'
import { shortName } from '../../seasons/shared'
import { sheet } from '../../share/sheet'
import { Card } from '../../ui/Card'
import { Frames } from '../../ui/Frames'
import { Method } from '../../ui/Method'
import { Empty } from '../../ui/States'
import { tip } from '../../ui/tip'
import { shorts } from '../strike/figures'
import { THIN } from '../turning/figures'
import { below, Convoy, Figures, KEY, laps, LOST, one, paint, signed, type People } from './figures'

type Driver = HeldOffSeason['drivers'][number]
const HEAD = 'grid gap-0.75 [&>b]:text-[15.5px] [&>b]:font-[660] [&>span]:text-muted [&>span]:text-[13px]'
/** Rows shown on a phone before the rest is asked for. */
const PHONE = 10

/** A season: how many passes that were likely every driver held off, and the races a driver did it in. */
export function HeldOffSeasonCard({ year, races }: { year: number; races: RaceSummary[] }) {
  const state = useApi(signal => api.heldOffSeason(year, signal), [year])
  if (state.status === 'loading') return <Frames of="held-off-season"/>
  if (state.status === 'error') return <Card className="champ-full" eyebrow={`${year} season · Defence`} title="Held off"><Empty>{state.error.status === 404 ? 'No race of this season is measured yet.' : 'Could not be loaded.'}</Empty></Card>
  return <Season key={year} d={state.data} races={races}/>
}

function Season({ d, races }: { d: HeldOffSeason; races: RaceSummary[] }) {
  const [picked, pick] = useState(d.drivers[0].driver.id), [all, setAll] = useState(false)
  const people: People = useMemo(() => { const names = shorts(d.drivers.map(x => x.driver)); return new Map(d.drivers.map(x => [x.driver.id, { ...x, short: names.get(x.driver.id)! }])) }, [d])
  const me = d.drivers.find(x => x.driver.id === picked)!, name = people.get(me.driver.id)!.short, first = people.get(d.drivers[0].driver.id)!.short
  const most = Math.max(...d.drivers.map(x => Math.max(x.likely, x.lost)), .1)
  const table = sheet(d.drivers, { Driver: r => r.driver.name, Team: r => r.team.name, Races: r => r.races, 'Places likely to go': r => r.likely, 'Places lost': r => r.lost, 'Held off': r => r.held, 'Laps with a car within a second behind': r => r.laps })
  return <Card className={`champ-full ${KEY}`} eyebrow={`${d.season} season · Defence`} title={d.drivers[0].held >= .05 ? `${first} held off the most passes` : 'Nobody held off more than was likely'} table={table}>
    <div data-least="1240" className="@container mt-5.5"><div className="grid grid-cols-[minmax(0,1fr)] gap-7.5 @min-[1066px]:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)] @min-[1066px]:gap-13">
      <div className="min-w-0"><p className={HEAD}><b>Every driver</b><span>Passes that were likely, and how many of them happened</span></p>
        <ol className="mt-3.5 grid gap-px">{d.drivers.map((x, i) => <li key={x.driver.id} className={i >= PHONE && !all ? 'upto-700:hidden' : ''}><button type="button" aria-pressed={x === me} onClick={() => pick(x.driver.id)} data-driver={x.driver.id} style={paint(x, d.season)}
          className="tint -mx-2 grid h-6.75 w-[calc(100%_+_16px)] grid-cols-[20px_3px_92px_minmax(0,1fr)_46px_36px] items-center gap-2.25 rounded-[9px] border-0 bg-transparent px-2 text-left text-ink text-[13.5px] cursor-pointer transition-colors duration-150 hover:bg-surface-hover aria-pressed:bg-pressed upto-700:grid-cols-[18px_3px_84px_minmax(0,1fr)_42px_34px] upto-700:gap-1.75"
          {...tip({ who: x.driver.name, big: signed(x.held), say: below(x.held) ? 'more lost than was likely' : 'held off', rows: [['Places likely to go', one(x.likely)], ['Places lost', x.lost], ['Laps with a car within a second behind', x.laps], ['Races', x.races]] })}>
          <span className="text-right text-quiet text-[12px] tabular-nums">{i + 1}</span><i className="h-3.5 rounded-[2px] bg-(--series)"/><b className="truncate font-[620]">{people.get(x.driver.id)!.short}</b><Bar x={x} most={most}/>
          <b className={`text-right font-[680] tabular-nums ${below(x.held) ? 'text-worse' : ''}`}>{signed(x.held)}</b><small className="text-quiet text-[12px] whitespace-nowrap">in {x.races}</small></button></li>)}</ol>
        {d.drivers.length > PHONE && <button type="button" data-screen="" onClick={() => setAll(a => !a)} className="mt-3.5 mx-auto hidden rounded-pill border border-line bg-surface px-4 py-2 text-ink text-[13px] font-[650] cursor-pointer upto-700:block">{all ? 'Show fewer' : `Show all ${d.drivers.length}`}</button>}
        <p className="mt-4 flex flex-wrap gap-x-5.5 gap-y-2 text-muted text-[12.5px] *:inline-flex *:items-center *:gap-2 [&_i]:h-2.5 [&_i]:w-5.5 [&_i]:rounded-[5px]">
          <span><i className="bg-[color-mix(in_srgb,var(--text)_24%,transparent)]"/>passed by others</span><span><i className="bg-[linear-gradient(90deg,color-mix(in_srgb,var(--key)_55%,transparent),var(--key))]"/>likely, but held off</span><span><i className={LOST}/>lost more than likely</span></p></div>
      <div className="min-w-0"><div className="flex items-start justify-between gap-6 upto-700:grid"><p className={HEAD}><b>{name}’s best defences</b><span>Who was within a second behind, and for how many laps</span></p><Figures d={me}/></div>
        {me.best.length ? <ul className="mt-4 grid">{me.best.map((b, i) => <li key={b.event_key} className={`border-t border-line ${i > 3 ? 'upto-700:hidden' : ''}`}><Link to={`/analysis/${d.season}/overtaking?race=${Number(b.event_key.slice(5))}`} aria-label={`${b.name}: ${one(b.held)} held off`}
          className="-mx-3 my-0.5 grid grid-cols-[minmax(0,196px)_minmax(0,1fr)_108px] items-center gap-4 rounded-xl px-3 py-2.5 text-ink no-underline transition-colors duration-150 hover:bg-surface-hover upto-700:grid-cols-[minmax(0,1fr)_auto] upto-700:gap-2">
          <span className="grid gap-0.75"><b className="text-[14.5px] font-[650]">{shortName(b.name)}</b><small className="text-muted text-[12.5px]">{b.excluded ? 'Disqualified' : b.out ? 'Out' : b.finish ? `P${b.finish}` : 'Out'} · {b.laps ? `pressed for ${laps(b.laps)}` : 'never within a second'}</small></span>
          <span className="@container min-w-0 upto-700:col-span-full upto-700:row-start-2"><Convoy id={me.driver.id} by={b.by.slice(0, 4)} people={people} season={d.season}/></span>
          <span className="grid justify-items-end gap-0.75"><b className={`${THIN} [&&]:font-[330] text-[25px] text-(--key)`}>{one(b.held)}</b><small className="text-muted text-[12.5px] whitespace-nowrap">{one(b.likely)} likely, {b.lost} lost</small></span></Link></li>)}</ul>
        : <p className="mt-6 text-muted text-[14px]">In no race of {d.season} did {name} lose fewer places than were likely.</p>}</div>
    </div></div>
    <Method m={heldOffSeason} lead="Places at the start and in the pits are not in it: only cars close behind on track." notes={races.filter(r => r.podium.length && !d.races.includes(r.event.event_key)).map(r => [`${shortName(r.event.name)}: not counted`, 'Nobody could be held off in this race, or its lap times are incomplete.'] as const)}/>
  </Card>
}

/** Grey: lost; then what was held off in the team's colour, or what was lost beyond the likely. */
function Bar({ x, most }: { x: Driver; most: number }) {
  const both = Math.min(x.likely, x.lost), rest = Math.abs(x.held), seen = rest / most > .01 // a sliver cannot be seen
  return <span className="flex h-2.75" style={{ width: `${(both + rest) / most * 100}%` }}><i className={`rounded-l-md ${seen ? '' : 'rounded-r-md'} bg-[color-mix(in_srgb,var(--text)_20%,transparent)]`} style={{ flex: `${both} 0 0` }}/>
    {seen && <i className={`rounded-r-md ${x.held < 0 ? LOST : 'bg-[linear-gradient(90deg,color-mix(in_srgb,var(--series)_70%,transparent),var(--series))] shadow-[0_0_12px_-3px_var(--series)]'}`} style={{ flex: `${rest} 0 0` }}/>}</span>
}
