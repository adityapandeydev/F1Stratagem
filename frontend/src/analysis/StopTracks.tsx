import { useState, type CSSProperties } from 'react'
import { Segments } from '../championship/Segments'
import { pitTracks, undercutTracks } from '../methods/race'
import { shortName } from '../seasons/shared'
import type { PitMedian, SeasonPitStops } from '../api/types/season-pit-stops'
import type { RaceSummary } from '../api/types/season-races'
import type { SeasonUndercuts } from '../api/types/season-undercuts'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { tip } from '../ui/tip'
import { barLeft, barRight } from './bar'
import { TONES } from './LapTape'
import { RaceName, Tile } from './Tile'
import { count } from './Tyre'
import { seconds, signed } from './Undercuts'
import { firstStopTable, stopCostTable } from './tables'

const NEUTRAL = [['sc', 'safety car', 'var(--sc)'], ['vsc', 'virtual safety car', 'var(--vsc)']] as const
const tiles = 'mb-3.5 gap-2.5 grid grid-cols-3 upto-560:grid-cols-2 upto-560:*:first:col-span-2'
// the two cards stand side by side: their lists start from the bottom, so a race is on the same line in both
const list = 'mt-auto'
const line = 'px-2 -mx-2 min-h-9 rounded-[10px] text-[13px] tabular-nums transition-colors hover:bg-surface'
const head = 'h-6.5 text-[12px] text-muted'
const legend = 'mt-3 gap-x-5 gap-y-1.5 flex flex-wrap text-[12.5px] text-muted *:inline-flex *:items-center *:gap-2'
const drawings = (d: SeasonPitStops) => new Map(d.races.map(r => [r.event_key, r.drawing]))
const names = (races: RaceSummary[]) => { const by = new Map(races.map(r => [r.event.event_key, shortName(r.event.name)])); return (key: string) => by.get(key) ?? `Round ${Number(key.slice(5))}` }
const split = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1)

/** What a stop lost at every race under green, and below it what it lost under a safety car. */
export function StopCost({ d, races }: { d: SeasonPitStops; races: RaceSummary[] }) {
  const [order, setOrder] = useState<'Calendar' | 'Cost'>('Calendar')
  const name = names(races), at = drawings(d), c = d.costs
  const of = (ms: PitMedian[], condition: string) => ms.find(m => m.condition === condition)
  const green = (r: SeasonPitStops['races'][number]) => of(r.medians, 'green')?.loss_s
  const rows = order === 'Calendar' ? d.races : [...d.races].sort((a, b) => (green(b) ?? -1) - (green(a) ?? -1))
  const most = Math.max(20, ...d.races.flatMap(r => r.medians.map(m => m.loss_s ?? 0))) * 1.03
  const ticks = Array.from({ length: Math.floor(most / 10) + 1 }, (_, i) => i * 10), x = (v: number) => `${v / most * 100}%`
  const why = (ms: PitMedian[]) => { const tried = NEUTRAL.map(([k, words]) => ({ words, m: of(ms, k) })).filter(t => t.m)
    return tried.length ? tried.map(t => `${count(t.m!.stops, 'stop')} under the ${t.words}, ${t.m!.priced || 'none'} of them comparable; a figure needs ${c.needed}.`).join(' ') : 'No stop was made under a safety car here.' }
  const dear = d.races.filter(r => NEUTRAL.some(([k]) => (of(r.medians, k)?.loss_s ?? 0) > (green(r) ?? Infinity)))
  const kind = c.sc.saved_s != null ? 'sc' : 'vsc', saving = c[kind].saved_s
  const grid = `grid grid-cols-[158px_minmax(0,1fr)_56px_60px] gap-x-3 items-center upto-560:grid-cols-[122px_minmax(0,1fr)_46px_48px] upto-560:gap-x-2 upto-560:[&_.circuit-drawing]:hidden`
  return <Card className={`flex flex-col ${TONES}`} eyebrow="Tracks" title="What a stop cost" table={stopCostTable(d, name)} actions={<Segments label="Order" options={['Calendar', 'Cost'] as const} value={order} change={setOrder}/>}>
    <div className={tiles}>
      <Tile label="Safety car" tone={`var(--${kind})`} big={saving == null ? '–' : split(-saving)} unit={saving == null ? undefined : 's'} say={saving == null ? 'too few stops so far' : saving > 0 ? 'usually saved' : 'usually dearer'} className="order-last upto-560:order-first"
        about={{ who: 'Against a green flag stop', rows: NEUTRAL.map(([k, words]) => [words.charAt(0).toUpperCase() + words.slice(1), c[k].saved_s == null ? '–' : `${split(-c[k].saved_s!)} s`] as const), foot: `the middle of ${NEUTRAL.map(([k, words]) => `${count(c[k].races, 'race')} (${words})`).join(' and ')}` }}/>
      {([['Cheapest', c.cheapest], ['Dearest', c.dearest]] as const).map(([label, r]) => r && <Tile key={label} label={label} big={r.loss_s.toFixed(1)} unit="s" say={name(r.event_key)} tone="var(--blue)" drawing={at.get(r.event_key)}/>)}
    </div>
    <ol className={list}>
      <li className={`${grid} ${head}`} aria-hidden="true"><span/><span className="relative h-4.5">{ticks.map(t => <span key={t} className={`absolute whitespace-nowrap ${t ? '-translate-x-1/2' : ''} ${ticks.length > 3 && t % 20 ? 'upto-560:hidden' : ''}`} style={{ left: x(t) }}>{t}{t === ticks[ticks.length - 1] ? ' s' : ''}</span>)}</span><span className="text-right whitespace-nowrap"><span className="upto-560:hidden">Green flag</span><span className="hidden upto-560:inline">Green</span></span><span className="text-right whitespace-nowrap"><span className="upto-560:hidden">Safety car</span><span className="hidden upto-560:inline">SC</span></span></li>
      {rows.map((r, i) => { const g = of(r.medians, 'green'), under = NEUTRAL.map(([k, words, tone]) => ({ k, words, tone, m: of(r.medians, k) })).filter(u => u.m?.loss_s != null)
        const bars = [...g?.loss_s != null ? [{ v: g.loss_s, tone: 'var(--blue)', h: 10 }] : [], ...under.map(u => ({ v: u.m!.loss_s!, tone: u.tone, h: 6 }))]
        const spots = [[50], [35, 71], [26, 54, 78]][bars.length - 1] ?? []
        return <li key={r.event_key} className={`${grid} ${line}`} style={{ '--i': Math.min(i, 24) } as CSSProperties}
          {...tip({ who: name(r.event_key), side: `round ${r.round}`, rows: [['Green flag', g?.loss_s != null ? `${seconds(g.loss_s)}, ${count(g.stops, 'stop')}` : '–'], ...under.map(u => [u.words.charAt(0).toUpperCase() + u.words.slice(1), `${seconds(u.m!.loss_s!)}, ${count(u.m!.priced, 'stop')}`] as const)], foot: under.length ? undefined : why(r.medians) })}>
          <RaceName drawing={r.drawing}>{name(r.event_key)}</RaceName>
          <span className="relative self-stretch">{ticks.slice(1).map(t => <i key={t} className="absolute inset-y-0 border-l border-line" style={{ left: x(t) }}/>)}
            {bars.map((b, k) => <span key={k} className={`${barRight} left-0`} style={{ '--series': b.tone, width: x(b.v), height: b.h - (bars.length > 2 ? 1 : 0), top: `${spots[k]}%` } as CSSProperties}/>)}</span>
          <b className="text-right">{g?.loss_s != null ? seconds(g.loss_s) : '–'}</b>
          <span className={`text-right font-[650] ${under.length > 1 ? 'text-[12px] leading-[1.25]' : ''}`}>{under.length ? under.map(u => <span key={u.k} className="block" style={{ color: `color-mix(in srgb, ${u.tone} 82%, var(--text))` }}>{seconds(u.m!.loss_s!)}</span>) : <span className="text-quiet">–</span>}</span>
        </li> })}
    </ol>
    <p className={legend}><span><i className="w-6.5 h-2.25 rounded-[3px] bg-[linear-gradient(90deg,color-mix(in_srgb,var(--blue)_25%,transparent),var(--blue))]"/>green flag</span>
      {NEUTRAL.map(([k, words, tone]) => <span key={k}><i className="w-6.5 h-1.5 rounded-[3px]" style={{ background: tone }}/>{words}</span>)}</p>
    <Method m={pitTracks} c={{ needed: c.needed }} notes={[dear.length > 0 && ['A safety car stop that cost more', `${dear.map(r => name(r.event_key)).join(', ')}. The cars do not slow down at the same moment: one that stops just after the safety car is called can drive more of its two laps slowly than the field did, and that time counts as lost.`]]}/>
  </Card>
}

const CUT = 20 // s: a longer bar stops here, so one race does not flatten the others

/** Who came out ahead at every race, the car that stopped first or the one that stayed out, and the seconds the first stop made up. */
export function FirstStop({ d, pits, races }: { d: SeasonUndercuts; pits: SeasonPitStops; races: RaceSummary[] }) {
  const [order, setOrder] = useState<'Calendar' | 'Gain'>('Calendar')
  const name = names(races), at = drawings(pits), all = d.all
  const rows = order === 'Calendar' ? d.races : [...d.races].sort((a, b) => (b.summary.gain_s ?? -1e9) - (a.summary.gain_s ?? -1e9))
  const gains = d.races.flatMap(r => r.summary.gain_s ?? []), right = Math.min(CUT, Math.max(5, ...gains)), left = Math.min(CUT, Math.max(3, ...gains.map(v => -v))), zero = left / (left + right) * 100
  const tight = Math.max(0, ...d.races.flatMap(r => [r.summary.undercuts, r.summary.overcuts])) > 10
  const grid = 'grid grid-cols-[158px_106px_96px_minmax(0,1fr)_56px] gap-x-2.5 items-center upto-560:grid-cols-[158px_minmax(0,1fr)_54px] upto-560:gap-x-2 upto-560:*:nth-2:row-[2] upto-560:*:nth-2:col-[1] upto-560:*:nth-3:row-[2] upto-560:*:nth-3:col-[2/-1] upto-560:*:nth-4:row-[1] upto-560:*:nth-4:col-[2] upto-560:*:nth-5:row-[1] upto-560:*:nth-5:col-[3]'
  const pips = (worked: number, n: number, tone: string) => n ? <span className={`flex min-w-0 ${tight ? 'gap-0.5' : 'gap-0.75 upto-560:gap-0.5'}`}>{Array.from({ length: n }, (_, i) =>
    <i key={i} className={`h-3.5 min-w-0 flex-[0_1_8px] rounded-[3px] ${i < worked ? '' : 'bg-surface border border-line'}`} style={i < worked ? { background: tone } : undefined}/>)}</span> : <span className="text-quiet">–</span>
  const long = d.races.filter(r => Math.abs(r.summary.gain_s ?? 0) > CUT)
  return <Card className={`flex flex-col ${TONES}`} eyebrow="Tracks" title="What stopping first gained" table={firstStopTable(d, name)} actions={<Segments label="Order" options={['Calendar', 'Gain'] as const} value={order} change={setOrder}/>}>
    <div className={tiles}>
      {d.best ? <Tile label="Best race" big={split(d.best.summary.gain_s!)} unit="s" say={name(d.best.event_key)} tone="var(--better)" drawing={at.get(d.best.event_key)} className="order-last upto-560:order-first"/>
        : <Tile label="Best race" big="–" say="nothing gained yet" tone="var(--better)" className="order-last upto-560:order-first"/>}
      <Tile label="Undercuts" big={all.undercuts_worked} unit={`of ${all.undercuts} worked`} say="the car behind stopped first" tone="var(--blue)"/>
      <Tile label="Overcuts" big={all.overcuts_worked} unit={`of ${all.overcuts} worked`} say="the car behind stayed out" tone="var(--fastest)"/>
    </div>
    <ol className={list}>
      <li className={`${grid} ${head}`} aria-hidden="true"><span/><span className="upto-560:hidden">Undercuts</span><span className="upto-560:hidden">Overcuts</span><span className="relative h-4.5"><span className="absolute pl-1.5 whitespace-nowrap" style={{ left: `${zero}%` }}>gained →</span><span className="absolute pr-1.5 whitespace-nowrap" style={{ right: `${100 - zero}%` }}>{zero > 26 ? '← lost' : '←'}</span></span><span className="text-right whitespace-nowrap">First stop</span></li>
      {rows.map((r, i) => { const u = r.summary, v = u.gain_s
        return <li key={r.event_key} className={`${grid} ${line} upto-560:min-h-14.5 upto-560:content-center upto-560:gap-y-1.5 upto-560:border-t upto-560:border-line upto-560:rounded-none`} style={{ '--i': Math.min(i, 24), '--series': `var(${(v ?? 0) < 0 ? '--worse' : '--better'})` } as CSSProperties}
          {...tip(v == null ? { who: name(r.event_key), why: 'No two cars within 3 s stopped a few laps apart under green.' } : { who: name(r.event_key), side: `round ${r.round}`, big: signed(v), say: v < 0 ? 'lost by stopping first' : 'gained by stopping first', rows: [['Undercuts worked', `${u.undercuts_worked} of ${u.undercuts}`], ['Overcuts worked', `${u.overcuts_worked} of ${u.overcuts}`]], foot: `the middle of ${count(u.pairs, 'pair')} of cars` })}>
          <RaceName drawing={at.get(r.event_key)}>{name(r.event_key)}</RaceName>
          {pips(u.undercuts_worked, u.undercuts, 'var(--blue)')}{pips(u.overcuts_worked, u.overcuts, 'var(--fastest)')}
          <span className="relative self-stretch"><i className="absolute inset-y-0 border-l-[1.5px] border-quiet opacity-75" style={{ left: `${zero}%` }}/>
            {v != null && <span className={`${v < 0 ? barLeft : barRight} h-2.5`} style={{ [v < 0 ? 'right' : 'left']: `${v < 0 ? 100 - zero : zero}%`, width: `${Math.min(CUT, Math.abs(v)) / (left + right) * 100}%` }}/>}</span>
          <b className="text-right whitespace-nowrap">{v == null ? '–' : signed(v)}</b>
        </li> })}
    </ol>
    <p className={legend}><span><i className="w-2 h-3.5 rounded-[3px] bg-(--blue)"/>undercut worked</span><span><i className="w-2 h-3.5 rounded-[3px] bg-(--fastest)"/>overcut worked</span><span><i className="w-2 h-3.5 rounded-[3px] bg-surface border border-line"/>tried, did not work</span></p>
    <Method m={undercutTracks} notes={long.map(r => [`${name(r.event_key)}: the bar is cut`, `It made up ${signed(r.summary.gain_s!)}; the chart stops at ${CUT} s so the other races can be read.`] as const)}/>
  </Card>
}
