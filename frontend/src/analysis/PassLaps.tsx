import type { CSSProperties } from 'react'
import { colour } from '../championship/standings'
import { passesLaps } from '../methods/race'
import type { EventRaceEvents, RacePass } from '../api/types/event-race-events'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { tip } from '../ui/tip'
import { BandNames, bandFill, bandsOf, LapAxis, lapAt, NEUTRAL, NeutralBands, TONES } from './LapTape'
import { Tile } from './Tile'
import { count, ordinal } from './Tyre'
import { passLapsTable } from './tables'

const laps2 = (a: number, b: number) => a === b ? `lap ${a}` : `laps ${a} to ${b}`
const list = (ns: number[]) => ns.length < 2 ? String(ns[0]) : `${ns.slice(0, -1).join(', ')} and ${ns[ns.length - 1]}`
const WORDS = ['none', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine']
const FULL = 'text-white bg-[linear-gradient(160deg,var(--series),color-mix(in_srgb,var(--series)_74%,#000))]'
const PALE = 'bg-[color-mix(in_srgb,var(--series)_34%,transparent)]'
const ROOM = 178 // px: the tallest stack of passes on one lap, with the gaps

/** Every pass on its lap, in the colour of the car that made it with the place it took inside; `focus`: the driver picked above. */
export function PassLapsCard({ d, focus, year }: { d: EventRaceEvents; focus: string; year: number }) {
  const t = d.tally, laps = Math.max(1, d.laps ?? 0, ...d.passes.map(p => p.lap)), bands = bandsOf(d.neutral)
  const by = new Map<number, RacePass[]>()
  for (const p of [...d.passes].sort((a, b) => b.position - a.position)) by.set(p.lap, [...by.get(p.lap) ?? [], p])
  const tall = Math.max(4, ...[...by.values()].map(v => v.length))
  const gap = tall > 14 ? 1 : tall > 7 ? 2 : 3, high = Math.min(24, Math.floor(ROOM / tall) - gap)
  const team = new Map(d.drivers.map(r => [r.driver.code, r.driver.team.name]))
  const window = t.window === 10 ? 'ten' : 'five'
  const busy = t.busiest && t.busiest.passes > 1 ? t.busiest : null
  return <Card className={`champ-full ${TONES}`} eyebrow="Overtaking" title="Passes lap by lap" table={passLapsTable(d)}>
    <div className="mb-5 gap-3 grid grid-cols-4 upto-900:grid-cols-2">
      <Tile label="Passes" big={d.passes.length} say={t.lead.length === 0 ? 'none of them for the lead' : t.lead.length === 1 ? `one for the lead, on lap ${t.lead[0]}` : `${WORDS[t.lead.length] ?? t.lead.length} for the lead`} tone="var(--blue)"
        about={t.lead.length > 1 ? { who: 'For the lead', text: `On laps ${list(t.lead)}.` } : undefined}/>
      <Tile label={`Busiest ${window} laps`} big={busy?.passes ?? '–'} say={busy ? laps2(busy.from_lap, busy.to_lap) : 'too few passes'} tone="#f2a900"/>
      <Tile label="Longest without one" big={t.quiet ? t.quiet.to_lap - t.quiet.from_lap + 1 : '–'} unit={t.quiet ? t.quiet.to_lap === t.quiet.from_lap ? 'lap' : 'laps' : undefined} say={t.quiet ? laps2(t.quiet.from_lap, t.quiet.to_lap) : 'a pass on every green lap'} tone="var(--quiet)"/>
      <Tile label="Into the points" big={t.points} say={`for ${t.points_places === 10 ? 'tenth' : ordinal(t.points_places)} place or better`} tone="var(--better)"/>
    </div>
    <BandNames bands={bands} laps={laps}/>
    <div className="relative border-b-[1.5px] border-line" style={{ height: tall * (high + gap) + 34 }}>
      {busy && <span className="absolute inset-y-0 rounded-t-lg bg-[linear-gradient(0deg,rgb(242_169_0/20%),rgb(242_169_0/5%))]" style={{ left: `${lapAt(busy.from_lap, laps)}%`, width: `${(busy.to_lap - busy.from_lap + 1) / laps * 100}%` }}>
        <span className="absolute left-2.25 top-1.5 text-[11.5px] font-[650] whitespace-nowrap text-[#b87900] [:root:not([data-theme=light])_&]:text-[#f2a900] upto-700:hidden">busiest {window} laps</span></span>}
      <NeutralBands bands={bands} laps={laps} why="Passes on these laps are not counted."/>
      {[...by].map(([lap, ps]) => <span key={lap} className="absolute bottom-1.25 px-px flex flex-col-reverse items-center" style={{ left: `${lapAt(lap, laps)}%`, width: `${100 / laps}%`, gap }}>
        {ps.map((p, i) => { const mine = p.passer === focus, lost = p.passed === focus
          return <i key={i} className={`tint w-full max-w-8.5 grid place-items-center rounded-[5px] not-italic font-[750] leading-none tabular-nums ${p.position <= t.points_places || mine ? FULL : PALE} ${mine ? 'shadow-[0_0_0_2px_var(--text)]' : lost ? 'shadow-[0_0_0_2px_var(--worse)]' : focus ? 'opacity-22' : ''}`}
            style={{ ...colour(team.get(p.passer), year), height: high, fontSize: Math.min(10.5, high - 4) } as CSSProperties}
            {...tip({ who: `Lap ${p.lap}`, side: p.turn ? `turn ${p.turn}` : undefined, big: `P${p.position}`, say: `${p.passer} passed ${p.passed}` })}>
            {high >= 13 && <span className="upto-900:hidden">{p.position}</span>}</i> })}</span>)}
    </div>
    <LapAxis laps={laps} className="mt-1.75"/>
    <p className="mt-3 gap-x-5 gap-y-2 flex flex-wrap text-[12.5px] text-muted *:inline-flex *:items-center *:gap-2 [--series:var(--blue)]">
      <span><i className={`w-4.5 h-5.5 rounded-[5px] grid place-items-center not-italic text-[10px] font-[750] ${FULL}`}><span className="upto-900:hidden">6</span></i>a pass, in the colour of the car that made it<span className="-ml-2 upto-900:hidden">; the number is the place it took</span></span>
      <span><i className={`w-4.5 h-5.5 rounded-[5px] grid place-items-center not-italic text-[10px] font-[750] text-ink ${PALE}`}><span className="upto-900:hidden">14</span></i>outside the points</span>
      {[...new Set(bands.map(b => b.kind))].map(k => <span key={k}><i className="w-5.5 h-3.5 rounded-[4px]" style={{ background: bandFill(k) }}/>{NEUTRAL[k].toLowerCase()}, passes not counted</span>)}
      {focus && <><span><i className="size-3.5 rounded-[4px] shadow-[0_0_0_2px_var(--text)]"/>made by {focus}</span><span><i className="size-3.5 rounded-[4px] shadow-[0_0_0_2px_var(--worse)]"/>made on {focus}</span></>}</p>
    <Method m={passesLaps} c={{ window: t.window }} lead={focus ? `${focus}: ${count(d.passes.filter(p => p.passer === focus).length, 'pass', 'passes')} made, ${d.passes.some(p => p.passed === focus) ? `passed ${count(d.passes.filter(p => p.passed === focus).length, 'time')}` : 'never passed'}.` : 'Pick a driver in the list above to light up their passes, and the ones made on them.'}/>
  </Card>
}
