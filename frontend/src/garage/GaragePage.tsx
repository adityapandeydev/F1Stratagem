import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Link } from 'react-router'
import { count, ordinal } from '../analysis/Tyre'
import { getJson } from '../api/client'
import type { GarageSide, GarageWeekend } from '../api/types/garage-side'
import { useApi } from '../api/useApi'
import { useAccount } from '../account/account'
import { colour, fmt } from '../championship/standings'
import { myGarage } from '../methods/history'
import { Drawing as PageDrawing, type DrawingId } from '../nav/Drawings'
import { teamDisplayName } from '../theme/teamColours'
import { Card } from '../ui/Card'
import { CarTop, OUTSIDE, type Lit } from '../ui/CarTop'
import { Dialog } from '../ui/InfoDialog'
import { Method } from '../ui/Method'
import { usePhone } from '../ui/phone'
import { ErrorState, Loading } from '../ui/States'
import { tip } from '../ui/tip'
import { useTitle } from '../ui/title'
import { useNextWeekend, type NextWeekend } from '../weekend/calendar'
import { sidePath, useGarage, type Side } from './garage'
import { Picker } from './Picker'

const GOLD = 'text-[#e0a92e] light:text-[#9a6a00]'
const THIN = 'font-[200] tracking-[-.045em] leading-[.9] tabular-nums'
const BUTTON = 'px-3.5 h-8.75 rounded-pill border border-line bg-surface-2 inline-flex items-center text-[12.5px] font-[650] whitespace-nowrap cursor-pointer transition-[background-color] hover:bg-surface-hover'

/** One half as the page shows it: what the server knows, the name people use, and its colour. */
type Half = { side: Side; s: GarageSide; name: string; tint: CSSProperties }
const halfOf = (side: Side, s: GarageSide): Half => side === 'driver' ? { side, s, name: s.family_name || s.name, tint: colour(s.team?.name, s.season) }
  : { side, s, name: teamDisplayName(s.name, s.season), tint: colour(s.name, s.season) }
const MEASURED = 2018, GRAPH = 1996
const and = (names: string[]) => names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] ?? ''
const surnames = (s: GarageSide) => and(s.drivers.map(d => d.name.split(' ').slice(1).join(' ') || d.name))
const inSeason = (s: GarageSide) => s.points === 0 ? `no points in ${s.season}` : s.position != null ? `${ordinal(s.position)} in ${s.season} with ${fmt(s.points ?? 0)} ${s.points === 1 ? 'point' : 'points'}`
  : s.points != null ? `${fmt(s.points)} ${s.points === 1 ? 'point' : 'points'} in ${s.season}` : `last raced in ${s.season}`

/** My garage: the picked driver and team, their season, the next race and what they did there. */
export function GaragePage() {
  const { driver, team } = useGarage(), next = useNextWeekend(), account = useAccount()
  useTitle('My garage')
  const circuit = next?.weekend.circuit.id, ready = next !== undefined
  const data = useApi(async signal => {
    if (!ready) return new Promise<never>(() => {})
    const [d, t] = await Promise.all([driver && getJson<GarageSide>(sidePath('driver', driver.id, circuit), signal), team && getJson<GarageSide>(sidePath('team', team.id, circuit), signal)])
    return [d && halfOf('driver', d), t && halfOf('team', t)] as const
  }, [driver?.id, team?.id, circuit, ready])
  // the choice stays open until the reader closes it, also after the first of the two
  const [choosing, setChoosing] = useState(false), empty = !driver && !team
  useEffect(() => { if (empty && account.status !== 'loading') setChoosing(true) }, [empty, account.status])
  const [change, setChange] = useState<Side | null>(null)

  const both = data.status === 'ok' ? data.data : null, halves = both ? both.filter(h => h != null) : []
  const current = halves[0]?.s.current_season, last = halves.find(h => h.s.season === current)?.s.weekends.at(-1)
  return <main className="championship" aria-labelledby="garage-title">
    <header className="champ-heading"><div>
      <p className="eyebrow">{last ? `After the ${last.race}` : 'Your driver and your team'}</p>
      <h1 id="garage-title">My garage</h1></div></header>
    {empty || choosing ? <Card eyebrow="Your driver and your team" title="Who is in your garage?" share={false}
        actions={empty ? undefined : <button type="button" className={BUTTON} onClick={() => setChoosing(false)}>Show my garage</button>}>
        <p className="-mt-2 mb-5 max-w-160 text-muted text-[14px] leading-[1.5]">Pick a driver, a team or both. This page then follows them: their season, the next race and what they did there.</p><Picker/></Card>
      : data.status === 'error' ? <Card share={false}><ErrorState message={data.error.message}/></Card>
      : !both ? <Card share={false}><Loading/></Card>
      : <>
        <div className="grid grid-cols-2 upto-700:grid-cols-1 rounded-[30px] overflow-hidden border border-line shadow-(--card-shadow)">
          <Bay side="driver" half={both[0]} change={() => setChange('driver')}/><Bay side="team" half={both[1]} change={() => setChange('team')}/></div>
        <NextRace next={next ?? null} halves={halves}/>
        <SeasonCard halves={halves}/>
        <div className={`gap-(--section-gap) grid ${halves.length > 1 ? 'grid-cols-2 upto-860:grid-cols-1' : ''}`}>{halves.map(h => <Years key={h.side} h={h}/>)}</div>
        <Doors halves={halves} current={current ?? 0}/>
      </>}
    {change && <Dialog title={change === 'driver' ? 'My driver' : 'My team'} eyebrow="My garage" size="w-[min(680px,calc(100%_-_24px))] max-h-[min(84vh,820px)]" onClose={() => setChange(null)}><Picker only={change}/></Dialog>}
  </main>
}

// how brightly each part of the team's car shines
const BRIGHT: Record<string, number> = { floor: .12, diffuser: .2, sidepod: .45, engine_cover: .62, nose: .8, front_wing: .85, rear_wing: .9 }
const LIT = new Map<string, Lit>(OUTSIDE.map(z => [z.id, { colour: 'var(--series)', strength: BRIGHT[z.id] ?? .4, value: '' }]))

function Bay({ side, half, change }: { side: Side; half: Half | null; change: () => void }) {
  const word = side === 'driver' ? 'driver' : 'team', edge = side === 'team' ? 'border-l border-line upto-700:border-l-0 upto-700:border-t' : ''
  if (!half) return <section className={`p-8 min-h-113 upto-700:min-h-60 grid place-items-center text-center bg-(image:--glass) ${edge}`}><div>
    <p className="eyebrow">My {word}</p><p className="mt-3 mb-4 text-muted text-[15px]">This half is empty.</p><button type="button" className={BUTTON} onClick={change}>Pick a {word}</button></div></section>
  const { s, name, tint } = half, driver = side === 'driver'
  const line = driver ? [s.team && teamDisplayName(s.team.name, s.season), s.number && `number ${s.number}`, inSeason(s)] : [inSeason(s), surnames(s)]
  const stats: [number, string][] = [[s.wins, 'wins'], [s.podiums, 'podiums'], [s.poles, 'poles'], [s.titles, 'titles']]
  return <section aria-label={`My ${word}: ${name}`} style={tint} className={`tint isolate relative overflow-hidden px-8 pt-7.5 pb-6.5 min-h-113 flex flex-col upto-700:min-h-93 upto-700:px-5 upto-700:pt-5.5 upto-700:pb-4.5 ${edge}
      bg-[radial-gradient(90%_62%_at_50%_100%,color-mix(in_srgb,var(--series)_42%,transparent),transparent_72%),radial-gradient(70%_40%_at_50%_0,color-mix(in_srgb,var(--series)_20%,transparent),transparent_75%),var(--glass)]`}>
    <span aria-hidden="true" className="absolute top-0 inset-x-[22%] h-[3px] rounded-b-sm bg-[color-mix(in_srgb,var(--series)_45%,#fff)] shadow-[0_0_26px_5px_color-mix(in_srgb,var(--series)_75%,transparent),0_0_90px_24px_color-mix(in_srgb,var(--series)_40%,transparent)]"/>
    <span aria-hidden="true" className="absolute -z-1 inset-x-0 bottom-0 h-[46%] opacity-50 [transform:perspective(300px)_rotateX(48deg)] origin-bottom [mask-image:linear-gradient(transparent,#000)] bg-[linear-gradient(90deg,transparent_78px,color-mix(in_srgb,var(--series)_40%,transparent)_0)] bg-size-[79px_100%]"/>
    <div className="flex items-start justify-between"><p className="eyebrow">My {word}</p><button type="button" className={BUTTON} aria-label={`Change my ${word}`} onClick={change}>Change</button></div>
    <h2 className="mt-1.5 text-[clamp(34px,3.6vw,52px)] font-[760] tracking-[-.045em] leading-[.98]">{driver && s.given_name ? <>{s.given_name}<br/>{s.family_name}</> : name}</h2>
    <p className="mt-2 max-w-[calc(100%_-_8px)] text-muted text-[14.5px] leading-[1.45] upto-700:max-w-60">{line.filter(Boolean).join(' · ')}</p>
    {driver ? s.number && <span aria-hidden="true" className={`absolute -z-1 right-8.5 top-18 text-[clamp(170px,20vw,290px)] text-transparent [-webkit-text-stroke:2.2px_color-mix(in_srgb,var(--series)_82%,#fff)] light:[-webkit-text-stroke-color:var(--series)] drop-shadow-[0_0_22px_var(--series)] light:drop-shadow-none upto-700:right-3.5 upto-700:text-[150px] ${THIN} [&&]:tracking-[-.08em]`}>{s.number}</span>
      : <div className="mt-4 mb-5 mx-auto w-full max-w-125"><CarTop bare zones={OUTSIDE} lit={LIT} label={`A ${name} car from above, in the colour of the team`}/></div>}
    <dl className="mt-auto pt-4 grid grid-cols-4 border-t border-[color-mix(in_srgb,var(--series)_35%,var(--line))]">{stats.map(([n, label]) => <div key={label} className="flex flex-col-reverse"><dt className="text-muted text-[12.5px]">{n === 1 ? label.replace(/s$/, '') : label}</dt>
      <dd className={`mb-1 text-[42px] upto-700:text-[32px] ${THIN}`}>{n}</dd></div>)}</dl>
  </section>
}

/** The outline of a circuit, as large as its place allows: F1DB's drawings have a margin that differs from one to the next. */
function Outline({ id, name }: { id: string; name: string }) {
  const svg = useApi(signal => fetch(`/circuits/f1db/${id}.svg`, { signal }).then(r => r.ok ? r.text() : ''), [id]), group = useRef<SVGGElement>(null), [box, setBox] = useState('0 0 500 500')
  const lines = svg.status === 'ok' ? [...new DOMParser().parseFromString(svg.data, 'image/svg+xml').querySelectorAll('path')].map(p => p.getAttribute('d') ?? '') : []
  useEffect(() => { const b = group.current?.getBBox(); if (b?.width) setBox([b.x - 14, b.y - 14, b.width + 28, b.height + 28].join(' ')) }, [lines.join()])
  return <svg viewBox={box} role="img" aria-label={name} className="block w-full h-47.5 fill-none stroke-[#a3aaff] light:stroke-[#4b55e0] [stroke-width:7] [stroke-linejoin:round] [&>g]:drop-shadow-[0_0_10px_#4b55ff] light:[&>g]:drop-shadow-none"><g ref={group}>{lines.map((d, i) => <path key={i} d={d}/>)}</g></svg>
}

const OUTCOME: Record<string, string> = { out: 'did not finish', disqualified: 'disqualified' }
const placed = (w: GarageWeekend) => w.outcome === 'disqualified' ? 'dsq' : w.outcome === 'out' || w.place == null ? 'out' : String(w.place)
const VISITS = 7

function NextRace({ next, halves }: { next: NextWeekend | null; halves: Half[] }) {
  if (!next) return <Card eyebrow="Next race" title="The next race is not known yet" share={false}><p className="text-muted text-[14px]">It stands here once the next calendar is out.</p></Card>
  const { weekend } = next, date = new Date(weekend.date + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
  return <Card eyebrow={`Next race · ${date}`} title={`${weekend.name}, and what ${halves.length > 1 ? 'they' : halves[0].name} did there`} actions={<Link to="/" className={BUTTON}>The weekend page</Link>}>
    <div className={`gap-6.5 grid items-start upto-860:grid-cols-1 ${halves.length > 1 ? 'grid-cols-[minmax(0,1fr)_minmax(240px,.8fr)_minmax(0,1fr)]' : 'grid-cols-[minmax(0,1fr)_minmax(240px,1fr)]'}`}>
      {halves.map((h, i) => <There key={h.side} h={h} right={i > 0}/>)}
      {weekend.circuit.drawing && <div className={`upto-860:order-first ${halves.length > 1 ? 'min-[861px]:col-start-2 min-[861px]:row-start-1' : ''}`}><Outline id={weekend.circuit.drawing} name={weekend.circuit.name}/></div>}
    </div>
    <Method m={myGarage}/>
  </Card>
}

function There({ h, right }: { h: Half; right: boolean }) {
  const at = h.s.circuit, visits = at?.visits.slice(-VISITS) ?? [], sums: [number, string][] = at ? [[at.wins, at.wins === 1 ? 'win' : 'wins'], [at.podiums, at.podiums === 1 ? 'podium' : 'podiums'], [at.races, at.races === 1 ? 'race' : 'races']] : []
  return <div style={h.tint} className={`tint min-w-0 ${right ? 'min-[861px]:text-right min-[861px]:col-start-3 min-[861px]:row-start-1' : ''}`}>
    <p className="text-[16px] font-bold">{h.name}{h.side === 'team' && at?.races ? ', best car' : ''}</p>
    {!at?.races ? <p className="mt-3 text-muted text-[14px]">Has not raced on this circuit.</p> : <>
      <p className={`mt-2 mb-3.5 gap-x-4.5 gap-y-1 flex flex-wrap items-baseline ${right ? 'min-[861px]:justify-end' : ''}`}>{sums.map(([n, word]) => <span key={word}><b className={`text-[44px] ${THIN}`}>{n}</b> <span className="text-muted text-[13px]">{word}</span></span>)}</p>
      <ol className="gap-1.25 grid grid-cols-7 text-center [&&]:list-none">{visits.map(v => { const won = v.outcome === 'won'
        return <li key={v.event_key} className={right && visits.length < VISITS ? 'min-[861px]:first:col-start-(--from)' : ''} style={{ '--from': VISITS - visits.length + 1 } as CSSProperties}><Link to={`/history/seasons/${v.season}/${v.round}`} {...tip({ who: `${v.race.replace('Grand Prix', 'GP')} ${v.season}`, big: placed(v) === String(v.place) ? `P${v.place}` : undefined, say: OUTCOME[v.outcome] ?? `${fmt(v.points)} ${v.points === 1 ? 'point' : 'points'} that weekend` })}
          className={`pt-2 pb-1.5 block rounded-[9px] border transition-[filter] hover:brightness-115 ${won ? 'border-transparent text-[#201500] bg-[linear-gradient(170deg,#f0c04c,#b47d12)]' : v.outcome === 'podium' ? 'border-line bg-[color-mix(in_srgb,var(--series)_45%,var(--surface-2))]' : 'border-line bg-surface-2'}`}>
          <b className="block text-[17px] font-[650] leading-[1.15]">{placed(v)}</b><small className={`text-[10.5px] ${won ? 'text-[#3b2a05]' : v.outcome === 'podium' ? 'text-ink-70' : 'text-muted'}`}>{v.season}</small></Link></li> })}</ol>
      {at.races > VISITS && <p className="mt-2 text-quiet text-[12px]">Their last seven races here</p>}</>}
  </div>
}

/** The points of every weekend: the driver's up, the team's down, on one scale. */
function Strip({ up, down }: { up?: Half; down?: Half }) {
  const phone = usePhone(), at = new Map<string, { w: GarageWeekend; up?: GarageWeekend; down?: GarageWeekend }>()
  for (const [key, h] of [['up', up], ['down', down]] as const) for (const w of h?.s.weekends ?? []) at.set(w.event_key, { ...(at.get(w.event_key) ?? { w }), [key]: w })
  const all = [...at.values()].sort((a, b) => a.w.round - b.w.round), most = (key: 'up' | 'down') => Math.max(1, ...all.map(c => c[key]?.points ?? 0))
  const scale = Math.min(3.7, 178 / most('up'), 178 / most('down')), tall = (key: 'up' | 'down') => Math.max(26, most(key) * scale + 24)
  const lines = phone && all.length > 12 ? [all.slice(0, Math.ceil(all.length / 2)), all.slice(Math.ceil(all.length / 2))] : [all]
  const bar = (v: GarageWeekend | undefined, h: Half, key: 'up' | 'down') => <span style={{ ...h.tint, height: tall(key) }} className={`tint w-full gap-1.5 flex flex-col items-center ${key === 'up' ? 'justify-end' : 'flex-col-reverse justify-end'}`}>
    <span className={`text-[12.5px] leading-none tabular-nums ${!v ? 'text-quiet' : key === 'up' && h.side === 'driver' && v.outcome === 'won' ? GOLD + ' font-[760]' : h.side === 'driver' && placed(v) !== String(v.place) ? 'text-quiet' : 'font-semibold'}`}>{!v ? '–' : h.side === 'team' ? fmt(v.points) : placed(v) === String(v.place) ? `P${v.place}` : placed(v)}</span>
    <span className={`relative w-full overflow-hidden rounded-[7px] ${key === 'up' ? 'origin-bottom bg-[linear-gradient(var(--series),color-mix(in_srgb,var(--series)_25%,transparent))]' : 'origin-top bg-[linear-gradient(0deg,var(--series),color-mix(in_srgb,var(--series)_25%,transparent))]'} animate-[garage-grow_.6s_ease-out_both] motion-reduce:animate-none`}
      style={{ height: v ? Math.max(3, v.points * scale) : 0 }}>{v?.outcome === 'won' && <i className={`absolute inset-x-0 h-1 bg-[#e0a92e] ${key === 'up' ? 'top-0' : 'bottom-0'}`}/>}</span></span>
  const row = (h: Half, v?: GarageWeekend) => [h.name, !v ? 'did not race' : `${fmt(v.points)} ${v.points === 1 ? 'point' : 'points'} · ${OUTCOME[v.outcome] ?? `P${v.place}`}`] as const
  return <div className="gap-6 grid">{lines.map((line, k) => <ol key={k} className="grid justify-center [&&]:list-none" style={{ gridTemplateColumns: `repeat(${lines[0].length}, minmax(0, 72px))` }}>{line.map(c => <li key={c.w.event_key}>
    <Link to={`/history/seasons/${c.w.season}/${c.w.round}`} className="px-[13%] block rounded-lg transition-[background-color] hover:bg-surface-hover" {...tip({ who: c.w.race.replace('Grand Prix', 'GP'), rows: [up && row(up, c.up), down && row(down, c.down)].filter(r => r != null) })}>
      {up && bar(c.up, up, 'up')}<span className="my-2 -mx-2 block text-center text-muted text-[11px] leading-none">{c.w.code}</span>{down && bar(c.down, down, 'down')}</Link></li>)}</ol>)}</div>
}

const Key = ({ h, children }: { h: Half; children: ReactNode }) => <span style={h.tint} className="tint chip [&&]:text-ink"><i className="self-center size-2.5 rounded-[4px] bg-(--series)" aria-hidden="true"/>{children}</span>
function SeasonCard({ halves }: { halves: Half[] }) {
  const driver = halves.find(h => h.side === 'driver'), team = halves.find(h => h.side === 'team'), one = !driver || !team || driver.s.season === team.s.season
  const y = halves[0].s.season
  return <Card eyebrow={`${one ? y : 'Their latest seasons'} · points of every weekend, sprints included`} title="The season, race by race"
    actions={<>{driver && <Key h={driver}>{driver.name}, with the place taken</Key>}{team && <Key h={team}>{team.name}, all cars</Key>}</>}>
    {one ? <Strip up={driver ?? team} down={driver ? team : undefined}/> : halves.map((h, i) => <div key={h.side} className={i ? 'mt-6 pt-5 border-t border-line' : ''}><p className="mb-1 text-[15px] font-[680]">{h.name} in {h.s.season}</p><Strip up={h}/></div>)}
    <Method m={myGarage}/>
  </Card>
}

function Years({ h }: { h: Half }) {
  const list = h.s.years, from = list[0]?.season ?? 0, to = list.at(-1)?.season ?? 0, all = Array.from({ length: to - from + 1 }, (_, i) => list.find(x => x.season === from + i) ?? { season: from + i, wins: -1, champion: false })
  const top = Math.max(1, ...all.map(x => x.wins)), few = all.length <= 20, best = all.find(x => x.wins === top)
  return <Card eyebrow={`My ${h.side} · wins per season, gold: champion`} title={`${h.s.wins ? count(h.s.wins, 'win') : 'No wins'} in ${count(list.length, 'season')}`}>
    <ol style={{ ...h.tint, gridTemplateColumns: `repeat(${all.length}, minmax(0, 46px))` }} className="tint pt-2 grid justify-center [&&]:list-none">{all.map(x => <li key={x.season} className="px-[12%] text-center" {...tip({ who: String(x.season), big: x.wins < 0 ? undefined : String(x.wins), say: x.wins < 0 ? 'did not race' : x.wins === 1 ? 'win' : 'wins', foot: x.champion ? 'World champion' : undefined })}>
      <span className="h-38 flex flex-col justify-end items-center">{x.wins > 0 && (few || x === best) && <b className="mb-1.5 text-[12px] font-[650] leading-none whitespace-nowrap">{x.wins}</b>}
        {x.wins >= 0 && <i className={`w-full origin-bottom bg-(--series) animate-[garage-grow_.6s_ease-out_both] motion-reduce:animate-none ${few ? 'rounded-md' : 'rounded-[2px]'} ${x.wins ? '' : 'opacity-35'}`} style={{ height: x.wins ? 10 + x.wins / top * 104 : 5 }}/>}</span>
      <i className={`mt-1.25 block h-1 rounded-xs ${x.champion ? 'bg-[#e0a92e]' : ''}`}/>
      <small className="mt-2.5 h-4 flex justify-center text-muted text-[11px] whitespace-nowrap">{few ? `’${String(x.season).slice(2)}` : x.season % 10 === 0 ? x.season : ''}</small></li>)}</ol>
    <Method m={myGarage}/>
  </Card>
}

type Door = { id: DrawingId; name: string; sub: string; to: string }
function Doors({ halves, current }: { halves: Half[]; current: number }) {
  const doors = halves.flatMap(({ side, s, name }): Door[] => { const y = s.season
    return side === 'driver' ? [
      { id: 'careers', name: `Career of ${name}`, sub: 'Their cars, their field, their best years', to: `/history/drivers/${s.id}` },
      ...(y >= MEASURED ? [{ id: 'teammates', name: `${name} and their teammate`, sub: `Qualifying, race and points in ${y}`, to: `/analysis/${y}/teammates` }, { id: 'laps', name: 'Lap explorer', sub: `Opens on a lap of ${name}`, to: `/laps?${y === current ? '' : `y=${y}&`}driver=${s.id}` }] as Door[]
        : [...(y >= GRAPH ? [{ id: 'across-eras', name: `${name} across eras`, sub: 'Beside any driver since 1996', to: `/history/across-eras?a=${s.id}` }] : []), { id: 'season-ratings', name: 'Ratings of all time', sub: 'Every driver since 1950', to: '/ratings/all-time' }] as Door[])]
      : [...(y >= MEASURED ? [{ id: 'car-profile', name: 'Car profile', sub: `${name} and the others on straights and in corners`, to: `/analysis/${y}/car-profile` }, { id: 'race-pace', name: 'Race pace', sub: `${name} and the others with traffic taken out`, to: `/analysis/${y}/race-pace` }] as Door[] : [])] })
  const driver = halves.find(h => h.side === 'driver')?.s, team = halves.find(h => h.side === 'team')
  if (driver && driver.season >= MEASURED) doors.push({ id: 'season-ratings', name: 'Ratings', sub: `Every driver of ${driver.season}`, to: `/ratings/${driver.season}` })
  if (team && doors.length < 6) doors.push({ id: 'constructors', name: `${team.name} among all teams`, sub: 'Every constructor since 1950', to: `/history/constructors?q=${encodeURIComponent(team.s.name)}` })
  return <Card eyebrow="More about them" title="Where to read on" share={false}><div className="gap-2.5 grid grid-cols-3 upto-1100:grid-cols-2 upto-700:grid-cols-1">{doors.map(d => <Link key={d.to} to={d.to} className="py-2.5 pl-2.5 pr-3.5 gap-3.5 flex items-center rounded-2xl border border-line bg-surface-2 transition-[background-color] hover:bg-surface-hover">
    <span className="flex-none w-17 h-11.5 rounded-[10px] border border-line grid place-items-center bg-canvas"><PageDrawing id={d.id} className="w-15 h-10"/></span>
    <span className="min-w-0"><b className="block text-[15px] font-[660]">{d.name}</b><span className="text-muted text-[12.5px]">{d.sub}</span></span></Link>)}</div></Card>
}
