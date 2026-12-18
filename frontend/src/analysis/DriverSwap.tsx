import { arm, flash, toTop } from '../motion/engine'
import { swapPicture } from './SwapPicture'
import { Frames } from '../ui/Frames'
import { useMemo, useState, type CSSProperties } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { api } from '../api/client'
import { useApi, type ApiState } from '../api/useApi'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { swapPace } from '../methods/drivers'
import { InfoDialog } from '../ui/InfoDialog'
import { Empty, ErrorState, Loading } from '../ui/States'
import { HeatLegend } from './HeatLegend'
import { Segments } from '../championship/Segments'
import { ChampionshipPicker } from '../championship/ChampionshipPicker'
import { colour } from '../championship/standings'
import { teamDisplayName } from '../theme/teamColours'
import type { DriverSwapSeason } from '../api/types/driver-swap-season'
import type { DriverSwap, SwapPace, Trait, ChainStep } from '../api/types/driver-swap'
import type { DriverSwapMatrix, SwapCell } from '../api/types/driver-swap-matrix'
import type { DriverSwapPeople } from '../api/types/driver-swap-people'
import { SearchPicker, type SearchChoice } from './SwapPicker'
import { tip, type TipParts } from '../ui/tip'
import { sheet } from '../share/sheet'
import { traitTable } from './tables'

const swapWho = 'gap-2.5 flex items-center flex-wrap'
const swapPick = 'px-6 py-5 gap-4.5 rounded-[22px] border border-[color-mix(in_srgb,var(--series,var(--line))_50%,var(--line))] relative flex items-center min-w-0 bg-transparent bg-[linear-gradient(135deg,color-mix(in_srgb,var(--series,transparent)_14%,transparent),var(--surface))]'
const swapNumber = 'text-(color:--series) text-[60px] font-extralight leading-none tabular-nums'
const swapArrow = 'size-15 rounded-circle border border-line self-center grid items-center justify-items-center bg-surface text-[22px] font-semibold [box-shadow:0_0_44px_-8px_#8a5cff90]'
const swapMain = 'gap-5 grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] items-stretch [&.stale]:opacity-55 [&.stale]:transition-[opacity] [&.stale]:duration-200 [&&]:upto-1180:grid-cols-[minmax(0,1fr)]'
const swapKinds = 'gap-2.5 flex items-center flex-wrap justify-end'
const swapSoon = 'p-1 gap-0.5 rounded-[13px] border border-line border-dashed inline-flex'
const swapSoonButton = 'px-3 py-1.5 rounded-lg text-quiet text-[12px] font-semibold cursor-not-allowed opacity-70 enabled:cursor-pointer'
const swapTile = 'px-4.5 py-4 gap-1.5 rounded-2xl border border-line border-dashed grid content-start bg-transparent'
const swapTileB = 'text-[30px] font-bold tabular-nums tracking-[-.01em] text-quiet'
const swapTileSmall = 'text-muted text-[12px] leading-[1.45]'
const paceChip = 'px-3.5 py-1.75 ml-auto rounded-[99px] border border-line text-muted text-[12.5px] whitespace-nowrap'
const swapVsB = 'text-[30px] font-[650] tabular-nums tracking-[-.01em] [&.good]:text-(color:--personal) [&&]:[&.bad]:text-error'

/* Driver swap: any driver-season in any car-season (the car's measured pace with its driver taken out, the driver's skill put
   in), and every driver in every car. Finishing positions, points and the championship need
   simulating the races: those parts are shown, greyed, with the reason, until the simulations exist. */

type Kind = 'race' | 'qualifying'
const ord = (n: number) => { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]) }
const signed = (v: number, d = 2) => (v > 0.00005 ? '+' : v < -0.00005 ? '−' : '±') + Math.abs(v).toFixed(d)
const pct = (v: number) => signed(v) + ' %'
const surname = (name: string) => name.split(' ').slice(-1)[0]
const teamName = (name: string, season: number) => teamDisplayName(name, season)
/** The published season figure the cars are ordered by, in words. */
const basisWord = (m: string) => ({
  '6 combined car-only pace': 'car-only pace', '3 car-only race pace': 'car-only race pace', '4 car-only qualifying pace': 'car-only qualifying pace',
  '5 combined team pace': 'team pace', '1 team race pace': 'team race pace', '2 team qualifying pace': 'team qualifying pace',
} as Record<string, string>)[m] ?? m.replace(/^\d+ /, '')

// the standard normal CDF (erf by Abramowitz and Stegun 7.1.26, error under 1.5e-7)
function phi(z: number) {
  const x = Math.abs(z) / Math.SQRT2, t = 1 / (1 + .3275911 * x)
  const erf = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - .284496736) * t + .254829592) * t * Math.exp(-x * x)
  return z >= 0 ? (1 + erf) / 2 : (1 - erf) / 2
}

/** The chance of each place in the grid's pace order (P1 first): his pace ~ Normal(mean, sd) among the others' measured pace
 *  (`grid`, quickest first; a tie counts as him ahead, as the API ranks). */
export function placeChances(mean: number, sd: number, grid: number[]): number[] {
  const below = (g: number) => sd > 0 ? phi((g - mean) / sd) : (mean <= g ? 1 : 0)
  const out: number[] = []
  let prev = 0
  for (const g of grid) { const c = below(g); out.push(Math.max(c - prev, 0)); prev = c }
  out.push(Math.max(1 - prev, 0))
  return out
}
const meanPlace = (p: number[]) => p.reduce((s, x, i) => s + x * (i + 1), 0)

/** The view: put a driver in a car. */
export function DriverSwapView({ year, round }: { year: number; round?: number }) {
  const [search, setSearch] = useSearchParams()
  const set = (changes: Record<string, string | undefined>) => {
    const next = new URLSearchParams(search)
    for (const [k, v] of Object.entries(changes)) if (v) next.set(k, v); else next.delete(k)
    setSearch(next, { replace: true, preventScrollReset: true })
  }
  const opts = useApi(signal => api.swapSeason(year, signal), [year])
  const people = useApi(signal => api.swapPeople(signal), [])
  const all = people.status === 'ok' ? people.data : null
  return <>
    {opts.status === 'loading' ? <Frames of="driver-swap" year={year}/>
      : opts.status === 'error' ? (opts.error.status === 404
        ? <Card className="champ-full"><Empty>{opts.error.message.startsWith('no Grand Prix')
          ? `No races of ${year} yet.` : 'Driver skills are not measured yet.'}</Empty></Card>
        : <ErrorState message="The drivers and cars could not be loaded." retry={() => location.reload()}/>)
      : year < opts.data.seasons[0]
        ? <Card className="champ-full"><Empty>Driver skills are measured from {opts.data.seasons[0]}, the first season with lap-time
          comparisons of teammates. Pick a later season.</Empty></Card>
        : <Swap year={year} round={round} opts={opts.data} people={all} search={search} set={set}/>}
  </>
}

type SetParams = (changes: Record<string, string | undefined>) => void

const span = (ys: number[]) => ys.length ? (ys[0] === ys[ys.length - 1] ? String(ys[0]) : `${ys[0]}–${ys[ys.length - 1]}`) : ''

/** A driver's seasons with a measured skill. */
const skilled = (d: DriverSwapPeople['drivers'][number]) => d.seasons.filter(x => x.race_skill || x.quali_skill).map(x => x.season)

/** A driver of a season: every measured driver (the season's grid first), then only his seasons. */
function DriverPicker({ people, year, season, value, name, onPick }: {
  people: DriverSwapPeople | null; year: number; season: number; value?: string; name?: string; onPick: (id: string, season: number) => void
}) {
  const choices: SearchChoice[] = useMemo(() => (people?.drivers ?? []).flatMap(d => {
    const ys = skilled(d)
    return ys.length ? [{ id: d.driver.id, label: d.driver.name, detail: span(ys), last: ys[ys.length - 1], current: ys.includes(year) }] : []
  }), [people, year])
  const mine = people?.drivers.find(d => d.driver.id === value)
  const seasons = mine ? skilled(mine) : [season]
  return <div className={swapWho}>
    <SearchPicker label="Driver" caption={name ?? mine?.driver.name ?? 'Pick a driver'} value={value} choices={choices} currentLabel={`Raced in ${year}`}
      onChange={id => {
        const d = people?.drivers.find(x => x.driver.id === id), ys = d ? skilled(d) : []
        onPick(id, ys.includes(year) ? year : ys[ys.length - 1] ?? year)
      }}/>
    <span className="swap-year">
      <ChampionshipPicker docked={false} label="Driver's season" caption={String(season)} value={String(season)}
        options={[...seasons].reverse().map(y => ({ id: String(y), label: String(y) }))} onChange={k => value && onPick(value, Number(k))}/>
    </span>
  </div>
}

/** A car of a season: every car of the measured seasons (the season's cars first), then only its seasons. */
function CarPicker({ people, year, value, name, onPick }: {
  people: DriverSwapPeople | null; year: number; value: string; name: string; onPick: (id: string, season: number) => void
}) {
  const first = people?.seasons[0] ?? year
  const choices: SearchChoice[] = useMemo(() => (people?.cars ?? []).flatMap(c => {
    const ys = c.seasons.map(x => x.season).filter(y => y >= first)
    if (!ys.length) return []
    const last = c.seasons[c.seasons.length - 1]
    return [{ id: c.team.id, label: teamName(last.name, last.season), detail: span(ys), last: last.season, current: ys.includes(year) }]
  }), [people, year, first])
  const seasons = people?.cars.find(c => c.team.id === value)?.seasons.map(x => x.season).filter(y => y >= first) ?? [year]
  return <div className={swapWho}>
    <SearchPicker label="Car" caption={name} value={value} choices={choices} currentLabel={`Raced in ${year}`}
      onChange={id => {
        const ys = people?.cars.find(c => c.team.id === id)?.seasons.map(x => x.season) ?? []
        onPick(id, ys.includes(year) ? year : ys[ys.length - 1] ?? year)
      }}/>
    <span className="swap-year">
      <ChampionshipPicker docked={false} label="Car's season" caption={String(year)} value={String(year)}
        options={[...seasons].reverse().map(y => ({ id: String(y), label: String(y) }))} onChange={k => onPick(value, Number(k))}/>
    </span>
  </div>
}

function Swap({ year, round, opts, people, search, set }: {
  year: number; round?: number; opts: DriverSwapSeason; people: DriverSwapPeople | null; search: URLSearchParams; set: SetParams
}) {
  const navigate = useNavigate()
  const cars = opts.cars
  const car = cars.find(c => c.team.id === search.get('car')) ?? cars[0]
  const replacing = car?.seats.find(s => s.driver.id === search.get('replacing'))?.driver.id ?? car?.seats[0]?.driver.id
  const fromParam = Number(search.get('from'))
  const from = opts.seasons.includes(fromParam) ? fromParam : year
  const fromOpts = useApi(signal => from === year ? Promise.resolve(opts) : api.swapSeason(from, signal), [from, year, opts])
  const list = fromOpts.status === 'ok' ? fromOpts.data : null
  const wanted = list?.drivers.find(d => d.driver.id === search.get('driver'))
  // by default the lead driver of the next car
  const driver = wanted ?? list?.drivers.find(d => d.team.id !== car?.team.id)
  const swap = useApi(signal => driver && car && replacing
    ? api.swap({ season: year, car: car.team.id, driver: driver.driver.id, from, replacing, race: round }, signal) : Promise.resolve(null),
  [year, car?.team.id, driver?.driver.id, from, replacing, round])
  const visitor = driver && from !== year ? { driver: driver.driver.id, from } : undefined
  const matrix = useApi(signal => api.swapMatrix(year, round, visitor, signal), [year, round, visitor?.driver, visitor?.from])
  // a car of another season: the page moves to that season (the car's season is the page's), keeping the driver-season
  const pickCar = (id: string, y: number) => {
    if (y === year) { set({ car: id, replacing: undefined }); return }
    const next = new URLSearchParams()
    if (driver) next.set('driver', driver.driver.id)
    next.set('from', String(from))
    next.set('car', id)
    navigate(`/analysis/${y}/driver-swap?${next}`, { preventScrollReset: true })
  }
  if (!car) return <Card className="champ-full"><Empty>No cars with measured pace in {year} yet.</Empty></Card>
  const s = swap.status === 'ok' ? swap.data : null
  return <>
    <section className="swap-bar gap-4.5 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_minmax(0,.82fr)] items-stretch [&&]:upto-1180:grid-cols-[minmax(0,1fr)]" aria-label="The swap">
      <div className={`swap-pick swap-driver tint ${swapPick}`} style={colour(driver?.team.name, from)}>
        <span className={swapNumber} aria-hidden="true">{driver?.number ?? '—'}</span>
        <div className="gap-1 grid min-w-0">
          <p className="eyebrow">Driver</p>
          <DriverPicker people={people} year={year} season={from} value={driver?.driver.id} name={driver?.driver.name}
            onPick={(id, y) => set({ driver: id, from: y === year ? undefined : String(y) })}/>
          {driver && <small className="text-muted text-[13px]">{teamName(driver.team.name, from)} · {driver.starts} starts in {from}</small>}
        </div>
      </div>
      <span className={`swap-arrow ${swapArrow}`} aria-hidden="true">→</span>
      <div className={`swap-pick swap-car tint ${swapPick}`} style={colour(car.team.name, year)}>
        <i className="rounded-sm self-stretch w-2 bg-(color:--series)" aria-hidden="true"/>
        <div className="gap-1 grid min-w-0">
          <p className="eyebrow">Car</p>
          <CarPicker people={people} year={year} value={car.team.id} name={teamName(car.team.name, year)} onPick={pickCar}/>
          <small className="text-muted text-[13px]">{car.engine ? car.engine + ' power · ' : ''}{car.place == null ? `not ranked in ${year}`
            : `${car.place === 1 ? 'quickest' : ord(car.place) + ' quickest'} car of ${year}`}{car.place != null && opts.order_basis
            ? ` (${basisWord(opts.order_basis)})` : ''}</small>
        </div>
      </div>
      <div className="swap-pick px-6 py-5 gap-3 rounded-[22px] border border-[color-mix(in_srgb,var(--series,var(--line))_50%,var(--line))] relative flex items-stretch min-w-0 bg-transparent bg-[linear-gradient(135deg,color-mix(in_srgb,var(--series,transparent)_14%,transparent),var(--surface))] flex-col justify-between">
        <p className="eyebrow">Replacing</p>
        <div className="gap-1 grid min-w-0 items-center flex-wrap">
          {car.seats.length > 1
            ? <Segments label="Driver replaced" options={car.seats.map(x => surname(x.driver.name))}
              value={surname(car.seats.find(x => x.driver.id === replacing)?.driver.name ?? '')}
              change={v => set({ replacing: car.seats.find(x => surname(x.driver.name) === v)?.driver.id })}/>
            : <b>{car.seats[0]?.driver.name}</b>}
          <small className="text-muted text-[12.5px]">his races, his car</small>
        </div>
        <small className="text-quiet text-[12.5px]" {...tip(s && { who: 'Not available yet', why: s.simulation.reason })}>Simulated seasons: not available yet</small>
      </div>
    </section>
    {swap.status === 'error' ? <Card className="champ-full"><ErrorState message={swap.error.message} retry={() => location.reload()}/></Card>
      : !s ? <Card className="champ-full"><Loading shape="lanes" rows={12}/></Card>
      : <div className={`${swapMain}` + (swap.status === 'ok' && swap.stale ? ' stale' : '')}>
        <PlaceCard s={s} round={round}/>
        <BringsCard s={s}/>
      </div>}
    <MatrixCard state={matrix} year={year} round={round} selected={s ? { driver: s.driver.driver.id, from: s.driver.season, car: s.car.id } : undefined}
      open={(d, y, c, lead) => { void toTop().then(() => { arm(); set({ driver: d, from: y === year ? undefined : String(y), car: c, replacing: lead }) }) }}/>
  </>
}

// ---- where his pace would rank ---------------------------------------------------------------

function PlaceCard({ s, round }: { s: DriverSwap; round?: number }) {
  const [kind, setKind] = useState<Kind>(s.race.available ? 'race' : 'qualifying')
  const p = s[kind].available ? s[kind] : s[kind === 'race' ? 'qualifying' : 'race']
  const shown: Kind = p === s.race ? 'race' : 'qualifying'
  const car = teamName(s.car.name, s.season)
  const who = surname(s.driver.driver.name)
  const own = p.own && { team: p.own.team.name, season: p.own.season, name: teamName(p.own.team.name, p.own.season) + (p.own.season === s.season ? '' : ` of ${p.own.season}`), chances: placeChances(p.own.pace_pct, p.own.se_pct, p.own.grid_pct), rank: p.own.rank }
  const picture = p.available && p.rank != null ? swapPicture({ who, own: own ?? undefined, pace: shown, when: [round ? `${s.season} · Round ${round}` : `${s.season} season`, 'Driver swap'], over: round ? 'in this race' : 'over the season',
    car: { team: s.car.name, season: s.season, name: car, chances: placeChances(p.pace_pct!, p.sd_pct!, p.grid_pct), rank: p.rank } }) : undefined
  return <Card className="swap-card" share={picture} table={p.available && p.rank != null ? sheet(p.grid_pct, { Place: (_, i) => i + 1, 'Pace of the field there (%)': v => v, [`${who} in the ${car}, chance of this place (%)`]: (_, i) => placeChances(p.pace_pct!, p.sd_pct!, p.grid_pct)[i] * 100 }) : undefined} eyebrow={`Pace rank against the recorded field · ${round ? 'Round ' + round : 'whole season'}`} title={`${who} in the ${car}`}
    actions={<div className={swapKinds}>
      <Segments label="Pace" options={['Race pace', 'Qualifying'] as const} value={shown === 'race' ? 'Race pace' : 'Qualifying'}
        change={v => setKind(v === 'Race pace' ? 'race' : 'qualifying')}/>
      <span className={swapSoon} {...tip({ who: 'Not available yet', why: s.simulation.reason })}><button className={swapSoonButton} type="button" disabled>Finishing position</button></span>
    </div>}>
    {!p.available ? <Empty>{s.race.reason ?? s.qualifying.reason}</Empty> : <PlaceChart p={p} car={car} season={s.season}/>}
    <div className="gap-3 grid grid-cols-2 [&&]:upto-640:grid-cols-[minmax(0,1fr)]">
      <PlaceTile label="Race pace place" p={s.race}/>
      <PlaceTile label="Qualifying place" p={s.qualifying}/>
    </div>
    <div className="off gap-3 grid grid-cols-3 [&&]:upto-640:grid-cols-[minmax(0,1fr)]" {...tip({ who: 'Not available yet', why: s.simulation.reason })}>
      {['Average finish', 'Season points', 'Championship'].map(t => <div key={t} className={`swap-tile ${swapTile}`}>
        <p className="eyebrow">{t}</p><b className={swapTileB}>—</b><small className={swapTileSmall}>needs the races simulated</small></div>)}
    </div>
    <Method lead={`His estimated ${shown === 'race' ? 'race' : 'qualifying'} pace in the same conditions, ranked against the recorded field of the ${round ? 'race' : 'season'}: the other drivers keep their measured pace${s.exchange ? `, and ${surname(s.exchange.driver.name)} drives his ${teamName(s.exchange.team.name, s.season)}` : ''}.`} m={swapPace} c={{ car, race: !!round, replacing: surname(s.replacing.name) }}/>
  </Card>
}

function PlaceTile({ label, p }: { label: string; p: SwapPace }) {
  if (!p.available || p.pace_pct == null || p.sd_pct == null || p.rank == null) return <div className={`swap-tile off ${swapTile}`}><p className="eyebrow">{label}</p><b className={swapTileB}>—</b><small className={swapTileSmall}>{p.reason}</small></div>
  const avg = meanPlace(placeChances(p.pace_pct, p.sd_pct, p.grid_pct))
  // like with like: his central place in the car against his measured place in his own car
  const diff = p.own ? p.own.rank - p.rank : 0
  return <div className="swap-tile px-4.5 py-4 gap-1.5 rounded-2xl border border-line grid content-start bg-surface">
    <p className="eyebrow">{label}</p>
    <b className="text-[30px] font-bold tabular-nums tracking-[-.01em]">P{p.rank}</b>
    <small className={swapTileSmall}>P{p.rank_best}–P{p.rank_worst} of {p.field} · average P{avg.toFixed(1)}{p.own && <> · {diff !== 0
      ? <span className={diff > 0 ? 'v-better' : 'v-worse'}>{diff > 0 ? '▲' : '▼'} {Math.abs(diff)} place{Math.abs(diff) === 1 ? '' : 's'}</span> : 'the same place'} vs
      P{p.own.rank} in his {teamName(p.own.team.name, p.own.season)}</>}</small>
  </div>
}

const barPath = (x: number, y: number, w: number, h: number) => {
  const r = Math.min(4, w / 2, h)
  return h <= 0 ? '' : `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`
}

function PlaceChart({ p, car, season }: { p: SwapPace; car: string; season: number }) {
  const [hover, setHover] = useState<number | null>(null)
  const mine = placeChances(p.pace_pct!, p.sd_pct!, p.grid_pct)
  const own = p.own ? placeChances(p.own.pace_pct, p.own.se_pct, p.own.grid_pct) : null
  const n = Math.max(mine.length, own?.length ?? 0)
  const W = 760, H = 270, L = 40, R = 8, T = 14, B = 26
  const top = Math.max(.1, Math.ceil(Math.max(...mine, ...(own ?? [0])) * 10) / 10)
  const band = (W - L - R) / n, bw = Math.min(band * .58, 26)
  const y = (v: number) => T + (H - T - B) * (1 - v / top)
  const ownName = p.own ? `his ${teamName(p.own.team.name, p.own.season)}${p.own.season !== season ? ' ' + p.own.season : ''}` : ''
  const at = (k: number, xs: number[] | null) => xs && k < xs.length ? Math.round(xs[k] * 100) + ' %' : '—'
  return <div className="tint px-4 pt-4 pb-2 gap-2 rounded-[18px] border border-line grid bg-surface-2" style={colour(car, season)}>
    <div className="swap-legend gap-4.5 flex items-center flex-wrap text-muted text-[12.5px]">
      <span className="tint"><i className="size-2.75 rounded-[3px] bg-(color:--series)"/>in the {car}</span>
      {p.own && <span className="tint" style={colour(p.own.team.name, p.own.season)}><i className="ring size-2.75 rounded-[3px]"/>in {ownName}</span>}
      <span className="px-3 py-1.5 ml-auto rounded-[10px] border border-line text-muted" aria-live="polite">{hover == null
        ? <>Quickest <b className="text-ink tabular-nums">{Math.round(mine[0] * 100)} %</b> · top three <b className="text-ink tabular-nums">{Math.round((mine[0] + (mine[1] ?? 0) + (mine[2] ?? 0)) * 100)} %</b></>
        : <>P{hover + 1}: <b className="text-ink tabular-nums">{at(hover, mine)}</b> in the {car}{own && <> · <b className="text-ink tabular-nums">{at(hover, own)}</b> in {ownName}</>}</>}</span>
    </div>
    <svg viewBox={`0 0 ${W} ${H}`} className="swap-svg overflow-visible w-full h-auto" role="img"
      aria-label={`Chance of each place in the pace order: ${mine.map((v, i) => `P${i + 1} ${Math.round(v * 100)} %`).filter((_, i) => mine[i] >= .005).join(', ')}`}>
      {[0, top / 2, top].map(v => <g key={v}>
        <line className="grid" x1={L} x2={W - R} y1={y(v)} y2={y(v)}/>
        <text className="axis" x={L - 8} y={y(v) + 3.5} textAnchor="end">{Math.round(v * 100)}%</text>
      </g>)}
      {Array.from({ length: n }, (_, k) => {
        const cx = L + band * (k + .5)
        return <g key={k} className={hover === k ? 'on' : undefined}>
          <path className="tint fill-(color:--series) [fill-opacity:.9] [.on_&]:[fill-opacity:1] [.on_&]:[filter:brightness(1.15)]" d={barPath(cx - bw / 2, y(mine[k] ?? 0), bw, y(0) - y(mine[k] ?? 0))}/>
          {own && (own[k] ?? 0) > .002 && <path className="own tint fill-none stroke-(color:--series) stroke-[number:1.6] [stroke-dasharray:4_3]" style={colour(p.own!.team.name, p.own!.season)}
            d={barPath(cx - bw / 2 + 1, y(own[k]), bw - 2, y(0) - y(own[k]))}/>}
          <text className="axis" x={cx} y={H - 8} textAnchor="middle">P{k + 1}</text>
          <rect className="fill-transparent" x={cx - band / 2} y={T} width={band} height={H - T} onPointerEnter={() => setHover(k)} onPointerLeave={() => setHover(null)}/>
        </g>
      })}
    </svg>
  </div>
}

// ---- what he brings --------------------------------------------------------------------------

const traitWord: Record<string, (v: number) => string> = {
  race: v => `${pct(v)} race skill (lap time, the car taken out; lower is quicker)`,
  qualifying: v => `${pct(v)} qualifying skill (lap time, the car taken out; lower is quicker)`,
  wet: v => `${pct(v)} on a wet track, beyond his dry pace (his whole career; lower is quicker)`,
  tyres: v => `${signed(v, 3)} s per lap of tyre age against his teammates on the same compound`,
  starts: v => `${signed(v, 2)} places on the first lap against his teammates`,
  overtaking: v => `${signed(v, 2)} passes on track per race against his teammates`,
  consistency: v => `${signed(v, 3)} s lap-time scatter against his teammates (median race)`,
}

/** One trait's bar: its place among the season's drivers, the middle of the grid marked. */
function TraitBar({ t }: { t: Trait }) {
  if (t.rank == null || t.value == null) return <span className="off px-2.5 rounded-sm border border-line border-dashed relative h-5.5 bg-transparent flex items-center first:text-quiet" {...tip(t.reason ? { who: 'No figure', why: t.reason } : null)}><small className="truncate text-quiet text-[11.5px]">{t.reason}</small></span>
  const share = t.of > 1 ? (t.of - t.rank) / (t.of - 1) : .5
  return <span className="rounded-sm relative h-2 bg-surface-hover" {...tip({ big: `${ord(t.rank)} of ${t.of}`, say: traitWord[t.key]?.(t.value) ?? String(t.value), foot: `${t.sessions} ${t.key === 'wet' ? 'comparisons' : 'races'}` })}>
    <i className="brings-fill" style={{ width: `${Math.max(share, .03) * 100}%` }}/><i className="left-[50%] -inset-y-1 rounded-[1px] absolute w-0.5 bg-ink opacity-55"/>
  </span>
}

function BringsCard({ s }: { s: DriverSwap }) {
  const rep = surname(s.replacing.name)
  const d = s.race, q = s.qualifying
  const starts = (ts: Trait[]) => ts.find(t => t.key === 'starts')?.value ?? null
  const sx = starts(s.brings), sd = starts(s.replaced)
  const same = s.driver.driver.id === s.replacing.id && s.driver.season === s.season
  return <Card className="swap-card" eyebrow="Why" title="What he brings" table={traitTable([...s.brings.map(t => ({ label: t.label, driver: s.driver.driver.name, season: s.driver.season, t })), ...s.replaced.map(t => ({ label: t.label, driver: s.replacing.name, season: s.season, t }))])} actions={<span className={paceChip}>vs the {s.driver.season} grid</span>}>
    <ul className="gap-0.5 grid">
      {s.brings.map(t => <li key={t.key} className={`py-2.25 gap-3.5 grid grid-cols-[132px_minmax(0,1fr)_72px] items-center text-[14px] [&&]:upto-640:grid-cols-[110px_minmax(0,1fr)_60px] ${t.value == null ? 'off' : undefined}`}>
        <span className="[.off>&]:first:text-quiet">{t.label}</span>
        <TraitBar t={t}/>
        <span className="text-right text-muted text-[12.5px] tabular-nums whitespace-nowrap [.off>&]:first:text-quiet">{t.rank != null ? <>{ord(t.rank)}<small className="text-quiet text-[11px]"> of {t.of}</small></> : '—'}</span>
      </li>)}
    </ul>
    <div className="swap-vs-wrap pt-4.5 gap-3.5 border-t border-t-line grid">
      <p className="eyebrow">Compared with the driver he replaces</p>
      {same ? <p className="swap-note">The same driver: the car's own pace, as measured.</p> : <div className="gap-x-7.5 gap-y-4.5 flex flex-wrap">
        <DeltaFigure p={d} label={`race pace vs ${rep}`}/>
        <DeltaFigure p={q} label={`qualifying vs ${rep}`}/>
        {sx != null && sd != null && <div className="gap-0.5 grid">
          <b className={`${swapVsB} ${sx - sd > .05 ? 'good' : sx - sd < -.05 ? 'bad' : undefined}`}>{signed(sx - sd, 1)}</b>
          <small className="text-muted text-[12.5px]">places gained per start vs {rep}</small><small className="text-quiet text-[11.5px]">each against his own teammates</small>
        </div>}
      </div>}
      {s.exchange && <p className="swap-note swap-exchange">A straight exchange: <b>{s.exchange.driver.name}</b> drives {surname(s.driver.driver.name)}'s{' '}
        {teamName(s.exchange.team.name, s.season)} in his place{d.exchange_rank != null || q.exchange_rank != null ? <> (pace order:{' '}
        {[d.exchange_rank != null ? `${ord(d.exchange_rank)} in the race` : null, q.exchange_rank != null ? `${ord(q.exchange_rank)} in qualifying` : null]
          .filter(Boolean).join(', ')})</> : null}.</p>}
      {d.wet_share != null && <p className="swap-note">{Math.round(d.wet_share * 100)} % of {rep}'s laps at this race were on intermediate or wet
        tyres: the wet skills count by that share.</p>}
      <p className="swap-note">Experimental. It assumes the driver fits the car as its own drivers do: no set-up preference, no adaptation time,
        no team orders. Skill is taken to carry over to any car and any year; how a driver suits one car more than another is not
        measured.{s.chain.length > 6 && ' A long chain of seasons and teammates links these two drivers, so the range is wider.'}</p>
      <Chain chain={s.chain}/>
    </div>
  </Card>
}

function DeltaFigure({ p, label }: { p: SwapPace; label: string }) {
  if (!p.available || p.delta_pct == null) return <div className="gap-0.5 grid"><b className="muted text-[30px] font-[650] tabular-nums tracking-[-.01em]">—</b><small className="text-muted text-[12.5px]">{label}</small><small className="text-quiet text-[11.5px]">{p.reason}</small></div>
  const v = p.delta_pct, close = p.delta_lo_pct! < 0 && p.delta_hi_pct! > 0
  return <div className="gap-0.5 grid" {...tip({ who: label, big: pct(v), say: close ? 'too close to call' : v < 0 ? 'quicker' : 'slower', range: { at: v, lo: p.delta_lo_pct!, hi: p.delta_hi_pct! }, tone: 'var(--muted)',
      foot: `80 % range: ${pct(p.delta_lo_pct!)} to ${pct(p.delta_hi_pct!)}${p.teammates ? ' · teammates that season, compared directly' : ''}` })}>
    <b className={`${swapVsB} ${close ? undefined : v < 0 ? 'good' : 'bad'}`}>{pct(v)}</b>
    <small className="text-muted text-[12.5px]">{label}</small>
    <small className="text-quiet text-[11.5px]">{close ? 'too close to call' : v < 0 ? 'quicker' : 'slower'} · {pct(p.delta_lo_pct!)} to {pct(p.delta_hi_pct!)}</small>
  </div>
}

/** The teammates linking two driver-seasons: a button opening the chain in a card above the page. */
function Chain({ chain }: { chain: ChainStep[] }) {
  if (chain.length < 2) return null
  const links = chain.filter(c => c.link === 'teammates').length
  const first = chain[0], last = chain[chain.length - 1]
  return <InfoDialog label={`How they are linked: ${links} teammate pairing${links === 1 ? '' : 's'}`} eyebrow="The teammate chain"
    title={`${first.driver.name} ${first.season} to ${last.driver.name} ${last.season}`}>
    <p className="swap-note">Two drivers who never shared a car are compared through drivers who did. Each pairing below measured one
      driver against the other in the same car; a driver's own seasons are joined by how drivers change from one year to the next.
      Every step adds uncertainty, so a longer chain gives a wider range.</p>
    <ol className="mt-3.5 grid">
      {chain.map((c, i) => <li key={i} className="tint grid" style={colour(c.team?.name, c.season)}>
        {i > 0 && <span className="pl-4.5 py-1.75 ml-3.75 border-l-2 border-l-line border-dashed relative text-quiet text-[12px]">{c.link === 'teammates'
          ? <>teammates in {c.season} · <b className="text-ink font-semibold">{c.comparisons}</b> races compared</> : <>same driver, {c.season > chain[i - 1].season ? 'next' : 'previous'} season</>}</span>}
        <span className="px-3.5 py-2.25 gap-2.5 rounded-xl border border-line grid grid-cols-[4px_auto_auto_1fr] items-baseline bg-surface text-[14px]"><i className="rounded-[2px] self-stretch bg-(color:--series)"/><b>{c.driver.name}</b><span className="text-muted tabular-nums">{c.season}</span><small className="justify-self-end text-quiet text-[12px]">{c.team ? teamName(c.team.name, c.season) : ''}</small></span>
      </li>)}
    </ol>
  </InfoDialog>
}

// ---- every driver in every car ---------------------------------------------------------------

type Metric = 'Race pace' | 'Qualifying' | 'Pace place'
const metricOptions = ['Race pace', 'Qualifying', 'Pace place'] as const

function MatrixCard({ state, year, round, selected, open }: {
  state: ApiState<DriverSwapMatrix>; year: number; round?: number; selected?: { driver: string; from: number; car: string }
  open: (driver: string, season: number, car: string, lead: string) => void
}) {
  const data = state.status === 'ok' ? state.data : null
  const hasRace = (data?.race_field ?? 0) > 0
  const [metric, setMetric] = useState<Metric>('Race pace')
  const m: Metric = metric === 'Race pace' && data && !hasRace ? 'Qualifying' : metric
  const value = (c: SwapCell): number | null => m === 'Race pace' ? c.race_pct ?? null : m === 'Qualifying' ? c.quali_pct ?? null
    : (hasRace ? c.race_rank : c.quali_rank) ?? null
  // shade by each square's place among all squares (a few slow cars do not wash out the rest)
  const sorted = useMemo(() => (data?.rows.flatMap(r => r.cells.map(value)).filter((v): v is number => v != null) ?? []).sort((a, b) => a - b),
  // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, m])
  // the one colour rule: rose = time lost (by each square's place among all squares, so a few slow cars do not wash out the rest),
  // the quickest driver in each car outlined in purple
  const tone = (v: number) => {
    let lo = 0, hi = sorted.length
    while (lo < hi) { const mid = (lo + hi) >> 1; if (sorted[mid] < v) lo = mid + 1; else hi = mid }
    return { '--h': sorted.length > 1 ? lo / (sorted.length - 1) : 0 } as CSSProperties
  }
  const colBest = (data?.cars ?? []).map((_, j) => Math.min(...(data?.rows ?? []).map(r => r.cells[j] ? value(r.cells[j]) : null).filter((v): v is number => v != null)))
  const title = m === 'Race pace' ? 'Race pace in every car' : m === 'Qualifying' ? 'Qualifying pace in every car' : 'Pace place in every car'
  return <Card className="champ-full swap-card" eyebrow="Every driver in every car" title={title} actions={<div className={swapKinds}>
    <Segments label="Figure" options={metricOptions.filter(o => o !== 'Race pace' || hasRace || !data)} value={m} change={setMetric}/>
    <span className={swapSoon} {...tip(data && { who: 'Not available yet', why: data.simulation.reason })}>
      {['Season points', 'Average finish', 'Title chance'].map(t => <button className={swapSoonButton} key={t} type="button" disabled>{t}</button>)}</span>
    <span className={paceChip}>click a square to open it</span>
  </div>}>
    <p className="text-muted text-[13px] leading-[1.5]">{m === 'Pace place'
      ? <>Pace rank against the recorded field ({hasRace ? 'race' : 'qualifying'} pace): <b className="text-ink">P1</b> = the quickest of the grid.</>
      : <>Estimated pace in the same conditions, as the gap to the quickest driver, % of lap time: <b className="text-ink">0</b> = as quick as the quickest driver of the race, <b className="text-ink">+0.50</b> = half a
        percent slower, <b className="text-ink">minus</b> = quicker than anyone who raced. Lower is better.</>}</p>
    {state.status === 'loading' ? <Loading shape="matrix" rows={20}/>
      : state.status === 'error' ? (state.error.status === 404 ? <Empty>No driver pace measured in {year}{round ? ` at round ${round}` : ''}.</Empty>
        : <ErrorState message="The grid could not be loaded." retry={() => location.reload()}/>)
      : <><HeatLegend better={false} worse="time lost" none={false}/><div data-least="1100" className={'overflow-x-auto [&.stale]:opacity-55 [&.stale]:transition-[opacity] [&.stale]:duration-200' + (state.stale ? ' stale' : '')}>
        <table className="swap-matrix w-full min-w-[900px] table-fixed [border-spacing:4px] tabular-nums"><colgroup><col className="w-47.5"/>{state.data.cars.map(c => <col key={c.team.id}/>)}</colgroup>
          <thead><tr><th scope="col"><span className="sr-only size-px overflow-hidden absolute [clip-path:inset(50%)] whitespace-nowrap">Driver</span></th>
            {state.data.cars.map(c => <th key={c.team.id} scope="col" className="tint" style={colour(c.team.name, year)}
              {...tip(`Replaces ${c.lead.name}${c.engine ? ' · ' + c.engine + ' power' : ''}`)}><i className="mr-1.25 size-1.75 rounded-circle inline-block bg-(color:--series) align-[1px]"/>{teamName(c.team.name, year)}</th>)}</tr></thead>
          <tbody>{state.data.rows.map(r => <tr key={r.driver.id + r.season} className={r.visitor ? 'visitor' : undefined}>
            <th scope="row" className="tint pl-2 py-0 h-12.5 [.visitor_+_tr_&]:border-t-10 [.visitor_+_tr_&]:border-t-transparent" style={colour(r.team.name, r.season)}><i className="mr-2.5 rounded-[2px] inline-block w-0.75 h-3.75 bg-(color:--series) align-[-3px]"/>{r.visitor ? <>{r.driver.name.split(' ')[0][0]}. {surname(r.driver.name)} <small className="text-muted font-[550] text-[12px]">{r.season}</small></> : r.driver.name}</th>
            {r.cells.map((c, j) => {
              const car = state.data.cars[j], v = value(c)
              const on = selected && selected.driver === r.driver.id && selected.from === r.season && selected.car === car.team.id
              const show = v == null ? '—' : m === 'Pace place' ? 'P' + v : signed(v)
              const rows: [string, string][] = []
              if (c.race_pct != null) rows.push(['Race pace', `${pct(c.race_pct)} · ${ord(c.race_rank!)}`])
              if (c.quali_pct != null) rows.push(['Qualifying', `${pct(c.quali_pct)} · ${ord(c.quali_rank!)}`])
              const say: TipParts = { who: `${surname(r.driver.name)}${r.visitor ? ` as in ${r.season}` : ''}`, side: teamName(car.team.name, year), rows,
                foot: c.own ? 'their own car, measured' : `in place of ${car.lead.name}${r.visitor ? ', who sits out' : ''}`, go: v == null ? undefined : 'open it above' }
              return <td className="p-0 [.visitor_+_tr_&]:border-t-10 [.visitor_+_tr_&]:border-t-transparent" key={car.team.id}>
                <button type="button" className={`rounded-lg w-full h-9 text-[12.5px] font-[650] cursor-pointer transition-[transform,filter] [&.own]:[outline:1.5px_dashed_currentColor] [&.own]:-outline-offset-5 disabled:cursor-default disabled:text-quiet disabled:bg-surface [&&]:[&.sel]:[outline:2.5px_solid_var(--text)] [&&]:[&.sel]:outline-offset-1 [&&]:[&.v-tile]:text-ink [&&]:[&.v-tile]:bg-[color-mix(in_srgb,var(--worse)_calc(6%_+_var(--h)_*_48%),var(--surface-2))] [&.v-tile.best]:[box-shadow:inset_0_0_0_2px_var(--fastest)] [&&]:[&.v-tile.best]:text-(color:--fastest) [&:not(:disabled)]:hover:transform-[translateY(-1px)] [&:not(:disabled)]:hover:[filter:brightness(1.08)] [&&]:[.visitor_&]:[&:not(:disabled)]:[box-shadow:inset_0_0_0_1.5px_color-mix(in_srgb,var(--text)_35%,transparent)] ${(c.own ? 'own' : '') + (on ? ' sel' : '') + (v == null ? '' : ' v-tile' + (v <= colBest[j] ? ' best' : ''))}`} style={v == null ? undefined : tone(v)} {...tip(say)}
                  disabled={v == null} onClick={e => { flash(e.currentTarget); open(r.driver.id, r.season, car.team.id, car.lead.id) }}>{show}</button>
              </td>
            })}
          </tr>)}</tbody>
        </table>
      </div></>}
    <div className="gap-x-4.5 gap-y-2.5 flex flex-wrap items-center text-muted text-[12px] leading-[1.5]">
      <span><i className="own mr-1.75 size-3.25 rounded-sm inline-block align-[-2px] [outline:1.5px_dashed_var(--muted)] -outline-offset-2"/>their own car</span><span><i className="sel mr-1.75 size-3.25 rounded-sm inline-block align-[-2px] [outline:2.5px_solid_var(--text)] -outline-offset-2"/>selected</span>
      <span>{round ? `Round ${round}.` : 'Season median over the races.'} Each square: the car's pace with its own drivers taken out, plus the driver's skill,
        over the races of the car's lead driver (the most measured sessions in it), who takes the driver's own car in exchange. A
        driver's own car shows his measured pace; the rest of the grid keeps its measured pace. Rose: time lost, by each square's place among all squares; purple outline: the quickest driver in that car.
        {state.status === 'ok' && state.data.rows[0]?.visitor && <> The first row, {state.data.rows[0].driver.name} as in {state.data.rows[0].season}, is a
          driver of another season: in each car he takes the lead driver's place, who sits out, and the rest of the grid races as it did.</>}</span>
    </div>
  </Card>
}
