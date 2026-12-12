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
  return <div className="oc">
    <Change d={d}/>
    <Circuits d={d} selected={circuit.event.circuit_id} open={open}/>
    <div ref={detail} className="oc-detail"><OneCircuit d={d} c={circuit} pick={setPicked}/></div>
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
    <div className="oc-change">
      <div>
        <p className="oc-big"><span className="was">{whole(now.before)}</span><i>→</i><span className="now">{whole(now.now)}</span><small>passes a race</small></p>
        <p className="oc-say">At the <b>{plural(now.circuits, 'circuit')} raced in both seasons</b>. More passes at <b>{now.more}</b> of them, fewer at <b>{now.fewer}</b>{same > 0 && <>, the same at <b>{same}</b></>}. {record}</p>
      </div>
      <div>
        <h3 className="oc-h">Passes per race against the season before, same circuits only</h3>
        <div className="oc-diff" style={{ '--n': d.changes.length, '--zero': `${top / span * 100}%` } as CSSProperties}>{d.changes.map((c, k) => { const v = steps[k], h = Math.abs(v) / span * 100
          return <span key={c.season} className={c.season === d.season ? 'on' : ''} title={`${c.season}: ${whole(c.before)} to ${whole(c.now)} passes a race at ${plural(c.circuits, 'circuit')}`}>
            <i className={v < 0 ? 'down' : 'up'} style={{ top: `${(v < 0 ? top : top - v) / span * 100}%`, height: `${h}%` }}/>
            <b style={v < 0 ? { top: `calc(${(top - v) / span * 100}% + 3px)` } : { bottom: `calc(${(v - low) / span * 100}% + 3px)` }}>{signed(v)}</b></span> })}</div>
        <div className="oc-axis" style={{ '--n': d.changes.length } as CSSProperties}>{d.changes.map(c => <small key={c.season} className={c.season === d.season ? 'on' : ''}>{c.season}</small>)}</div>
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
      <div className="oc-head" aria-hidden="true"><span/><span>Circuit</span>
        <span className="oc-ticks">{Array.from({ length: end / step + 1 }, (_, k) => k * step).map(v => <small key={v} style={{ left: `${v / end * 100}%` }}>{v}</small>)}</span>
        <span>Usual</span><span>{d.season}</span><span>vs {d.season - 1}</span></div>
      {lists.map(([g, rows]) => <div key={g}>
        {g && <p className="oc-group"><b>{GROUPS[g]}</b><small>{why[g]}</small></p>}
        {rows.map(c => { const v = change(c), id = c.event.circuit_id
          return <button type="button" key={id} className="oc-row" aria-pressed={id === selected} onClick={() => open(id)}>
            <Drawing id={c.drawing}/><b>{c.place}</b>
            <span className="oc-strip" style={{ '--step': `${step / end * 100}%` } as CSSProperties}>
              {c.races.map(r => <i key={r.event_key} className={(r.season === d.season ? 'on' : '') + (r.wet ? ' wet' : '')} style={{ left: `${r.passes / end * 100}%` }}
                title={`${r.season}: ${plural(r.passes, 'pass', 'passes')}${r.wet ? ', rain tyres used' : ''}`}/>)}
              {c.before != null && <em style={{ left: `${c.before / end * 100}%` }} title={`Usual: ${whole(c.before)}`}/>}
            </span>
            <span className="pit-n">{c.before == null ? 'none before' : whole(c.before)}</span><span className="now">{whole(c.passes)}</span><span className="pit-n">{v == null ? '–' : signed(v)}</span>
          </button> })}
      </div>)}
    </div>
    <p className="oc-legend"><span><i className="k on"/>{d.season}</span><span><i className="k"/>an earlier race</span><span><i className="k wet"/>a race with rain tyres</span>
      <span><i className="k-avg"/>usual: the average of the races before {d.season}</span></p>
    <Method>{COUNTED}Grands prix only; a race stopped within ten laps is left out. A race is marked for rain when a tenth of its laps or more were on intermediates or wets.
      Harder or easier than most: each race is compared with its own season, a circuit with few races is drawn towards the average, and its 80 % range has to lie on one side of the
      typical circuit{d.circuit_share != null && <>. The circuit explains about {Math.round(d.circuit_share * 100)} % of the difference between races; the rest is the day</>}. Changed layouts count as the same circuit.</Method>
  </Card>
}

/** Passes at every race here, oldest first; the current one(s) in colour, the average of the races before dashed. */
function Years({ races, current, average }: { races: PassingRace[]; current: (r: PassingRace) => boolean; average: number | null }) {
  const top = Math.max(1, ...races.map(r => r.passes)), n = { '--n': races.length } as CSSProperties
  const twice = (r: PassingRace) => races.filter(x => x.season === r.season).length > 1
  return <><div className="oc-years" style={n}>
      <div>{average != null && <em style={{ bottom: `${average / top * 100}%` }}/>}</div>
      {races.map(r => <span key={r.event_key} className={(current(r) ? 'on' : '') + (r.wet ? ' wet' : '')} title={r.wet ? `${r.season}: rain tyres used` : undefined}>
        <i style={{ height: `${r.passes / top * 100}%` }}><b>{r.passes}</b></i></span>)}
    </div>
    <div className="oc-axis" style={n}>{races.map(r => <small key={r.event_key} className={current(r) ? 'on' : ''}>{r.season}{twice(r) && <> R{r.round}</>}</small>)}</div></>
}
const YearsKey = ({ races, before }: { races: PassingRace[]; before?: ReactNode }) => <h3 className="oc-h">Passes at every race here
  <small>{before && <><i className="ov-avg-key"/>{before}</>}{races.some(r => r.wet) && <><i className="oc-rain"/>rain tyres</>}</small></h3>

/** The cars that lost many places on one lap, when there are any: their passes count like every other, the reader knows whose they are. */
function Drops({ races }: { races: PassingRace[] }) {
  const all = races.flatMap(r => r.drops.map(x => ({ ...x, round: r.round }))).sort((a, b) => b.passes - a.passes)
  if (!all.length) return null
  const named = all.slice(0, all.length > 4 ? 3 : 4)
  const parts = named.map(x => `${x.driver} ${x.passes} on lap ${x.lap}${races.length > 1 ? ` of R${x.round}` : ''}${x.turn ? ` (${x.at_turn === x.passes ? 'all' : x.at_turn} at T${x.turn})` : ''}`)
  if (all.length > named.length) parts.push(`${all.length - named.length} more`)
  return <p className="pp-sub oc-foot">{sum(all.map(x => x.passes))} of the {sum(races.map(r => r.passes))} passes came from{' '}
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
    <div className="oc-one">
      <div className="oc-mapbox">{map.status === 'loading' ? null : map.status === 'error' ? <Empty>No map of this layout.</Empty>
        : <CircuitMapView map={map.data} zones={d.season >= 2026 ? 'straight_mode' : 'drs'} marks={nb ? Object.fromEntries(b) : undefined} className="circuit oc-circuit"/>}</div>
      <div>
        <YearsKey races={c.races} before={c.before != null && `average before ${d.season}`}/>
        <Years races={c.races} current={r => r.season === d.season} average={c.before}/>
        <h3 className="oc-h oc-h2">By turn</h3>
        {!turns.length ? <Empty>{missing ? `${missing.charAt(0).toUpperCase() + missing.slice(1)}: the passes cannot be placed on the lap.` : 'No passes placed on this layout.'}</Empty> : <>
          <table className="rows-pill oc-turns"><thead><tr><th>Turn</th><th>Share of the passes</th>{na > 0 && <th>Before</th>}{nb > 0 && <th>{d.season}</th>}</tr></thead>
            <tbody>{turns.map(t => <tr key={t}><td><b>T{t}</b></td>
              <td className="oc-two">{nb > 0 && <i style={{ width: `${share(b, nb, t) / top * 100}%` }}/>}{na > 0 && <i className="old" style={{ width: `${share(a, na, t) / top * 100}%` }}/>}</td>
              {na > 0 && <td className="fl-num pit-n">{pct(share(a, na, t))}</td>}{nb > 0 && <td className="fl-num"><b>{pct(share(b, nb, t))}</b></td>}</tr>)}</tbody></table>
          <p className="pp-sub oc-foot">{nb > 0 ? `${nb} of ${sum(seasonRaces.map(r => r.passes))} passes placed in ${d.season}` : `${d.season}: ${missing ?? 'no passes placed'}`}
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
    <div className="oc-change">
      <div><p className="oc-big"><span className="now">{race.passes}</span><small>passes, against {whole(average)} on average at the {plural(old.length, 'race')} before</small></p>
        <p className="oc-say"><b>{place}</b></p><Drops races={[race]}/></div>
      <div><YearsKey races={c.races} before="average before this race"/><Years races={c.races} current={r => r === race} average={average}/></div>
    </div>
    <Method>{COUNTED}Grands prix only, every one measured at this circuit from 2018 up to this race.</Method>
  </Card>
}
