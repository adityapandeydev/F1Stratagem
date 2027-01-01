import type { CSSProperties, ReactNode } from 'react'
import type { TenthYear } from '../../api/types/tenth-season'
import { colour } from '../../championship/standings'
import { tip, type TipParts } from '../../ui/tip'
import { useWidth } from '../../ui/width'
import { barRight } from '../bar'
import { CarOutline, CarPicture } from '../RaceCar'
import { THIN } from '../turning/figures'

/* What the season and the race of "What a tenth was worth" share: the list, the figures, the legend and the line through the seasons. */

export const PURPLE = '[--tenth:#a55bff] light:[--tenth:#7d2be8]'
export const paint = (team: string, season: number) => colour(team, season) as CSSProperties
export const places = (n: number) => `${n} ${n === 1 ? 'place' : 'places'}`
/** The parts of a knockout qualifying by their number; 0: it had only one. */
export const PART = ['Qualifying', 'Q1', 'Q2', 'Q3']
/** Rows shown on a phone before the rest is asked for. */
const PHONE = 10

export const Head = ({ title, say }: { title: ReactNode; say: ReactNode }) => <p className="grid gap-0.75"><b className="text-[15.5px] font-[660]">{title}</b><span className="text-muted text-[13px]">{say}</span></p>

export const Figures = ({ of }: { of: (readonly [string | number, string] | false | undefined)[] }) => <div className="flex flex-wrap gap-x-7.5 gap-y-3">{of.map(f => f && <p key={f[1]} className="grid gap-0.5 justify-items-end upto-700:justify-items-start">
  <b className={`${THIN} [&&]:font-[300] text-[27px] whitespace-nowrap upto-700:text-[24px]`}>{f[0]}</b><span className="text-muted text-[12px] whitespace-nowrap">{f[1]}</span></p>)}</div>

export type Row = { id: string; name: string; team: string; no: number; value: number; big: string; small: string; about: TipParts }

/** Everybody with the places the tenth was worth; a click picks the driver. */
export function List({ rows, season, me, pick, all, setAll }: { rows: Row[]; season: number; me: string; pick: (id: string) => void; all: boolean; setAll: (all: boolean) => void }) {
  const most = Math.max(...rows.map(r => r.value), 1)
  return <><ol className="mt-3.5 grid gap-px">{rows.map((r, i) => <li key={r.id} className={i >= PHONE && !all ? 'upto-700:hidden' : ''}>
    <button type="button" aria-pressed={r.id === me} onClick={() => pick(r.id)} data-driver={r.id} style={paint(r.team, season)} {...tip(r.about)}
      className="tint -mx-2 grid h-6.75 w-[calc(100%_+_16px)] grid-cols-[20px_3px_96px_minmax(0,1fr)_30px_48px] items-center gap-2.25 rounded-[9px] border-0 bg-transparent px-2 text-left text-ink text-[13.5px] cursor-pointer transition-colors duration-150 hover:bg-surface-hover aria-pressed:bg-pressed upto-700:grid-cols-[18px_3px_88px_minmax(0,1fr)_28px_44px] upto-700:gap-1.75">
      <span className="text-right text-quiet text-[12px] tabular-nums">{r.no}</span><i className="h-3.5 rounded-[2px] bg-(--series)"/><b className="truncate font-[620]">{r.name}</b>
      <span className="relative h-2.5 rounded-[5px] bg-surface">{r.value > 0 && <i className={`${barRight} h-2.5`} style={{ width: `${r.value / most * 100}%` }}/>}</span>
      <b className="text-right font-[680] tabular-nums">{r.big}</b><small className="text-quiet text-[12px] whitespace-nowrap">{r.small}</small></button></li>)}</ol>
    {rows.length > PHONE && <button type="button" data-screen="" onClick={() => setAll(!all)} className="mt-3.5 mx-auto hidden rounded-pill border border-line bg-surface px-4 py-2 text-ink text-[13px] font-[650] cursor-pointer upto-700:block">{all ? 'Show fewer' : `Show all ${rows.length}`}</button>}</>
}

export const Legend = ({ children, className = 'mt-3' }: { children: ReactNode; className?: string }) => <p className={`${className} flex flex-wrap gap-x-5 gap-y-1.5 text-muted text-[12.5px] *:inline-flex *:items-center *:gap-2`}>{children}</p>
export const Dot = ({ tone }: { tone: string }) => <i className="size-3 rounded-[4px]" style={{ background: tone }}/>
export const Real = ({ team, season }: { team: string; season: number }) => <span style={paint(team, season)} className="tint"><CarPicture season={season} className="block w-7.5"/></span>
export const Ghost = ({ season }: { season: number }) => <svg viewBox="-122 -27 126 54" className="w-7.5 text-ink" aria-hidden="true"><CarOutline season={season}/></svg>

/** Every season since 1996: what the tenth was worth to an average driver, and to the driver picked. Left out of a shared picture, where the
 *  rest would become too small to read. */
export function Years({ years, career, me, season }: { years: TenthYear[]; career: TenthYear[]; me: { name: string; team: string }; season: number }) {
  const [el, w] = useWidth<HTMLDivElement>(280, 1700, 4), phone = w < 640
  const whole = years.filter(y => y.qualifyings >= 100), best = whole.reduce((a, b) => b.places > a.places ? b : a, whole[0] ?? years[0]), now = years.find(y => y.season === season)
  const H = phone ? 210 : 270, L = phone ? 26 : 46, foot = 26, n = years.length, from = years[0].season, top = Math.max(1.3, ...years.map(y => y.places + .15), ...career.map(y => y.places + .15))
  const X = (y: number) => L + 16 + (y - from) / Math.max(n - 1, 1) * (w - L - (phone ? 34 : 60)), Y = (v: number) => 12 + (1 - v / top) * (H - foot - 12)
  const line = (p: [number, number][]) => p.map((q, i) => { if (!i) return `M${q[0]} ${q[1]}`; const a = p[i - 1], m = (a[0] + q[0]) / 2; return `C${m} ${a[1]} ${m} ${q[1]} ${q[0]} ${q[1]}` }).join('')
  const all = years.map(y => [X(y.season), Y(y.places)] as [number, number]), road = line(all), step = (X(from + 1) - X(from)) || 40
  // a season left out (too few qualifyings) breaks the line
  const runs = career.reduce<TenthYear[][]>((a, y) => { const last = a.at(-1); if (last?.at(-1)?.season === y.season - 1) last.push(y); else a.push([y]); return a }, [])
  return <div data-screen="" className="mt-6.5 border-t border-line pt-6">
    <div className="mb-3.5 flex items-start justify-between gap-6 upto-700:grid upto-700:gap-3.5"><Head title={`${best.season} was the closest season: a tenth was worth ${best.places.toFixed(1)} places`} say={`Places for an average driver at one qualifying, every season since ${from}`}/>
      <Legend className="mt-0"><span><i className="h-3 w-5.5 rounded-[4px] bg-[linear-gradient(90deg,var(--better),var(--tenth))]"/>all drivers</span>{career.length > 0 && <span className="tint" style={paint(me.team, season)}><i className="h-3 w-5.5 rounded-[4px] bg-(--series)"/>{me.name}</span>}</Legend></div>
    <div ref={el}><svg viewBox={`0 0 ${w} ${H}`} width={w} className="block h-auto max-w-full [--low:#1d4a49] light:[--low:#8fcfc4] [--mid:#27a08f] light:[--mid:#0f8f7c]" role="img" aria-label={`Places a tenth was worth, ${from} to ${years.at(-1)!.season}`}>
      <defs><linearGradient id="tenth-years" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={Y(0)} y2={Y(.95)}><stop style={{ stopColor: 'var(--low)' }}/><stop offset=".45" style={{ stopColor: 'var(--mid)' }}/><stop offset="1" style={{ stopColor: 'var(--tenth)' }}/></linearGradient>
        <linearGradient id="tenth-fade" x1="0" x2="0" y1="0" y2="1"><stop stopColor="#fff" stopOpacity=".62"/><stop offset="1" stopColor="#fff" stopOpacity=".05"/></linearGradient><mask id="tenth-mask"><rect width={w} height={H} fill="url(#tenth-fade)"/></mask></defs>
      {Array.from({ length: Math.ceil(top / .5) - 1 }, (_, i) => (i + 1) * .5).map(v => <g key={v}><path d={`M${L} ${Y(v)}H${w}`} className="stroke-line"/><text x={L - 8} y={Y(v) + 4} textAnchor="end" className="fill-quiet text-[11px]">{v}</text></g>)}
      <path d={`M${L} ${Y(0)}H${w}`} className="stroke-ink" strokeOpacity=".22"/>
      {from < 2006 && <><path d={`M${X(2006) - step / 2} ${Y(top - .08)}V${Y(0)}`} className="stroke-ink" strokeOpacity=".28" strokeDasharray="3 5"/><text x={X(2006) - step / 2 + 8} y={Y(top - .13)} className="fill-quiet text-[11px]">{phone ? 'knockout' : 'knockout qualifying from here'}</text></>}
      <path d={`${road}L${all.at(-1)![0]} ${Y(0)}L${all[0][0]} ${Y(0)}Z`} fill="url(#tenth-years)" mask="url(#tenth-mask)"/><path d={road} fill="none" stroke="url(#tenth-years)" strokeWidth="12" opacity=".5" style={{ filter: 'blur(9px)' }}/><path d={road} fill="none" stroke="url(#tenth-years)" strokeWidth="3.5"/>
      <g className="tint" style={paint(me.team, season)}>{runs.map(r => <path key={r[0].season} d={line(r.map(y => [X(y.season), Y(y.places)]))} fill="none" className="stroke-(--series)" strokeWidth="2.2"/>)}{career.map(y => <circle key={y.season} cx={X(y.season)} cy={Y(y.places)} r="3" className="fill-(--series)"/>)}</g>
      {years.map((y, i) => <g key={y.season}>{(y === best || y === now) && <circle cx={all[i][0]} cy={all[i][1]} r={y === best ? 6 : 5} strokeWidth="2.6" className={`fill-canvas ${y === best ? 'stroke-(--tenth)' : 'stroke-ink'}`}/>}
        {(years.at(-1)!.season - y.season) % (phone ? 6 : 2) === 0 && <text x={all[i][0]} y={H - 6} textAnchor="middle" className="fill-quiet text-[11px]">{y.season}</text>}
        <rect x={all[i][0] - step / 2} y="0" width={step} height={H - foot} fill="transparent" {...tip({ who: String(y.season), big: y.places.toFixed(2), say: 'places for an average driver', rows: career.filter(c => c.season === y.season).map(c => [me.name, c.places.toFixed(2)] as const), foot: `${y.qualifyings} laps of drivers counted` })}/></g>)}
    </svg></div></div>
}
