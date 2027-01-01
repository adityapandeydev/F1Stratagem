import { useMemo, useState } from 'react'
import { api } from '../../api/client'
import type { HeldOffRace } from '../../api/types/held-off-race'
import { useApi } from '../../api/useApi'
import { heldOffRace } from '../../methods/race'
import { eventKey } from '../../seasons/shared'
import { sheet } from '../../share/sheet'
import { Card } from '../../ui/Card'
import { Frames } from '../../ui/Frames'
import { Method } from '../../ui/Method'
import { Empty } from '../../ui/States'
import { tip } from '../../ui/tip'
import { bandFill, bandsOf, LapAxis, lapAt, NEUTRAL, NeutralBands, TONES } from '../LapTape'
import { shorts } from '../strike/figures'
import { INK } from '../turning/figures'
import { below, Convoy, Figures, KEY, laps, MATE, one, paint, signed, type People } from './figures'

type Driver = HeldOffRace['drivers'][number]
const SHOWN = 10
const BLOCK = 'bg-[linear-gradient(180deg,color-mix(in_srgb,var(--series)_84%,#fff),var(--series)_45%,color-mix(in_srgb,var(--series)_72%,#000))]'
const ROW = 'grid grid-cols-[172px_minmax(0,1fr)_52px_44px_74px] items-center gap-x-3 -mx-3 px-3 upto-700:grid-cols-[minmax(0,1fr)_46px_34px_58px] upto-700:gap-x-2 upto-700:-mx-2.5 upto-700:px-2.5'
const PLACE_LOST = 'border-x-5 border-x-transparent border-t-6 border-t-worse'
/** Where a driver ended: the place, or that the car stopped. */
const ended = (d: Driver) => d.excluded ? 'disqualified' : d.out ? 'out' : d.finish ? `P${d.finish}` : ''

/** One race: who was attacked when, by whom, and how many passes that were likely did not happen. */
export function HeldOffRaceCard({ year, round }: { year: number; round: number }) {
  const key = eventKey(year, round), state = useApi(signal => api.heldOffRace(key, signal), [key])
  if (state.status === 'loading') return <Frames of="held-off-race"/>
  if (state.status === 'error') return <Card className="champ-full" eyebrow="Overtaking" title="Held off"><Empty>{state.error.status === 404 ? 'Nobody could be held off in this race, or its lap times are incomplete.' : 'Could not be loaded.'}</Empty></Card>
  return <Race key={key} d={state.data}/>
}

const titleOf = (d: HeldOffRace, people: People) => {
  const [a, b] = d.drivers.filter(x => x.held >= .05).map(x => people.get(x.driver.id)!.short)
  return !a ? 'Nobody held off more than was likely' : !b ? `${a} held off the most` : `${a} and ${b} held off the most`
}

function Race({ d }: { d: HeldOffRace }) {
  const [picked, pick] = useState(d.drivers[0].driver.id), [all, setAll] = useState(false)
  const season = d.event.season, bands = bandsOf(d.neutral)
  const people: People = useMemo(() => { const names = shorts(d.drivers.map(x => x.driver)); return new Map(d.drivers.map(x => [x.driver.id, { ...x, short: names.get(x.driver.id)! }])) }, [d])
  const me = d.drivers.find(x => x.driver.id === picked)!
  const table = sheet(d.drivers, { Driver: r => r.driver.name, Team: r => r.team.name, Finish: r => ended(r), 'Places likely to go': r => r.likely, 'Places lost': r => r.lost, 'Held off': r => r.held, 'Laps with a car within a second behind': r => r.laps,
    'Who was behind': r => r.by.map(b => `${people.get(b.driver)?.short} ${b.laps}`).join(', ') })
  const some = (f: (x: Driver) => unknown) => d.drivers.find(f)
  const block = some(x => x.runs.some(r => !r.teammate))?.runs.find(r => !r.teammate), mate = some(x => x.runs.some(r => r.teammate))?.runs.find(r => r.teammate)
  return <Card className={`champ-full ${TONES} ${KEY}`} eyebrow="Overtaking" title={titleOf(d, people)} table={table}>
    <div data-least="1240" className="@container mt-5 mb-6.5"><div className="grid grid-cols-[minmax(0,1fr)] items-center justify-items-end gap-4 *:first:w-full upto-700:justify-items-start @min-[1066px]:grid-cols-[minmax(0,1fr)_auto] @min-[1066px]:gap-8.5">
      <Convoy id={me.driver.id} by={me.by} people={people} season={season} big/><Figures d={me} big/></div></div>
    <div className={`${ROW} text-quiet text-[12px] upto-700:hidden`} aria-hidden="true"><span/><LapAxis laps={d.laps}/><span className="text-right">Likely</span><span className="text-right">Lost</span><span className="text-right">Held off</span></div>
    <ul>{d.drivers.map((x, i) => <li key={x.driver.id} className={`border-t border-t-[color-mix(in_srgb,var(--line)_60%,transparent)] ${i >= SHOWN && !all ? 'hidden' : ''}`}>
      <button type="button" aria-pressed={x === me} onClick={() => pick(x.driver.id)} data-driver={x.driver.id} style={paint(x, season)}
        className={`${ROW} tint w-[calc(100%_+_24px)] h-10.5 rounded-xl border-0 bg-transparent text-left text-ink text-[14px] cursor-pointer transition-colors duration-150 hover:bg-surface-hover aria-pressed:bg-pressed upto-700:h-auto upto-700:w-[calc(100%_+_20px)] upto-700:py-2 upto-700:gap-y-0.5`}>
        <span className="flex min-w-0 items-center gap-2.25"><i className="h-5 w-1 flex-none rounded-[2px] bg-(--series)"/><b className="truncate font-[650]">{people.get(x.driver.id)!.short}</b><small className="text-quiet text-[12px] whitespace-nowrap">{ended(x)}</small></span>
        <Lane x={x} d={d} people={people}/>
        <span className="text-right text-muted tabular-nums">{one(x.likely)}</span><span className="text-right text-muted tabular-nums">{x.lost}</span>
        <b className={`text-right text-[17px] font-[620] tabular-nums ${below(x.held) ? 'text-worse' : ''}`}>{signed(x.held)}</b></button></li>)}</ul>
    {d.drivers.length > SHOWN && <button type="button" data-screen="" onClick={() => setAll(a => !a)} className="mt-3.5 mx-auto block rounded-pill border border-line bg-surface px-4 py-2 text-ink text-[13px] font-[650] cursor-pointer hover:bg-pressed">{all ? 'Show fewer' : `Show all ${d.drivers.length}`}</button>}
    <p className="mt-4 flex flex-wrap gap-x-5.5 gap-y-2 text-muted text-[12.5px] *:inline-flex *:items-center *:gap-2">
      {block && <span><i style={paint(people.get(block.driver), season)} className={`tint grid h-4.25 min-w-8.5 place-items-center rounded-[5px] not-italic text-[10.5px] font-[720] ${BLOCK} ${INK}`}>{people.get(block.driver)?.code}</i>that car within a second behind</span>}
      {mate && <span><i style={paint(people.get(mate.driver), season)} className={`tint h-4.25 w-8.5 rounded-[5px] ${MATE}`}/>a teammate, who may have been told to stay there</span>}
      <span><i className={PLACE_LOST}/>place lost</span>
      {[...new Set(bands.map(b => b.kind))].map(k => <span key={k}><i className="h-3.75 w-5.5 rounded-[4px]" style={{ background: bandFill(k) }}/>{NEUTRAL[k].toLowerCase()}, not counted</span>)}</p>
    <Method m={heldOffRace} lead="Click a driver to see who was behind. A lap counts when the next car was within a second at the line." notes={d.drivers.filter(x => x.slowed).map(x =>
      [`${people.get(x.driver.id)!.short}: counted up to lap ${x.slowed! - 1}`, `The car was breaking down: from lap ${x.slowed} it was more than 2 % slower than before, until it stopped on lap ${x.last}. Places lost after that were no fight.`] as const)}/>
  </Card>
}

/** A driver's race from left to right; a code is written only on a block it fits on. */
function Lane({ x, d, people }: { x: Driver; d: HeldOffRace; people: People }) {
  const at = (lap: number) => `${lapAt(lap, d.laps)}%`, name = people.get(x.driver.id)!.short
  return <span className="relative block h-8 upto-700:col-span-full upto-700:row-start-2">
    <span className="absolute inset-y-0.75 inset-x-0 *:rounded-[5px]"><NeutralBands bands={bandsOf(d.neutral)} laps={d.laps} why="Fights on these laps and on the two after them are not counted."/></span>
    <i className="absolute left-0 top-3.75 h-0.5 rounded-[2px] bg-(--series) opacity-38" style={{ width: `${Math.min(x.last, d.laps) / d.laps * 100}%` }}/>
    {x.runs.map(r => { const who = people.get(r.driver), n = r.to - r.from + 1
      return <i key={r.from} style={{ ...paint(who, d.event.season), left: at(r.from), width: `calc(${n / d.laps * 100}% - 2px)` }} className={`tint @container absolute top-1.75 grid h-4.5 place-items-center overflow-hidden rounded-[5px] not-italic text-[10.5px] font-[720] tracking-[.02em] ${r.teammate ? `${MATE} text-white [text-shadow:0_0_3px_#000,0_0_2px_#000]` : `${BLOCK} ${INK}`}`}
        {...tip({ who: who?.driver.name, side: r.from === r.to ? `lap ${r.from}` : `laps ${r.from} to ${r.to}`, big: laps(n), say: `within a second behind ${name}`, text: r.teammate ? 'A teammate, who may have been told to stay there.' : undefined })}><span className="@max-[31px]:hidden">{who?.code}</span></i> })}
    {x.lost_to.map((p, i) => <i key={i} className={`absolute -bottom-px -ml-1.25 ${PLACE_LOST}`} style={{ left: `${lapAt(p.lap + .5, d.laps)}%` }} {...tip({ who: `Lap ${p.lap}`, big: `Down to P${p.place}`, say: `${people.get(p.driver)?.short} got past ${name}` })}/>)}
    {x.out && x.last < d.laps && <span className="absolute top-2 ml-2.25 text-muted text-[12px] whitespace-nowrap" style={x.last / d.laps > .82 ? { right: 0 } : { left: `${x.last / d.laps * 100}%` }}>× <span className="upto-700:hidden">out on lap {x.last}</span><span className="hidden upto-700:inline">out</span></span>}
  </span>
}
