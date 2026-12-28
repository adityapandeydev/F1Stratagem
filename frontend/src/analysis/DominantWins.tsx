import { useMemo, useState } from 'react'
import type { DominantCars, DominantSeason } from '../api/types/dominant-cars'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { dominantWins } from '../methods/car'
import { sheet } from '../share/sheet'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { tip } from '../ui/tip'
import { useWidth } from '../ui/width'
import { carName, drivenNote, paint, teamIn, times } from './DominantCars'
import { CarPicture, RaceCar } from './RaceCar'

const VIEWS = ['Races won', 'Title'] as const
const pc = (v: number) => Math.round(v * 100) + ' %'

/** Every season's best car: how far ahead it was, against what it won. */
export function WinsCard({ d, toRoad, toSeason }: { d: DominantCars; toRoad: (y: number) => void; toSeason: (y: number) => void }) {
  const [view, setView] = useState<typeof VIEWS[number]>(VIEWS[0])
  // opens on the car that won least for the lead it had
  const [year, setYear] = useState(() => [...d.seasons].sort((a, b) => b.alike_share - b.win_share - a.alike_share + a.win_share)[0].season)
  const s = d.seasons.find(x => x.season === year)!, title = view === VIEWS[1]
  return <Card eyebrow="Car and result" title="Did the best car win?" actions={<Segments label="Result" options={VIEWS} value={view} change={setView}/>}
    table={sheet(d.seasons, { Season: x => x.season, Car: carName, 'Clear road (usual teammate gaps)': x => x.lead.x, 'Races won': x => x.wins, Races: x => x.races, 'Races won (%)': x => x.win_share * 100, 'Cars like it usually win (%)': x => x.alike_share * 100, Breakdowns: x => x.breakdowns, 'Drivers’ champion': x => x.champion.name, 'Champion’s team': x => teamIn(x.champion_team, x.season), 'Constructors’ champion': x => x.constructors ? teamIn(x.constructors, x.season) : null })}>
    <div className="grid grid-cols-[minmax(0,1fr)_340px] gap-6.5 upto-1000:grid-cols-1">
      <Field d={d} year={year} setYear={setYear} title={title}/>
      <aside className="tint rounded-[18px] border border-line bg-surface-2 px-5.5 py-5.25" style={colour(s.car.name, s.season)}>
        <p className="eyebrow">Picked</p><h3 className="mt-1 mb-2.5 text-[21px] font-bold tracking-[-.02em]">{carName(s)} {s.season}</h3>
        <CarPicture season={s.season} className="mx-auto block w-full max-w-62"/>
        {title ? <p className="mt-3 mb-3.5"><span className="text-[42px] font-[250] leading-none tracking-[-.04em]">{s.title ? 'Won' : 'Lost'}</span> <span className="ml-1 text-muted">the drivers’ title</span></p>
          : <p className="mt-3 mb-3.5"><span className="text-[52px] font-[250] leading-none tracking-[-.04em] tabular-nums">{pc(s.win_share)}</span> <span className="ml-1 text-muted">of races won</span></p>}
        <dl className="[&>div]:flex [&>div]:justify-between [&>div]:gap-3 [&>div]:border-t [&>div]:border-line [&>div]:py-2.75 [&_dd]:text-right [&_dd]:font-bold">
          <div><dt>Clear road</dt><dd>{times(s.lead.x)}</dd></div>
          {title ? <div><dt>Races won</dt><dd>{s.wins} of {s.races}</dd></div> : <div><dt>Cars like it usually win</dt><dd>{pc(s.alike_share)}</dd></div>}
          <div {...tip({ who: 'Breakdowns', text: `${s.breakdowns} of the car’s ${s.starts} starts ended with something broken on it.` })}><dt>Breakdowns</dt><dd>{s.breakdowns} in {s.starts}</dd></div>
          <div><dt>Drivers’ title</dt><dd>{s.champion.name.split(' ').slice(-1)[0]}, {teamIn(s.champion_team, s.season)}</dd></div>
          <div><dt>Constructors’ title</dt><dd className={s.constructors ? '' : '[&&]:font-normal text-muted'}>{s.constructors ? teamIn(s.constructors, s.season) : 'began in 1958'}</dd></div>
        </dl>
        <div className="mt-3 flex flex-wrap gap-2">{[['Race by race', () => toSeason(s.season)], ['Onto the road', () => toRoad(s.season)]].map(([label, go]) =>
          <button key={label as string} type="button" onClick={go as () => void} className="cursor-pointer rounded-[11px] border border-line bg-surface px-3.5 py-2 text-[13px] font-[650] hover:bg-surface-hover">{label as string}</button>)}</div>
      </aside>
    </div>
    <Method m={dominantWins} lead={title ? `The champion drove the best car in ${d.titles} of ${d.seasons.length} seasons; it won ${d.constructors} of ${d.constructors_of} constructors’ titles.` : 'Right: a car far ahead. Top: a season full of wins. Click a car for its season.'} notes={[drivenNote(d.seasons),
      ['Before 1958', 'There was no constructors’ title.']]}/>
  </Card>
}

function Field({ d, year, setYear, title }: { d: DominantCars; year: number; setYear: (y: number) => void; title: boolean }) {
  const [el, W] = useWidth<HTMLDivElement>(280, 1200, 2)
  const phone = W < 560, H = phone ? 380 : 596, L = phone ? 40 : 66, R = phone ? 26 : 44, T = 40, B = H - 46, wide = Math.ceil(Math.max(...d.seasons.map(s => s.lead.x)) * 2) / 2
  const X = (v: number) => L + v / wide * (W - L - R), k = phone ? .34 : .5
  /** In the title view the cars stand in two rows, beside each other where they would touch. */
  const row = useMemo(() => { const at = new Map<number, number>(), band: Record<string, { x: number; y: number }[]> = { true: [], false: [] }
    for (const s of [...d.seasons].sort((a, b) => a.lead.x - b.lead.x)) { const x = X(s.lead.x), there = band[String(s.title)]
      let y = 0; for (let i = 1; there.some(p => Math.hypot(p.x - x, p.y - y) < (phone ? 9 : 12)); i++) y = (i % 2 ? 1 : -1) * Math.ceil(i / 2) * (phone ? 5 : 7)
      there.push({ x, y }); at.set(s.season, y) }
    return at
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d, W])
  const Y = (s: DominantSeason) => title ? T + (B - T) * (s.title ? .27 : .76) + row.get(s.season)! : B - s.win_share * (B - T)
  // the picked car last, so that it lies on top
  const order = [...d.seasons].sort((a, b) => Number(a.season === year) - Number(b.season === year) || b.place - a.place)
  const corner = 'pointer-events-none [&&]:fill-ink font-[650] [&&]:text-[13px]'
  return <div ref={el} className="min-w-0"><svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} data-own-motion="" className="block rounded-[18px] bg-surface-2 [&_text]:fill-muted [&_text]:text-[11.5px]" role="img" aria-label="Every season's best car by its lead and what it won">
    <defs>{[['#27a08c', .3], ['#e4132d', .2], ['#1f68dc', .22]].map(([c, o], i) => <radialGradient key={i} id={`won-${i}`}><stop stopColor={c as string} stopOpacity={o as number}/><stop offset="1" stopColor={c as string} stopOpacity="0"/></radialGradient>)}</defs>
    <ellipse cx={W * .88} cy={H * .16} rx={W * .38} ry={H * .46} fill="url(#won-0)"/><ellipse cx={W * .86} cy={H * .88} rx={W * .35} ry={H * .43} fill="url(#won-1)"/><ellipse cx={W * .1} cy={H * .18} rx={W * .34} ry={H * .46} fill="url(#won-2)"/>
    {title ? <path d={`M${L} ${T + (B - T) * .53}H${W - R}`} className="stroke-ink-20" strokeDasharray="5 7"/>
      : [0, .25, .5, .75, 1].map(v => <g key={v}><path d={`M${L} ${B - v * (B - T)}H${W - R}`} className="stroke-line"/><text x={L - 10} y={B - v * (B - T) + 4} textAnchor="end">{pc(v)}</text></g>)}
    {Array.from({ length: wide * 2 + 1 }, (_, i) => i / 2).filter(v => !phone || v % 1 === 0).map(v => <text key={v} x={X(v)} y={B + 22} textAnchor="middle">{v}×</text>)}
    <text x={W - 16} y={H - 7} textAnchor="end">more clear road →</text>
    {title ? <><text x={16} y="26" className={corner}>The champion drove the best car</text><text x={16} y={T + (B - T) * .53 + 24} className={corner}>The champion drove another car</text></>
      : <><text x={W - 16} y="26" textAnchor="end" className={corner}>{phone ? '' : 'Out of reach'}</text><text x={W - 16} y={B - 12} textAnchor="end" className={corner}>Best car, let it slip</text><text x="16" y="26" className={corner}>Won without a big lead</text></>}
    {order.map(s => { const on = s.season === year, drawn = on || !title && W > 760 && s.place <= 10
      return <g key={s.season} {...paint(s.car.name, s.season)}><g className="group cursor-pointer transition-transform duration-900 ease-[cubic-bezier(.2,.8,.2,1)] motion-reduce:transition-none" style={{ transform: `translate(${X(s.lead.x)}px, ${Y(s)}px)` }} onClick={() => setYear(s.season)}
        {...tip({ who: `${carName(s)} ${s.season}`, rows: [['Clear road', times(s.lead.x)], ['Races won', `${s.wins} of ${s.races}`], ['Champion', `${s.champion.name.split(' ').slice(-1)[0]}, ${teamIn(s.champion_team, s.season)}`]], go: on ? undefined : 'pick this car' })}>
        <circle r={drawn ? 20 : 11} cx={drawn ? -22 * k * 2 : 0} className="fill-transparent"/>
        {on && <circle cx={-56 * k} r={phone ? 28 : 40} className="fill-ink-4 stroke-ink" strokeWidth="1.5"/>}
        {drawn ? <><g transform={`scale(${k})`}><RaceCar season={s.season}/></g><text x={on ? 40 - 56 * k + 7 : 5} y="4" className="[&&]:fill-ink font-[650] [paint-order:stroke] stroke-canvas stroke-[3px]">{s.season}</text></>
          : <circle r={phone ? 4 : 5} className="fill-(--series) stroke-transparent group-hover:stroke-ink" strokeWidth="2" fillOpacity=".72"/>}
      </g></g> })}
  </svg></div>
}
