import { Frames } from '../ui/Frames'
import { useState, type CSSProperties, type ReactNode } from 'react'
import { useSearchParams } from 'react-router'
import { api } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Empty, ErrorState } from '../ui/States'
import { Method, type Note } from '../ui/Method'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { driverColours, teamDisplayName } from '../theme/teamColours'
import { rookieGrid, rookieLists, rookieTypical } from '../methods/drivers'
import { HeatLegend } from './HeatLegend'
import { SearchPicker, type SearchChoice } from './SwapPicker'
import { lapSaid, perLap, signOf, UNITS, type Unit } from './unit'
import { rookiesTable, typicalRookieTable } from './tables'
import type { Rookie, RookieGap, RookieStages, Rookies } from '../api/types/rookies'
import { tip, type TipParts } from '../ui/tip'

/* Every driver's first season, race by race, against an average driver or the teammate. Every figure comes from the API; this
   file only lays them out. */

type From = 1996 | 1980
type Session = 'qualifying' | 'race'
type Against = 'average' | 'teammate'
const FROM = { 1996: 'Since 1996', 1980: '1980–1995' } as const
const SESSION = { qualifying: 'Qualifying', race: 'Race pace' } as const
const AGAINST = { average: 'Average driver', teammate: 'Teammate' } as const
const DEFAULT: Record<From, string[]> = { 1996: ['hamilton', 'max_verstappen', 'antonelli'], 1980: ['senna', 'hakkinen', 'prost'] }
/** The debut seasons shown together in the grid, newest first; the last season is the data's. */
const GROUPS: Record<From, [number, number][]> = { 1996: [[2018, 9999], [2006, 2017], [1996, 2005]], 1980: [[1990, 1995], [1985, 1989], [1980, 1984]] }

/** The answer with every gap in the unit asked for. */
function inUnit(d: Rookies, unit: Unit): Rookies {
  const f = perLap(unit, d.lap_s)
  if (f === 1) return d
  const x = (v: number | null) => v == null ? null : v * f, r = (g: { pct: number; lo: number; hi: number }) => ({ pct: g.pct * f, lo: g.lo * f, hi: g.hi * f })
  return { ...d, stages: d.stages.map(s => ({ ...s, first: s.first * f, middle: s.middle * f, last: s.last * f, change: r(s.change) })), typical: d.typical.map(p => ({ ...p, ...r(p) })),
    rookies: d.rookies.map(k => ({ ...k, gaps: k.gaps.map(g => ({ ...g, pct: g.pct * f, teammate_pct: g.teammate_pct * f })),
      figure: k.figure && { ...k.figure, pct: k.figure.pct * f, range: k.figure.range * f, first: x(k.figure.first), rest: x(k.figure.rest), change_range: x(k.figure.change_range), line: k.figure.line.map(v => v * f) } })) }
}

const words = (s: string) => s === 'race' ? 'race pace' : 'qualifying'
const whom = (a: string) => a === 'average' ? 'an average driver' : 'the teammate'
const sg = (v: number, d = 2) => (Math.abs(v) < .5 * 10 ** -d ? '' : v < 0 ? '−' : '+') + Math.abs(v).toFixed(d)
const off = (v: number, sign: string) => `${Math.abs(v).toFixed(1)}\u00a0${sign} ${v < -.05 ? 'quicker than' : 'off'}`
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const list = (names: string[]) => names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
const gapTip = (g: RookieGap, name: string, sign: string): TipParts => ({ who: name, side: `${g.race} ${g.event_key.slice(0, 4)}`, big: `${sg(g.teammate_pct)} ${sign}`, say: `against ${list(g.teammates)}`,
  foot: [g.pct !== g.teammate_pct && `${sg(g.pct)} ${sign} against an average driver`, g.left_out && `${WHY[g.left_out]}, not counted`].filter(Boolean).join(' · ') })
const WHY: Record<string, string> = { wet: 'wet', unclear: 'weather unclear', apart: 'more than 5 % apart' }

const h3 = 'mb-3 text-[14.5px] font-[650]'
const h3Small = 'ml-2 text-muted text-[12.5px] font-[450] upto-700:ml-0 upto-700:mt-0.5 upto-700:block'
const label = 'text-muted text-[11px] font-bold tracking-[.14em] uppercase'
const stripe = 'flex-none w-1 h-5 rounded-[3px] bg-(color:--series)'

/** History → Compare → Rookies. */
export function RookiesView() {
  const [search, setSearch] = useSearchParams()
  const from: From = search.get('from') === '1980' ? 1980 : 1996
  const session: Session = from === 1996 && search.get('session') === 'race' ? 'race' : 'qualifying'
  const against: Against = from === 1980 || search.get('against') === 'teammate' ? 'teammate' : 'average'
  const state = useApi(signal => api.rookies(from, session, against, signal), [from, session, against])
  const unit: Unit = search.get('unit') === 'seconds' ? 'Seconds' : 'Percent', sign = signOf(unit)
  const set = (changes: Record<string, string | undefined>) => setSearch(q => {
    const next = new URLSearchParams(q)
    for (const [k, v] of Object.entries(changes)) if (v) next.set(k, v); else next.delete(k)
    return next
  }, { replace: true, preventScrollReset: true })
  if (state.status === 'loading') return <Frames of="rookies"/>
  if (state.status === 'error') return state.error.status === 404 ? <Card className="champ-full"><Empty>The rookies are not measured yet.</Empty></Card>
    : <ErrorState message="The rookies could not be loaded." retry={() => location.reload()}/>
  const d = inUnit(state.data, unit), era: From = d.from === 1980 ? 1980 : 1996
  const asked = (search.get('drivers')?.split(',') ?? []).map(id => d.rookies.find(r => r.driver.id === id)).filter(r => r != null)
  const picked = (asked.length ? asked : DEFAULT[era].map(id => d.rookies.find(r => r.driver.id === id)).filter(r => r != null)).slice(0, 3)
  const ids = picked.map(p => p.driver.id)
  const pick = (next: string[]) => set({ drivers: next.join(',') })
  const choices: SearchChoice[] = d.rookies.filter(r => !ids.includes(r.driver.id) && r.gaps.length > 0)
    .map(r => ({ id: r.driver.id, label: r.driver.name, detail: `${teamDisplayName(r.team.name, r.season)} ${r.season}`, last: r.season, current: r.season >= d.to - 1 }))
  return <div className={`gap-(--section-gap) grid grid-cols-[minmax(0,1fr)] mt-6 transition-opacity duration-200 ${state.stale ? 'opacity-60' : ''}`}>
    <Card share={false}>
      <div className="gap-4 flex flex-wrap items-end justify-between">
        <div className="gap-2 grid"><span className={label}>Compare up to three rookies</span>
          <div className="gap-2 flex flex-wrap items-center">
            {tinted(picked).map(({ r, style }) => <span key={r.driver.id} className="tint pl-3.5 pr-2 py-2 gap-2 rounded-[99px] border border-line inline-flex items-center bg-surface text-[14px] font-[650]" style={style}>
              <i className="size-2.5 rounded-full bg-(color:--series)"/>{r.driver.name}<small className="text-muted text-[12.5px] font-medium">{teamDisplayName(r.team.name, r.season)} {r.season}</small>
              {picked.length > 1 && <button type="button" aria-label={`Remove ${r.driver.name}`} className="size-5.5 rounded-full grid place-items-center text-muted cursor-pointer hover:bg-surface-hover hover:text-ink" onClick={() => pick(ids.filter(x => x !== r.driver.id))}>×</button>}
            </span>)}
            {picked.length < 3 && <SearchPicker label="Add a rookie" caption="+ Add a rookie" choices={choices} currentLabel={`Rookies of ${d.to - 1} and ${d.to}`} onChange={id => pick([...ids, id])}/>}
          </div>
        </div>
        <div className="gap-4 flex flex-wrap items-end">
          <Pick name="Rookies from"><Segments label="Rookies from" options={Object.values(FROM).reverse()} value={FROM[from]}
            change={v => set(v === FROM[1980] ? { from: '1980', session: undefined, against: undefined, drivers: undefined } : { from: undefined, drivers: undefined })}/></Pick>
          {from === 1996 ? <>
            <Pick name="Session"><Segments label="Session" options={Object.values(SESSION)} value={SESSION[session]} change={v => set({ session: v === SESSION.race ? 'race' : undefined })}/></Pick>
            <Pick name="Against"><Segments label="Against" options={Object.values(AGAINST)} value={AGAINST[against]} change={v => set({ against: v === AGAINST.teammate ? 'teammate' : undefined })}/></Pick>
          </> : <p className="max-w-[34ch] text-muted text-[12.5px] leading-[1.45]">Qualifying against the teammate only: there are no lap times before 1996.</p>}
          <Pick name="Unit"><Segments label="Unit" options={UNITS} value={unit} change={v => set({ unit: v === 'Seconds' ? 'seconds' : undefined })}/></Pick>
        </div>
      </div>
    </Card>
    <Typical d={d} picked={picked} sign={sign}/>
    <Grid key={d.from} sign={sign} d={d} era={era}/>
    <Lists key={d.from + d.session} d={d} sign={sign}/>
  </div>
}

function Pick({ name, children }: { name: string; children: ReactNode }) {
  return <div className="gap-2 grid justify-items-start"><span className={label}>{name}</span>{children}</div>
}

/** The rookies on the chart with a colour each, apart from one another in both themes. */
function tinted(picked: Rookie[]) {
  const people = picked.map(r => ({ team: r.team.name, season: r.season })), dark = driverColours(people, 'dark'), light = driverColours(people, 'light')
  return picked.map((r, i) => ({ r, style: { '--team-dark': dark[i], '--team-light': light[i] } as CSSProperties }))
}

/** What the figures say: the same rookies at the start and the end of the season, or that nothing is certain. */
function headline(d: Rookies, s: RookieStages | undefined, sign: string) {
  if (!s) return 'The first season, race by race'
  if (s.change.hi < 0) return `Rookies start ${off(s.first, sign)} ${whom(d.against)} in ${words(d.session)} and end ${off(s.last, sign)}`
  return `${d.from === 1980 ? '1980 to 1995: no' : 'No'} clear gain in ${words(d.session)} over the first season`
}

/** The typical rookie through the season, with up to three rookies over it. */
function Typical({ d, picked, sign }: { d: Rookies; picked: Rookie[]; sign: string }) {
  const s = d.stages.find(x => x.session === d.session), other = d.stages.find(x => x.session !== d.session)
  const moved = picked.map(r => ({ r, at: changes(r) })).filter(x => x.at.length > 0)
  const notes: (Note | false)[] = [
    ...moved.map(({ r, at }): Note => [`${r.surname} had more than one teammate`, `${at.map(g => `${list(g.teammates)} from race ${g.number}`).join('; ')}. Marked on the line: a gap to another driver is another comparison.`]),
    picked.some(r => r.starts_before > 0) && ['Races before the first full season', `${list(picked.filter(r => r.starts_before > 0).map(r => `${r.surname} had ${plural(r.starts_before, 'start')} before ${r.season}`))}, so the line starts further along.`],
    ...picked.filter(r => !r.figure).map((r): Note => [`No line for ${r.surname}`, `Too few counted ${d.session === 'race' ? 'races' : 'qualifying sessions'}: ${r.gaps.filter(g => !g.left_out).length}.`]),
    d.session === 'qualifying' && picked.some(r => weak(r.season)) && QUALI_2003,
    d.typical.length > 0 && ['Fewer rookies late in the season', `${d.typical[0].rookies} rookies are measured at the first race and ${d.typical[d.typical.length - 1].rookies} at the ${d.typical[d.typical.length - 1].number}th: seasons used to be shorter, and some drivers lost the seat.`],
  ]
  const stages = s && ([['Races 1 to 3', 'first'], ['Races 4 to 12', 'middle'], ['From race 13', 'last']] as const)
  return <Card eyebrow={`Rookies ${d.from === 1980 ? '1980–1995' : 'since 1996'} · ${words(d.session)}`} title={headline(d, s, sign)} table={typicalRookieTable(d, sign)}>
    {s && stages && <>
      <h3 className={h3}>The typical rookie<small className={h3Small}>the same {s.rookies} rookies all the way through, against {whom(d.against)}</small></h3>
      <div className="mb-6 gap-2 grid grid-cols-3 upto-700:gap-2">{stages.map(([name, k]) => <div key={k} className="px-4 py-3 rounded-2xl border border-line bg-surface upto-700:p-2">
        <small className="block text-muted text-[12.5px] leading-[1.4] upto-700:text-[11px]">{name}</small>
        <b className="my-0.5 block text-[28px] font-light tracking-[-.03em] upto-700:text-[20px]">{sg(s[k]) + '\u00a0' + sign}</b>
        {other && <small className="block text-muted text-[12.5px] leading-[1.4] upto-700:text-[11px]">{words(other.session)}: {sg(other[k]) + '\u00a0' + sign}</small>}
      </div>)}</div></>}
    <Chart d={d} picked={picked} sign={sign}/>
    <p className="mt-2 gap-x-4 gap-y-2 flex flex-wrap text-muted text-[12.5px] [&>span]:inline-flex [&>span]:items-center [&>span]:gap-2">
      <span><i className="w-4 h-0.75 rounded-[2px] bg-ink"/>the typical rookie</span>
      <span><i className="w-4 h-2.75 rounded-[2px] bg-ink opacity-14"/>the middle half of all rookies</span>
      <span><i className="w-4 border-t-2 border-dashed border-t-muted"/>{whom(d.against)}</span>
      <span><i className="size-2.25 rounded-full border-[1.5px] border-muted"/>{d.from === 1980 ? 'more than 5 % apart' : 'wet or unclear'}: shown, not counted</span>
      {moved.length > 0 && <span><i className="size-2.25 rotate-45 border-2 border-muted"/>new teammate</span>}
      {tinted(picked).map(({ r, style }) => <span key={r.driver.id} className="tint hidden! upto-700:inline-flex!" style={style}><i className="w-4 h-0.75 rounded-[2px] bg-(color:--series)"/>{r.surname} {r.season}</span>)}
    </p>
    <Method m={rookieTypical} notes={notes} lead={s && (s.change.hi < 0
      ? `From first to last the middle rookie gains ${Math.abs(s.change.pct).toFixed(2)}\u00a0${sign} (80\u00a0% range ${Math.abs(s.change.hi).toFixed(2)} to ${Math.abs(s.change.lo).toFixed(2)}). ${sign === 's' ? `Seconds on a lap of ${lapSaid(d.lap_s)}, the same for every season.` : '0.1 % is about a tenth of a second a lap.'}`
      : `The middle rookie's change could be anything from ${sg(s.change.lo)} to ${sg(s.change.hi)} ${sign}, so a gain is not certain.`)}/>
  </Card>
}

const weak = (season: number) => season >= 2003 && season <= 2005
const QUALI_2003: Note = ['Qualifying in 2003 to 2005', 'The second session was run on race fuel, so the first one is compared. Where the weather or the format made that unfair there is no gap.']

/** The gaps from which a rookie's teammate is another one, counted sessions only. */
function changes(r: Rookie): RookieGap[] {
  const counted = r.gaps.filter(g => !g.left_out)
  const out = counted.filter((g, i) => i > 0 && g.teammates.join() !== counted[i - 1].teammates.join())
  return out.length ? [counted[0], ...out] : []
}

function Chart({ d, picked, sign }: { d: Rookies; picked: Rookie[]; sign: string }) {
  return <><div className="upto-700:hidden"><Plot d={d} picked={picked} sign={sign}/></div><div className="hidden upto-700:block"><Plot d={d} picked={picked} sign={sign} phone/></div></>
}

function Plot({ d, picked, sign, phone = false }: { d: Rookies; picked: Rookie[]; sign: string; phone?: boolean }) {
  const W = phone ? 380 : 1200, H = phone ? 320 : 400, L = phone ? 40 : 56, R = phone ? 8 : 130, T = 16, B = 40
  const n = Math.max(24, ...picked.map(r => r.last)), lim = d.from === 1980 ? 3.2 : 1.2, ticks = d.from === 1980 ? [-3, -2, -1, 0, 1, 2, 3] : [-1, -.5, 0, .5, 1]
  const X = (i: number) => L + (i - .5) / n * (W - L - R), Y = (v: number) => T + (Math.max(-lim, Math.min(lim, v)) + lim) / (2 * lim) * (H - T - B)
  const path = (p: (readonly [number, number])[]) => p.map(([i, v], k) => `${k ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join('')
  const people = tinted(picked)
  // the names at the right end of the lines, kept apart
  const names = people.filter(p => p.r.figure).map(({ r, style }) => { const f = r.figure!
    return { r, style, x: X(f.line_from + f.line.length - 1), y: Y(f.line[f.line.length - 1]), at: 0 } }).sort((a, b) => a.y - b.y)
  names.forEach((e, i) => { e.at = i ? Math.max(e.y, names[i - 1].at + 17) : e.y })
  return <svg viewBox={`0 0 ${W} ${H}`} className="block w-full h-auto [&_text]:fill-muted [&_text]:text-[12px]" role="img"
    aria-label={`The gap of ${list(picked.map(r => r.driver.name))} and of the typical rookie to ${whom(d.against)}, race by race`}>
    {ticks.map(v => <g key={v}><line x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} className={v ? 'stroke-line' : 'stroke-muted'} strokeDasharray={v ? undefined : '4 4'} opacity={v ? 1 : .7}/>
      <text x={L - 8} y={Y(v) + 4} textAnchor="end">{v ? sg(v, 1) + (phone ? '' : ' ' + sign) : '0'}</text></g>)}
    
    {d.typical.length > 0 && <path d={path(d.typical.map(p => [p.number, p.lo])) + path([...d.typical].reverse().map(p => [p.number, p.hi])).replace('M', 'L') + 'Z'} className="fill-ink" opacity=".1"/>}
    {people.map(({ r, style }) => <g key={r.driver.id} className="tint" style={style}>{r.gaps.map(g =>
      <circle key={g.number} cx={X(g.number)} cy={Y(g.pct)} r={phone ? 2.6 : 4} className={g.left_out ? 'fill-transparent stroke-(color:--series)' : 'fill-(color:--series)'} strokeWidth={g.left_out ? 1.4 : 0} opacity={g.left_out ? .6 : .5} {...tip(gapTip(g, r.driver.name, sign))}/>)}</g>)}
    <path d={path(d.typical.map(p => [p.number, p.pct]))} className="fill-none stroke-ink" strokeWidth="3"/>
    {people.map(({ r, style }) => { const f = r.figure; return f && <g key={r.driver.id} className="tint" style={style}>
      <path d={path(f.line.map((v, k) => [f.line_from + k, v]))} className="fill-none stroke-(color:--series)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"/>
      {changes(r).slice(1).map(g => { const x = X(g.number), y = Y(f.line[g.number - f.line_from])
        return <rect key={g.number} x={x - 4} y={y - 4} width="8" height="8" transform={`rotate(45 ${x} ${y})`} className="fill-canvas stroke-(color:--series)" strokeWidth="2" {...tip(`${r.surname}: against ${list(g.teammates)} from here`)}/> })}
    </g> })}
    {!phone && names.map(e => <g key={e.r.driver.id} className="tint" style={e.style}>
      <line x1={e.x + 5} x2={W - R + 8} y1={e.y} y2={e.at} className="stroke-(color:--series)" opacity=".35"/>
      <text x={W - R + 12} y={e.at + 4} className="[&&]:fill-(color:--series) [&&]:text-[13px] font-bold">{e.r.surname} {e.r.season}</text></g>)}
    <g className="[&>text]:[paint-order:stroke] [&>text]:stroke-canvas [&>text]:stroke-[4px]"><text x={L + 6} y={T + 2}>quicker ↑</text><text x={L + 6} y={H - B - 2}>slower ↓</text></g>
    {Array.from({ length: n }, (_, i) => i + 1).filter(i => !phone || i % 4 === 1).map(i => <text key={i} x={X(i)} y={H - B + 20} textAnchor="middle">{i}</text>)}
    <text x={(L + W - R) / 2} y={H - 3} textAnchor="middle">Grand Prix of the career</text>
  </svg>
}

const heat = (v: number, full: number) => ({ '--h': Math.min(1, Math.abs(v) / full) }) as CSSProperties
const head = 'border-0 [&&]:p-0 [&&]:pb-1.5 [&&]:text-center tracking-normal text-[11px]'

/** Every rookie of a group of seasons, a square per Grand Prix of the career, and the season in three figures. */
function Grid({ d, era, sign }: { d: Rookies; era: From; sign: string }) {
  const groups = GROUPS[era].map(([a, b]) => ({ a, b: Math.min(b, d.to) })), names = groups.map(g => `${g.a}–${String(g.b).slice(2)}`)
  const [at, setAt] = useState(0), g = groups[at], full = era === 1980 ? 2 : 1
  const rows = d.rookies.filter(r => r.season >= g.a && r.season <= g.b && r.gaps.length > 0)
    .sort((a, b) => b.season - a.season || (a.figure?.pct ?? 99) - (b.figure?.pct ?? 99) || a.surname.localeCompare(b.surname))
  const n = Math.max(1, ...rows.map(r => r.last)), races = Array.from({ length: n }, (_, i) => i + 1)
  const best = (k: 'first' | 'rest' | 'pct') => Math.min(...rows.map(r => r.figure?.[k] ?? 99)), top = { first: best('first'), rest: best('rest'), pct: best('pct') }
  const few = rows.filter(r => !r.figure), late = d.late.filter(x => x.season >= g.a && x.season <= g.b)
  const need = d.session === 'race' ? '5 dry races' : era === 1980 ? '8 qualifying sessions' : '8 dry qualifying sessions'
  const notes: (Note | false)[] = [
    late.length > 0 && ['Not listed', `${list(late.map(x => `${x.driver.name} (${x.starts_before} starts before ${x.season})`))}: too many races before the first full season to be a rookie in it.`],
    few.length > 0 && ['No season figure', `${list(few.map(r => `${r.surname} ${r.season}`))}: fewer than ${need} to compare.`],
    rows.some(r => r.figure && r.figure.first == null) && ['No split after five races', 'The first five races and the rest each need three counted gaps.'],
    d.session === 'qualifying' && rows.some(r => weak(r.season)) && QUALI_2003,
    era === 1980 && ['Failed to qualify', 'A Grand Prix a driver tried to qualify for has its square and its number, also when the driver did not make the race.'],
  ]
  const figure = (r: Rookie, k: 'first' | 'rest' | 'pct') => { const v = r.figure?.[k]
    return v == null ? <td className="v-none [&&&]:h-8 [&&]:p-0"/> : <td className={`fl-num v-heat${v > 0 ? ' worse' : ''}${v === top[k] ? ' fl-best' : ''} [&&&]:h-8 [&&&]:text-[13px] [&&&]:font-bold`} style={heat(v, full)}>{sg(v)}</td> }
  return <Card eyebrow={`Race by race · ${words(d.session)}, against ${whom(d.against)}`} title="Every rookie, race by race">
    <div className="mb-3 gap-x-4 gap-y-3 flex flex-wrap items-center justify-between">
      <Segments label="Debut seasons" options={names} value={names[at]} change={v => setAt(names.indexOf(v))}/><HeatLegend worse="slower"/></div>
    <table className="tg-table vt cf-matrix border-separate w-full table-fixed [border-spacing:3px] upto-760:hidden">
      <thead><tr><th className="border-0 p-0 w-40 upto-1100:w-28"><span className="sr-only">Rookie</span></th>{races.map(i => <th key={i} className={head}>{i}</th>)}
        {['First 5', 'After', 'Season'].map(x => <th key={x} className={`${head} w-14 upto-1100:w-11`}>{x}</th>)}</tr></thead>
      <tbody>{rows.map(r => { const gaps = new Map(r.gaps.map(x => [x.number, x]))
        return <tr key={r.driver.id} data-driver={r.driver.id}>
          <td className="tint [&&]:p-0 [&&&]:h-8 [&&&]:w-40 upto-1100:[&&&]:w-28 [&&]:bg-transparent" style={colour(r.team.name, r.season)}><Name r={r}/></td>
          {races.map(i => { const x = gaps.get(i), here = i > r.starts_before && i <= r.last
            return x && !x.left_out ? <td key={i} className={`fl-num v-heat${x.pct > 0 ? ' worse' : ''} [&&&]:h-8 [&&&]:text-[11px] upto-1100:[&&&]:text-[9px]`} style={heat(x.pct, full)} {...tip(gapTip(x, r.driver.name, sign))}>{sg(x.pct, 1).replace('0.', '.')}</td>
              : here ? <td key={i} className="v-none [&&&]:h-8 [&&]:p-0" {...tip(x ? gapTip(x, r.driver.name, sign) : { who: r.driver.name, side: `race ${i}`, why: 'No gap to the teammate was measured.' })}/> : <td key={i} className="[&&&]:h-8 [&&]:p-0 [&&]:bg-transparent"/> })}
          {figure(r, 'first')}{figure(r, 'rest')}{figure(r, 'pct')}
        </tr> })}</tbody>
    </table>
    <ul className="hidden upto-760:block">{rows.map(r => { const gaps = new Map(r.gaps.map(x => [x.number, x]))
      return <li key={r.driver.id} data-driver={r.driver.id} className="tint py-2 border-t border-t-line" style={colour(r.team.name, r.season)}>
        <div className="flex items-center justify-between"><Name r={r}/><b className="text-[13px] tabular-nums">{r.figure ? `${sg(r.figure.pct)} ${sign}` : '–'}</b></div>
        <div className="mt-2 gap-0.5 grid" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>{races.map(i => { const x = gaps.get(i), here = i > r.starts_before && i <= r.last
          return x && !x.left_out ? <i key={i} {...tip(gapTip(x, r.driver.name, sign))} style={heat(x.pct, full)} className={`h-3.5 rounded-[3px] ${x.pct > 0 ? 'bg-[color-mix(in_srgb,var(--worse)_calc(8%_+_var(--h)*46%),var(--surface-2))]' : 'bg-[color-mix(in_srgb,var(--better)_calc(8%_+_var(--h)*46%),var(--surface-2))]'}`}/>
            : <i key={i} className={`h-3.5 rounded-[3px] ${here ? 'bg-[repeating-linear-gradient(135deg,var(--line)_0_3px,transparent_3px_6px)]' : ''}`}/> })}</div>
      </li> })}</ul>
    <Method m={rookieGrid} notes={notes} lead={`One square per Grand Prix of the career, in ${sign === 's' ? `seconds on a lap of ${lapSaid(d.lap_s)}` : '% of lap time'}. A rookie with earlier races starts further along.`}/>
  </Card>
}

function Name({ r }: { r: Rookie }) {
  return <span className="gap-2 flex items-center min-w-0 text-[13.5px] font-[650] upto-1100:text-[12.5px]" {...tip(`${r.driver.name}, ${teamDisplayName(r.team.name, r.season)} ${r.season}`)}>
    <i className={stripe}/><span className="truncate">{r.surname}</span><small className="text-muted text-[12px] font-medium">{r.season}</small></span>
}

const row = 'gap-3 grid grid-cols-[176px_minmax(0,1fr)_56px] items-center tabular-nums upto-700:grid-cols-[128px_minmax(0,1fr)_48px] upto-700:gap-2'
const two = 'gap-12 grid grid-cols-2 items-start upto-1100:grid-cols-[minmax(0,1fr)] upto-1100:gap-8'
type Figured = Rookie & { figure: NonNullable<Rookie['figure']> }
type Split = Figured & { figure: { first: number; rest: number } }

/** The rookies who clearly gained after five races, all of them, and as many of the quickest first seasons beside them. */
function Lists({ d, sign }: { d: Rookies; sign: string }) {
  const [all, setAll] = useState(false)
  const placed = d.rookies.filter((r): r is Figured => r.figure != null).sort((a, b) => a.figure.pct - b.figure.pct)
  const split = placed.filter((r): r is Split => r.figure.first != null && r.figure.rest != null)
  const gained = split.filter(r => r.figure.clear === 'gained').sort((a, b) => (a.figure.rest - a.figure.first) - (b.figure.rest - b.figure.first)), lost = split.filter(r => r.figure.clear === 'lost').length
  const shown = gained.length || 12, quick = all ? placed : placed.slice(0, shown)
  const a = scale(quick.flatMap(r => [r.figure.pct - r.figure.range, r.figure.pct + r.figure.range])), b = scale(gained.flatMap(r => [r.figure.first, r.figure.rest]))
  const axis = (at: (v: number) => number, last: string) => <div className={`${row} min-h-6 text-muted text-[11.5px]`}><span/><span className="relative h-4"><span className="absolute transform-[translateX(-50%)] whitespace-nowrap" style={{ left: `${Math.max(14, Math.min(86, at(0)))}%` }}>{whom(d.against)}</span></span><span className="text-right">{last}</span></div>
  const zero = (at: (v: number) => number) => <span className="inset-y-0 absolute border-l border-l-line" style={{ left: `${at(0)}%` }}/>
  const button = 'mt-3 text-[13px] font-[650] cursor-pointer hover:underline'
  const line = `tint ${row} min-h-9.5 border-t border-t-line text-[13.5px]`
  return <Card eyebrow={`First seasons · ${words(d.session)}`} title="Who was quickest, and who learned fastest" table={rookiesTable(d, sign)}>
    <div className={two}>
      <section>
        <h3 className={h3}>Quickest over the season<small className={h3Small}>the bar is the range it could really be</small></h3>
        {axis(a, sign)}
        {quick.map(r => { const f = r.figure
          return <div key={r.driver.id} data-driver={r.driver.id} className={line} style={colour(r.team.name, r.season)} {...tip({ who: r.driver.name, side: `${r.season} · ${f.counted} sessions`, big: `${sg(f.pct)} ${sign}`, say: 'against an average driver', range: { at: f.pct, lo: f.pct - f.range, hi: f.pct + f.range }, foot: `80 % range: ${sg(f.pct - f.range)} to ${sg(f.pct + f.range)} ${sign}` })}><Name r={r}/>
            <span className="relative h-5">{zero(a)}<i className="top-2 absolute h-1 rounded-[2px] bg-(color:--series) opacity-40" style={{ left: `${a(f.pct - f.range)}%`, width: `${a(f.pct + f.range) - a(f.pct - f.range)}%` }}/>
              <i className="top-[50%] absolute size-2.5 rounded-circle bg-(color:--series) [translate:-50%_-50%]" style={{ left: `${a(f.pct)}%` }}/></span><b className="text-right">{sg(f.pct)}</b></div> })}
        {placed.length > shown && <button type="button" className={button} aria-expanded={all} onClick={() => setAll(!all)}>{all ? `Only the first ${shown} ↑` : `The other ${placed.length - shown} rookies ↓`}</button>}
      </section>
      <section>
        <h3 className={h3}>Most gained after five races<small className={h3Small}>○ first five races, ● the rest of the season</small></h3>
        {gained.length ? axis(b, `Gain, ${sign}`) : <Empty>No rookie's gain is larger than its range.</Empty>}
        {gained.map(r => { const f = r.figure
          return <div key={r.driver.id} data-driver={r.driver.id} className={line} style={colour(r.team.name, r.season)} {...tip({ who: r.driver.name, side: String(r.season), steps: [[`${sg(f.first)} ${sign}`, 'first five races'], [`${sg(f.rest)} ${sign}`, 'after']] })}><Name r={r}/>
            <span className="relative h-5">{zero(b)}<i className="top-2 absolute h-1 rounded-[2px] bg-better opacity-40" style={{ left: `${b(f.rest)}%`, width: `${b(f.first) - b(f.rest)}%` }}/>
              <i className="top-[50%] absolute size-2.5 rounded-circle border-2 border-muted bg-canvas [translate:-50%_-50%]" style={{ left: `${b(f.first)}%` }}/>
              <i className="top-[50%] absolute size-2.5 rounded-circle bg-(color:--series) [translate:-50%_-50%]" style={{ left: `${b(f.rest)}%` }}/></span><b className="text-right">{(f.first - f.rest).toFixed(2)}</b></div> })}
      </section>
    </div>
    <Method m={rookieLists} lead={`Of ${split.length} rookies, ${gained.length} clearly gained after five races and ${lost} clearly fell back; for the rest the change is too small to be sure.`}/>
  </Card>
}

/** Places values on a line from 0 to 100, always with zero on it. */
function scale(values: number[]) {
  const lo = Math.min(0, ...values), hi = Math.max(0, ...values), span = hi - lo || 1
  return (v: number) => (v - lo) / span * 100
}
