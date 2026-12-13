import { useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { getJson } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Drawing } from '../ui/Drawing'
import { Method } from '../ui/Method'
import { Empty } from '../ui/States'
import { ChampionshipPicker } from '../championship/ChampionshipPicker'
import { Segments } from '../championship/Segments'
import { CircuitMapView } from '../history/CircuitMapView'
import { eventKey } from '../seasons/shared'
import type { CircuitMap } from '../api/types/circuit-map'
import type { PassingCircuit, PassingRace, SeasonCircuitPassing } from '../api/types/season-circuit-passing'

const ocChange = 'gap-12 grid grid-cols-[minmax(0,.8fr)_minmax(0,1.2fr)] items-center [&&]:upto-700:grid-cols-[minmax(0,1fr)] [&&]:upto-1100:gap-8 [&&&]:upto-700:gap-6'
const ocBig = 'gap-x-3.5 gap-y-1 flex flex-wrap items-baseline tabular-nums'
const ocSay = 'mt-3.5 text-muted text-[14px] leading-[1.55]'
const ocH = 'mb-3.5 gap-x-3.5 gap-y-1 flex flex-wrap items-center text-[14px] font-[650]'
const ocAxis = 'mt-1.5 gap-2.5 grid grid-cols-[repeat(var(--n),minmax(0,1fr))] [&&]:upto-700:gap-1.25'
const ocHeadSpan = '[&:nth-child(n+4)]:text-right [&:nth-child(n+4)]:tabular-nums [&:nth-child(n+4)]:whitespace-nowrap upto-700:[&:nth-child(n+4)]:text-right'
const ocLegendSpan = 'gap-2 inline-flex items-center'
const ppSub = 'mx-0 mt-2.5 mb-0 text-muted text-[13px]'

const GROUPS: Record<string, string> = { hard: 'Harder than most', mid: 'No clear difference', easy: 'Easier than most', few: 'Too few races to say' }
const GROUP_ORDER = ['hard', 'mid', 'easy', 'few']
const whole = (v: number) => v.toFixed(0)
const signed = (v: number) => { const n = whole(Math.abs(v)); return n === '0' ? '0' : (v > 0 ? '+' : '−') + n }
const sum = (v: number[]) => v.reduce((a, b) => a + b, 0)
const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`

const COUNTED = 'Position changes on track between the ends of two laps, both cars running, neither stopping, the lap green. ' +
  'Lap 1 is the start and is not counted; passes on a restart after a safety car or a red flag are. '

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

/** This season against the one before it, at the circuits raced in both. */
function Change({ d }: { d: SeasonCircuitPassing }) {
  const now = d.changes.find(c => c.season === d.season)
  if (!now) return <Card className="champ-full" eyebrow={`${d.season} season`} title="Is there more overtaking?">
    <Empty>{d.season === 2018 ? 'Laps are measured from 2018, so there is no season before it to compare with.' : `No circuit raced in both ${d.season - 1} and ${d.season} yet.`}</Empty></Card>
  const step = now.now - now.before, steps = d.changes.map(c => c.now - c.before), same = now.circuits - now.more - now.fewer
  const top = Math.max(0, ...steps), low = Math.min(0, ...steps), span = top - low || 1
  const record = d.changes.length < 2 ? '' : step > 0 && step === top ? 'The biggest rise between two seasons since 2018.'
    : step < 0 && step === low ? 'The biggest fall between two seasons since 2018.' : ''
  return <Card className="champ-full" eyebrow={`${d.season} against ${d.season - 1}`} title="Is there more overtaking?">
    <div className={ocChange}>
      <div>
        <p className={`oc-big ${ocBig}`}><span className="text-muted">{whole(now.before)}</span><i className="text-muted text-[22px] not-italic">→</i><span className="now">{whole(now.now)}</span><small className="text-muted text-[14px]">passes a race</small></p>
        <p className={ocSay}>At the <b className="text-ink font-[650]">{plural(now.circuits, 'circuit')} raced in both seasons</b>. More passes at <b className="text-ink font-[650]">{now.more}</b> of them, fewer at <b className="text-ink font-[650]">{now.fewer}</b>{same > 0 && <>, the same at <b className="text-ink font-[650]">{same}</b></>}. {record}</p>
      </div>
      <div>
        <h3 className={ocH}>Passes per race against the season before, same circuits only</h3>
        <div className="mt-5.5 mb-6.5 gap-2.5 relative grid grid-cols-[repeat(var(--n),minmax(0,1fr))] h-30 before:inset-x-0 before:top-(--zero) before:border-t before:border-t-muted before:absolute before:content-[''] before:opacity-50 [&&]:upto-700:gap-1.25" style={{ '--n': d.changes.length, '--zero': `${top / span * 100}%` } as CSSProperties}>{d.changes.map((c, k) => { const v = steps[k], h = Math.abs(v) / span * 100
          return <span key={c.season} className={`relative ${c.season === d.season ? 'on' : ''}`} title={`${c.season}: ${whole(c.before)} to ${whole(c.now)} passes a race at ${plural(c.circuits, 'circuit')}`}>
            <i className={`left-[50%] absolute w-[min(64px,76%)] transform-[translateX(-50%)] bg-[color-mix(in_srgb,var(--muted)_55%,transparent)] [&.up]:rounded-t-[5px] [&.up]:rounded-b-none [.on_&]:bg-[#f2a900] [&&]:[&.down]:rounded-t-none [&&]:[&.down]:rounded-b-[5px] ${v < 0 ? 'down' : 'up'}`} style={{ top: `${(v < 0 ? top : top - v) / span * 100}%`, height: `${h}%` }}/>
            <b className="inset-x-0 absolute text-center text-[12.5px] font-[650] tabular-nums" style={v < 0 ? { top: `calc(${(top - v) / span * 100}% + 3px)` } : { bottom: `calc(${(v - low) / span * 100}% + 3px)` }}>{signed(v)}</b></span> })}</div>
        <div className={`oc-axis ${ocAxis}`} style={{ '--n': d.changes.length } as CSSProperties}>{d.changes.map(c => <small key={c.season} className={c.season === d.season ? 'on' : ''}>{c.season}</small>)}</div>
      </div>
    </div>
    <Method>{COUNTED}Grands prix only. Each season is compared with the one before it at the circuits raced in both, so a change of calendar does not count as a change in the racing.
      It says that there was more or less passing, not why: rules, tyres, weather and a closer field all play a part.</Method>
  </Card>
}

const ORDERS = ['Hard to easy', 'Passes', 'Change'] as const

/** Every circuit of the season on one scale, a dot for each race there since 2018. */
function Circuits({ d, selected, open }: { d: SeasonCircuitPassing; selected: string; open: (id: string) => void }) {
  const [order, setOrder] = useState<(typeof ORDERS)[number]>('Hard to easy')
  const most = Math.max(...d.circuits.flatMap(c => c.races.map(r => r.passes)), 1), step = most > 60 ? 25 : 10
  const end = Math.ceil((most + 1) / step) * step
  const change = (c: PassingCircuit) => c.last_season == null ? null : c.passes - c.last_season
  const lists: [group: string, rows: PassingCircuit[]][] = order === 'Hard to easy'
    ? GROUP_ORDER.map(g => [g, d.circuits.filter(c => c.group === g)] as [string, PassingCircuit[]]).filter(([, rows]) => rows.length)
    : [['', [...d.circuits].sort((a, b) => order === 'Passes' ? b.passes - a.passes : (change(b) ?? -1e9) - (change(a) ?? -1e9))]]
  const why: Record<string, string> = { hard: 'fewer passes than at the typical circuit, over its races', easy: 'more passes than at the typical circuit, over its races',
    mid: 'the day decides more than the circuit: weather, restarts, who starts out of place', few: `fewer than ${d.min_races} races measured here since 2018` }
  return <Card className="champ-full" eyebrow={`${d.season} circuits · every race since 2018`} title="Where is it hard to pass?"
    actions={<Segments label="Order" options={ORDERS} value={order} change={setOrder}/>}>
    <p className="card-sub">Passes on track at every race since 2018, at the circuits of {d.season}. Click a circuit to open it below.</p>
    <div className="oc-list">
      <div className="px-3 pt-0 pb-2 gap-3.5 grid grid-cols-[34px_128px_minmax(0,1fr)_76px_46px_62px] items-center text-muted text-[10.5px] font-bold tracking-[.08em] uppercase upto-700:pt-0 [&&]:upto-700:px-2.5 [&&]:upto-700:pb-0 [&&]:upto-700:gap-x-2 [&&]:upto-700:gap-y-0 [&&]:upto-700:grid-cols-[26px_minmax(0,1fr)_66px_38px_56px] [&&]:upto-700:tracking-[.04em]" aria-hidden="true"><span className={ocHeadSpan}/><span className={ocHeadSpan}>Circuit</span>
        <span className="relative h-3.5 upto-700:hidden [&:nth-child(n+4)]:text-right [&:nth-child(n+4)]:tabular-nums [&:nth-child(n+4)]:whitespace-nowrap upto-700:[&:nth-child(n+4)]:text-right">{Array.from({ length: end / step + 1 }, (_, k) => k * step).map(v => <small className="absolute transform-[translateX(-50%)] text-[10.5px] font-semibold tracking-normal" key={v} style={{ left: `${v / end * 100}%` }}>{v}</small>)}</span>
        <span className={ocHeadSpan}>Usual</span><span className={ocHeadSpan}>{d.season}</span><span className={ocHeadSpan}>vs {d.season - 1}</span></div>
      {lists.map(([g, rows]) => <div key={g}>
        {g && <p className="px-3 mt-3.5 mb-1 gap-x-3 gap-y-0.5 flex flex-wrap items-baseline"><b className="text-[14px]">{GROUPS[g]}</b><small className="text-muted text-[12.5px]">{why[g]}</small></p>}
        {rows.map(c => { const v = change(c), id = c.event.circuit_id
          return <button type="button" key={id} className="oc-row px-3 py-0 gap-3.5 rounded-[11px] grid grid-cols-[34px_128px_minmax(0,1fr)_76px_46px_62px] items-center w-full min-h-9.5 text-[13.5px] text-left transition-[background-color] duration-200 hover:bg-surface-2 aria-pressed:[box-shadow:inset_0_0_0_1px_var(--line)] [&&]:upto-700:px-2.5 [&&]:upto-700:pt-2 [&&]:upto-700:pb-1 [&&]:upto-700:gap-x-2 [&&]:upto-700:gap-y-0 [&&]:upto-700:grid-cols-[26px_minmax(0,1fr)_66px_38px_56px] [&&]:aria-pressed:bg-surface-hover" aria-pressed={id === selected} onClick={() => open(id)}>
            <Drawing id={c.drawing}/><b className="font-[650]">{c.place}</b>
            <span className="oc-strip relative h-9.5 bg-transparent bg-[repeating-linear-gradient(90deg,color-mix(in_srgb,var(--muted)_16%,transparent)_0_1px,transparent_1px_var(--step))] after:inset-x-0 after:top-[50%] after:border-t after:border-t-line after:absolute after:content-[''] upto-700:col-span-full upto-700:row-[2] [&&]:upto-700:h-6.5" style={{ '--step': `${step / end * 100}%` } as CSSProperties}>
              {c.races.map(r => <i key={r.event_key} className={`top-[50%] absolute z-1 [translate:-50%_-50%] [&.on]:z-3 [&.on.wet]:[box-shadow:0_0_0_2px_var(--canvas),0_0_0_4px_#4b9cf5] ${(r.season === d.season ? 'on' : '') + (r.wet ? ' wet' : '')}`} style={{ left: `${r.passes / end * 100}%` }}
                title={`${r.season}: ${plural(r.passes, 'pass', 'passes')}${r.wet ? ', rain tyres used' : ''}`}/>)}
              {c.before != null && <em className="inset-y-2 rounded-[2px] absolute z-2 w-0.5 [translate:-50%_0] bg-ink" style={{ left: `${c.before / end * 100}%` }} title={`Usual: ${whole(c.before)}`}/>}
            </span>
            <span className="pit-n">{c.before == null ? 'none before' : whole(c.before)}</span><span className="now">{whole(c.passes)}</span><span className="pit-n">{v == null ? '–' : signed(v)}</span>
          </button> })}
      </div>)}
    </div>
    <p className="oc-legend mx-3 mt-4 gap-x-5 gap-y-2 flex flex-wrap text-muted text-[12.5px]"><span className={ocLegendSpan}><i className="k on"/>{d.season}</span><span className={ocLegendSpan}><i className="k"/>an earlier race</span><span className={ocLegendSpan}><i className="k wet"/>a race with rain tyres</span>
      <span className={ocLegendSpan}><i className="rounded-[2px] w-0.5 h-3.5 bg-ink"/>usual: the average of the races before {d.season}</span></p>
    <Method>{COUNTED}Grands prix only; a race stopped within ten laps is left out. A race is marked for rain when a tenth of its laps or more were on intermediates or wets.
      Harder or easier than most: each race is compared with its own season, a circuit with few races is drawn towards the average, and its 80 % range has to lie on one side of the
      typical circuit{d.circuit_share != null && <>. The circuit explains about {Math.round(d.circuit_share * 100)} % of the difference between races; the rest is the day</>}. Changed layouts count as the same circuit.</Method>
  </Card>
}

/** Passes at every race here, oldest first; the current one(s) in colour, the average of the races before dashed. */
function Years({ races, current, average }: { races: PassingRace[]; current: (r: PassingRace) => boolean; average: number | null }) {
  const top = Math.max(1, ...races.map(r => r.passes)), n = { '--n': races.length } as CSSProperties
  const twice = (r: PassingRace) => races.filter(x => x.season === r.season).length > 1
  return <><div className="mt-9 gap-2.5 relative grid grid-cols-[repeat(var(--n),minmax(0,1fr))] items-end h-30 [&&]:upto-700:gap-1.25" style={n}>
      <div className="inset-0 absolute">{average != null && <em className="inset-x-0 border-t-[1.5px] border-t-ink border-dashed absolute opacity-60" style={{ bottom: `${average / top * 100}%` }}/>}</div>
      {races.map(r => <span key={r.event_key} className={`flex justify-center items-end h-full ${(current(r) ? 'on' : '') + (r.wet ? ' wet' : '')}`} title={r.wet ? `${r.season}: rain tyres used` : undefined}>
        <i className="rounded-t-[5px] rounded-b-none relative w-full max-w-16 bg-[color-mix(in_srgb,var(--muted)_50%,var(--canvas))] not-italic [.on_&]:bg-[#f2a900] [.wet_&]:border-t-3 [.wet_&]:border-t-[#4b9cf5]" style={{ height: `${r.passes / top * 100}%` }}><b className="inset-x-0 bottom-[calc(100%_+_3px)] absolute text-center text-muted text-[12px] font-[650] leading-[16px] tabular-nums [text-shadow:0_0_3px_var(--canvas),0_0_3px_var(--canvas),0_0_3px_var(--canvas),0_0_3px_var(--canvas)] [.on_&]:text-ink [.on_&]:font-extrabold">{r.passes}</b></i></span>)}
    </div>
    <div className={`oc-axis ${ocAxis}`} style={n}>{races.map(r => <small key={r.event_key} className={current(r) ? 'on' : ''}>{r.season}{twice(r) && <> R{r.round}</>}</small>)}</div></>
}
const YearsKey = ({ races, before }: { races: PassingRace[]; before?: ReactNode }) => <h3 className={ocH}>Passes at every race here
  <small className="gap-1.75 inline-flex items-center text-muted text-[12.5px] font-[450]">{before && <><i className="rounded-none border-t-[1.5px] border-t-ink border-dashed w-4 h-0 bg-transparent"/>{before}</>}{races.some(r => r.wet) && <><i className="border-t-3 border-t-[#4b9cf5] w-3.5 h-0"/>rain tyres</>}</small></h3>

/** The cars that lost many places on one lap, when there are any: their passes count like every other, the reader knows whose they are. */
function Drops({ races }: { races: PassingRace[] }) {
  const all = races.flatMap(r => r.drops.map(x => ({ ...x, round: r.round }))).sort((a, b) => b.passes - a.passes)
  if (!all.length) return null
  const named = all.slice(0, all.length > 4 ? 3 : 4)
  const parts = named.map(x => `${x.driver} ${x.passes} on lap ${x.lap}${races.length > 1 ? ` of R${x.round}` : ''}${x.turn ? ` (${x.at_turn === x.passes ? 'all' : x.at_turn} at T${x.turn})` : ''}`)
  if (all.length > named.length) parts.push(`${all.length - named.length} more`)
  return <p className={ppSub}>{sum(all.map(x => x.passes))} of the {sum(races.map(r => r.passes))} passes came from{' '}
    {new Set(all.map(x => x.driver)).size === 1 ? 'one car' : 'cars'} dropping back on a single lap: {parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0]}.</p>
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
    <div className="gap-10 grid grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] items-center [&&]:upto-1100:gap-6 [&&]:upto-1100:grid-cols-[minmax(0,1fr)]">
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
        <Drops races={seasonRaces}/>
      </div>
    </div>
    <Method>The bubbles are {d.season}'s passes at the numbered turn each one led into; area follows the number. Passes the cars' positions do not show are left unplaced.
      The shares let one race be set against several, and only races on the same layout are added up.</Method>
  </Card>
}

/** One race against every race held at its circuit before it. */
export function RacePassing({ year, round }: { year: number; round: number }) {
  const key = eventKey(year, round)
  const state = useApi(signal => load(year, key, signal), [key])
  const c = state.status === 'ok' ? state.data.circuits.find(x => x.event.event_key === key) : undefined
  if (!c) return null // not a race with passes measured: the cards around it say so
  const race = c.races[c.races.length - 1], old = c.races.slice(0, -1)
  const eyebrow = 'Against the other races here'
  if (!old.length) return <Card className="champ-full" eyebrow={eyebrow} title={`A normal ${c.place}?`}><Empty>The first race measured here: nothing to compare it with yet.</Empty></Card>
  const average = sum(old.map(r => r.passes)) / old.length
  const more = old.filter(r => r.passes > race.passes).length, fewer = old.filter(r => r.passes < race.passes).length, n = c.races.length
  const place = !more && fewer === old.length ? `The most of the ${n} races measured here since 2018.` : !fewer && more === old.length ? `The fewest of the ${n} races measured here since 2018.`
    : `More than at ${fewer} and fewer than at ${more} of the ${plural(old.length, 'race')} measured here before it.`
  return <Card className="champ-full" eyebrow={eyebrow} title={`A normal ${c.place}?`}>
    <div className={ocChange}>
      <div><p className={`oc-big ${ocBig}`}><span className="now">{race.passes}</span><small className="text-muted text-[14px]">passes, against {whole(average)} on average at the {plural(old.length, 'race')} before</small></p>
        <p className={ocSay}><b className="text-ink font-[650]">{place}</b></p><Drops races={[race]}/></div>
      <div><YearsKey races={c.races} before="average before this race"/><Years races={c.races} current={r => r === race} average={average}/></div>
    </div>
    <Method>{COUNTED}Grands prix only, every one measured at this circuit from 2018 up to this race.</Method>
  </Card>
}
