import { useState, type CSSProperties } from 'react'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { reliability } from '../methods/race'
import { teamDisplayName } from '../theme/teamColours'
import type { SeasonRaceEvents } from '../api/types/season-race-events'
import type { RaceSummary } from '../api/types/season-races'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { tip } from '../ui/tip'
import { barLeft, barRight } from './bar'
import { notFinishedTable } from './tables'

const SORTS = ['All', 'Car failures', 'Accidents', 'Team'] as const
const percent = (v: number) => `${Math.round(v * 100)} %`
const CAR = 'bg-(--car)', CRASH = 'bg-ink-45', OTHER = 'bg-ink-20'

const row = 'grid items-center gap-x-4 px-3 -mx-3 rounded-[12px] grid-cols-[minmax(0,160px)_minmax(0,1fr)_42px_42px_64px] upto-700:grid-cols-[minmax(0,1fr)_40px_34px_62px] upto-700:gap-x-2'
const lane = 'relative h-full upto-700:row-[2] upto-700:col-span-4 upto-700:h-7'
const side = 'absolute top-1/2 -translate-y-1/2 inline-flex items-center gap-1.75 whitespace-nowrap text-[12.5px] font-[650] text-ink'
const key = 'size-2.5 rounded-[3px] flex-none'

/** The season's cars that did not finish: the whole field and what broke on the left, every team's car failures against its accidents. */
export function NotFinished({ d, year, races }: { d: SeasonRaceEvents; year: number; races: RaceSummary[] }) {
  const [by, setBy] = useState<typeof SORTS[number]>('All')
  const all = d.not_finished, name = (t: { team: { name: string } }) => teamDisplayName(t.team.name, year)
  const teams = [...d.reliability].sort((a, b) => by === 'Team' ? name(a).localeCompare(name(b))
    : by === 'Car failures' ? b.car - a.car || b.all - a.all : by === 'Accidents' ? b.incident - a.incident || b.all - a.all : b.all - a.all || b.car - a.car)
  const span = Math.max(...teams.flatMap(t => [t.car, t.incident]), 1), best = Math.max(...teams.map(t => t.finished))
  const missing = d.circuits.flatMap(c => c.history).filter(r => r.season === year && !r.measured).map(r => races.find(x => x.event.round === r.round)?.event.name ?? `round ${r.round}`)
  const most = Math.max(...all.broke.map(b => b.cars), 1)
  const bar = (v: number, left: boolean) => { const length = `${v / span} * (50% - 34px)`, from = left ? 'right' : 'left'
    return <>{v > 0 && <span className={`${left ? barLeft : barRight} h-3`} style={{ [from]: '50%', width: `calc(${length})` }}/>}
      <b className={`absolute top-1/2 -translate-y-1/2 text-[13.5px] tabular-nums ${v ? 'font-bold' : 'font-medium text-muted'}`} style={{ [from]: `calc(50% + ${length} + 10px)` }}>{v}</b></> }
  const kinds = [['Car failure', all.car, CAR], ['Accident or collision', all.incident, CRASH], ['Disqualified or withdrew', all.other, OTHER]] as const
  return <Card className="champ-full mb-(--section-gap) [--car:#f2a900] light:[--car:#dd9700]" eyebrow="Reliability" title="Cars that did not finish" table={notFinishedTable(d)}
    actions={<Segments label="Sort" options={SORTS} value={by} change={setBy}/>}>
    <div className="grid grid-cols-[320px_minmax(0,1fr)] gap-x-9.5 gap-y-6 upto-1000:grid-cols-[minmax(0,1fr)]">
      <section className="p-5.5 rounded-[22px] border border-line flex flex-col bg-[radial-gradient(ellipse_90%_170px_at_10%_0,color-mix(in_srgb,var(--car)_15%,transparent),transparent)] bg-surface-2">
        <p className="text-[58px] font-extralight tracking-[-.045em] leading-none tabular-nums">{all.all}<small className="ml-1.5 text-[17px] font-normal tracking-normal text-muted">of {all.starts} starts</small></p>
        <p className="flex gap-0.75 h-3.5 mt-5 mb-3" aria-hidden="true">{kinds.map(([label, n, tone]) => n > 0 && <i key={label} className={`rounded-[4px] ${tone}`} style={{ flex: n }}/>)}</p>
        <ul>{kinds.map(([label, n, tone]) => <li key={label} className="flex items-center gap-2.5 py-1.25 text-[13.5px]"><i className={`${key} ${tone}`}/>{label}<b className="ml-auto tabular-nums">{n}</b></li>)}</ul>
        {all.broke.length > 0 && <div className="mt-auto pt-4.5"><h3 className="mb-2 text-[11.5px] font-[650] tracking-[.15em] uppercase text-quiet">What broke</h3>
          <ol style={{ '--series': 'var(--car)' } as CSSProperties}>{all.broke.map(b => <li key={b.name} style={b.parts.length ? { '--series': 'var(--quiet)' } as CSSProperties : undefined} className="grid grid-cols-[112px_minmax(0,1fr)_20px] gap-2.5 items-center h-6.5 text-[12.5px] text-muted">
            <span className="truncate" {...tip(b.parts.length > 0 && { who: b.name, side: `${b.cars} cars`, rows: b.parts.map(p => [p.name, p.cars] as const) })}>{b.name}</span>
            <span className="relative h-full"><span className={`${barRight} left-0 h-2`} style={{ width: `${b.cars / most * 100}%` }}/></span>
            <b className="text-right text-ink tabular-nums">{b.cars}</b></li>)}</ol></div>}
      </section>
      <ol className="flex flex-col upto-700:gap-2">
        <li className={`${row} h-7.5 text-[11.5px] text-muted upto-700:h-auto`}><span/><span className={lane}>
          <span className={side} style={{ right: 'calc(50% + 14px)' }}>← Car failure<i className={`${key} ${CAR}`}/></span><span className={side} style={{ left: 'calc(50% + 14px)' }}><i className={`${key} ${CRASH}`}/>Accident →</span></span>
          <span className="text-right">Other</span><span className="text-right">All</span><span className="text-right">Finished</span></li>
        {teams.map((t, i) => <li key={t.team.name} className={`tint ${row} flex-1 min-h-10.5 *:self-center transition-colors hover:bg-surface upto-700:py-1.5`} style={{ ...colour(t.team.name, year), '--i': Math.min(i, 24) } as CSSProperties}
          {...tip({ who: name(t), side: `${t.starts} starts`, big: percent(t.finished), say: 'finished', rows: [['Car failure', t.car, 'var(--series)'], ['Accident or collision', t.incident], ['Disqualified or withdrew', t.other]] })}>
          <span className="pace-team min-w-0 text-[14px] [&&]:font-bold"><i className="flex-none"/><span className="truncate">{name(t)}</span></span>
          <span className={`${lane} [&&]:self-stretch`}>
            <span className="absolute inset-0 opacity-75 [background:repeating-linear-gradient(90deg,var(--line)_0_1px,transparent_1px_12.5%)] [mask-image:linear-gradient(90deg,transparent,#000_12%,#000_88%,transparent)]"/>
            <span className="absolute inset-y-0 left-1/2 w-0.5 -ml-px bg-quiet opacity-55"/>
            {bar(t.car, true)}{bar(t.incident, false)}</span>
          <span className="text-[13px] text-muted text-right tabular-nums">{t.other || '–'}</span>
          <b className="text-[13.5px] text-right tabular-nums">{t.all}</b>
          <span className={`text-[13px] text-right tabular-nums ${t.finished === best ? 'font-[750] text-(color:--fastest)' : 'text-muted'}`}>{percent(t.finished)}</span>
        </li>)}
      </ol>
    </div>
    {missing.length > 0 && <p className="mt-4 px-4 py-2.75 rounded-[14px] border border-dashed border-line text-[12.5px] text-muted"><b className="font-[650] text-ink">Not counted:</b> {missing.join(', ')}. No timing data was recorded for it.</p>}
    <Method m={reliability}/>
  </Card>
}
