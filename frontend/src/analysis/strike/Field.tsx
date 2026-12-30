import { memo, useId, useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import type { StrikeRate } from '../../api/types/strike-rate'
import { Segments } from '../../championship/Segments'
import { fmt } from '../../championship/standings'
import { strikeField } from '../../methods/history'
import { sheet } from '../../share/sheet'
import { Card } from '../../ui/Card'
import { Method } from '../../ui/Method'
import { tip, type TipParts } from '../../ui/tip'
import { useWidth } from '../../ui/width'
import { CarPicture, RaceCar } from '../RaceCar'
import { ordinal } from '../Tyre'
import { POINTS_RULE, SHARED } from './Climb'
import { COUNTS, own, pct, races, shorts, years, type Count, type Side } from './figures'

type Row = Side & { place: number; share: number }
const LISTS = ['The top ten', 'All'] as const
const BUTTON = 'cursor-pointer rounded-xl border border-line bg-surface px-3.25 py-2.25 text-[13px] font-[650] hover:bg-surface-hover'

/** Every driver with enough starts: how long the career was and how often it was done. `picked`: the drivers of the climb; `put`: one more, or one out. */
export const Field = memo(function Field({ d, count, picked, put }: { d: StrikeRate; count: Count; picked: string; put: (id: string) => void }) {
  const word = COUNTS[count], [who, setWho] = useState<string | null>(null), [list, setList] = useState<typeof LISTS[number]>(LISTS[0])
  const rows = useMemo(() => { const by = new Map(d.drivers.map(s => [s.person.id, s])); return d.ranking.map((r): Row => ({ ...by.get(r.id)!, place: r.place, share: r.share })) }, [d])
  const one = rows.find(r => r.person.id === who) ?? rows[0], all = `All ${rows.length}`, inClimb = picked.split(',')
  const table = sheet(rows, { Place: r => r.place, Driver: r => r.person.name, 'First season': r => r.first, 'Last season': r => r.last, Starts: r => r.starts, [`${word.title} (% of starts)`]: r => +(r.share * 100).toFixed(1),
    Wins: r => r.totals.wins, Podiums: r => r.totals.podiums, Poles: r => r.totals.poles, 'Finishes in the points': r => r.totals.points })
  const on = inClimb.includes(one.person.id), full = inClimb.length >= 4
  const facts: [string, ReactNode][] = [[count === 'wins' ? 'Races won' : word.title, `${fmt(one.totals[count])} of ${fmt(one.starts)}`],
    ...(['wins', 'podiums', 'poles', 'points'] as const).filter(c => c !== count).map((c): [string, ReactNode] => [c === 'wins' ? 'Races won' : c === 'points' ? 'In the points' : COUNTS[c].title, pct(one.totals[c], one.starts)]), ['Seasons', one.first === one.last ? one.first : `${one.first} to ${one.last}`]]
  return <Card eyebrow={`Every driver with ${d.from} starts or more`} title={`Nobody ${word.most} as ${shorts([rows[0].person]).get(rows[0].person.id)}`} table={table}>
    <div data-whole="" className="grid grid-cols-[minmax(0,1fr)_340px] gap-6 upto-1280:grid-cols-1">
      <Dots rows={rows} count={count} one={one.person.id} pick={setWho} named={picked}/>
      <aside data-screen="" className="tint flex flex-col rounded-[18px] border border-line bg-surface-2 bg-[linear-gradient(160deg,color-mix(in_srgb,var(--series)_26%,transparent),transparent_58%)] p-6" style={own(one.person)} data-driver={one.person.id}>
        <p className="eyebrow">Picked · {ordinal(one.place)} of {rows.length}</p>
        <h3 className="mt-1 text-[22px] font-bold tracking-[-.02em]">{one.person.name}</h3>
        <CarPicture season={one.last} className="mx-auto mt-3 mb-1 w-60 [filter:drop-shadow(0_12px_18px_#0008)]"/>
        <p className="mb-3 text-muted"><span className="mr-2 text-[50px] font-[240] leading-tight tracking-[-.045em] text-ink tabular-nums">{pct(one.totals[count], one.starts)}</span>{word.of}</p>
        <dl>{facts.map(([a, b]) => <div key={a} className="flex justify-between gap-3 border-t border-line py-2.75"><dt>{a}</dt><dd className="font-bold tabular-nums">{b}</dd></div>)}</dl>
        <div className="mt-3 flex flex-wrap gap-2" data-aside="">
          {(!on || inClimb.length > 1) && <button type="button" className={BUTTON} onClick={() => put(one.person.id)} {...tip(on ? null : full ? 'Takes the place of the last of the four' : null)}>{on ? 'Take out of the climb' : 'Add to the climb'}</button>}
          <Link to={`/history/drivers/${one.person.id}`} className={BUTTON}>Open the career</Link></div>
      </aside>
    </div>
    <div data-screen="" className="mt-6 mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <h3 className="text-[15.5px] font-[720]">{list === LISTS[0] ? 'The ten highest shares' : `All ${rows.length} shares`}<span className="ml-2 text-muted text-[14px] font-normal">{word.of}, from {d.from} starts</span></h3>
      <Segments label="List" options={[LISTS[0], all]} value={list === LISTS[0] ? LISTS[0] : all} change={v => setList(v === all ? LISTS[1] : LISTS[0])}/>
    </div>
    {list === LISTS[0] ? <ul data-screen="" className="grid grid-cols-5 gap-2.5 upto-900:grid-cols-2 upto-700:gap-2">{rows.slice(0, 10).map(r => <li key={r.person.id}><Tile r={r} count={count} on={r === one} pick={setWho}/></li>)}</ul>
      : <ol data-screen="" className="columns-5 gap-x-5 upto-1400:columns-4 upto-1100:columns-3 upto-700:columns-1">{rows.map(r => <li key={r.person.id} data-driver={r.person.id} className="tint break-inside-avoid" style={own(r.person)}>
        <button type="button" aria-pressed={r === one} onClick={() => setWho(r.person.id)} {...tip(words(r, count))} className="grid w-full cursor-pointer grid-cols-[26px_4px_minmax(0,1fr)_auto] items-center gap-2 rounded-lg px-1.5 py-1.25 text-left text-[13px] hover:bg-surface-hover aria-pressed:bg-pressed">
          <span className="text-right text-muted text-[12px] tabular-nums">{r.place}</span><i className="h-4 w-1 rounded-[3px] bg-(--series)"/><span className="truncate font-semibold">{r.person.name}</span><span className="tabular-nums">{pct(r.totals[count], r.starts)}</span></button></li>)}</ol>}
    <Method m={strikeField} c={{ from: d.from }} lead={`Up: a larger share ${word.of}. Right: a longer career. Click a car for its driver.`} notes={[
      ['Fewer starts', `Drivers with fewer than ${d.from} starts are not in this ranking: a win in one of two races would lead it. They can still be picked at the top of the page.`],
      ['Still racing', 'The share of a driver who still races can go up or down with every race.'],
      count === 'points' && ['Finishes in the points', POINTS_RULE], count !== 'poles' && ['Shared cars', SHARED]]}/>
  </Card>
})

const words = (r: Row, count: Count): TipParts => ({ who: r.person.name, side: years(r), big: pct(r.totals[count], r.starts), say: `${fmt(r.totals[count])} ${COUNTS[count].noun(r.totals[count])} in ${races(r.starts)}`, foot: `${ordinal(r.place)} in the ranking` })

function Tile({ r, count, on, pick }: { r: Row; count: Count; on: boolean; pick: (id: string) => void }) {
  return <button type="button" aria-pressed={on} onClick={() => pick(r.person.id)} style={own(r.person)} data-driver={r.person.id}
    className={`tint relative flex h-34.5 w-full cursor-pointer flex-col overflow-hidden rounded-[18px] border bg-surface-2 bg-[linear-gradient(150deg,color-mix(in_srgb,var(--series)_26%,transparent),transparent_62%)] px-4.5 py-3.5 text-left transition-[border-color,box-shadow] duration-200 upto-1280:px-3.5 upto-700:px-3.25 ${on ? 'border-(--series) shadow-[0_0_26px_-8px_var(--series)]' : 'border-line hover:border-ink-34'}`}>
    <CarPicture season={r.last} className="absolute -right-2.25 top-2.5 w-32 upto-1280:w-26 upto-700:w-23"/>
    <span className="text-muted text-[12px] font-bold">{r.place}</span>
    <span className="mt-auto w-full truncate text-[15.5px] font-[720] upto-1280:text-[14px]">{shorts([r.person]).get(r.person.id)} <small className="text-muted text-[13px] font-medium upto-1280:text-[11.5px] upto-700:hidden">{years(r)}</small></span>
    <span className="mt-1 flex w-full items-baseline justify-between gap-2"><span className="whitespace-nowrap text-[27px] font-[260] leading-tight tracking-[-.04em] tabular-nums upto-1280:text-[22px]">{pct(r.totals[count], r.starts)}</span>
      <em className="whitespace-nowrap text-muted text-[12px] not-italic tabular-nums upto-1280:text-[11px]">{fmt(r.totals[count])} of {fmt(r.starts)}</em></span>
  </button>
}

type Box = [x0: number, y0: number, x1: number, y1: number]
const touch = (a: Box, b: Box) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]
const HALO = '[paint-order:stroke] stroke-(--halo) stroke-[4px] [stroke-linejoin:round]'

function Dots({ rows, count, one, pick, named }: { rows: Row[]; count: Count; one: string; pick: (id: string) => void; named: string }) {
  const [el, W] = useWidth<HTMLDivElement>(260, 1200, 2), id = 'field' + useId().replace(/[^a-zA-Z0-9]/g, ''), phone = W < 560
  const H = phone ? 390 : 600, L = phone ? 40 : 62, R = phone ? 14 : 34, B = H - 46, end = COUNTS[count].end
  // the first one has room for its ring under the titles of the corners
  const high = Math.ceil(rows[0].share * 10 + .2) / 10, top = Math.max(44, B - (B - (phone ? 62 : 76)) * high / rows[0].share), long = Math.max(...rows.map(r => r.starts)) * 1.03
  const X = (n: number) => L + n / long * (W - L - R), Y = (v: number) => B - v / high * (B - top)
  const stepY = high > .6 ? .2 : .1, stepX = phone ? 100 : 50, w = phone ? 40 : 58, h = w * 54 / 126, size = phone ? 11 : 12.5

  // a car and a name for the one picked, the drivers of the climb, the highest shares and the longest careers, each only where it covers no other
  const cars = useMemo(() => {
    const by = (list: string[]) => list.map(i => rows.find(r => r.person.id === i)).filter(r => r != null)
    const want = [...new Set([...by([one]), ...by(named.split(',')), ...rows.slice(0, phone ? 5 : 14), ...[...rows].sort((a, b) => b.starts - a.starts).slice(0, phone ? 2 : 5)])], names = shorts(want.map(r => r.person)), boxes: Box[] = []
    return want.flatMap((r, i) => { const x = X(r.starts), y = Y(r.share), name = names.get(r.person.id)!, half = Math.max(w / 2, name.length * size * .31)
      const at: Box = i ? [x - half, y - h / 2, x + half, y + h / 2 + 18] : [x - (phone ? 26 : 38), y - (phone ? 26 : 38), x + (phone ? 34 : 48) + name.length * size * .78, y + (phone ? 26 : 38)]
      if (i && (at[1] < 32 || at[3] > B + 4 || at[2] > W || boxes.some(b => touch(at, b)))) return []
      boxes.push(at); return [{ r, x, y, name }] })
    // the scales follow from the width and the rows
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, one, named, W])
  const shown = new Set(cars.map(c => c.r.person.id)), go = (r: Row) => ({ onClick: () => pick(r.person.id), ...tip({ ...words(r, count), go: r.person.id === one ? undefined : 'pick this driver' }) })
  const Label = ({ x, y, anchor, children }: { x: number; y: number; anchor?: 'end' | 'middle'; children: ReactNode }) => <text x={x} y={y} textAnchor={anchor} className="fill-muted tabular-nums" style={{ fontSize: size }}>{children}</text>
  return <div ref={el} className="min-w-0 [--halo:#14161c] light:[--halo:#f4f5f7]">
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" data-own-motion="" className="block rounded-[18px] bg-surface-2" role="img" aria-label={`${rows.length} drivers by starts and share ${COUNTS[count].of}`}>
      <defs>{([['#27a08c', .32], ['#e4132d', .2], ['#1f68dc', .26]] as const).map(([c, o], i) => <radialGradient key={c} id={`${id}-${i}`}><stop stopColor={c} stopOpacity={o}/><stop offset="1" stopColor={c} stopOpacity="0"/></radialGradient>)}
        <clipPath id={id}><rect width={W} height={H} rx="18"/></clipPath></defs>
      <g clipPath={`url(#${id})`}><ellipse cx={W * .9} cy={H * .2} rx={W * .42} ry={H * .5} fill={`url(#${id}-0)`}/><ellipse cx={W * .88} cy={H * .95} rx={W * .36} ry={H * .42} fill={`url(#${id}-1)`}/><ellipse cx={W * .08} cy={H * .14} rx={W * .36} ry={H * .5} fill={`url(#${id}-2)`}/></g>
      {Array.from({ length: Math.floor(high / stepY + .01) + 1 }, (_, i) => i * stepY).map(v => <g key={v}><path d={`M${L} ${Y(v)}H${W - R}`} className="stroke-line"/><Label x={L - 9} y={Y(v) + 4} anchor="end">{Math.round(v * 100)} %</Label></g>)}
      {Array.from({ length: Math.floor(long / stepX) }, (_, i) => (i + 1) * stepX).map(n => <Label key={n} x={X(n)} y={B + 22} anchor="middle">{n}</Label>)}
      <Label x={W - R} y={H - 7} anchor="end">more races →</Label>
      <g className="fill-ink font-[680]" style={{ fontSize: phone ? 12 : 13.5 }}><text x={phone ? 12 : 18} y="27">Short, and {end}</text><text x={W - 18} y="27" textAnchor="end">Long, and {end}</text></g>
      {[...rows].reverse().filter(r => !shown.has(r.person.id)).map(r => <circle key={r.person.id} cx={X(r.starts)} cy={Y(r.share)} r={phone ? 3 : 4.4} className="tint cursor-pointer" style={{ ...own(r.person), fill: 'var(--series)' }} opacity={r.share ? .95 : .5} {...go(r)}/>)}
      {[...cars].reverse().map(({ r, x, y, name }) => { const on = r.person.id === one
        return <g key={r.person.id} className="tint cursor-pointer" style={own(r.person)} {...go(r)}>
          {on && <circle cx={x} cy={y} r={phone ? 26 : 38} className="fill-surface-2 stroke-ink" strokeWidth="1.6"/>}
          <rect x={x - w / 2} y={y - h / 2} width={w} height={h + 16} fill="transparent"/>
          <svg x={x - w / 2} y={y - h / 2} width={w} height={h} viewBox="-122 -27 126 54" className="overflow-visible"><RaceCar season={r.last}/></svg>
          {on ? <text x={x + (phone ? 32 : 46)} y={y + 5} className={`fill-ink font-[720] ${HALO}`} style={{ fontSize: phone ? 12.5 : 15.5 }}>{name}</text>
            : <text x={x} y={y + h / 2 + (phone ? 12 : 15)} textAnchor="middle" className={`fill-ink font-[680] ${HALO}`} style={{ fontSize: size }}>{name}</text>}
        </g> })}
    </svg>
  </div>
}
