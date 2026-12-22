import type { CSSProperties } from 'react'
import { colour } from '../championship/standings'
import { usePhone } from '../ui/phone'
import { tip, type Tip } from '../ui/tip'

/** One car or driver: `straight` and `corner` decide the two orders (higher is better in both), with the words printed for each. */
export type Trade = { key: string; team: string; step?: number; name: string; small?: string
  straight: number; straightText: string; corner: number | null; cornerText: string; cornerShare: number; about: Tip }

/** Where a streak ends, as a share of its lane: the slowest car keeps a short one, the quickest leaves room for its figure. */
const lane = (lo: number, hi: number, room: number) => (v: number) => 14 + (v - lo) / Math.max(hi - lo, .1) * room

/** A streak of light in the colour of its team up to `at` (% of a `relative` lane), with a bright head. */
export function Streak({ at, thin, head = true }: { at: number; thin?: boolean; head?: boolean }) {
  return <>
    <span className={`absolute left-0 top-1/2 -translate-y-1/2 rounded-full origin-left animate-[bar-grow_.6s_ease-out_both] [&&]:motion-reduce:animate-none bg-[linear-gradient(90deg,transparent,color-mix(in_srgb,var(--series)_60%,transparent)_60%,var(--series))] ${thin ? 'h-2' : 'h-3'}`} style={{ width: `${at}%` }}/>
    {head && <span className={`absolute top-1/2 -translate-1/2 rounded-circle bg-(--series) border-white shadow-[0_0_16px_3px_color-mix(in_srgb,var(--series)_70%,transparent)] light:shadow-[0_0_10px_1px_color-mix(in_srgb,var(--series)_45%,transparent)] ${thin ? 'size-3 border-2' : 'size-4 border-[3px]'}`} style={{ left: `${at}%` }}/>}
  </>
}

/** The straight at the left, quickest first; the corners at the right, quickest first; a line follows each car from one to the other. */
export function StraightCorner({ rows, year, middle, left, right }: { rows: Trade[]; year: number; middle: { at: number; label: string }
  left: { title: string; text: string }; right: { title: string; text: string } }) {
  const phone = usePhone(), thin = rows.length > 12, h = thin ? 31 : 45
  const straight = [...rows].sort((a, b) => b.straight - a.straight), measured = rows.filter(r => r.corner != null)
  const corner = [...measured].sort((a, b) => b.corner! - a.corner!), place = new Map(corner.map((r, i) => [r.key, i]))
  const at = lane(Math.min(...rows.map(r => r.straight)), Math.max(...rows.map(r => r.straight)), phone ? 44 : 60)
  // the two that change place the most, one up and one down, stand out
  const moves = straight.filter(r => place.has(r.key)).map((r, i) => ({ key: r.key, by: i - place.get(r.key)! }))
  const up = moves.reduce((a, m) => m.by > a.by ? m : a, { key: '', by: 0 }), down = moves.reduce((a, m) => m.by < a.by ? m : a, { key: '', by: 0 })
  const tint = (r: Trade, i: number) => ({ ...colour(r.team, year, r.step), height: h, '--i': Math.min(i, 24) }) as CSSProperties
  const head = (t: { title: string; text: string }, end?: boolean) => <p className={`h-13 text-[12.5px] leading-[1.45] text-muted ${end ? 'text-right upto-700:text-left' : ''}`}><b className="block text-[11.5px] font-bold tracking-[.12em] uppercase text-ink">{t.title}</b>{t.text}</p>
  const who = (r: Trade) => <span className={`pace-team min-w-0 [&&]:font-[650] ${thin ? 'text-[13px]' : 'text-[14px]'}`}><i className="flex-none"/><span className="truncate">{r.name}</span>{r.small && <small className="truncate upto-1100:hidden">{r.small}</small>}</span>
  const names = thin ? 'grid-cols-[150px_minmax(0,1fr)] upto-1100:grid-cols-[64px_minmax(0,1fr)]' : 'grid-cols-[128px_minmax(0,1fr)]'
  const total = Math.max(1, straight.length * h)
  return <div className={`mt-6 grid ${measured.length ? 'grid-cols-[minmax(0,1.35fr)_minmax(60px,.36fr)_minmax(0,1fr)] upto-700:grid-cols-[minmax(0,1fr)] upto-700:gap-7' : ''}`}>
    <section>
      <div className={`grid ${names} gap-x-3`}><div className="col-span-2 relative">{head(left)}
        <small className={`absolute bottom-0 text-[11.5px] text-muted ${thin ? 'left-[162px] upto-1100:left-[76px]' : 'left-[140px]'} right-0`}><span className="absolute bottom-0 -translate-x-1/2 whitespace-nowrap" style={{ left: `${at(middle.at)}%` }}>{middle.label}</span></small></div></div>
      <ol>{straight.map((r, i) => <li key={r.key} className={`tint grid ${names} gap-x-3 items-center border-b border-[color-mix(in_srgb,var(--line)_60%,transparent)]`} style={tint(r, i)} {...tip(r.about)}>
        {who(r)}
        <span className="relative h-full"><i className="absolute inset-y-0 w-px bg-quiet opacity-45" style={{ left: `${at(middle.at)}%` }}/><Streak at={at(r.straight)} thin={thin}/>
          <b className="absolute top-1/2 -translate-y-1/2 text-[13px] font-bold tabular-nums whitespace-nowrap" style={{ left: `calc(${at(r.straight)}% + 15px)` }}>{r.straightText}</b></span></li>)}</ol>
    </section>
    {measured.length > 0 && <>
      {!phone && <svg className="mt-13 w-full block overflow-visible" style={{ height: total }} viewBox={`0 0 100 ${total}`} preserveAspectRatio="none" aria-hidden="true">
        {straight.map((r, i) => { const j = place.get(r.key); if (j == null) return null
          const a = (i + .5) * h, b = (j + .5) * h, strong = r.key === up.key || r.key === down.key
          return <path key={r.key} className="tint fill-none stroke-(color:--series)" vectorEffect="non-scaling-stroke" strokeWidth={strong ? 4 : 2} strokeOpacity={strong ? 1 : .5} style={colour(r.team, year, r.step)} d={`M0 ${a}C45 ${a} 55 ${b} 100 ${b}`}/> })}
      </svg>}
      <section>
        {head(right, true)}
        <ol>{corner.map((r, i) => <li key={r.key} className={`tint grid items-center gap-x-3 border-b border-[color-mix(in_srgb,var(--line)_60%,transparent)] grid-cols-[26px_minmax(0,1fr)_minmax(0,1fr)_78px] upto-700:grid-cols-[26px_minmax(0,1.7fr)_minmax(0,1fr)_60px] ${thin ? 'upto-1100:grid-cols-[26px_52px_minmax(0,1fr)_72px]' : ''}`} style={tint(r, i)} {...tip(r.about)}>
          <span className={`grid place-items-center rounded-circle border-2 border-(color:--series) font-bold tabular-nums ${thin ? 'size-5.5 text-[11px]' : 'size-6.5 text-[12px]'}`}>{i + 1}</span>{who(r)}
          <span className="relative h-2.25 rounded-full bg-surface overflow-hidden"><i className="absolute inset-y-0 left-0 rounded-full bg-(--series) min-w-1.5 origin-left animate-[bar-grow_.6s_ease-out_both] [&&]:motion-reduce:animate-none" style={{ width: `${r.cornerShare * 100}%` }}/></span>
          <b className="text-right text-[13px] font-bold tabular-nums whitespace-nowrap">{r.cornerText}</b></li>)}</ol>
        {measured.length < rows.length && <p className="mt-2 text-[12.5px] text-muted"><b className="font-[650] text-ink">Corners not measured:</b> {straight.filter(r => r.corner == null).map(r => r.name).join(', ')}.</p>}
      </section></>}
  </div>
}
