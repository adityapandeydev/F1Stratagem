import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { getJson } from '../api/client'
import { useApi } from '../api/useApi'
import { Card } from '../ui/Card'
import { Method, type Note } from '../ui/Method'
import { ocFollow } from '../methods/race'
import { KIND_SPEEDS } from './cornerKinds'
import { Segments } from '../championship/Segments'
import { shortName } from '../seasons/shared'
import type { FollowingPart, FollowingPartValue, SeasonFollowing } from '../api/types/season-following'
import type { RaceSummary } from '../api/types/season-races'
import { tip } from '../ui/tip'
import { signOf, UNITS, type Unit } from './unit'
import { Tile } from './Tile'
import { followingTable } from './tables'

/** the picked season's colour, both themes */
const accent = '[--follow:#8b9bff] light:[--follow:#5868ee]'
const sub = 'mb-2 text-[13.5px] font-[650] [&>small]:block [&>small]:mt-0.5 [&>small]:text-muted [&>small]:text-[12px] [&>small]:font-normal'
const two = (v: number) => { const n = Math.abs(v) < 0.005 ? 0 : v; return (n < 0 ? '−' : '') + Math.abs(n).toFixed(2) }
const signed = (v: number, digits = 2) => { const n = Math.abs(v).toFixed(digits); return Number(n) === 0 ? n : (v > 0 ? '+' : '−') + n }
/** The answer with every time lost in the unit asked for (both are measured). */
function inUnit(d: SeasonFollowing, unit: Unit): SeasonFollowing {
  if (unit === 'Percent') return d
  const own = <T extends { s: number | null; lo_s: number | null; hi_s: number | null }>(x: T) => ({ ...x, pct: x.s, lo: x.lo_s, hi: x.hi_s })
  return { ...d, change: d.change_s, seasons: d.seasons.map(own), curves: d.curves.map(c => ({ ...c, bands: c.bands.map(own) })) }
}
const VIEWS = ['Chart', 'Table'] as const
/** the earlier seasons' lines on the gap chart, in the order drawn */
const DASHES = ['5 4', '1.5 3.5', '8 3']

/** How much lap time a car loses close behind another, every season from 2018 to the picked one. */
export function Following({ year, races }: { year: number; races: RaceSummary[] }) {
  const state = useApi(signal => getJson<SeasonFollowing>(`/api/v1/seasons/${year}/following`, signal), [year])
  const [view, setView] = useState<(typeof VIEWS)[number]>('Chart')
  const [unit, setUnit] = useState<Unit>('Percent')
  if (state.status !== 'ok') return null // the cards above say why there is nothing
  const measured = state.data, d = inUnit(measured, unit), sign = signOf(unit), other = measured.seasons.find(s => s.season === measured.season)
  const now = d.seasons.find(s => s.season === d.season)
  if (!now) return null
  const name = (round: number) => { const r = races.find(x => x.event.round === round); return r ? shortName(r.event.name) : `Round ${round}` }
  const notes: Note[] = [
    ...d.unmeasured.map(u => [`${name(u.round)}: not measured`, u.reason] as Note),
    ...d.untraced.map(u => [`${name(u.round)}: no corner figures`, u.reason] as Note),
    ...races.filter(r => r.podium.length && !d.rounds.includes(r.event.round)).map(r => [`${shortName(r.event.name)}: not measured`, 'No lap timing was recorded for this race.'] as Note)]
  const sofar = races.some(r => !r.podium.length)
  return <Card className={`champ-full ${accent}`} eyebrow={`Following · 2018 to ${d.season}`} title="How closely can they follow?" table={view === 'Chart' ? followingTable(measured) : undefined}
    actions={<>{view === 'Chart' && <Segments label="Unit" options={UNITS} value={unit} change={setUnit}/>}<Segments label="View" options={VIEWS} value={view} change={setView}/></>}>
    {view === 'Chart' ? <>
      <div data-least="860" className="mb-5.5 gap-3.5 grid grid-cols-3 upto-700:grid-cols-[minmax(0,1fr)]">
        <Tile label={`${d.season}, within 1 s`} tone="var(--follow)" big={now.pct == null ? '–' : `${two(now.pct)} ${sign}`}
          say={now.pct == null ? now.reason : `${unit === 'Percent' ? 'of a lap' : 'a lap'} ${now.pct < 0 ? 'gained' : 'lost'}, about ${unit === 'Percent' ? `${Math.abs(now.s!).toFixed(2)} s` : `${Math.abs(other!.pct!).toFixed(2)} %`}`}/>
        <Tile label={`Against ${d.season - 1}`} tone="var(--follow)" big={d.change == null ? '–' : `${signed(d.change)} ${sign}`}
          say={d.change == null ? (d.season === 2018 ? 'Laps are measured from 2018.' : 'Not measured in both seasons.')
            : d.clear ? `${d.change > 0 ? 'harder' : 'easier'} to follow than in ${d.season - 1}` : 'the ranges overlap: no clear change'}/>
        <Tile label="No loss from" tone="var(--follow)" big={d.no_loss_from == null ? '3 s +' : d.no_loss_from === 0 ? 'Any gap' : `${d.no_loss_from} s`}
          say={d.no_loss_from == null ? `still a loss at 3 s behind in ${d.season}` : d.no_loss_from === 0 ? `no loss measured in ${d.season}` : `behind the car ahead in ${d.season}`}/>
      </div>
      <div className="gap-x-8.5 gap-y-7 grid grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] items-start upto-1100:grid-cols-[minmax(0,1fr)]">
        <div className="min-w-0"><p className={sub}>Season by season<small>Lap time lost within 1 s of a car, against the driver's own pace in clear air. Line: the 80 % range.</small></p>
          <Scroll><Seasons d={d} sign={sign}/></Scroll></div>
        <div className="min-w-0"><p className={sub}>By how far behind<small>The loss by the gap to the car ahead; {d.season} against the seasons before it.</small></p><ByGap d={d} sign={sign}/>
          <p className="mt-2 gap-x-4.5 gap-y-1.5 flex flex-wrap text-[12px] text-muted">{d.curves.map((c, k) => <span key={c.label} className="gap-2 inline-flex items-center">
            <svg viewBox="0 0 22 6" className="w-5.5 h-1.5" aria-hidden="true"><line x1="1" x2="21" y1="3" y2="3" strokeWidth={c.picked ? 3 : 2} strokeLinecap="round" strokeDasharray={c.picked ? undefined : DASHES[(d.curves.length - 1 - k) % DASHES.length]} className={c.picked ? 'stroke-(--follow)' : 'stroke-muted'}/></svg>{c.label}</span>)}</p></div>
      </div>
      <Parts d={d}/>
      <p className="mt-4 gap-x-5.5 gap-y-2 flex flex-wrap items-center text-[12.5px] text-muted">
        <span className="gap-2 inline-flex items-center"><i className="size-2.5 rounded-circle bg-(--follow)"/>{d.season}</span>
        <span className="gap-2 inline-flex items-center"><i className="size-2.5 rounded-circle bg-ink"/>other seasons</span>
        {sofar && <span>{d.season} so far: {now.held} races</span>}</p>
    </> : <Table d={measured}/>}
    <Method m={ocFollow} notes={notes} lead="Cars are not ranked: a team's figure mostly follows how quick its car is, not how well it follows."/>
  </Card>
}

/** On a phone the season chart scrolls; it opens at its right end, where the picked season is. */
function Scroll({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { const b = box.current; if (b) b.scrollLeft = b.scrollWidth }, [])
  return <div ref={box} className="overflow-x-auto"><div className="upto-700:min-w-[600px]">{children}</div></div>
}

/** A nice step for an axis from lo to hi. */
const ticks = (lo: number, hi: number) => {
  const step = hi - lo > 1.5 ? 0.5 : hi - lo > 0.6 ? 0.2 : 0.1, out: number[] = []
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(Math.round(v * 100) / 100)
  return out
}

/** Every season's figure with its range, grouped by the rules. */
function Seasons({ d, sign }: { d: SeasonFollowing; sign: string }) {
  const W = 760, H = 300, L = 54, R = W - 10, T = 34, B = 258
  const shown = d.seasons.filter(s => s.pct != null)
  const lo = Math.min(0, ...shown.map(s => s.lo!)) - 0.05, hi = Math.max(0.1, ...shown.map(s => s.hi!)) + 0.05
  const y = (v: number) => B - (v - lo) / (hi - lo) * (B - T)
  const n = d.seasons.length, slot = (R - L) / Math.max(n, 1), x = (i: number) => L + slot * (i + 0.5)
  const at = (season: number) => d.seasons.findIndex(s => s.season === season)
  return <svg viewBox={`0 0 ${W} ${H}`} className="block w-full h-auto overflow-visible" role="img" aria-label="Time lost within 1 s, season by season">
    {d.rules.map(r => { const a = at(Math.max(r.from, d.seasons[0].season)), b = at(Math.min(r.to, d.season))
      if (a < 0 || b < 0) return null
      const x0 = x(a) - slot / 2 + 3, x1 = x(b) + slot / 2 - 3
      return <g key={r.from}><rect x={x0} y={T - 26} width={x1 - x0} height={B - T + 26} rx={10} className="fill-surface-2"/>
        <text x={(x0 + x1) / 2} y={T - 10} textAnchor="middle" className="fill-muted text-[11px] tracking-[.04em]">{x1 - x0 > 120 ? r.label : String(r.from)}</text></g> })}
    {ticks(lo, hi).map(v => <g key={v}><line x1={L} x2={R} y1={y(v)} y2={y(v)} className="stroke-line" strokeDasharray={v ? '2 4' : undefined}/>
      <text x={L - 8} y={y(v) + 4} textAnchor="end" className="fill-muted text-[11.5px] tabular-nums">{v ? `${v.toFixed(1)} ${sign}` : '0'}</text></g>)}
    <text x={L + 6} y={y(0) + 16} className="fill-muted text-[11px]">0 = as quick as in clear air</text>
    {d.seasons.map((s, i) => { const on = s.season === d.season
      if (s.pct == null) return <g key={s.season} {...tip({ who: String(s.season), why: s.reason })}><rect x={x(i) - slot / 2} y={T} width={slot} height={B - T} className="fill-transparent"/>
        <text x={x(i)} y={B + 22} textAnchor="middle" className="fill-muted text-[11.5px]">{s.season}</text></g>
      return <g key={s.season} {...tip({ who: String(s.season), tone: on ? 'var(--follow)' : undefined, big: `${two(s.pct)} ${sign} a lap`, say: sign === 's' ? s.pct < 0 ? 'gained' : 'lost' : `about ${Math.abs(s.s!).toFixed(2)} s a lap ${s.pct < 0 ? 'gained' : 'lost'}`,
        range: { at: s.pct, lo: s.lo!, hi: s.hi! }, foot: `${s.laps.toLocaleString('en-GB')} laps in ${s.races} races` })}>
        <rect x={x(i) - slot / 2} y={T} width={slot} height={B - T} className="fill-transparent"/>
        <line x1={x(i)} x2={x(i)} y1={y(s.lo!)} y2={y(s.hi!)} strokeWidth={on ? 3 : 2} strokeLinecap="round" className={on ? 'stroke-(--follow)' : 'stroke-muted opacity-55'}/>
        <circle cx={x(i)} cy={y(s.pct)} r={on ? 7 : 5.5} strokeWidth={2} className={`stroke-canvas ${on ? 'fill-(--follow)' : 'fill-ink'}`}/>
        {on && <text x={x(i) + 12} y={y(s.pct) + 4} className="fill-ink text-[12px] font-[650] tabular-nums">{two(s.pct)}</text>}
        <text x={x(i)} y={B + 22} textAnchor="middle" className={on ? 'fill-ink text-[12px] font-bold' : 'fill-muted text-[11.5px]'}>{s.season}</text></g> })}
  </svg>
}

/** The loss by the gap to the car ahead: the picked season, and the seasons of each set of rules before it. */
function ByGap({ d, sign }: { d: SeasonFollowing; sign: string }) {
  const W = 440, H = 284, L = 44, R = W - 14, T = 20, B = 238
  const pts = d.curves.flatMap(c => c.bands.filter(b => b.pct != null).map(b => b.pct!))
  const top = d.curves[0]?.bands.at(-1)?.to ?? 3
  const lo = Math.min(-0.1, ...pts) - 0.03, hi = Math.max(0.2, ...pts) + 0.05
  const x = (g: number) => L + g / top * (R - L), y = (v: number) => B - (v - lo) / (hi - lo) * (B - T)
  const mid = (b: { from: number; to: number }) => (b.from + b.to) / 2
  const curve = (p: [number, number][]) => p.map((q, k) => `${k ? 'L' : 'M'}${q[0].toFixed(1)},${q[1].toFixed(1)}`).join('')
  return <svg viewBox={`0 0 ${W} ${H}`} className="block w-full h-auto overflow-visible" role="img" aria-label="Time lost by the gap to the car ahead">
    {ticks(lo, hi).map(v => <g key={v}><line x1={L} x2={R} y1={y(v)} y2={y(v)} className="stroke-line" strokeDasharray={v ? '2 4' : undefined}/>
      <text x={L - 8} y={y(v) + 4} textAnchor="end" className="fill-muted text-[11.5px] tabular-nums">{v ? `${v.toFixed(1)} ${sign}` : '0'}</text></g>)}
    {Array.from({ length: Math.round(top / 0.5) }, (_, k) => (k + 1) * 0.5).map(g => <text key={g} x={x(g)} y={B + 22} textAnchor="middle" className="fill-muted text-[11.5px]">{g} s</text>)}
    <text x={(L + R) / 2} y={H} textAnchor="middle" className="fill-muted text-[11px]">behind the car ahead</text>
    {d.no_loss_from != null && d.no_loss_from > 0 && <g><line x1={x(d.no_loss_from)} x2={x(d.no_loss_from)} y1={T + 6} y2={B} strokeDasharray="3 4" className="stroke-(--follow) opacity-70"/>
      <text x={x(d.no_loss_from) + 6} y={T + 14} className="fill-muted text-[11px]">no loss from {d.no_loss_from} s</text></g>}
    {[...d.curves].reverse().map((c, k) => { const p = c.bands.filter(b => b.pct != null).map(b => [x(mid(b)), y(b.pct!)] as [number, number])
      if (!p.length) return null
      const dash = c.picked ? undefined : DASHES[k % DASHES.length]
      return <g key={c.label}>
        <path d={curve(p)} fill="none" strokeWidth={c.picked ? 3 : 2} strokeDasharray={dash} strokeLinecap="round" strokeLinejoin="round" className={c.picked ? 'stroke-(--follow)' : 'stroke-muted'}/>
        {c.picked && <text x={p[0][0] + 9} y={p[0][1] - 9} className="fill-ink text-[11.5px] font-[650]">{c.label}</text>}</g> })}
    {d.curves.filter(c => c.picked).flatMap(c => c.bands.map(b => b.pct == null ? null
      : <g key={b.from} {...tip({ who: `${b.from} to ${b.to} s behind`, side: c.label, tone: 'var(--follow)', big: `${two(b.pct)} ${sign} a lap`, range: { at: b.pct, lo: b.lo!, hi: b.hi! }, foot: `${b.laps.toLocaleString('en-GB')} laps in ${b.races} races` })}>
        <rect x={x(b.from)} y={T} width={x(b.to) - x(b.from)} height={B - T} className="fill-transparent"/>
        <circle cx={x(mid(b))} cy={y(b.pct)} r={4.5} strokeWidth={2} className="fill-(--follow) stroke-canvas"/></g>))}
  </svg>
}

const PART: Record<string, [string, string]> = {
  slow: ['Slow corners', `${KIND_SPEEDS.slow}, speed at the slowest point`], medium: ['Medium corners', KIND_SPEEDS.medium],
  fast: ['Fast corners', KIND_SPEEDS.fast], top: ['Top speed', 'the fastest point of the lap'] }

/** Where the time goes: each kind of corner and the top speed, this season against the one before. */
function Parts({ d }: { d: SeasonFollowing }) {
  const most = (unit: string) => Math.max(0.1, ...d.parts.filter(p => p.unit === unit).flatMap(p => [p.this, p.before]).filter((v): v is FollowingPartValue => v?.value != null).map(v => Math.abs(v.value!)))
  const cols = d.parts[0]?.before ? 'grid-cols-[170px_minmax(0,1fr)_minmax(0,1fr)]' : 'grid-cols-[170px_minmax(0,1fr)]'
  return <div className="mt-6.5 pt-5 border-t border-line">
    <p className={sub}>Where it goes, within 1 s<small>Against the same driver's laps in clear air in the same race. Left: slower than in clear air; right: quicker (the tow).</small></p>
    <div className={`mt-3 mb-1 gap-4.5 grid ${cols} text-[11px] font-bold tracking-[.1em] uppercase text-muted upto-700:hidden`}><span/>
      <span className="gap-1.75 inline-flex items-center"><i className="size-2.5 rounded-circle bg-(--follow)"/>{d.season}</span>
      {d.parts[0]?.before && <span className="gap-1.75 inline-flex items-center"><i className="size-2.5 rounded-circle bg-muted"/>{d.season - 1}</span>}</div>
    {d.parts.map(p => <PartRow key={p.part} p={p} cols={cols} max={most(p.unit) * 1.15}/>)}
  </div>
}

function PartRow({ p, cols, max }: { p: FollowingPart; cols: string; max: number }) {
  const [label, about] = PART[p.part] ?? [p.part, '']
  const both = [p.this, p.before].filter((v): v is FollowingPartValue => v != null)
  if (both.every(v => v.value == null)) return <div className={`min-h-12 gap-4.5 grid ${cols} items-center border-t border-line first-of-type:border-t-0 text-[13.5px] upto-700:grid-cols-[minmax(0,1fr)]`}>
    <span>{label}<small className="block text-muted text-[11.5px]">{about}</small></span><span className="col-span-2 text-quiet text-[12.5px] upto-700:col-span-1">{p.this.reason}</span></div>
  return <div className={`min-h-12 py-1.5 gap-4.5 grid ${cols} items-center border-t border-line first-of-type:border-t-0 text-[13.5px] upto-700:grid-cols-[minmax(0,1fr)] upto-700:gap-1.5`}>
    <span>{label}<small className="block text-muted text-[11.5px]">{about}</small></span>
    {both.map((v, k) => <Bar key={v.season} v={v} unit={p.unit} max={max} tone={k === 0 ? 'var(--follow)' : 'var(--muted)'}/>)}
  </div>
}

/** A bar from the zero line, left when slower, right when quicker; the site's bar, nothing on its tip. */
function Bar({ v, unit, max, tone }: { v: FollowingPartValue; unit: string; max: number; tone: string }) {
  if (v.value == null) return <span className="text-quiet text-[12.5px]" {...tip({ who: String(v.season), why: v.reason })}><span className="hidden upto-700:inline">{v.season}: </span>Not measured</span>
  const w = Math.min(Math.abs(v.value) / max * 30, 30), left = v.value < 0, text = `${signed(v.value, unit === '%' ? 1 : 0)} ${unit}`
  return <span className="relative h-6.5 block" style={{ '--c': tone } as CSSProperties}
    {...tip({ who: String(v.season), tone, big: text, say: unit === '%' ? 'at the slowest point, against clear air' : 'top speed, against clear air', range: { at: v.value, lo: v.lo!, hi: v.hi! }, foot: `${v.laps.toLocaleString('en-GB')} laps in ${v.races} races` })}>
    <i className="absolute left-1/2 -top-1 -bottom-1 w-px bg-line"/>
    <i className={`absolute top-1/2 -translate-y-1/2 h-3 ${left ? 'rounded-l-[5px] bg-[linear-gradient(270deg,color-mix(in_srgb,var(--c)_25%,transparent),var(--c))]' : 'rounded-r-[5px] bg-[linear-gradient(90deg,color-mix(in_srgb,var(--c)_25%,transparent),var(--c))]'}`}
      style={left ? { right: '50%', width: `${w}%` } : { left: '50%', width: `${w}%` }}/>
    <b className="absolute top-1/2 -translate-y-1/2 text-[12.5px] font-[650] tabular-nums whitespace-nowrap" style={left ? { right: `calc(50% + ${w}% + 8px)` } : { left: `calc(50% + ${w}% + 8px)` }}>{text}</b>
    <small className="hidden upto-700:block absolute top-1/2 -translate-y-1/2 text-[11.5px] text-muted" style={left ? { left: 'calc(50% + 8px)' } : { right: 'calc(50% + 8px)' }}>{v.season}</small>
  </span>
}

/** Every season in a table. */
function Table({ d }: { d: SeasonFollowing }) {
  return <div className="tg-table-wrap"><table className="tg-table">
    <thead><tr><th>Season</th><th>Races</th><th>Laps within 1 s</th><th>Lost a lap</th><th>80 % range</th><th>Seconds</th></tr></thead>
    <tbody>{[...d.seasons].reverse().map(s => <tr key={s.season} className={s.season === d.season ? 'font-[650]' : undefined}>
      <td className="fl-num">{s.season}</td><td className="fl-num">{s.races}</td><td className="fl-num">{s.laps.toLocaleString('en-GB')}</td>
      {s.pct == null ? <td colSpan={3} className="text-muted">{s.reason}</td> : <>
        <td className="fl-num">{two(s.pct)} %</td><td className="fl-num">{two(s.lo!)} to {two(s.hi!)}</td><td className="fl-num">{s.s!.toFixed(2)} s</td></>}
    </tr>)}</tbody></table></div>
}
