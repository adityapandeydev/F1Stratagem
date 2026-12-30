import { useMemo, useState } from 'react'
import { TEAM_TONE } from '../analysis/picked'
import { recordWall } from '../methods/history'
import { sheet } from '../share/sheet'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { tip } from '../ui/tip'
import { about, detail, figure, inWords, named, outOf, tint, type Entry, type Kind } from './figures'

/** Tiles shown before all are asked for. */
const FIRST = 12
const plainly = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** Every record as a tile: its figure, who holds it, and under them who held it when. A tile opens the record in the card above. */
export function Wall({ kind, records, open, choose }: { kind: Kind; records: Entry[]; open: string; choose: (id: string) => void }) {
  const [group, setGroup] = useState('All'), [more, setMore] = useState(false), [query, setQuery] = useState('')
  const groups = useMemo(() => ['All', ...ORDER.filter(g => records.some(r => r.group === g))], [records])
  const q = plainly(query.trim()), found = records.filter(r => (group === 'All' || r.group === group) && (!q || [r.title, r.group, named(kind, r.holder.person)].some(x => plainly(x).includes(q))))
  // the first ones, and the one that is open; all of them on demand
  const shown = more || group !== 'All' || q ? found : found.filter((r, i) => i < FIRST || r.id === open)
  return <Card eyebrow="Every record" title={`${records.length} records, each opens above`} className="upto-700:[&>.card-head]:grid"
    actions={<input type="search" aria-label="Search a record or a name" placeholder="Search a record or a name" value={query} onChange={e => setQuery(e.target.value)}
      className="px-4.5 rounded-pill border border-line w-62 h-9.5 bg-surface text-ink text-[13px] [outline:none] transition-[border-color] duration-200 focus:border-[color-mix(in_srgb,var(--text)_35%,var(--line))] focus-visible:[outline:2px_solid_#aab3ff] upto-700:w-full"/>}
    table={sheet(found, { Record: r => r.title, Group: r => r.group, Holder: r => named(kind, r.holder.person), Figure: r => inWords(r.unit, r.holder.value), With: r => detail(kind, r), 'Held since': r => `${r.since.name} ${r.since.season}`, 'Second source': r => r.second ? `${named(kind, r.second.person)} ${inWords(r.unit, r.second.value)}` : null })}>
    <div role="group" aria-label="Kind of record" className="mb-4.5 gap-2 flex flex-wrap upto-700:flex-nowrap upto-700:overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">{groups.map(g =>
      <button key={g} type="button" aria-pressed={g === group} onClick={() => setGroup(g)} className="px-3.75 py-2 rounded-pill border border-line flex-none bg-transparent text-muted text-[13px] font-[650] whitespace-nowrap cursor-pointer transition-[background,color] duration-200 hover:text-ink hover:bg-surface aria-pressed:bg-(image:--tab-ink) aria-pressed:text-tab-ink-text aria-pressed:border-transparent">{g}</button>)}</div>
    <div className="gap-3.5 grid grid-cols-4 upto-1280:grid-cols-3 upto-900:grid-cols-2 upto-700:gap-2.5">{shown.map(r => { const [big, small] = figure(r.unit, r.holder.value), on = r.id === open
      return <button key={r.id} type="button" aria-pressed={on} onClick={() => choose(r.id)} {...about(kind, r.holder.person)}
        className={`relative px-5 pt-4.5 pb-18.5 rounded-[20px] border bg-surface-2 text-left text-ink overflow-hidden cursor-pointer flex flex-col items-start transition-[border-color,box-shadow,background] duration-200 upto-700:px-3.5 upto-700:pt-3.5 upto-700:pb-16.5 ${on ? 'border-[#27a08f] shadow-[0_0_34px_-8px_#27a08f]' : 'border-line hover:border-ink-26 hover:bg-surface'}`}>
        <span className="eyebrow block">{r.group}</span>
        {r.second && <span className="absolute top-4 right-4 size-6 rounded-circle border border-[rgb(242_169_0/55%)] bg-[rgb(242_169_0/12%)] grid place-items-center text-[#f7bd3a] light:text-[#b87900] text-[12px] font-bold"
          {...tip({ who: 'The sources do not agree', rows: [['Here', `${named(kind, r.holder.person)} ${inWords(r.unit, r.holder.value)}`], ['Second source', `${named(kind, r.second.person)} ${inWords(r.unit, r.second.value)}`]] })}>!</span>}
        <b className="block mt-1.25 mb-2 text-[14.5px] font-bold leading-snug">{r.title}</b>
        <span className="block text-[46px] font-extralight tracking-[-.045em] leading-none tabular-nums upto-700:text-[36px]">{big}<small className="ml-1.5 text-muted text-[17px] font-normal tracking-normal upto-700:text-[12.5px]">{small || outOf(r)}</small></span>
        <b className="block mt-2 text-[14px] font-bold">{named(kind, r.holder.person)}</b><span className="block text-muted text-[13.5px] leading-normal">{detail(kind, r)}</span>
        <Mini kind={kind} r={r}/></button> })}</div>
    {found.length > shown.length && <button type="button" className="px-4 py-2 mx-auto mt-4.5 rounded-pill border border-line block bg-surface text-ink text-[13px] font-[650] cursor-pointer hover:bg-pressed" onClick={() => setMore(true)}>Show all {found.length}</button>}
    {!shown.length && <p className="state empty">No record matches this search.</p>}
    <Method m={recordWall} lead={`Worked out again after every race${records.some(r => r.second) ? '. “!”: the sources do not agree, with the reason' : ''}.`} notes={notes(kind, records)}/>
  </Card>
}
const ORDER = ['Wins', 'Poles', 'Podiums', 'Points', 'Titles', 'Streaks', 'Ages', 'One season', 'One circuit', 'Fewest starts', 'Starts and laps']

/** What is counted differently elsewhere, for the "!" of a card. */
export const notes = (kind: Kind, list: Entry[]) => [
  ...list.filter(r => r.second).map(r => [r.title, `${named(kind, r.holder.person)} ${inWords(r.unit, r.holder.value)} here; with the results of the second source ${named(kind, r.second!.person)} ${inWords(r.unit, r.second!.value)}. The two do not count the same cars as having started. Here a start is counted as the official records count it.`] as const),
  kind !== 'drivers' && list.some(r => r.group === 'Points') && ['Points', kind === 'constructors' ? "The points of every car, also in the seasons in which only a team's best car, or only its best results, counted for the championship. So they can be more than the official total." : 'The points of every car or driver that belongs here, as scored at the time.'] as const,
  kind === 'constructors' && ['One constructor, several names', 'A chassis counts for one constructor whatever engine it had: Lotus with Climax, BRM and Ford engines is Lotus. A team that was sold and renamed is a new constructor.'] as const,
]

/** The record's rise in the colours of its holders, along the foot of a tile. */
function Mini({ kind, r }: { kind: Kind; r: Entry }) {
  const from = r.reigns[0].at, all = r.reigns.flatMap(x => x.steps), end = Math.max(all[all.length - 1][0] + 1, from + 1), to = Math.max(end, r.since.season + 1), vs = all.map(s => s[1]), lo = Math.min(...vs), hi = Math.max(...vs)
  const X = (t: number) => (t - from) / (to - from) * 300, Y = (v: number) => hi === lo ? 26 : 60 - (v - lo) / (hi - lo) * 46
  return <svg viewBox="0 0 300 70" preserveAspectRatio="none" aria-hidden="true" className="absolute inset-x-0 bottom-0 block w-full h-16.5 opacity-85">{r.reigns.map((x, i) => { const e = X(r.reigns[i + 1]?.at ?? to), id = `mini-${r.id}-${i}`
    const d = x.steps.map((s, k) => k ? `L${X(s[0]).toFixed(1)} ${Y(s[1]).toFixed(1)}` : `M${X(s[0]).toFixed(1)} ${Y(s[1]).toFixed(1)}`).join('') + `H${e.toFixed(1)}`
    return <g key={i} className={TEAM_TONE} style={tint(kind, x.person)}><defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop style={{ stopColor: 'var(--c)' }} stopOpacity=".55"/><stop offset="1" style={{ stopColor: 'var(--c)' }} stopOpacity="0"/></linearGradient></defs>
      <path d={`${d}V70H${X(x.at).toFixed(1)}Z`} fill={`url(#${id})`}/><path d={d} fill="none" className="stroke-(--c)" strokeWidth="2" vectorEffect="non-scaling-stroke"/></g> })}</svg>
}
