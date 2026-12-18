import { useState, type CSSProperties } from 'react'
import { Segments } from '../championship/Segments'
import { passesRaces } from '../methods/race'
import type { SeasonRaceEvents } from '../api/types/season-race-events'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { tip } from '../ui/tip'
import { barRight } from './bar'
import { RaceName, Tile } from './Tile'
import { racePassesTable } from './tables'

const ORDERS = ['Calendar', 'Most first'] as const
const row = 'grid items-center gap-x-3 px-3 -mx-3 rounded-[12px] grid-cols-[minmax(0,158px)_minmax(0,1fr)_28px] upto-560:grid-cols-[158px_minmax(0,1fr)_24px] upto-560:gap-x-2'

/** Every Grand Prix of the season by its passes on track, against the average race. */
export function PassesPerRace({ d, name }: { d: SeasonRaceEvents; name: (key: string) => string }) {
  const [order, setOrder] = useState<typeof ORDERS[number]>('Calendar')
  const p = d.race_passes
  if (!p) return null // no Grand Prix yet: a season that has only had a sprint
  const gp = d.races.filter(r => r.session === 'race'), rows = order === 'Calendar' ? gp : [...gp].sort((a, b) => b.passes - a.passes)
  const most = Math.max(1, p.most.passes), average = p.average / most * 100
  return <Card className="flex flex-col [--blue:#6f7dff] light:[--blue:#4453e0]" eyebrow="Races" title="Passes per race" table={racePassesTable(d, name)} actions={<Segments label="Order" options={ORDERS} value={order} change={setOrder}/>}>
    <div className="mb-3.5 gap-2.5 grid grid-cols-3 upto-560:grid-cols-2">
      <Tile label="A race" big={p.average.toFixed(0)} say="on average" tone="var(--blue)" className="upto-560:col-span-2"/>
      <Tile label="Most" big={p.most.passes} say={name(p.most.event_key)} tone="var(--blue)" drawing={p.most.drawing}/>
      <Tile label="Fewest" big={p.fewest.passes} say={name(p.fewest.event_key)} tone="var(--quiet)" drawing={p.fewest.drawing}/>
    </div>
    <ol className="flex flex-1 flex-col" style={{ '--series': 'var(--blue)' } as CSSProperties}>
      <li className={`${row} h-5.5 text-[12px] text-muted`} aria-hidden="true"><span/><span className="relative h-4"><span className="absolute -translate-x-1/2" style={{ left: `${average}%` }}>average</span></span></li>
      {rows.map((r, i) => <li key={r.event_key} className={`${row} flex-1 min-h-7 [&&]:items-stretch *:self-center transition-colors hover:bg-surface`} style={{ '--i': Math.min(i, 24) } as CSSProperties}
        {...tip({ who: name(r.event_key), side: `round ${r.round}`, big: String(r.passes), say: r.passes === 1 ? 'pass' : 'passes', foot: `${p.average.toFixed(1)} in the average race of ${d.season}` })}>
        <RaceName drawing={r.drawing}>{name(r.event_key)}</RaceName>
        <span className="relative [&&]:self-stretch">
          {r.passes > 0 && <span className={`${barRight} left-0 h-3 ${r.passes < p.average ? 'opacity-62' : ''}`} style={{ width: `${r.passes / most * 100}%` }}/>}
          <i className="absolute inset-y-0 border-l-[1.5px] border-dashed border-ink opacity-45" style={{ left: `${average}%` }}/></span>
        <b className="text-[13px] text-right tabular-nums">{r.passes}</b>
      </li>)}
    </ol>
    <Method m={passesRaces}/>
  </Card>
}
