import { Frames } from '../ui/Frames'
import { CardKit } from '../share/Tools'
import { useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { useSearchParams } from 'react-router'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Method, type Note } from '../ui/Method'
import { Empty, ErrorState, Loading } from '../ui/States'
import { Segments } from '../championship/Segments'
import { ChampionshipPicker } from '../championship/ChampionshipPicker'
import { colour } from '../championship/standings'
import { driverColours, teamDisplayName } from '../theme/teamColours'
import { acrossCareers, acrossGap, acrossResults, acrossRoute, acrossSkills } from '../methods/drivers'
import type { TeammateGraph as Graph } from '../api/types/teammate-graph'
import type { CompareGap, CompareWins, DriverCompare } from '../api/types/driver-compare'
import { BestYearsCard } from './BestYears'
import { EraCard, FastestCard, useFastest } from './FastestDrivers'
import { KindSwitch } from './KindSwitch'
import { FIRST_FULL, GraphCard, span, type Kind } from './TeammateGraph'
import { surname, TEAM_TONE } from './picked'
import { PairsCard } from './TeammatePairs'
import { SearchPicker, type SearchChoice } from './SwapPicker'
import { traitTable } from './tables'
import { tip } from '../ui/tip'
import { sheet } from '../share/sheet'

/* Two drivers, each in a season of their own, side by side: who was quicker, what they were good at, what they won, both careers
   year by year; then how it is known (the teammates between them) and where they stand among every driver. Every figure comes
   from the API. Inside, `--a` and `--b` are the two drivers' colours. */

type Skill = Graph['race']['skills'][number]
type Side = 'a' | 'b'
type Pick = { id: string; season: number }
const PAIR = 'contents [--a:var(--ad)] [--b:var(--bd)] light:[--a:var(--al)] light:[--b:var(--bl)]'
const SIDE = { a: '[--c:var(--a)]', b: '[--c:var(--b)]' }
const pct = (v: number) => Math.abs(v).toFixed(2) + ' %'
const ord = (n: number) => n + (n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')
const KEY = 'gap-x-5 gap-y-2 mt-3.5 flex flex-wrap text-muted text-[12.5px]'
const LABEL = 'text-muted text-[11px] font-bold tracking-[.14em] uppercase'
const small = matchMedia('(max-width: 640px)')

export function AcrossErasView() {
  const [search, setSearch] = useSearchParams()
  const graph = useApi(signal => api.teammateGraph(signal), [])
  const set = (changes: Record<string, string | undefined>) => {
    const next = new URLSearchParams(search)
    for (const [k, v] of Object.entries(changes)) if (v) next.set(k, v); else next.delete(k)
    setSearch(next, { replace: true, preventScrollReset: true })
  }
  if (graph.status === 'loading') return <Frames of="across-eras"/>
  if (graph.status === 'error') return <Card>{graph.error.status === 404 ? <Empty>Driver skills from every teammate comparison are not measured yet.</Empty>
    : <ErrorState message="The comparison could not be loaded." retry={() => location.reload()}/>}</Card>
  return <Eras g={graph.data} kind={search.get('kind') === 'race' ? 'race' : 'qualifying'} search={search} set={set}/>
}

function Eras({ g, kind, search, set }: { g: Graph; kind: Kind; search: URLSearchParams; set: (c: Record<string, string | undefined>) => void }) {
  const skills = g[kind].skills
  /** Every season a driver is measured in, qualifying or race. */
  const seasons = useMemo(() => {
    const by = new Map<string, Set<number>>()
    for (const s of [...g.qualifying.skills, ...g.race.skills]) by.set(s.driver, (by.get(s.driver) ?? new Set()).add(s.season))
    return new Map([...by].map(([d, ys]) => [d, [...ys].sort((x, y) => x - y)]))
  }, [g])
  /** A driver's quickest season with at least 8 comparisons, within the given ones when they have one there; else their last. */
  const bestOf = (id: string, first = 0, last = 9999) => {
    const known = skills.filter(s => s.driver === id && s.comparisons >= 8), there = known.filter(s => s.season >= first && s.season <= last)
    const best = [...(there.length ? there : known)].sort((x, y) => x.mean_pct - y.mean_pct)[0], all = seasons.get(id)!
    return best?.season ?? all[all.length - 1]
  }
  const pickOf = (side: Side, fallback: string): Pick => {
    const asked = search.get(side) ?? '', id = seasons.has(asked) ? asked : fallback, y = Number(search.get(side + '_season'))
    return { id, season: seasons.get(id)!.includes(y) ? y : bestOf(id) }
  }
  const A = pickOf('a', 'michael_schumacher'), B = pickOf('b', 'max_verstappen')
  const keep = { a: A.id, b: B.id, a_season: String(A.season), b_season: String(B.season), kind: kind === 'race' ? 'race' : undefined }
  const choose = (side: Side, id: string, season?: number) => set({ ...keep, [side]: id, [side + '_season']: String(season ?? bestOf(id)) })
  const setKind = (k: Kind) => set({ ...keep, kind: k === 'race' ? 'race' : undefined })
  const cmp = useApi(signal => api.driverCompare(A.id, A.season, B.id, B.season, signal), [A.id, A.season, B.id, B.season])
  const fastest = useFastest(kind)
  const top = useRef<HTMLElement>(null)
  const c = cmp.status === 'ok' ? cmp.data : null, stale = cmp.status === 'ok' && !!cmp.stale
  const tones = useMemo(() => {
    if (!c) return {}
    const people = [c.a, c.b].map(p => ({ team: p.team?.name ?? '', season: p.season })), [d, l] = [driverColours(people, 'dark'), driverColours(people, 'light')]
    return { '--ad': d[0], '--bd': d[1], '--al': l[0], '--bl': l[1] } as CSSProperties
  }, [c])
  const route = c ? kind === 'race' ? c.race_route : c.qualifying_route : undefined
  return <div className={PAIR} style={tones}>
    {cmp.status === 'error' ? <Card><ErrorState message={cmp.error.message} retry={() => location.reload()}/></Card> : !c ? <Card><Loading shape="figure"/></Card> : <>
      <CardKit>{() => <section ref={top} aria-label={`${surname(c.a.driver.name)} ${c.a.season} against ${surname(c.b.driver.name)} ${c.b.season}`} className="card scroll-mt-24 relative z-10 grid grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)_minmax(0,1fr)] [&&]:p-0 [&&]:bg-[linear-gradient(90deg,color-mix(in_srgb,var(--a)_22%,transparent),transparent_34%_66%,color-mix(in_srgb,var(--b)_22%,transparent)),linear-gradient(var(--surface),var(--surface))] [&&]:upto-900:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Who side="a" g={g} seasons={seasons} c={c} stale={stale} onPick={(id, y) => choose('a', id, y)}/>
        <div className={`px-5 pt-7.5 pb-5 gap-5.5 grid content-center border-x border-line bg-[color-mix(in_srgb,var(--canvas)_34%,transparent)] upto-900:order-3 upto-900:col-span-2 upto-900:border-x-0 upto-900:border-t ${stale ? 'opacity-55' : ''}`}>
          <Verdict label="Qualifying" g={c.qualifying} c={c}/>
          <Verdict label="Race pace" g={c.race} c={c}/>
          <div className="-mt-2 justify-self-center"><Method m={acrossGap} notes={timesOnly(c)}/></div>
        </div>
        <Who side="b" g={g} seasons={seasons} c={c} stale={stale} onPick={(id, y) => choose('b', id, y)}/>
      </section>}</CardKit>
      <div className="gap-(--section-gap) grid grid-cols-2 [&&]:upto-1100:grid-cols-[minmax(0,1fr)]">
        <SkillsCard c={c}/>
        <ResultsCard c={c}/>
      </div>
      <CareersCard skills={skills} kind={kind} setKind={setKind} c={c} choose={choose}/>
      <Section title="How we know" text="Teammates drive the same car, so the gap between them is the driver."/>
      <RouteCard c={c} kind={kind} setKind={setKind}/>
    </>}
    <GraphCard g={g} kind={kind} route={route} onPick={id => choose('b', id)}/>
    <Section title="Among every driver" text="Where the two stand since 1950, and how far apart drivers were in each era."/>
    <FastestCard state={fastest} kind={kind} setKind={setKind} picked={[A.id, B.id]} canCompare={id => seasons.has(id)}
      onPick={(id, first, last) => { choose('b', id, bestOf(id, first, last)); top.current?.scrollIntoView({ behavior: 'smooth' }) }}/>
    <PairsCard kind={kind} setKind={setKind}
      onPick={(a, b, season) => { set({ ...keep, a, b, a_season: String(season), b_season: String(season) }); top.current?.scrollIntoView({ behavior: 'smooth' }) }}/>
    <EraCard state={fastest} kind={kind} setKind={setKind}/>
    <BestYearsCard kind={kind} setKind={setKind}/>
  </div>
}

const Section = ({ title, text }: { title: string; text: string }) => <div className="gap-x-3.5 gap-y-1 mt-4 px-1 flex items-baseline flex-wrap">
  <h2 className="text-[30px] font-[740] tracking-[-.03em] upto-640:text-[25px]">{title}</h2><p className="text-muted text-[15px]">{text}</p></div>

/** The two names with their seasons. */
const names = (c: DriverCompare) => ({ a: `${surname(c.a.driver.name)} ${c.a.season}`, b: `${surname(c.b.driver.name)} ${c.b.season}` })
/** The family names alone, with the season when the two share a name. */
const short = (c: DriverCompare) => surname(c.a.driver.name) === surname(c.b.driver.name) ? names(c) : { a: surname(c.a.driver.name), b: surname(c.b.driver.name) }
const same = (c: DriverCompare) => c.a.driver.id === c.b.driver.id && c.a.season === c.b.season

const timesOnly = (c: DriverCompare): (Note | false)[] => {
  const early = [c.a, c.b].filter(p => p.season < FIRST_FULL).map(p => `${surname(p.driver.name)} ${p.season}`)
  return [early.length > 0 && ['Times only', `${early.join(' and ')}: before ${FIRST_FULL} there are only times, no tyre or telemetry data, so the range is wider.`]]
}

// ---- the answer ------------------------------------------------------------------------------

/** One side: the driver (search), the season, and where they stood that season. */
function Who({ side, g, seasons, c, stale, onPick }: {
  side: Side; g: Graph; seasons: Map<string, number[]>; c: DriverCompare; stale: boolean; onPick: (id: string, season?: number) => void
}) {
  const choices: SearchChoice[] = useMemo(() => {
    const now = Math.max(...g.drivers.map(d => d.last))
    return g.drivers.filter(d => seasons.has(d.driver.id)).map(d => ({ id: d.driver.id, label: d.driver.name, detail: span(d.first, d.last), last: d.last, current: d.last >= now }))
  }, [g, seasons])
  const p = c[side], r = side === 'a' ? c.a_record : c.b_record, traits = side === 'a' ? c.a_traits : c.b_traits, b = side === 'b'
  const family = surname(p.driver.name), given = p.driver.name.slice(0, p.driver.name.lastIndexOf(family)).trim(), end = b ? 'justify-items-end' : 'justify-items-start'
  const menu = b ? '[&&&_.round-options]:left-auto [&&&_.round-options]:right-0' : ''
  const place = (key: string, text: string) => {
    const t = traits.find(x => x.key === key)
    return <Fact big={t?.rank != null ? ord(t.rank) : '–'} text={t?.rank != null ? `of ${t.of} ${text}` : `${text}: not measured`}/>
  }
  const running = Number(c.as_of_event.slice(0, 4)) === p.season
  return <div className={`${SIDE[side]} px-8.5 pt-8.5 pb-7.5 gap-6.5 grid content-between min-w-0 upto-900:px-4 upto-900:py-5 ${end} ${b ? 'text-right' : ''} ${stale ? 'opacity-55' : ''}`}>
    <div className={`gap-2 grid min-w-0 ${end}`}>
      <span className="gap-2 flex items-center text-[13.5px] font-[650]"><i className="size-2.5 rounded-[3px] bg-(--c)"/>{p.team ? teamDisplayName(p.team.name, p.season) : 'No team'}</span>
      <div className={`swap-pick relative min-w-0 ${menu} [&&&_.round-trigger]:text-[clamp(22px,2.5vw,40px)] [&&&_.round-trigger]:leading-none [&&&_.round-trigger]:tracking-[-.04em] [&&&_.round-trigger]:items-end ${b ? '[&&&_.round-trigger]:flex-row-reverse' : ''} [&&&_.search-options]:text-left [&&&_.search-options]:upto-640:w-[min(340px,calc(100vw-64px))]`}>
        <SearchPicker label="Driver" caption={p.driver.name} show={<span className={b ? 'text-right' : 'text-left'}>{given}{given && <br/>}{family}</span>} value={p.driver.id} choices={choices}
          currentLabel="On the grid now" onChange={id => onPick(id)}/>
      </div>
      <div className={`swap-pick relative mt-1.5 ${menu}`}>
        <span className="swap-year [&&&_.round-trigger]:px-3.5 [&&&_.round-trigger]:py-1.75 [&&&_.round-trigger]:text-[14px]">
          <ChampionshipPicker docked={false} label="Season" caption={`${p.season} season`} value={String(p.season)}
            options={[...(seasons.get(p.driver.id) ?? [])].reverse().map(y => ({ id: String(y), label: String(y) }))} onChange={k => onPick(p.driver.id, Number(k))}/></span>
      </div>
    </div>
    <div className={`gap-6 flex upto-900:grid upto-900:gap-2 ${b ? 'justify-end' : ''}`}>
      {place('qualifying', 'in qualifying')}{place('race', 'on race pace')}
      <Fact big={r.place != null ? ord(r.place) : r.place_text ? 'Excluded' : '–'} text={r.place == null && r.place_text ? 'from the championship' : running ? 'in the championship so far' : 'in the championship'}/>
    </div>
  </div>
}

const Fact = ({ big, text }: { big: string; text: string }) => <span><b className="block text-[24px] font-[740] tracking-[-.02em] leading-tight upto-900:text-[18px]">{big}</b><small className="text-muted text-[12.5px]">{text}</small></span>

/** Half the width of the gap bars, % of lap time: the widest range of the two, at least 0.6 %. */
const reach = (c: DriverCompare) => Math.max(.6, ...[c.qualifying, c.race].flatMap(g => g.available ? [Math.abs(g.lo_pct!), Math.abs(g.hi_pct!)] : [])) * 1.15

function Verdict({ label, g, c }: { label: string; g: CompareGap; c: DriverCompare }) {
  const n = short(c), big = 'text-[28px] font-[750] leading-tight tracking-[-.025em] upto-640:text-[25px]'
  if (!g.available || same(c)) return <div className="gap-1 grid justify-items-center text-center"><span className={LABEL}>{label}</span>
    <b className={big}>{same(c) ? 'The same season' : 'Not measured'}</b><small className="text-muted text-[12.5px]">{same(c) ? 'Pick another driver or season.' : g.reason}</small></div>
  const v = g.gap_pct!, close = g.lo_pct! < 0 && g.hi_pct! > 0, side: Side = v < 0 ? 'a' : 'b', m = reach(c), X = (x: number) => 50 + x / m * 50
  return <div className={`${SIDE[side]} gap-1 grid justify-items-center text-center`}>
    <span className={LABEL}>{label}</span>
    <b className={big}>{close ? 'Too close to call' : `${n[side]} by ${pct(v)}`}</b>
    <small className="text-muted text-[12.5px]">{close ? `${n[side]} ahead by ${pct(v)}, less than the uncertainty` : `about ${Math.abs(g.gap_s!).toFixed(2)} s on an ${g.lap_s}-second lap${g.teammates ? ' · teammates that season' : ''}`}</small>
    <div className="relative w-full h-8.5 mt-2" role="img" aria-label={`${label}: ${n[side]} quicker by ${pct(v)}, 80 % range ${pct(g.lo_pct!)} ${g.lo_pct! < 0 ? n.a : n.b} to ${pct(g.hi_pct!)} ${g.hi_pct! < 0 ? n.a : n.b}`}>
      <i className="absolute inset-x-0 top-3.5 h-1.5 rounded-[3px] bg-[linear-gradient(90deg,color-mix(in_srgb,var(--a)_34%,transparent),transparent_50%,color-mix(in_srgb,var(--b)_34%,transparent))]"/>
      <i className="absolute left-1/2 top-1 h-6.5 w-0.5 -ml-px bg-muted opacity-60"/>
      <i className="absolute top-3.25 h-2 rounded-sm bg-(--c) opacity-50 transition-[left,width] duration-300" style={{ left: X(g.lo_pct!) + '%', width: X(g.hi_pct!) - X(g.lo_pct!) + '%' }}/>
      <i className="absolute top-2 size-4.5 -ml-2.25 rounded-circle bg-(--c) shadow-[0_0_0_3px_var(--canvas)] transition-[left] duration-300" style={{ left: X(v) + '%' }}/>
    </div>
    <span className="flex justify-between w-full text-muted text-[11.5px]"><span>← {n.a} quicker</span><span>level</span><span>{n.b} quicker →</span></span>
  </div>
}

// ---- side by side ----------------------------------------------------------------------------

function Heads({ c }: { c: DriverCompare }) {
  const n = names(c)
  return <div className="mb-1.5 flex justify-between text-[13.5px] font-[680]">
    <span className="flex items-center gap-2"><i className="size-2.5 rounded-circle bg-(--a)"/>{n.a}</span><span className="flex items-center gap-2">{n.b}<i className="size-2.5 rounded-circle bg-(--b)"/></span></div>
}

/** A figure of one side: what is written, its bar (0 to 1; null: not measured; left out: no bar), and whether it is the weaker. */
type Half = { main: ReactNode; sub?: string; bar?: number | null; weak?: boolean }

function Row({ label, sub, a, b }: { label: string; sub?: string; a: Half; b: Half }) {
  const bar = (h: Half, side: Side) => h.bar === undefined ? <span/>
    : h.bar === null ? <span className="h-3.5 rounded-[7px] bg-[repeating-linear-gradient(135deg,color-mix(in_srgb,var(--muted)_20%,transparent)_0_4px,transparent_4px_9px)]"/>
    : <span className={`${SIDE[side]} h-3.5 rounded-[7px] flex overflow-hidden bg-[color-mix(in_srgb,var(--muted)_12%,transparent)] ${side === 'a' ? 'justify-end' : ''}`}>
      <i className={`rounded-[7px] bg-(--c) transition-[width] duration-300 ${h.weak ? 'opacity-42' : ''}`} style={{ width: h.bar * 100 + '%' }}/></span>
  const text = (h: Half, side: Side) => <span className={`text-[16px] font-[740] leading-tight tabular-nums upto-640:text-[14px] ${side === 'b' ? 'text-right' : ''}`}>{h.main}{h.sub && <small className="block text-muted text-[11.5px] font-normal">{h.sub}</small>}</span>
  return <li className="py-2.5 gap-3 border-t border-line grid grid-cols-[84px_minmax(0,1fr)_132px_minmax(0,1fr)_84px] items-center upto-640:gap-2 upto-640:grid-cols-[54px_minmax(0,1fr)_100px_minmax(0,1fr)_54px]">
    {text(a, 'a')}{bar(a, 'a')}<span className="text-center text-[13.5px] font-[620] leading-tight">{label}{sub && <small className="block text-muted text-[11.5px] font-normal">{sub}</small>}</span>{bar(b, 'b')}{text(b, 'b')}</li>
}

/** The skills shown. Passes against the teammate are left out: they count against a front-runner. */
const SKILLS = [['qualifying', 'Qualifying'], ['race', 'Race pace'], ['wet', 'Wet weather'], ['tyres', 'Looking after tyres'], ['starts', 'Starts'], ['consistency', 'Consistency']] as const
type Trait = DriverCompare['a_traits'][number]
/** Why a skill is missing: measured from 2018 only, or the reason the API gives. */
const tooEarly = (t: Trait, season: number) => season < FIRST_FULL && t.key !== 'qualifying' && t.key !== 'race'

function SkillsCard({ c }: { c: DriverCompare }) {
  const rows = SKILLS.map(([key, label]) => ({ label, a: c.a_traits.find(t => t.key === key)!, b: c.b_traits.find(t => t.key === key)! }))
  const half = (t: Trait, o: Trait, season: number): Half => t.rank == null ? { main: '–', sub: tooEarly(t, season) ? `from ${FIRST_FULL}` : 'see !', bar: null }
    : { main: ord(t.rank), sub: `of ${t.of}`, bar: (t.of - t.rank + 1) / t.of, weak: o.rank != null && t.rank > o.rank }
  const missing = [c.a, c.b].flatMap((p, i): Note[] => {
    const list = rows.map(r => ({ label: r.label, t: i ? r.b : r.a })).filter(x => x.t.rank == null), who = `${surname(p.driver.name)} ${p.season}`
    const early = list.filter(x => tooEarly(x.t, p.season))
    return [...(early.length ? [[who, `${early.map(x => x.label).join(', ')}: not measured before ${FIRST_FULL}.`] as const] : []),
      ...list.filter(x => !early.includes(x)).map(x => [`${who}: ${x.label.toLowerCase()}`, x.t.reason] as const)]
  })
  return <Card eyebrow="Each against the drivers of their own season" title="What they were good at" table={traitTable(rows.flatMap(r => [{ who: c.a, t: r.a }, { who: c.b, t: r.b }]).map(x => ({ label: x.t.label, driver: x.who.driver.name, season: x.who.season, t: x.t })))}>
    <Heads c={c}/>
    <ul>{rows.map(r => <Row key={r.label} label={r.label} sub={r.a.basis === 'skill' ? 'against everyone' : 'against the teammate'} a={half(r.a, r.b, c.a.season)} b={half(r.b, r.a, c.b.season)}/>)}</ul>
    <p className={KEY}><span>a full bar: the best of that season</span><span>pale: the lower place of the two</span>{missing.length > 0 && <span>hatched: not measured</span>}</p>
    <Method m={acrossSkills} notes={missing}/>
  </Card>
}

const SPANS = ['That season', 'Career'] as const
const WON = [['wins', 'Wins'], ['podiums', 'Podiums'], ['poles', 'Poles'], ['fastest_laps', 'Fastest laps'], ['retirements', 'Did not finish']] as const

function ResultsCard({ c }: { c: DriverCompare }) {
  const [over, setOver] = useState<typeof SPANS[number]>(SPANS[0])
  const key = over === 'Career' ? 'career' : 'season', a: CompareWins = c.a_record[key], b: CompareWins = c.b_record[key]
  const half = (k: typeof WON[number][0], x: CompareWins, y: CompareWins): Half => {
    const v = x[k].share ?? 0, w = y[k].share ?? 0
    return { main: x[k].n, sub: Math.round(v * 100) + ' %', bar: v, weak: k === 'retirements' ? v > w : v < w }
  }
  const now = Number(c.as_of_event.slice(0, 4)), running = [c.a, c.b].filter(p => p.season === now).map(p => surname(p.driver.name))
  return <Card eyebrow="Their results, with the car they had" title="What they won" table={sheet([[c.a, a], [c.b, b]] as const, { Driver: ([p]) => p.driver.name, Season: ([p]) => over === 'Career' ? 'career' : p.season, 'Grands Prix': ([, x]) => x.starts, ...(over === 'Career' && { Championships: ([, x]: readonly [typeof c.a, CompareWins]) => x.titles }), Wins: ([, x]) => x.wins.n, Podiums: ([, x]) => x.podiums.n, Poles: ([, x]) => x.poles.n, 'Fastest laps': ([, x]) => x.fastest_laps.n, Retirements: ([, x]) => x.retirements.n })} actions={<Segments label="Span" options={SPANS} value={over} change={setOver}/>}>
    <Heads c={c}/>
    <ul><Row label="Grands Prix" a={{ main: a.starts }} b={{ main: b.starts }}/>
      {over === 'Career' && <Row label="Championships" a={{ main: a.titles }} b={{ main: b.titles }}/>}
      {WON.map(([k, label]) => <Row key={k} label={label} a={half(k, a, b)} b={half(k, b, a)}/>)}</ul>
    <p className={KEY}><span>bar: the share of their Grands Prix</span><span>results depend on the car, the speed above does not</span></p>
    <Method m={acrossResults} notes={[over === SPANS[0] && running.length > 0 && ['Season still running', `${[...new Set(running)].join(' and ')}: the ${now} season up to round ${Number(c.as_of_event.slice(5))}.`]]}/>
  </Card>
}

// ---- both careers ----------------------------------------------------------------------------

const AXES = ['By age', 'By year'] as const

/** The seasons in unbroken runs. */
const unbroken = (list: Skill[]) => list.reduce<Skill[][]>((r, s) => {
  const l = r[r.length - 1]
  if (l && l[l.length - 1].season === s.season - 1) l.push(s); else r.push([s])
  return r
}, [])

function CareersCard({ skills, kind, setKind, c, choose }: {
  skills: Skill[]; kind: Kind; setKind: (k: Kind) => void; c: DriverCompare; choose: (side: Side, id: string, season?: number) => void
}) {
  const [axis, setAxis] = useState<typeof AXES[number]>(AXES[0])
  const phone = small.matches, one = c.a.driver.id === c.b.driver.id, n = names(c), session = kind === 'race' ? 'race pace' : 'qualifying'
  const at = (s: Skill) => axis === 'By age' ? s.age : s.season
  const lines = (['a', 'b'] as const).map(side => ({ side, season: c[side].season, id: c[side].driver.id, name: surname(c[side].driver.name),
    list: skills.filter(s => s.driver === c[side].driver.id && s.linked && at(s) != null).sort((x, y) => x.season - y.season) }))
  const all = lines.flatMap(l => l.list)
  const head = { eyebrow: `Every season of both careers · ${session}`, title: 'How quick they were, year by year',
    actions: <><Segments label="Axis" options={AXES} value={axis} change={setAxis}/><KindSwitch kind={kind} set={setKind}/></> }
  if (!all.length) return <Card {...head}><Empty>Neither driver is measured in {session}.</Empty></Card>
  const W = phone ? 420 : 1400, H = phone ? 330 : 380, L = phone ? 48 : 62, R = 16, T = 16, B = 34
  const x0 = Math.min(...all.map(s => at(s)!)) - .6, x1 = Math.max(...all.map(s => at(s)!)) + .6
  const top = Math.max(...all.map(s => -s.lo_pct)) + .08, low = Math.min(0, ...all.map(s => -s.hi_pct)) - .06, tick = top - low > 1.6 ? .5 : .25
  const X = (v: number) => L + (v - x0) / (x1 - x0) * (W - L - R), Y = (v: number) => T + (top - v) / (top - low) * (H - T - B)
  const room = (x1 - x0) / (phone ? 4 : 8), step = room > 4 ? 10 : room > 2 ? 5 : 2
  const ticks: number[] = [], marks: number[] = []
  for (let v = Math.ceil(low / tick) * tick; v <= top; v += tick) ticks.push(v)
  for (let v = Math.ceil(x0 / step) * step; v <= x1; v += step) marks.push(v)
  return <Card {...head} table={sheet(lines.flatMap(l => l.list.map(s => ({ l, s }))), { Driver: r => r.l.name, Season: r => r.s.season, Age: r => r.s.age, 'Quicker than the average driver (%)': r => -r.s.mean_pct, '80 % range from (%)': r => -r.s.hi_pct, 'to (%)': r => -r.s.lo_pct })}>
    <Heads c={c}/>
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" className="[&_text]:fill-muted [&_text]:text-[11.5px]" role="img" aria-label={`Speed of ${n.a} and ${n.b} in every season of their careers, against the average driver`}>
      {ticks.map(v => { const zero = Math.abs(v) < .01
        return <g key={v}><line x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} className={zero ? 'stroke-muted' : 'stroke-line'}/>
          <text x={L - 8} y={Y(v) + 4} textAnchor="end">{zero ? 'average' : `${v < 0 ? '−' : ''}${pct(v)}`}</text></g> })}
      {marks.map(v => <text key={v} x={X(v)} y={H - 8} textAnchor="middle">{axis === 'By age' ? `age ${v}` : v}</text>)}
      {lines.map(l => <g key={l.side} className={SIDE[l.side]}>
        {(!one || l.side === 'a') && unbroken(l.list).map(run => <g key={run[0].season}>
          <path d={`M${run.map(s => `${X(at(s)!)},${Y(-s.lo_pct)}`).join('L')}L${[...run].reverse().map(s => `${X(at(s)!)},${Y(-s.hi_pct)}`).join('L')}Z`} className="fill-(--c) opacity-13"/>
          <path d={`M${run.map(s => `${X(at(s)!)},${Y(-s.mean_pct)}`).join('L')}`} className="fill-none stroke-(--c)" strokeWidth={phone ? 2.2 : 3} strokeLinejoin="round"/></g>)}
        {l.list.filter(s => !one || l.side === 'a' || s.season === l.season).map(s => {
          const on = s.season === l.season, x = X(at(s)!), y = Y(-s.mean_pct)
          return <g key={s.season} className="group cursor-pointer" onClick={() => choose(one && !on ? 'b' : l.side, l.id, s.season)} {...tip({ who: l.name, side: String(s.season), big: pct(s.mean_pct), say: `${s.mean_pct < 0 ? 'quicker' : 'slower'} than the average driver`, range: { at: -s.mean_pct, lo: -s.hi_pct, hi: -s.lo_pct },
              foot: `80 % range drawn, the line is the average driver · ${s.comparisons} comparisons with teammates`, go: on ? undefined : 'compare this season' })}>
            <circle cx={x} cy={y} r={14} className="fill-transparent"/>
            <circle cx={x} cy={y} r={on ? phone ? 7 : 9 : phone ? 3 : 4.5} strokeWidth={on ? 3 : 1.5} className="fill-(--c) stroke-canvas group-hover:stroke-ink"/>
            {!on && !phone && !(one && s.season === c.b.season) && <text x={x} y={y + 19} textAnchor="middle" className="[&&]:text-[10px]">{String(s.season).slice(2)}</text>}</g> })}
      </g>)}
      {lines.map(l => { const s = l.list.find(x => x.season === l.season)
        return s && <text key={l.side} x={Math.max(L + 50, Math.min(W - 60, X(at(s)!)))} y={Y(-s.mean_pct) - 17} textAnchor="middle" className="pointer-events-none [&&]:fill-ink [&&]:text-[14px] font-[680] [paint-order:stroke] stroke-canvas stroke-[3px]">{n[l.side]}</text> })}
    </svg>
    <p className={KEY}><span>higher: quicker than the average driver of that season, car taken out</span><span>big dot: the season compared · click another season to compare that one</span><span>shaded: the 80 % range</span></p>
    <Method m={acrossCareers} notes={lines.map(l => !l.list.some(s => s.season === l.season) && [n[l.side], skills.some(s => s.driver === l.id && s.season === l.season) ? 'No teammates link this driver to the rest, so the speed cannot be placed.' : `No ${session} comparison with a teammate that season.`])}/>
  </Card>
}

// ---- the route between them ------------------------------------------------------------------

function RouteCard({ c, kind, setKind }: { c: DriverCompare; kind: Kind; setKind: (k: Kind) => void }) {
  const r = kind === 'race' ? c.race_route : c.qualifying_route, g = c[kind], n = short(c), full = names(c), N = r.legs.length, P = r.points
  const head = { eyebrow: `From teammate to teammate · ${kind === 'race' ? 'race pace' : 'qualifying'}`, title: `How ${n.a} reaches ${n.b}`, actions: <KindSwitch kind={kind} set={setKind}/> }
  if (!N || !g.available) return <Card {...head}><Empty>{same(c) ? 'Both sides are the same season of the same driver.' : g.reason ?? 'No teammates link these two drivers.'}</Empty><Method m={acrossRoute}/></Card>
  const W = 1400, H = 250, pad = W * .055, gap = (W - 2 * pad) / N, V = P.map(p => -p.skill_pct), hi = Math.max(...V), lo = Math.min(...V)
  const X = (i: number) => pad + i * gap, Y = (v: number) => 46 + (hi - v) / Math.max(hi - lo, .02) * (H - 100)
  const close = g.lo_pct! < 0 && g.hi_pct! > 0, side: Side = g.gap_pct! < 0 ? 'a' : 'b', far = [Math.abs(g.lo_pct!), Math.abs(g.hi_pct!)].sort((x, y) => x - y)
  const above = (i: number) => i === N ? V[N] > V[0] : i === 0 ? V[0] >= V[N] || V[0] > V[1] : 2 * V[i] >= V[i - 1] + V[i + 1]
  const line = g.teammates ? 'They shared a car that season, so they are compared directly.' : c.a.driver.id === c.b.driver.id ? 'One driver in two seasons.'
    : 'From each driver to a teammate in the same car, and on to the next: the steps add up to the answer.'
  return <Card {...head} table={sheet(P, { Step: (_, i) => i, Driver: p => p.driver.name, Season: p => p.season, 'Against the average driver (%)': p => p.skill_pct, 'Shared a car with the one before': (_, i) => i ? r.legs[i - 1].teammates : null, 'Comparisons with the one before': (_, i) => i ? r.legs[i - 1].comparisons : null })}>
    <p className="mb-2 max-w-[100ch] text-muted text-[14px] leading-normal">{line} Higher is quicker.</p>
    <div className="overflow-x-auto [overscroll-behavior-x:contain]"><div className="min-w-(--w)" style={{ '--w': (N > 2 ? Math.max(700, N * 100) : 0) + 'px' } as CSSProperties}>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" className="upto-900:[&_text]:text-[17px]" role="img" aria-label={`The route of teammates from ${full.a} to ${full.b}`}>
        <line x1={X(0)} x2={X(N)} y1={Y(V[0])} y2={Y(V[0])} className="stroke-(--a) opacity-80" strokeDasharray="3 5"/>
        {r.legs.map((l, i) => <line key={i} x1={X(i)} y1={Y(V[i])} x2={X(i + 1)} y2={Y(V[i + 1])} className={l.teammates ? 'stroke-[#e0a21a]' : 'stroke-muted'} strokeWidth={l.teammates ? 4 : 2} strokeDasharray={l.teammates ? undefined : '2 6'} strokeLinecap="round"/>)}
        {r.legs.map((l, i) => { const a = P[i], b = P[i + 1], who = (p: typeof a) => l.teammates ? surname(p.driver.name) : `${surname(p.driver.name)} ${p.season}`
          return <line key={'over' + i} x1={X(i)} y1={Y(V[i])} x2={X(i + 1)} y2={Y(V[i + 1])} className="stroke-transparent" strokeWidth="26"
            {...tip({ who: l.teammates ? `${b.season}${l.team ? ` · ${teamDisplayName(l.team.name, b.season)}` : ''}` : 'One driver, two seasons', duel: { a: who(a), b: who(b), to: l.gap_pct / Math.max(...r.legs.map(x => Math.abs(x.gap_pct)), .01) },
              say: `${who(l.gap_pct < 0 ? b : a)} quicker by ${pct(l.gap_pct)}`, foot: l.teammates ? `${l.comparisons} ${kind === 'race' ? 'race' : 'session'}${l.comparisons === 1 ? '' : 's'} compared` : undefined })}/> })}
        <line x1={X(N)} x2={X(N)} y1={Y(V[0])} y2={Y(V[N])} className="stroke-ink" strokeWidth="2"/>
        <text x={X(N) + 18} y={(Y(V[0]) + Y(V[N])) / 2 + 5} className="fill-ink text-[14px] font-[680]">{pct(g.gap_pct!)}</text>
        {P.map((p, i) => { const end = i === 0 || i === N
          return <g key={i}><circle cx={X(i)} cy={Y(V[i])} r={end ? 11 : 7} strokeWidth="3" className={`stroke-canvas ${i === 0 ? 'fill-(--a)' : i === N ? 'fill-(--b)' : 'fill-[#e0a21a]'}`}/>
            <text x={i === 0 ? 4 : i === N ? W - 4 : X(i)} y={Y(V[i]) + (above(i) ? -18 : 27)} textAnchor={i === 0 ? 'start' : i === N ? 'end' : 'middle'} className={`fill-ink font-[680] ${end ? 'text-[14px]' : 'text-[12.5px]'}`}>{surname(p.driver.name)} <tspan className="fill-muted font-normal">{String(p.season).slice(2)}</tspan></text></g> })}
      </svg>
      <ol className="mt-1 mx-[5.5%] grid text-center text-[12.5px]" style={{ gridTemplateColumns: `repeat(${N}, minmax(0, 1fr))` }}>
        {r.legs.map((l, i) => { const a = P[i], b = P[i + 1], quicker = l.gap_pct < 0
          return <li key={i} className="px-0.75 gap-0.5 grid content-start"><b className="text-[14px] tabular-nums">{pct(l.gap_pct)}</b>
            <span>{l.teammates ? `${surname((quicker ? b : a).driver.name)} quicker` : quicker ? 'got quicker' : 'got slower'}</span>
            <small className="text-muted">{l.teammates ? <><span className={TEAM_TONE} style={colour(l.team?.name, b.season)}><i className="mr-1.25 size-2 rounded-[2px] inline-block bg-(--c)"/></span>{l.team ? teamDisplayName(l.team.name, b.season) : ''} {b.season}<br/>{l.comparisons} {kind === 'race' ? 'race' : 'session'}{l.comparisons === 1 ? '' : 's'}</>
              : `${surname(a.driver.name)}, ${a.season} to ${b.season}`}</small></li> })}
      </ol>
    </div></div>
    <p className="px-4.5 py-3.5 gap-x-3.5 gap-y-1 mt-4 rounded-2xl border border-line flex items-center flex-wrap bg-surface-2 text-[14px]"><span className="text-muted">Added up:</span>
      <b className="text-[18px] font-[740]">{n[side]} quicker by {pct(g.gap_pct!)}</b>
      <span className="text-muted">{close ? `Too close to call: the 80 % range runs from ${n.a} by ${pct(g.lo_pct!)} to ${n.b} by ${pct(g.hi_pct!)}.` : `80 % range: between ${pct(far[0])} and ${pct(far[1])}.`}</span></p>
    <p className={KEY}><span><i className="mr-1.75 w-5.5 h-1 rounded-sm inline-block align-middle bg-[#e0a21a]"/>teammates in the same car</span><span>dotted: one driver's own change between seasons</span></p>
    <Method m={acrossRoute} notes={timesOnly(c)}/>
  </Card>
}
