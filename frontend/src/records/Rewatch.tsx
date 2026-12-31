import { useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { api } from '../api/client'
import type { Rewatch, RewatchRace } from '../api/types/rewatch'
import { useApi } from '../api/useApi'
import { CarPicture } from '../analysis/RaceCar'
import { and } from '../analysis/strike/figures'
import { alone, nth, paint, race } from '../analysis/turning/figures'
import { ordinal } from '../analysis/Tyre'
import { Segments } from '../championship/Segments'
import { rewatch, rewatchAll } from '../methods/history'
import { HistoryNav } from '../nav/ViewNav'
import { sheet } from '../share/sheet'
import { teamDisplayName } from '../theme/teamColours'
import { Card } from '../ui/Card'
import { useOutlines } from '../ui/Drawing'
import { Frames } from '../ui/Frames'
import { Method } from '../ui/Method'
import { Empty, ErrorState } from '../ui/States'
import { tip } from '../ui/tip'
import { useTitle } from '../ui/title'
import { Road, TONES } from './Road'

type Kind = 'thriller' | 'comeback' | 'masterclass'
const LISTS: { kind: Kind; name: string; one: string; many: string; title: (x: RewatchRace) => string; ten: string; lead: string }[] = [
  { kind: 'thriller', name: 'Thrillers', one: 'race', many: 'races', title: x => x.thriller.place === 1 ? `The ${x.season} ${race(x.name)} is the one to start with` : `The ${x.season} ${race(x.name)}, ${nth(x.thriller.place)} of all thrillers`, ten: 'The ten best to watch again', lead: 'Once round the track is the whole race, from start to flag. The road glows where nobody knew who would win.' },
  { kind: 'comeback', name: 'Comebacks', one: 'comeback', many: 'comebacks', title: () => 'Somebody looked beaten here, and was not', ten: 'Ten drives from the back of the field', lead: 'Once round the track is the whole race, from start to flag. The road glows where nobody knew who would win.' },
  { kind: 'masterclass', name: 'Masterclass', one: 'masterclass', many: 'masterclasses', title: () => 'Looks one-sided, yet nobody else could have done it', ten: 'Ten drives on another level', lead: 'Once round the track is the whole race, from start to flag. The road glows where one driver was far quicker than everybody else.' },
]
const NAMES: Record<string, string> = { thriller: 'thriller', comeback: 'comeback', masterclass: 'masterclass' }
const TEN = 'The top ten', PAGE = 60
/** The marks of a list, 0 to 100; 100 would say that nothing was missing. */
const mark = (score: number) => Math.min(99, Math.round(score))
/** "1 in 40"; below one in a thousand the figure is too rough to be told exactly. */
const oneIn = (v: number) => v >= .1 ? `${Math.round(v * 100)} %` : v < .001 ? 'under 1 in 1,000' : `1 in ${Math.round(1 / v)}`
const times = (n: number) => n ? n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times` : 'never'
const perLap = (s: number) => `${s.toFixed(2)} s a lap`
/** Nobody had half a chance to win within the last tenth of the laps. */
const openToTheEnd = (x: RewatchRace) => x.open.last >= x.laps * .9
const CHIP = 'text-(--rw-soft) text-[11.5px] font-bold tracking-[.14em] uppercase'

export function RewatchPage() {
  const all = useApi(signal => api.rewatch(signal), [])
  useTitle('Rewatch')
  return <main className="gap-[clamp(22px,2vw,32px)] grid" aria-labelledby="records-title">
    <header><p className="eyebrow">Every race since 1996</p>
      <h1 className="text-[clamp(44px,5.4vw,86px)] font-[760] tracking-[-.045em] leading-[.95] bg-transparent bg-none text-ink" id="records-title">Rewatch</h1></header>
    <HistoryNav at="record-rewatch"/>
    {all.status === 'loading' ? <Frames of="rewatch"/> : all.status === 'error' ? <Card>{all.error.status === 404 ? <Empty>The races are not worked out yet.</Empty> : <ErrorState message="The races could not be loaded." retry={() => location.reload()}/>}</Card>
      : <Page d={all.data}/>}
  </main>
}

function Page({ d }: { d: Rewatch }) {
  const [search, setSearch] = useSearchParams(), top = useRef<HTMLDivElement>(null)
  const list = LISTS.find(l => l.kind === search.get('list')) ?? LISTS[0]
  const order = useMemo(() => d.races.filter(x => x[list.kind]).sort((a, b) => a[list.kind]!.place - b[list.kind]!.place), [d, list])
  const on = order.find(x => x.event_key === search.get('race')) ?? order[0]
  const open = (kind: string, event?: string, move = true) => {
    setSearch(q => { const n = new URLSearchParams(q); if (kind === 'thriller') n.delete('list'); else n.set('list', kind); if (event) n.set('race', event); else n.delete('race'); return n }, { replace: true, preventScrollReset: true })
    if (move && event) top.current?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' })
  }
  return <>
    <div ref={top} className="scroll-mt-24"><Best list={list} order={order} on={on} open={open} total={d.races.length}/></div>
    <Every d={d} on={on} open={open}/>
  </>
}

function Best({ list, order, on, open, total }: { list: typeof LISTS[number]; order: RewatchRace[]; on: RewatchRace; open: (kind: string, event?: string, move?: boolean) => void; total: number }) {
  const [show, setShow] = useState<string>(TEN), whole = `All ${order.length}`, ten = show === TEN || show !== whole
  const layouts = useMemo(() => [...new Set([on, ...order.slice(0, 10)].flatMap(x => x.layout ?? []))], [on, order]), outlines = useOutlines(layouts)
  const outline = (x: RewatchRace) => outlines.get(x.layout ?? '')?.[0], k = list.kind
  const table = sheet(order, { Place: (_, i) => i + 1, Race: x => x.name, Season: x => x.season, Laps: x => x.laps, 'Score (of 100)': x => x[k]!.score, 'Laps nobody had half a chance': x => x.open.laps, 'Changes of the favourite': x => x.changes.count, 'Lowest chance of the winner (%)': x => x.lowest.value * 100,
    'Cars passed or outlasted by one driver': x => x.climb.count, Rain: x => x.rain, 'Times the field was slowed': x => x.slowed.count, Passes: x => x.passes?.count, ...k === 'masterclass' ? { 'Ahead of the next driver (s a lap)': (x: RewatchRace) => x.pace?.ahead.value, 'Ahead of the teammate (s a lap)': (x: RewatchRace) => x.pace?.teammate?.value } : {} })
  return <Card className={`${TONES} upto-700:[&>.card-head]:grid`} eyebrow={`${list.name} · the results stay hidden until you ask`} title={list.title(on)} table={table}
    actions={<Segments label="List" options={LISTS.map(l => l.name)} value={list.name} change={n => { setShow(TEN); open(LISTS.find(l => l.name === n)!.kind) }}/>}>
    {/* a picture of the card shows the race, or the whole list when that is open */}
    <div data-screen={ten ? undefined : ''}><Stage key={on.event_key + k} x={on} list={list} of={order.length} d={outline(on)}/></div>
    <div data-screen={ten ? '' : undefined} className="mt-6 mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <h3 className="text-[15.5px] font-[720]">{ten ? list.ten : `Every ${list.one}, the best first`}<span data-screen="" className="ml-2 text-muted text-[13.5px] font-normal">pick one</span></h3>
      <Segments label="Races" options={[TEN, whole]} value={ten ? TEN : whole} change={setShow}/></div>
    {ten ? <ul data-screen="" className="grid grid-cols-5 gap-2.5 upto-1100:grid-cols-3 upto-1100:[&>li:last-child]:hidden upto-700:grid-cols-2 upto-700:gap-2 upto-700:[&>li:last-child]:block">{order.slice(0, 10).map((x, i) => <li key={x.event_key}><Tile x={x} kind={k} place={i + 1} on={x === on} d={outline(x)} pick={() => open(k, x.event_key)}/></li>)}</ul>
      : <Whole key={k} order={order} kind={k} on={on} pick={x => open(k, x.event_key)}/>}
    <Method m={rewatch} c={{ races: total }} lead={list.lead} notes={[
      k === 'thriller' && ['Passes and rain', 'Shown where they are known, but in no score. Passes on the track are counted from 2018 only, and an older race must not stand lower for that.'],
      k === 'masterclass' && ['The teammate', 'Shown, but in no score: a quick teammate would make the same drive look smaller. Where the teammate drove too few laps the figure is missing.'],
      k !== 'masterclass' && ['Very small chances', 'Below one in a thousand the figure is rough: such wins are too few to tell one in a thousand from one in ten thousand.'],
      ['Races before 2018', 'Only lap times and pit stops are known for them, not the state of the track, so a safety car and a downpour are both seen as slow laps.'],
    ]}/>
  </Card>
}

type Why = { what: string; figure: string; say: string; part?: number | null }

/** Why a race is worth it, without a word about who won. */
function reasons(x: RewatchRace, kind: Kind): Why[] {
  const slim = x.lowest.value <= .1, p = x.pace
  const open: Why = { what: openToTheEnd(x) ? 'Open to the end' : x.open.laps >= x.laps / 4 ? 'Open for long' : x.open.laps >= x.laps / 10 ? 'Open for a while' : 'Hardly open', figure: `${x.open.laps} of ${x.laps} laps`, say: x.open.laps ? 'That long nobody had half a chance to win.' : 'One driver always looked more likely to win than all the others together.', part: x.open.part }
  const lowest: Why = { what: slim ? 'A great comeback' : 'The winner’s lowest chance', figure: oneIn(x.lowest.value), say: slim ? 'The winner’s chance at the worst moment.' : 'What the winner had left at the worst moment.', part: x.lowest.part }
  const slowed: Why = { what: 'Rain and safety cars', figure: [x.rain && 'rain', x.slowed.count > 0 && `slowed ${times(x.slowed.count)}`].filter(Boolean).join(', ') || 'none', say: x.slowed.count ? 'The whole field had to slow down and closed up again.' : 'Racing speed from the first lap to the last.', part: x.slowed.count ? x.slowed.part : null }
  if (kind === 'masterclass' && p) return [
    { what: 'Ahead of everyone', figure: perLap(p.ahead.value), say: 'To the next driver, in pure pace.', part: p.ahead.part },
    { what: 'The same car, other driver', figure: p.teammate ? `${p.teammate.value.toFixed(2)} s slower` : 'not measured', say: p.teammate ? 'So much the teammate lost on every lap.' : 'The teammate drove too few laps to compare.', part: p.teammate?.part },
    { what: 'Quickest on the track', figure: `${p.quickest} of ${p.compared} laps`, say: 'Quicker than everybody else on the same lap.', part: p.quickest_part },
    ...p.late ? [{ what: 'Never eased off', figure: perLap(p.late.value), say: 'Still quicker than the next driver in the last third.', part: p.late.part }] : [],
  ]
  if (kind === 'comeback') return [lowest, { what: 'Through the field', figure: `${x.climb.count} ${x.climb.count === 1 ? 'car' : 'cars'}`, say: 'One driver was behind that many and still beat them.', part: x.climb.part }, open, slowed]
  return [open,
    { what: 'The favourite changed', figure: times(x.changes.count), say: x.changes.count > 2 ? 'Again and again somebody else looked like winning.' : x.changes.count ? 'Somebody else looked like winning for a while.' : 'It was clear early who to watch.', part: x.changes.count ? x.changes.part : null }, lowest, slowed,
    ...x.passes ? [{ what: 'Passes on the track', figure: String(x.passes.count), say: `More than in ${Math.round(x.passes.part)} of 100 races since 2018.`, part: x.passes.part }] : []]
}

function Stage({ x, list, of, d }: { x: RewatchRace; list: typeof LISTS[number]; of: number; d?: string }) {
  const [shown, setShown] = useState(false), master = list.kind === 'masterclass', { score, place } = x[list.kind]!
  const values = useMemo(() => master ? x.ahead_line.map(v => v / 100) : x.open_line.map(v => Math.min(1, v / 72)), [x, master])
  const about = useMemo(() => (lap: number) => {
    if (master) { const v = x.ahead_line[lap] ?? 0; return { who: `Lap ${lap}`, big: v >= 100 ? '1.5 % or more' : `${(v * .015).toFixed(1)} %`, say: 'quicker than the next driver' } }
    const v = x.open_line[lap]; return v == null ? { who: `Lap ${lap}`, big: 'The flag', say: 'the race is over' } : { who: `Lap ${lap}`, big: `${100 - v} %`, say: 'the best chance any driver had' }
  }, [x, master])
  return <article aria-label={`${x.name} ${x.season}: ${mark(score)} of 100`} className="mt-5 grid grid-cols-[minmax(0,1fr)_452px] overflow-hidden rounded-[20px] border border-line upto-1280:grid-cols-[minmax(0,1fr)_380px] upto-1000:grid-cols-[minmax(0,1fr)] upto-700:mt-3.5">
    <div className="relative min-h-153 overflow-hidden text-(--rw-ink) bg-[radial-gradient(70%_90%_at_64%_52%,light-dark(#eceeff,#1c1b33)_0,light-dark(#f9f9ff,#10121b)_56%,light-dark(#fff,#090b10)_100%)] upto-700:min-h-130">
      <div className="absolute left-8 top-7 z-1 pointer-events-none upto-700:left-5 upto-700:top-5"><p className={CHIP}>{ordinal(place)} of {of} {list.many}</p>
        <h3 className="mt-2.25 mb-1.75 text-[44px] font-[760] leading-[1.02] tracking-[-.035em] upto-1280:text-[34px] upto-700:text-[29px]">{x.name.replace(/ Grand Prix$/, '')} <span className="block upto-700:inline-block">{/ Grand Prix$/.test(x.name) && 'Grand Prix'}</span></h3>
        <span className="text-(--rw-soft) text-[15px]">{x.season} · {x.laps} laps</span></div>
      {d ? <Road d={d} values={values} laps={x.laps} about={about} label={`${x.name} ${x.season}, once round the track from start to flag`} className="absolute right-6.5 top-3.5 h-[calc(100%-78px)] w-[62%] overflow-visible upto-700:right-[8%] upto-700:top-29.5 upto-700:h-67.5 upto-700:w-[84%]"/>
        : !x.layout && <p className="absolute right-8 top-1/2 text-(--rw-soft) text-[13px]">No drawing of this circuit.</p>}
      <div className="absolute bottom-6.5 left-8 flex items-end gap-3.5 pointer-events-none upto-700:bottom-12.5 upto-700:left-5"><b className="text-[128px] font-[200] leading-[.78] tracking-[-.06em] upto-1280:text-[96px] upto-700:text-[78px]">{mark(score)}</b><span className="text-(--rw-soft) text-[14px] leading-[1.4]">of 100<br/>worth watching</span></div>
      <div className="absolute bottom-5.5 right-7 flex items-center gap-2.5 text-(--rw-soft) text-[12.5px] upto-700:right-auto upto-700:left-5 upto-700:bottom-4.25">{master ? 'level with the rest' : 'decided'}<i className="h-1.75 w-26 rounded-lg bg-[linear-gradient(90deg,var(--rw-calm),var(--rw-mid)_45%,var(--rw-hot))] upto-700:w-17.5"/>{master ? 'far ahead' : 'wide open'}</div>
    </div>
    <div className="flex flex-col border-l border-line bg-surface px-7 pt-6.5 pb-6 upto-1000:border-l-0 upto-1000:border-t upto-700:px-5 upto-700:pt-4.5 upto-700:pb-5">
      <h4 className="mb-1.5 text-[15.5px] font-[720]">Why watch it</h4>
      <ul className="mb-5.5">{reasons(x, list.kind).map(w => <li key={w.what} className="py-3.25 border-t border-line first:border-t-0">
        <p className="flex items-baseline justify-between gap-3.5 text-[15px] font-[680]">{w.what}<span className="flex-none text-[14px] font-[640] tabular-nums">{w.figure}</span></p>
        <p className="mt-0.5 text-muted text-[13.5px] leading-[1.45]">{w.say}</p>
        {w.part != null && <span className="mt-2.25 block h-2 overflow-hidden rounded-[5px] bg-surface-2" {...tip({ who: w.what, big: `${Math.round(w.part)} %`, say: w.what.startsWith('Passes') ? 'of the races since 2018 had less' : 'of all races had less of it' })}><i style={{ width: `${Math.max(1.5, w.part)}%`, '--b': w.part >= 90 ? '#a55bff' : '#27a08f' } as React.CSSProperties} className="block h-full rounded-[5px] bg-[linear-gradient(90deg,color-mix(in_srgb,var(--b)_33%,transparent),var(--b))]"/></span>}</li>)}</ul>
      <Result x={x} shown={shown} set={setShown} comeback={list.kind === 'comeback'}/>
    </div>
  </article>
}

const KEY = 'cursor-pointer border-0 bg-transparent p-0 text-muted text-[13px] hover:text-ink'

function Result({ x, shown, set, comeback }: { x: RewatchRace; shown: boolean; set: (v: boolean) => void; comeback: boolean }) {
  const { winner, margin, climber } = x.result, other = comeback && climber && climber.driver.id !== winner.driver.id ? climber : null
  return <div data-screen={shown ? undefined : ''} className="mt-auto">
    {shown ? <div data-driver={winner.driver.id} style={paint(alone(winner), x.season)} className="[--series:var(--team-dark)] light:[--series:var(--team-light)] relative h-26 overflow-hidden rounded-2xl px-5 py-4.25 bg-surface-2 bg-[linear-gradient(115deg,color-mix(in_srgb,var(--series)_52%,transparent),color-mix(in_srgb,var(--series)_10%,transparent)_74%)] animate-[info-fade_.3s_ease-out]">
      <p className="text-muted text-[12.5px]">Won by</p><b className="block mt-0.75 mb-px max-w-[calc(100%-130px)] truncate text-[21px] upto-1280:max-w-[calc(100%-100px)] upto-1280:text-[18px] font-[740] tracking-[-.02em]">{winner.driver.name}</b>
      <p className="text-muted text-[12.5px]">{teamDisplayName(winner.team.name, x.season)}{margin && ` · by ${margin.replace(/^\+/, '')}${margin.includes(':') ? '' : ' s'}`}</p>
      <CarPicture season={x.season} className="absolute right-4 top-6.5 w-35.5 upto-1280:w-26 upto-1280:top-9"/></div>
      : <div className="relative grid h-26 place-items-center overflow-hidden rounded-2xl bg-surface-2">
        <span aria-hidden="true" className="absolute inset-0 flex items-center gap-3.5 px-5.5 opacity-50 blur-[9px]"><i className="h-8.5 w-[34%] rounded-lg bg-ink opacity-35"/><i className="h-8.5 w-[22%] rounded-lg bg-ink opacity-35"/><i className="h-8.5 flex-1 rounded-lg bg-ink opacity-35"/></span>
        <button type="button" onClick={() => set(true)} className="relative flex h-10.5 cursor-pointer items-center gap-2.25 rounded-full border-0 bg-ink px-5 text-[14px] font-bold text-canvas transition-transform duration-150 hover:scale-[1.03]">
          <svg viewBox="0 0 24 24" aria-hidden="true" className="w-4.25 fill-none stroke-current stroke-[1.9] [stroke-linecap:round] [stroke-linejoin:round]"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="2.8"/></svg>Show the result</button></div>}
    {shown && other && <p className="mt-2.5 text-[13px]" data-driver={other.driver.id}><b className="font-[650]">{other.driver.name}</b> <span className="text-muted">fell to {nth(other.fallen)} and finished {nth(other.finish)}.</span></p>}
    <div data-screen="" className="mt-3.5 flex items-baseline justify-between gap-3.5 text-[13px]">{shown ? <button type="button" className={KEY} onClick={() => set(false)}>Hide it again</button> : <span className="text-muted">The race’s own page shows the result</span>}
      <Link to={`/history/seasons/${x.season}/${x.round}`} className="flex-none font-[650] text-ink no-underline hover:underline">Open the race →</Link></div>
  </div>
}

function Tile({ x, kind, place, on, d, pick }: { x: RewatchRace; kind: Kind; place: number; on: boolean; d?: string; pick: () => void }) {
  const master = kind === 'masterclass', score = x[kind]!.score, values = useMemo(() => master ? x.ahead_line.map(v => v / 100) : x.open_line.map(v => Math.min(1, v / 72)), [x, master])
  return <button type="button" aria-pressed={on} onClick={pick} style={{ '--v': Math.max(20, (score - 80) * 5) } as React.CSSProperties}
    className={`relative block h-53 w-full cursor-pointer overflow-hidden rounded-2xl border p-0 text-left text-(--rw-ink) transition-[border-color,box-shadow] duration-200 upto-700:h-47.5 bg-[radial-gradient(100%_80%_at_60%_40%,color-mix(in_srgb,light-dark(#d9d2ff,#5a45a8)_calc(var(--v)*1%),light-dark(#f6f6fd,#161922)),light-dark(#fff,#0c0e14)_82%)] ${on ? 'border-transparent shadow-[0_0_0_2px_var(--text)]' : 'border-line hover:border-ink-34'}`}>
    {d && <Road d={d} values={values} laps={x.laps} className="absolute left-[14%] top-2.5 h-31.5 w-[72%] overflow-visible upto-700:h-26"/>}
    <span className="absolute left-3.75 top-3.25 text-(--rw-soft) text-[12px] font-bold">{place}</span>
    <span className="absolute bottom-8.25 left-3.75 right-15.5 truncate text-[15px] font-bold upto-700:bottom-11 upto-700:right-3 upto-700:text-[13.5px]">{race(x.name)}</span>
    <span className="absolute bottom-3.25 left-3.75 text-(--rw-soft) text-[12.5px]">{x.season}</span>
    <span className="absolute bottom-3.25 right-3.5 text-[36px] font-[240] leading-none tracking-[-.05em] upto-700:bottom-2.75 upto-700:text-[28px]">{mark(score)}</span>
  </button>
}

/** The whole list, in columns read from top to bottom. */
function Whole({ order, kind, on, pick }: { order: RewatchRace[]; kind: Kind; on: RewatchRace; pick: (x: RewatchRace) => void }) {
  const [n, setN] = useState(PAGE)
  return <>
    <ol className="columns-3 gap-6 upto-1280:columns-2 upto-700:columns-1">{order.slice(0, n).map((x, i) => <li key={x.event_key} className="break-inside-avoid"><button type="button" aria-pressed={x === on} onClick={() => pick(x)} {...tip(about(x, kind))}
      className={`grid w-full cursor-pointer grid-cols-[34px_minmax(0,1fr)_64px_28px] items-center gap-x-2.5 rounded-lg border-0 px-2 py-1.75 text-left text-[13.5px] text-ink transition-colors duration-150 ${x === on ? 'bg-pressed' : 'bg-transparent hover:bg-surface-hover'}`}>
      <span className="text-right text-muted text-[12px] tabular-nums">{i + 1}</span><span className="truncate"><b className="font-[650]">{race(x.name)}</b> <span className="text-muted">{x.season}</span></span>
      <span className="h-1.5 overflow-hidden rounded-[3px] bg-surface-2"><i className="block h-full rounded-[3px] bg-[linear-gradient(90deg,color-mix(in_srgb,var(--b)_33%,transparent),var(--b))]" style={{ width: `${x[kind]!.score}%`, '--b': i < order.length / 10 ? '#a55bff' : '#27a08f' } as React.CSSProperties}/></span><b className="text-right font-[600] tabular-nums">{mark(x[kind]!.score)}</b></button></li>)}</ol>
    {n < order.length && <button type="button" data-screen="" onClick={() => setN(n + PAGE * 2)} className="px-4 py-2 mx-auto mt-3 rounded-[99px] border border-line block bg-surface text-ink text-[13px] font-[650] cursor-pointer hover:bg-pressed">Show {Math.min(PAGE * 2, order.length - n)} more</button>}
  </>
}

/** What a race says when pointed at: its best list and two of its reasons, never its result. */
const about = (x: RewatchRace, kind: Kind) => ({ who: `${race(x.name)} ${x.season}`, side: NAMES[kind], big: `${mark(x[kind]!.score)} of 100`, rows: reasons(x, kind).slice(0, 3).map(w => [w.what, w.figure] as [string, string]), go: 'put it on top' })

const FILTERS: Record<string, { on: (x: RewatchRace) => boolean; title?: (n: number, of: number) => string }> = {
  All: { on: () => true },
  'Open to the end': { on: openToTheEnd, title: (n, of) => `${n} of ${of} races were open to the last laps` },
  Comeback: { on: x => !!x.comeback, title: (n, of) => `In ${n} of ${of} races somebody came back from far behind` },
  Rain: { on: x => x.rain, title: (n, of) => `It rained in ${n} of ${of} races` },
  Masterclass: { on: x => !!x.masterclass, title: (n, of) => `In ${n} of ${of} races one driver was on another level` },
}

/** Every race as a tile, a season a column. */
function Every({ d, on, open }: { d: Rewatch; on: RewatchRace; open: (kind: string, event?: string) => void }) {
  const [filter, setFilter] = useState('All'), f = FILTERS[filter], n = d.races.length, best = Math.round(n / 10)
  const seasons = useMemo(() => [...new Set(d.races.map(x => x.season))].sort((a, b) => a - b).map(season => { const races = d.races.filter(x => x.season === season).sort((a, b) => b.round - a.round); return { season, races, top: races.filter(x => x.place <= best).length } }), [d, best])
  const most = Math.max(...seasons.map(s => s.top)), first = seasons.filter(s => s.top === most).map(s => String(s.season))
  const title = f.title ? f.title(d.races.filter(f.on).length, n) : first.length > 4 ? `${first.length} seasons gave ${most} of the best races` : `${and(first)} gave ${most} of the best races${first.length > 1 ? ' each' : ''}`
  return <Card eyebrow={`${seasons.length} seasons, ${n} races`} title={title} className="upto-1100:[&>.card-head]:grid" actions={<Segments label="Races" options={Object.keys(FILTERS)} value={filter} change={setFilter}/>}
    table={sheet(d.races, { Place: x => x.place, Race: x => x.name, Season: x => x.season, Round: x => x.round, 'Best as a': x => x.kind, 'Thriller (of 100)': x => x.thriller.score, 'Comeback (of 100)': x => x.comeback?.score, 'Masterclass (of 100)': x => x.masterclass?.score, Rain: x => x.rain })}>
    <div className="mt-5.5 grid items-end gap-1 upto-700:gap-0.5" style={{ gridTemplateColumns: `repeat(${seasons.length}, minmax(0, 1fr))` }}>{seasons.map((s, i) => <div key={s.season} className="grid min-w-0 gap-0.75 upto-700:gap-0.5">
      {s.races.map(x => { const kind = (filter === 'Comeback' ? 'comeback' : filter === 'Masterclass' ? 'masterclass' : x.kind) as Kind, lit = f.on(x), v = Math.round((1 - (x.place - 1) / Math.max(1, n - 1)) ** 1.7 * 88)
        return <button key={x.event_key} type="button" disabled={!lit} aria-label={`${x.name} ${x.season}`} aria-pressed={x === on} onClick={() => open(kind, x.event_key)} {...(lit ? tip(about(x, x[kind] ? kind : 'thriller')) : {})}
          style={{ background: x.place <= best ? '#a55bff' : `color-mix(in srgb, #27a08f ${v}%, var(--surface-2))` }}
          className={`block h-3.75 w-full rounded-sm border-0 p-0 transition-opacity duration-200 upto-700:h-2.75 upto-700:rounded-[2.5px] ${lit ? 'cursor-pointer hover:brightness-125' : 'opacity-[.18]'} ${x === on ? 'outline-2 outline-offset-1 outline-ink' : ''}`}/> })}
      <span className={`mt-1.25 justify-self-center text-muted text-[11.5px] tabular-nums whitespace-nowrap upto-700:w-0 upto-700:flex upto-700:justify-center upto-700:text-[10px] ${(s.season - seasons[0].season) % 2 ? 'invisible' : ''} ${i % 5 ? 'upto-700:invisible' : ''}`}><span className="upto-700:hidden">{s.season}</span><span className="hidden upto-700:inline">’{String(s.season).slice(2)}</span></span></div>)}</div>
    <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-muted text-[13px]">{[['#a55bff', 'the best tenth'], ['#27a08f', 'worth it'], ['color-mix(in srgb, #27a08f 12%, var(--surface-2))', 'decided early']].map(([c, t]) => <span key={t} className="flex items-center gap-1.75"><i className="size-3.25 rounded-sm" style={{ background: c }}/>{t}</span>)}</div>
    <Method m={rewatchAll} c={{ races: n }} lead="One tile is one race, the first of the season at the bottom. Click one to put it on top."/>
  </Card>
}
