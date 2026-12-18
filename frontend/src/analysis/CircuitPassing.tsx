import { useRef, useState, type CSSProperties } from 'react'
import { getJson } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Drawing } from '../ui/Drawing'
import { Method, type Note } from '../ui/Method'
import { ocHarder, ocMore, ocNormal, ocWhere } from '../methods/race'
import { Empty } from '../ui/States'
import { ChampionshipPicker } from '../championship/ChampionshipPicker'
import { Segments } from '../championship/Segments'
import { CircuitMapView } from '../history/CircuitMapView'
import { eventKey } from '../seasons/shared'
import type { CircuitMap } from '../api/types/circuit-map'
import type { PassingCircuit, PassingRace, SeasonCircuitPassing } from '../api/types/season-circuit-passing'
import { tip } from '../ui/tip'
import { Places } from './Places'
import { Tile } from './Tile'
import { ordinal } from './Tyre'
import { hardToPassTable, moreOvertakingTable, passesHereTable } from './tables'

const ocH = 'mb-3.5 gap-x-3.5 gap-y-1 flex flex-wrap items-center text-[14px] font-[650]'
const ocAxis = 'mt-1.5 gap-2.5 grid grid-cols-[repeat(var(--n),minmax(0,1fr))] [&&]:upto-700:gap-1.25'
const ocHeadSpan = '[&:nth-child(n+4)]:text-right [&:nth-child(n+4)]:tabular-nums [&:nth-child(n+4)]:whitespace-nowrap upto-700:[&:nth-child(n+4)]:text-right'
const ocLegendSpan = 'gap-2 inline-flex items-center'
const ppSub = 'mx-0 mt-2.5 mb-0 text-muted text-[13px]'

const GROUPS: Record<string, string> = { hard: 'Harder than most', mid: 'No clear difference', easy: 'Easier than most', few: 'Too few races to say' }
const GROUP_ORDER = ['hard', 'mid', 'easy', 'few']
const whole = (v: number) => v.toFixed(0)
const panel = 'flex flex-col p-5.5 rounded-[22px] border border-line bg-[radial-gradient(ellipse_100%_190px_at_20%_0,color-mix(in_srgb,var(--now)_17%,transparent),transparent)] bg-surface-2'
const amber = '[--now:#f2a900] light:[--now:#dd9700]'
const column = 'absolute left-1/2 -translate-x-1/2 w-[min(58px,74%)]'
const up = `${column} rounded-t-[6px] bg-[linear-gradient(0deg,color-mix(in_srgb,var(--bar)_25%,transparent),var(--bar))]`
const down = `${column} rounded-b-[6px] bg-[linear-gradient(180deg,color-mix(in_srgb,var(--bar)_25%,transparent),var(--bar))]`
const tall = (on: boolean) => ({ '--bar': on ? 'var(--now)' : 'color-mix(in srgb, var(--quiet) 62%, var(--canvas))' }) as CSSProperties
const signed = (v: number) => { const n = whole(Math.abs(v)); return n === '0' ? '0' : (v > 0 ? '+' : '−') + n }
const sum = (v: number[]) => v.reduce((a, b) => a + b, 0)
const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`


const load = (year: number, asOf: string | undefined, signal: AbortSignal) =>
  getJson<SeasonCircuitPassing>(`/api/v1/seasons/${year}/circuit-passing${asOf ? '?as_of=' + asOf : ''}`, signal)

/** Overtaking over a season: more or less of it than the year before, how hard each circuit is to pass at, and one circuit. */
export function SeasonPassing({ year }: { year: number }) {
  const state = useApi(signal => load(year, undefined, signal), [year])
  const [picked, setPicked] = useState('')
  const detail = useRef<HTMLDivElement>(null)
  if (state.status !== 'ok') return null // the cards above say why there is nothing
  const d = state.data
  // the circuit with the most passes this season, until the reader picks one
  const circuit = d.circuits.find(c => c.event.circuit_id === picked) ?? d.circuits.reduce((a, b) => b.passes > a.passes ? b : a)
  const open = (id: string) => {
    setPicked(id)
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    detail.current?.scrollIntoView({ block: 'start', behavior: calm ? 'auto' : 'smooth' })
  }
  return <div className="oc mb-(--section-gap) gap-(--section-gap) grid grid-cols-[minmax(0,1fr)]">
    <Change d={d}/>
    <Circuits d={d} selected={circuit.event.circuit_id} open={open}/>
    <div ref={detail} className="gap-(--section-gap) grid grid-cols-[minmax(0,1fr)] scroll-mt-4"><OneCircuit d={d} c={circuit} pick={setPicked}/></div>
  </div>
}

/** This season against the one before it, at the circuits raced in both: the average race, every season's change and every circuit's. */
function Change({ d }: { d: SeasonCircuitPassing }) {
  const now = d.changes.find(c => c.season === d.season)
  if (!now) return <Card className="champ-full" eyebrow={`${d.season} season`} title="Is there more overtaking?">
    <Empty>{d.season === 2018 ? 'Laps are measured from 2018, so there is no season before it to compare with.' : `No circuit raced in both ${d.season - 1} and ${d.season} yet.`}</Empty></Card>
  const steps = d.changes.map(c => c.step), top = Math.max(0, ...steps), low = Math.min(0, ...steps), span = top - low || 1
  const both = d.circuits.filter(c => c.change != null).sort((a, b) => b.change! - a.change!), most = Math.max(1, ...both.map(c => Math.abs(c.change!)))
  const counts = [['More passes', now.more, 'var(--better)'], ['The same', now.same, 'var(--quiet)'], ['Fewer passes', now.fewer, 'var(--worse)']] as const
  const n = { '--n': d.changes.length } as CSSProperties, seasons = 'grid grid-cols-[repeat(var(--n),minmax(0,1fr))] gap-2.5 upto-700:gap-1.25'
  return <Card className={`champ-full ${amber}`} eyebrow={`${d.season} against ${d.season - 1}`} title="Is there more overtaking?" table={moreOvertakingTable(d)}>
    <div className="grid grid-cols-[330px_minmax(0,1fr)] gap-x-8.5 gap-y-6 upto-1100:grid-cols-[minmax(0,1fr)]">
      <section className={panel}>
        <p className="eyebrow">Passes a race</p>
        <p className="my-1.5 gap-3.5 flex items-baseline font-extralight tracking-[-.045em] leading-[1.1] tabular-nums"><span className="text-[44px] text-muted">{whole(now.before)}</span><span className="text-[22px] text-muted">→</span><span className="text-[74px]">{whole(now.now)}</span></p>
        <p><Places n={now.step} digits={1} say="a race" className="[&&]:px-3 [&&]:py-1.25 [&&]:text-[13.5px]"/></p>
        <p className="mt-3 text-[13.5px] leading-normal text-muted">At the {plural(now.circuits, 'circuit')} raced in both seasons.{now.record && ` The biggest ${now.record} between two seasons since 2018.`}</p>
        <div className="my-5.5 gap-2.5 grid upto-1100:grid-cols-2 upto-560:grid-cols-[minmax(0,1fr)]">
          {d.rise && <Tile label="Biggest rise" big={signed(d.rise.change!)} say={d.rise.place} tone="var(--better)" drawing={d.rise.drawing}/>}
          {d.fall && <Tile label="Biggest fall" big={signed(d.fall.change!)} say={d.fall.place} tone="var(--worse)" drawing={d.fall.drawing}/>}
        </div>
        <div className="mt-auto">
          <p className="mb-3 h-3.5 gap-1 flex" aria-hidden="true">{counts.filter(c => c[1]).map(([label, v, c]) => <i key={label} className="rounded-[4px] opacity-80" style={{ flex: v, background: c }}/>)}</p>
          {counts.map(([label, v, c]) => <p key={label} className="py-1.25 gap-2.5 flex items-center text-[13.5px]"><i className="size-2.5 rounded-[3px]" style={{ background: c }}/>{label}<b className="ml-auto">{plural(v, 'circuit')}</b></p>)}
        </div>
      </section>
      <div className="min-w-0">
        <h3 className={ocH}>Each season against the one before, same circuits only</h3>
        <div className={`mt-9 relative h-42.5 ${seasons}`} style={n}>
          <span className="absolute inset-x-0 border-t-[1.5px] border-quiet opacity-70" style={{ top: `${top / span * 100}%` }}/>
          {d.changes.map(c => { const v = c.step, from = (top - Math.max(v, 0)) / span * 100, h = Math.abs(v) / span * 100
            return <span key={c.season} className="relative" style={tall(c.season === d.season)} {...tip({ who: String(c.season), side: plural(c.circuits, 'circuit'), steps: [[whole(c.before), 'season before'], [whole(c.now), 'this season']], foot: 'passes a race, same circuits only' })}>
              <i className={v < 0 ? down : up} style={{ top: `${from}%`, height: `${h}%` }}/>
              <b className="absolute inset-x-0 text-center text-[13px] font-bold tabular-nums" style={v < 0 ? { top: `calc(${from + h}% + 4px)` } : { bottom: `calc(${100 - from}% + 4px)` }}>{signed(v)}</b></span> })}</div>
        <div className={`mt-7 mb-6 text-center text-[12.5px] text-muted ${seasons}`} style={n}>{d.changes.map(c => <span key={c.season} className={c.season === d.season ? 'text-(color:--now) text-[13px] font-bold' : ''}>{c.season}</span>)}</div>
        <h3 className={ocH}>Where it changed<small className="text-muted text-[12.5px] font-[450]">passes against {d.season - 1}, the biggest rise first</small></h3>
        <ul className="gap-2 grid grid-cols-8 upto-1280:grid-cols-6 upto-700:grid-cols-4 upto-560:grid-cols-3">{both.map(c => { const v = c.change!, part = Math.round(Math.abs(v) / most * 26)
          return <li key={c.event.circuit_id} className="min-w-0 px-1 pt-2.5 pb-2 gap-0.5 grid justify-items-center rounded-[14px] border border-line text-[11.5px] text-muted"
            style={{ background: whole(Math.abs(v)) === '0' ? undefined : `color-mix(in srgb, var(${v < 0 ? '--worse' : '--better'}) ${6 + part}%, transparent)` }}
            {...tip({ who: c.place, steps: [[whole(c.last_season!), String(d.season - 1)], [whole(c.passes), String(d.season)]], foot: 'passes on track' })}>
            <Drawing id={c.drawing} className="[&&]:w-9 [&&]:aspect-[1.15] [&&]:m-0"/><b className="text-[14px] text-ink tabular-nums">{signed(v)}</b><span className="max-w-full truncate">{c.place}</span></li> })}</ul>
      </div>
    </div>
    <Method m={ocMore}/>
  </Card>
}

const ORDERS = ['Hard to easy', 'Passes', 'Change'] as const

/** Every circuit of the season on one scale, a dot for each race there since 2018. */
function Circuits({ d, selected, open }: { d: SeasonCircuitPassing; selected: string; open: (id: string) => void }) {
  const [order, setOrder] = useState<(typeof ORDERS)[number]>('Hard to easy')
  const most = Math.max(...d.circuits.flatMap(c => c.races.map(r => r.passes)), 1), step = most > 60 ? 25 : 10
  const end = Math.ceil((most + 1) / step) * step
  const lists: [group: string, rows: PassingCircuit[]][] = order === 'Hard to easy'
    ? GROUP_ORDER.map(g => [g, d.circuits.filter(c => c.group === g)] as [string, PassingCircuit[]]).filter(([, rows]) => rows.length)
    : [['', [...d.circuits].sort((a, b) => order === 'Passes' ? b.passes - a.passes : (b.change ?? -1e9) - (a.change ?? -1e9))]]
  const why: Record<string, string> = { hard: 'fewer passes than at the typical circuit, over its races', easy: 'more passes than at the typical circuit, over its races',
    mid: 'the day decides more than the circuit: weather, restarts, who starts out of place', few: `fewer than ${d.min_races} races measured here since 2018` }
  return <Card className="champ-full" eyebrow={`${d.season} circuits · every race since 2018`} title="Where is it hard to pass?" table={hardToPassTable(d)}
    actions={<Segments label="Order" options={ORDERS} value={order} change={setOrder}/>}>
    <p className="card-sub">Passes on track at every race since 2018, at the circuits of {d.season}. Click a circuit to open it below.</p>
    <div className="oc-list">
      <div className="px-3 pt-0 pb-2 gap-3.5 grid grid-cols-[34px_128px_minmax(0,1fr)_76px_46px_62px] items-center text-muted text-[10.5px] font-bold tracking-[.08em] uppercase upto-700:pt-0 [&&]:upto-700:px-2.5 [&&]:upto-700:pb-0 [&&]:upto-700:gap-x-2 [&&]:upto-700:gap-y-0 [&&]:upto-700:grid-cols-[26px_minmax(0,1fr)_66px_38px_56px] [&&]:upto-700:tracking-[.04em]" aria-hidden="true"><span className={ocHeadSpan}/><span className={ocHeadSpan}>Circuit</span>
        <span className="relative h-3.5 upto-700:hidden [&:nth-child(n+4)]:text-right [&:nth-child(n+4)]:tabular-nums [&:nth-child(n+4)]:whitespace-nowrap upto-700:[&:nth-child(n+4)]:text-right">{Array.from({ length: end / step + 1 }, (_, k) => k * step).map(v => <small className="absolute transform-[translateX(-50%)] text-[10.5px] font-semibold tracking-normal" key={v} style={{ left: `${v / end * 100}%` }}>{v}</small>)}</span>
        <span className={ocHeadSpan}>Usual</span><span className={ocHeadSpan}>{d.season}</span><span className={ocHeadSpan}>vs {d.season - 1}</span></div>
      {lists.map(([g, rows]) => <div key={g}>
        {g && <p className="px-3 mt-3.5 mb-1 gap-x-3 gap-y-0.5 flex flex-wrap items-baseline"><b className="text-[14px]">{GROUPS[g]}</b><small className="text-muted text-[12.5px]">{why[g]}</small></p>}
        {rows.map(c => { const v = c.change, id = c.event.circuit_id
          return <button type="button" key={id} className="oc-row px-3 py-0 gap-3.5 rounded-[11px] grid grid-cols-[34px_128px_minmax(0,1fr)_76px_46px_62px] items-center w-full min-h-9.5 text-[13.5px] text-left transition-[background-color] duration-200 hover:bg-surface-2 aria-pressed:[box-shadow:inset_0_0_0_1px_var(--line)] [&&]:upto-700:px-2.5 [&&]:upto-700:pt-2 [&&]:upto-700:pb-1 [&&]:upto-700:gap-x-2 [&&]:upto-700:gap-y-0 [&&]:upto-700:grid-cols-[26px_minmax(0,1fr)_66px_38px_56px] [&&]:aria-pressed:bg-surface-hover" aria-pressed={id === selected} onClick={() => open(id)}>
            <Drawing id={c.drawing}/><b className="font-[650]">{c.place}</b>
            <span className="oc-strip relative h-9.5 bg-transparent bg-[repeating-linear-gradient(90deg,color-mix(in_srgb,var(--muted)_16%,transparent)_0_1px,transparent_1px_var(--step))] after:inset-x-0 after:top-[50%] after:border-t after:border-t-line after:absolute after:content-[''] upto-700:col-span-full upto-700:row-[2] [&&]:upto-700:h-6.5" style={{ '--step': `${step / end * 100}%` } as CSSProperties}>
              {c.races.map(r => <i key={r.event_key} className={`top-[50%] absolute z-1 [translate:-50%_-50%] [&.on]:z-3 [&.on.wet]:[box-shadow:0_0_0_2px_var(--canvas),0_0_0_4px_#4b9cf5] ${(r.season === d.season ? 'on' : '') + (r.wet ? ' wet' : '')}`} style={{ left: `${r.passes / end * 100}%` }}
                {...tip({ who: String(r.season), big: String(r.passes), say: r.passes === 1 ? 'pass' : 'passes', flag: r.wet ? 'Rain tyres used' : undefined })}/>)}
              {c.before != null && <em className="inset-y-2 rounded-[2px] absolute z-2 w-0.5 [translate:-50%_0] bg-ink" style={{ left: `${c.before / end * 100}%` }} {...tip({ who: c.place, big: whole(c.before), say: 'passes in a usual race here' })}/>}
            </span>
            <span className="pit-n">{c.before == null ? 'none before' : whole(c.before)}</span><span className="now">{whole(c.passes)}</span><span className="pit-n">{v == null ? '–' : signed(v)}</span>
          </button> })}
      </div>)}
    </div>
    <p className="oc-legend mx-3 mt-4 gap-x-5 gap-y-2 flex flex-wrap text-muted text-[12.5px]"><span className={ocLegendSpan}><i className="k on"/>{d.season}</span><span className={ocLegendSpan}><i className="k"/>an earlier race</span><span className={ocLegendSpan}><i className="k wet"/>a race with rain tyres</span>
      <span className={ocLegendSpan}><i className="rounded-[2px] w-0.5 h-3.5 bg-ink"/>usual: the average of the races before {d.season}</span></p>
    <Method m={ocHarder} c={{ share: d.circuit_share }}/>
  </Card>
}

/** Passes at every race here, oldest first; the current one(s) in colour, the average of the races before dashed. */
function Years({ races, current, average }: { races: PassingRace[]; current: (r: PassingRace) => boolean; average: number | null }) {
  const top = Math.max(1, ...races.map(r => r.passes)), n = { '--n': races.length } as CSSProperties
  const twice = (r: PassingRace) => races.filter(x => x.season === r.season).length > 1
  return <><div className="mt-9 gap-2.5 relative grid grid-cols-[repeat(var(--n),minmax(0,1fr))] items-end h-30 [&&]:upto-700:gap-1.25" style={n}>
      <div className="inset-0 absolute">{average != null && <em className="inset-x-0 border-t-[1.5px] border-t-ink border-dashed absolute opacity-60" style={{ bottom: `${average / top * 100}%` }}/>}</div>
      {races.map(r => <span key={r.event_key} className={`flex justify-center items-end h-full ${(current(r) ? 'on' : '') + (r.wet ? ' wet' : '')}`} {...tip(r.wet && `${r.season}: rain tyres used`)}>
        <i className="rounded-t-[5px] rounded-b-none relative w-full max-w-16 bg-[color-mix(in_srgb,var(--muted)_50%,var(--canvas))] not-italic [.on_&]:bg-[#f2a900] [.wet_&]:border-t-3 [.wet_&]:border-t-[#4b9cf5]" style={{ height: `${r.passes / top * 100}%` }}><b className="inset-x-0 bottom-[calc(100%_+_3px)] absolute text-center text-muted text-[12px] font-[650] leading-[16px] tabular-nums [text-shadow:0_0_3px_var(--canvas),0_0_3px_var(--canvas),0_0_3px_var(--canvas),0_0_3px_var(--canvas)] [.on_&]:text-ink [.on_&]:font-extrabold">{r.passes}</b></i></span>)}
    </div>
    <div className={`oc-axis ${ocAxis}`} style={n}>{races.map(r => <small key={r.event_key} className={current(r) ? 'on' : ''}>{r.season}{twice(r) && <> R{r.round}</>}</small>)}</div></>
}
const YearsKey = ({ races, before }: { races: PassingRace[]; before: string | false }) => <h3 className={ocH}>Passes at every race here
  <small className="gap-1.75 inline-flex items-center text-muted text-[12.5px] font-[450]">{before && <><i className="rounded-none border-t-[1.5px] border-t-ink border-dashed w-4 h-0 bg-transparent"/>{before}</>}{races.some(r => r.wet) && <><i className="border-t-3 border-t-[#4b9cf5] w-3.5 h-0"/>rain tyres</>}</small></h3>

const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine']
const list = (xs: string[]) => xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}` : xs[0]

/** The cars that lost many places on one lap, when there are any: their passes count like every other, the reader knows whose they are. */
function drops(races: PassingRace[]): Note | null {
  const all = races.flatMap(r => r.drops.map(x => ({ ...x, round: r.round }))).sort((a, b) => b.passes - a.passes)
  if (!all.length) return null
  const named = all.slice(0, all.length > 4 ? 3 : 4), cars = new Set(all.map(x => x.driver)).size
  const said = named.map(x => `${x.driver} was passed ${x.passes} times on lap ${x.lap}${races.length > 1 ? ` of R${x.round}` : ''}${x.turn ? (x.at_turn === x.passes ? `, all at T${x.turn}` : `, ${x.at_turn} of them at T${x.turn}`) : ''}`)
  if (all.length > named.length) said.push(`${all.length - named.length} more`)
  return [`${cars === 1 ? 'A car' : (WORDS[cars] ?? cars) + ' cars'} dropped back on one lap`,
    `${list(said)}. Those ${sum(all.map(x => x.passes))} are in the ${sum(races.map(r => r.passes))} like every other pass.`]
}

const byTurn = (races: PassingRace[]) => { const t = new Map<string, number>()
  for (const r of races) for (const x of r.turns) t.set(x.turn, (t.get(x.turn) ?? 0) + x.passes)
  return t }

/** One circuit: the map with this season's passing places, every race there, and each turn's share before and now. */
function OneCircuit({ d, c, pick }: { d: SeasonCircuitPassing; c: PassingCircuit; pick: (id: string) => void }) {
  const map = useApi(signal => getJson<CircuitMap>(`/api/v1/circuits/${c.event.circuit_id}/map?event=${c.event.event_key}`, signal), [c.event.event_key])
  const layout = c.races[c.races.length - 1].layout_id
  const here = c.races.filter(r => r.layout_id === layout && r.placed)
  const now = here.filter(r => r.season === d.season), old = here.filter(r => r.season < d.season)
  const a = byTurn(old), b = byTurn(now), na = sum([...a.values()]), nb = sum([...b.values()])
  const share = (t: Map<string, number>, n: number, turn: string) => n ? (t.get(turn) ?? 0) / n : 0
  const turns = [...new Set([...b.keys(), ...a.keys()])].sort((x, y) => share(b, nb, y) - share(b, nb, x) || share(a, na, y) - share(a, na, x)).slice(0, 7)
  const top = Math.max(0.01, ...turns.flatMap(t => [share(a, na, t), share(b, nb, t)]))
  const seasonRaces = c.races.filter(r => r.season === d.season), missing = seasonRaces.find(r => r.reason)?.reason
  const pct = (v: number) => `${Math.round(v * 100)} %`
  return <Card className="champ-full" eyebrow={c.event.name} title={`${c.place}: where they pass`}
    actions={<div className="analysis-pickers"><ChampionshipPicker docked={false} label="Circuit" caption={c.place} value={c.event.circuit_id}
      options={d.circuits.map(x => ({ id: x.event.circuit_id, label: x.place })).sort((x, y) => x.label.localeCompare(y.label))} onChange={pick}/></div>}>
    <div data-whole="" className="gap-10 grid grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] items-center [&&]:upto-1100:gap-6 [&&]:upto-1100:grid-cols-[minmax(0,1fr)]">
      <div className="h-[470px] [&&]:upto-700:h-[72vw]">{map.status === 'loading' ? null : map.status === 'error' ? <Empty>No map of this layout.</Empty>
        : <CircuitMapView map={map.data} zones={d.season >= 2026 ? 'straight_mode' : 'drs'} marks={nb ? Object.fromEntries(b) : undefined} className="circuit h-[470px] min-h-0 [&&]:upto-700:h-[72vw] [&&]:upto-620:min-h-42.5"/>}</div>
      <div>
        <YearsKey races={c.races} before={c.before != null && `average before ${d.season}`}/>
        <Years races={c.races} current={r => r.season === d.season} average={c.before}/>
        <h3 className="mt-6.5 mb-3.5 gap-x-3.5 gap-y-1 flex flex-wrap items-center text-[14px] font-[650]">By turn</h3>
        {!turns.length ? <Empty>{missing ? `${missing.charAt(0).toUpperCase() + missing.slice(1)}: the passes cannot be placed on the lap.` : 'No passes placed on this layout.'}</Empty> : <>
          <table className="rows-pill oc-turns w-full"><thead><tr><th>Turn</th><th>Share of the passes</th>{na > 0 && <th>Before</th>}{nb > 0 && <th>{d.season}</th>}</tr></thead>
            <tbody>{turns.map(t => <tr key={t}><td><b>T{t}</b></td>
              <td className="oc-two">{nb > 0 && <i className="rounded-sm block h-1.75 bg-[#f2a900]" style={{ width: `${share(b, nb, t) / top * 100}%` }}/>}{na > 0 && <i className="old mt-0.75 rounded-sm block h-1 bg-[color-mix(in_srgb,var(--muted)_70%,transparent)]" style={{ width: `${share(a, na, t) / top * 100}%` }}/>}</td>
              {na > 0 && <td className="fl-num pit-n">{pct(share(a, na, t))}</td>}{nb > 0 && <td className="fl-num"><b>{pct(share(b, nb, t))}</b></td>}</tr>)}</tbody></table>
          <p className={ppSub}>{nb > 0 ? `${nb} of ${sum(seasonRaces.map(r => r.passes))} passes placed in ${d.season}` : `${d.season}: ${missing ?? 'no passes placed'}`}
            {na > 0 ? `, ${na} at ${plural(old.length, 'race')} before it on this layout` : ', none before it on this layout'}</p></>}
      </div>
    </div>
    <Method m={ocWhere} notes={[drops(seasonRaces), nb > 0 && seasonRaces.length > 0 && sum(seasonRaces.map(r => r.passes)) > nb && [`${sum(seasonRaces.map(r => r.passes)) - nb} passes are not on the map`, "The cars' positions do not show where they happened, so they count in the total but at no turn."]]}/>
  </Card>
}

/** A race with rain tyres. */
const Rain = () => <svg viewBox="0 0 12 16" className="inline-block w-2.25 align-[-1px] fill-[#4b9cf5] light:fill-[#2677d8]" aria-hidden="true"><path d="M6 1C9 6 11 8 11 11A5 5 0 0 1 1 11C1 8 3 6 6 1Z"/></svg>

/** One race against every race held at its circuit before it. */
export function RacePassing({ year, round }: { year: number; round: number }) {
  const key = eventKey(year, round)
  const state = useApi(signal => load(year, key, signal), [key])
  const c = state.status === 'ok' ? state.data.circuits.find(x => x.event.event_key === key) : undefined
  if (state.status !== 'ok' || !c) return null // not a race with passes measured: the cards around it say so
  const a = state.data.race, eyebrow = 'Against the other races here', title = `A normal ${c.place}?`
  if (!a) return <Card className="champ-full" eyebrow={eyebrow} title={title}><Empty>The first race measured here: nothing to compare it with yet.</Empty></Card>
  const here = (r: PassingRace) => r.event_key === key, top = Math.max(1, ...c.races.map(r => r.passes)) * 1.12
  const high = a.more <= a.fewer, at = (high ? a.more : a.fewer) + 1, most = high ? 'most' : 'fewest'
  const place = `${a.tied ? 'Joint ' : at === 1 ? 'The ' : ''}${at > 1 ? ordinal(at) + ' ' : ''}${most} of the ${a.races} races`
  const n = { '--n': c.races.length } as CSSProperties, years = 'grid grid-cols-[repeat(var(--n),minmax(0,1fr))] gap-3 upto-700:gap-1.25'
  const twice = (r: PassingRace) => c.races.filter(x => x.season === r.season).length > 1
  return <Card className={`champ-full ${amber}`} eyebrow={eyebrow} title={title} table={passesHereTable(c.races)}>
    <div className="grid grid-cols-[400px_minmax(0,1fr)] gap-x-10 gap-y-6 upto-1100:grid-cols-[minmax(0,1fr)]">
      <section className={`relative ${panel}`}>
        <Drawing id={c.drawing} className="[&&]:absolute [&&]:right-4.5 [&&]:top-4 [&&]:m-0 [&&]:w-37.5 [&&]:aspect-square [&&]:bg-[color-mix(in_srgb,var(--now)_75%,var(--text))] upto-560:[&&]:w-27"/>
        <p className="eyebrow">Passes in {year}</p>
        <p className="mt-2 mb-2.5 text-[78px] font-extralight tracking-[-.045em] leading-none tabular-nums">{a.passes}</p>
        <p>{whole(Math.abs(a.above)) === '0' ? <span className="inline-block px-3 py-1.25 rounded-pill bg-surface text-[13.5px] font-bold text-muted">the average of {whole(a.average)}</span>
          : <Places n={a.above} say={`on the average of ${whole(a.average)}`} className="[&&]:px-3 [&&]:py-1.25 [&&]:text-[13.5px]"/>}</p>
        <div className="mt-auto pt-8">
          <p className="gap-1.25 flex" aria-hidden="true">{[...c.races].sort((x, y) => x.passes - y.passes).map(r => <i key={r.event_key} className="flex-1 h-3.5 rounded-[4px]" style={{ background: here(r) ? 'var(--now)' : 'color-mix(in srgb, var(--quiet) 38%, transparent)' }}/>)}</p>
          <p className="mt-1.5 flex justify-between text-[12px] text-muted font-medium"><span>fewest</span><span>most</span></p>
          <p className="mt-2 text-[14px]"><b>{place}</b> <span className="text-muted">here since 2018</span></p>
        </div>
      </section>
      <div className="min-w-0 flex flex-col">
        <h3 className="gap-x-5 gap-y-1 flex flex-wrap items-center text-[14px] font-[650]">Passes at every race here
          <small className="ml-auto gap-x-4.5 gap-y-1 flex flex-wrap text-muted text-[12.5px] font-medium upto-700:ml-0"><span className="gap-2 inline-flex items-center"><i className="w-4.5 border-t-[1.5px] border-dashed border-ink opacity-60"/>average before this race</span>
            {c.races.some(r => r.wet) && <span className="gap-1.75 inline-flex items-center"><Rain/>rain tyres used</span>}</small></h3>
        <div className={`mt-5 relative flex-1 min-h-53 border-b-[1.5px] border-line ${years}`} style={n}>
          <span className="absolute inset-x-0 border-t-[1.5px] border-dashed border-ink opacity-50" style={{ bottom: `${a.average / top * 100}%` }}/>
          {c.races.map(r => <span key={r.event_key} className="relative" style={tall(here(r))} {...tip({ who: String(r.season), side: twice(r) ? `round ${r.round}` : undefined, big: String(r.passes), say: r.passes === 1 ? 'pass' : 'passes', flag: r.wet ? 'Rain tyres used' : undefined })}>
            <i className={`bottom-0 ${up} [&&]:w-[min(76px,78%)]`} style={{ height: `${r.passes / top * 100}%` }}/>
            <b className={`absolute inset-x-0 text-center font-bold tabular-nums ${here(r) ? 'text-[16px]' : 'text-[13px]'}`} style={{ bottom: `calc(${r.passes / top * 100}% + 5px)` }}><span className="px-1 rounded-md bg-canvas">{r.passes}</span></b></span>)}</div>
        <div className={`mt-2.25 text-center text-[12.5px] text-muted ${years}`} style={n}>{c.races.map(r => <span key={r.event_key} className={here(r) ? 'text-(color:--now) text-[13.5px] font-bold' : ''}>{r.season}{twice(r) && <> R{r.round}</>}{r.wet && <> <Rain/></>}</span>)}</div>
      </div>
    </div>
    <Method m={ocNormal} notes={[drops(c.races.filter(here))]}/>
  </Card>
}
