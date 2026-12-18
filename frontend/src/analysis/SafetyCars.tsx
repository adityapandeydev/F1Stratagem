import { useState, type CSSProperties } from 'react'
import { Segments } from '../championship/Segments'
import { neutralised } from '../methods/race'
import { shortName } from '../seasons/shared'
import type { CircuitNeutral, CircuitRace, SeasonRaceEvents } from '../api/types/season-race-events'
import type { RaceSummary } from '../api/types/season-races'
import { Card } from '../ui/Card'
import { Drawing } from '../ui/Drawing'
import { Method } from '../ui/Method'
import { tip } from '../ui/tip'
import { barRight } from './bar'
import { count } from './Tyre'
import { safetyCarTable } from './tables'

const ORDERS = ['Most likely', 'Calendar order'] as const
const KINDS = { sc: ['Safety car', 'bg-(--sc)'], vsc: ['Virtual safety car', 'bg-[linear-gradient(135deg,var(--sc)_25%,color-mix(in_srgb,var(--sc)_22%,transparent)_25%_50%,var(--sc)_50%_75%,color-mix(in_srgb,var(--sc)_22%,transparent)_75%)] bg-size-[7px_7px]'], red: ['Red flag', 'bg-(--red)'] } as const
type Kind = keyof typeof KINDS
const ORDER = Object.keys(KINDS) as Kind[]
const percent = (v: number) => `${Math.round(v * 100)} %`

/** One race as a square: every kind it had takes an equal part; grey is a race without any. */
const Square = ({ kinds, className = '' }: { kinds: readonly Kind[]; className?: string }) => <span className={`flex flex-col overflow-hidden rounded-[5px] bg-ink-12 ${className}`}>
  {kinds.map((k, i) => <i key={k} className={`flex-1 ${i ? 'border-t-[1.5px] border-canvas bg-clip-padding' : ''} ${KINDS[k][1]}`}/>)}</span>
const None = ({ className = '' }: { className?: string }) => <span className={`rounded-[5px] border border-dashed border-line ${className}`}/>

/** A race without timing data. */
const Unknown = ({ className = '' }: { className?: string }) => <span className={`grid place-items-center rounded-[5px] border border-line text-[10.5px] leading-none text-quiet ${className}`}>?</span>

const kindsOf = (r: CircuitRace) => ORDER.filter(k => r.neutral.some(n => n.kind === k))
const when = (n: CircuitRace['neutral'][number]) => n.from_lap == null ? '' : n.to_lap != null && n.to_lap > n.from_lap ? `laps ${n.from_lap}–${n.to_lap}` : `lap ${n.from_lap}`

const row = 'grid items-center gap-x-3.5 grid-cols-[38px_minmax(0,1fr)_calc(var(--n)*25px-4px)_minmax(40px,84px)_46px] upto-700:grid-cols-[30px_minmax(0,1fr)_46px] upto-700:gap-x-2.5'
const squares = 'grid gap-1 grid-cols-[repeat(var(--n),21px)] upto-700:col-[2/-1] upto-700:row-[2] upto-700:mt-1.5'

/** How often each of the season's circuits saw the race neutralised: a square for every race since 2018, and the share of them. */
export function SafetyCars({ d, year, races }: { d: SeasonRaceEvents; year: number; races: RaceSummary[] }) {
  const [order, setOrder] = useState<typeof ORDERS[number]>('Most likely')
  const seasons = Array.from({ length: year - d.since + 1 }, (_, i) => d.since + i)
  const list = order === 'Most likely' ? d.circuits : [...d.circuits].sort((a, b) => a.rounds[0] - b.rounds[0])
  const half = Math.ceil(list.length / 2), t = d.neutral
  const name = (c: CircuitNeutral) => c.rounds.map(r => races.find(x => x.event.round === r)).map(r => r ? shortName(r.event.name) : c.name).join(', ')
  const tiles = [['Any of the three', t.any, null], ...ORDER.map(k => [KINDS[k][0], t[k], k] as const)] as const
  return <Card className="champ-full mb-(--section-gap) [--sc:#f2a900] light:[--sc:#dd9700] [--red:#ff4a5c] light:[--red:#dc2f45]" eyebrow="Neutralisations" title="Safety cars by circuit" table={safetyCarTable(d)}
    actions={<Segments label="Order" options={ORDERS} value={order} change={setOrder}/>}>
    <div className="mb-6 gap-3.5 grid grid-cols-4 upto-1000:grid-cols-2 upto-560:gap-2.5">{tiles.map(([label, n, k]) => <div key={label} className="px-5 py-4.5 rounded-[20px] border border-line bg-surface-2 upto-560:px-3.5" {...tip({ who: label, big: percent(n.share), say: 'of the races', foot: `${n.races} of ${t.races} at these circuits since ${d.since}` })}>
      <p className="flex items-center gap-2.25 text-[13px] font-[650]">{k && <Square kinds={[k]} className="w-3.75 h-4.25 flex-none [&&]:rounded-[4px]"/>}{label}</p>
      <p className="mt-2 mb-3 text-[44px] font-extralight tracking-[-.045em] leading-none tabular-nums">{Math.round(n.share * 100)}<small className="ml-1.5 text-[18px] font-normal text-muted">%</small></p>
      <span className="relative block h-2 rounded-[5px] bg-surface" style={{ '--series': k === 'red' ? 'var(--red)' : 'var(--sc)' } as CSSProperties}><span className={`${barRight} left-0 h-2`} style={{ width: `${n.share * 100}%` }}/></span></div>)}</div>
    <div className="gap-x-12 grid grid-cols-2 upto-1280:grid-cols-[minmax(0,1fr)]" style={{ '--n': seasons.length, '--series': 'var(--sc)' } as CSSProperties}>{[list.slice(0, half), list.slice(half)].filter(l => l.length).map((l, side) => <ol key={side}>
      <li className={`${row} h-6.5 text-[10.5px] text-quiet tabular-nums ${side ? 'upto-1280:hidden' : ''}`} aria-hidden="true"><span className="col-span-2 upto-700:hidden"/><span className={`${squares} text-center upto-700:[&&]:mt-0 upto-700:[&&]:row-[1]`}>{seasons.map(s => <span key={s}>{String(s).slice(2)}</span>)}</span></li>
      {l.map(c => <li key={c.circuit_id} className={`${row} min-h-12.5 border-t border-line upto-700:py-2.5`}>
        <Drawing id={c.drawing} className="[&&]:aspect-square [&&]:m-0"/>
        <span className="min-w-0 leading-[1.3]" {...tip({ who: c.name, side: count(c.races, 'race'), rows: [...ORDER.map(k => [KINDS[k][0], `${c[k]} of ${c.races}`] as const), ['None of them', `${c.races - c.any} of ${c.races}`]] })}><b className="block truncate text-[14px] font-[680]">{name(c)}</b><small className="text-[11.5px] text-muted">{c.any} of {count(c.races, 'race')}</small></span>
        <span className={squares}>{seasons.map(s => { const there = c.history.filter(r => r.season === s)
          return <span key={s} className="flex gap-0.5 h-6">{there.length ? there.map(r => { if (!r.measured) return <span key={r.round} className="flex-1 flex" role="img" aria-label={`${s}: not measured`} {...tip({ who: `${name(c)} ${s}`, why: 'No timing data was recorded for this race, so it is not counted.' })}><Unknown className="flex-1"/></span>
            const kinds = kindsOf(r)
            return <span key={r.round} className="flex-1 flex" role="img" aria-label={`${s}: ${kinds.map(k => KINDS[k][0]).join(', ') || 'none'}`} {...tip({ who: `${name(c)} ${s}`, side: there.length > 1 ? `round ${r.round}` : undefined, text: kinds.length ? undefined : 'No safety car, virtual safety car or red flag', rows: r.neutral.length ? r.neutral.map(n => [KINDS[n.kind as Kind][0], when(n)] as const) : undefined })}><Square kinds={kinds} className={`flex-1 ${there.length > 1 ? '[&&]:rounded-[3px]' : ''}`}/></span> })
            : <None className="flex-1"/>}</span> })}</span>
        <span className="relative h-full upto-700:hidden">{c.any > 0 && <span className={`${barRight} left-0 h-2.5`} style={{ width: `${c.share * 100}%` }}/>}</span>
        <b className="text-[13.5px] text-right tabular-nums upto-700:row-[1] upto-700:col-[3]">{c.races ? percent(c.share) : '–'}</b>
      </li>)}</ol>)}</div>
    <p className="mt-3.5 flex flex-wrap items-center gap-x-5.5 gap-y-2 text-[12.5px] text-muted [&>span]:inline-flex [&>span]:items-center [&>span]:gap-2">One square per race since {d.since}
      <span><Square kinds={[]} className="w-3.75 h-4.25"/>none</span><span><None className="w-3.75 h-4.25"/>no race there</span>{list.some(c => c.history.some(r => !r.measured)) && <span><Unknown className="w-3.75 h-4.25"/>not measured</span>}<span><Square kinds={['sc', 'red']} className="w-3.75 h-4.25"/>two kinds in one race</span></p>
    <Method m={neutralised} c={{ year }}/>
  </Card>
}
