import type { CSSProperties } from 'react'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import { stopTiming } from '../methods/race'
import type { EventPitStops, PitStop } from '../api/types/event-pit-stops'
import type { Neutralisation } from '../api/types/event-race-events'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { tip } from '../ui/tip'
import { BandNames, bandFill, bandsOf, LapAxis, lapAt, NEUTRAL, NeutralBands, TONES } from './LapTape'
import { Tile } from './Tile'
import { count, TYRE_CODES, TYRE_NAMES } from './Tyre'
import { stopsTable } from './tables'

const ORDER = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth']
const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight']
const RING = 'block rounded-circle bg-(--in,transparent) border-(color:--compound) bg-clip-padding size-(--ring) border-[length:calc(var(--ring)/6)]'
const tyre = (c: string | null) => 'c-' + (c && c in TYRE_CODES ? c.toLowerCase() : 'unknown')
const set = (c: string | null) => c ? `${(TYRE_NAMES[c] ?? c).toLowerCase()}s` : 'tyres not known'
const span = (a: number, b: number) => a === b ? `lap ${a}` : `laps ${a} to ${b}`

/** Every stop on its lap, a lane for the first stops, the second and so on: the ring is the tyre fitted, the centre the car. */
export function StopLanes({ d, neutral, laps, year }: { d: EventPitStops; neutral: Neutralisation[]; laps: number; year: number }) {
  const t = d.timing, bands = bandsOf(neutral), all = d.stops.length
  const under = t.neutral.reduce((n, k) => n + k.stops, 0), only = t.neutral.length === 1 ? t.neutral[0] : null
  const also = (n: number) => n ? ` and ${count(n, 'other')}` : ''
  const fitted = Object.keys(TYRE_NAMES).filter(c => d.stops.some(s => s.compound_to === c))
  const halted = bands.length ? [...new Set(bands.map(b => b.kind))] : []
  return <Card className={`champ-full ${TONES}`} eyebrow="Pit stops" title="When they stopped" table={stopsTable(d)}>
    <div className="mb-5 gap-3 grid grid-cols-4 upto-900:grid-cols-2">
      <Tile label="Stops" big={all} tone="var(--blue)" say={`${count(t.cars, 'car')}, ${t.least === t.most ? `${WORDS[t.least] ?? t.least} each` : `${WORDS[t.least] ?? t.least} ${t.most - t.least === 1 ? 'or' : 'to'} ${WORDS[t.most] ?? t.most} each`}`}/>
      <Tile label="First in" className="tint" style={colour(t.first.driver.team.name, year)} tone="var(--series)" big={<><small className="mr-1.5 text-[14px] font-normal tracking-normal text-muted">lap</small>{t.first.lap}</>}
        say={`${t.first.driver.code}${t.first.also ? also(t.first.also) : t.first.to ? `, for ${set(t.first.to)}` : ''}`}/>
      <Tile label="Longest first stint" className="tint" style={colour(t.longest.driver.team.name, year)} tone="var(--series)" big={t.longest.lap} unit={t.longest.lap === 1 ? 'lap' : 'laps'}
        say={`${t.longest.driver.code}${t.longest.also ? also(t.longest.also) : t.longest.from ? `, on ${set(t.longest.from)}` : ''}`}/>
      <Tile label={only ? only.kind === 'red' ? 'During the red flag' : only.kind === 'vsc' ? 'Under the VSC' : 'Under the safety car' : under || halted.length ? 'While neutralised' : 'Under a safety car'} tone={`var(--${t.neutral[0]?.kind ?? halted[0] ?? 'sc'})`}
        big={under} unit={`of ${all}`} say={only ? `on ${span(only.from_lap, only.to_lap)}` : under ? t.neutral.map(n => `${n.stops} ${n.kind === 'red' ? 'red flag' : n.kind.toUpperCase()}`).join(', ') : halted.length ? 'nobody stopped then' : 'green from start to flag'}/>
    </div>
    <div className="ml-36 upto-700:ml-0"><BandNames bands={bands} laps={laps}/></div>
    {t.rounds.map(r => { const stops = d.stops.filter(s => s.stop === r.stop), by = new Map<number, PitStop[]>()
      for (const s of stops) by.set(s.lap, [...by.get(s.lap) ?? [], s])
      const tall = Math.max(...[...by.values()].map(v => v.length)), small = tall > 6
      return <section key={r.stop} className="gap-x-4 grid grid-cols-[128px_minmax(0,1fr)] border-t border-line upto-700:grid-cols-[minmax(0,1fr)] upto-700:pt-2.5">
        <h3 className="py-2.5 self-center text-[14px] font-bold upto-700:p-0 upto-700:flex upto-700:items-baseline upto-700:gap-2.5">{ORDER[r.stop - 1] ?? `${r.stop}th`} stop
          <small className="block mt-0.5 text-[12px] font-medium text-muted">{r.from_lap != null ? `most ${r.from_lap === r.to_lap ? 'on' : 'in'} ${span(r.from_lap, r.to_lap!)}` : `${WORDS[r.cars] ?? r.cars} ${r.cars === 1 ? 'car' : 'cars'}`}</small></h3>
        <div className={`relative h-[calc(var(--tall)*(var(--ring)+3px)+24px)] min-h-14 ${small ? '[--ring:12px] upto-700:[--ring:9px]' : '[--ring:18px] upto-700:[--ring:11px]'}`} style={{ '--tall': tall } as CSSProperties}>
          <NeutralBands bands={bands} laps={laps}/>
          {r.from_lap != null && <span className="absolute inset-y-0 border-b-2 border-[color-mix(in_srgb,var(--blue)_70%,transparent)] bg-[linear-gradient(180deg,transparent,color-mix(in_srgb,var(--blue)_15%,transparent))]" style={{ left: `${lapAt(r.from_lap, laps)}%`, width: `${(r.to_lap! - r.from_lap + 1) / laps * 100}%` }}/>}
          {[...by].map(([lap, ss]) => <span key={lap} className="absolute bottom-2.5 gap-0.75 -translate-x-1/2 flex flex-col-reverse" style={{ left: `${lapAt(lap + .5, laps)}%` }}>{ss.map(s =>
            <i key={s.driver.id} className={`tint [--in:var(--series)] ${RING} ${tyre(s.compound_to)}`} style={colour(s.driver.team.name, year)}
              {...tip({ who: s.driver.code, side: teamDisplayName(s.driver.team.name, year), big: `Lap ${lap}`, say: `${(ORDER[s.stop - 1] ?? `${s.stop}th`).toLowerCase()} stop`, tyre: s.compound_to ? { compound: s.compound_to, used: s.fresh_tyre === false, text: `onto ${set(s.compound_to)}${s.fresh_tyre === false ? ', a used set' : ''}` } : undefined, flag: s.condition === 'green' ? undefined : NEUTRAL[s.condition] ?? s.condition })}/>)}</span>)}
        </div>
      </section> })}
    <LapAxis laps={laps} className="pt-1.5 ml-36 [&&]:h-6.5 border-t-[1.5px] border-line upto-700:ml-0"/>
    <p className="mt-2 gap-x-5 gap-y-2 flex flex-wrap text-[12.5px] text-muted *:inline-flex *:items-center *:gap-2 [--ring:17px]">
      {fitted.map(c => <span key={c}><i className={`${RING} ${tyre(c)}`}/>{set(c)} fitted</span>)}
      <span><i className="size-3 rounded-circle bg-quiet"/>centre: the car</span>
      {t.rounds.some(r => r.from_lap != null) && <span><i className="w-6.5 h-3.25 border-b-2 border-(color:--blue) bg-[linear-gradient(180deg,transparent,color-mix(in_srgb,var(--blue)_25%,transparent))]"/>when most of them stopped</span>}
      {halted.map(k => <span key={k}><i className="w-5.5 h-3.5 rounded-[4px]" style={{ background: bandFill(k) }}/>{NEUTRAL[k].toLowerCase()}</span>)}</p>
    <Method m={stopTiming}/>
  </Card>
}
