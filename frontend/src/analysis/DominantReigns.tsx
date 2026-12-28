import type { DominantCars } from '../api/types/dominant-cars'
import { inkOn } from '../theme/teamColours'
import { useTheme } from '../components/ThemeSwitch'
import { dominantReigns } from '../methods/car'
import { sheet } from '../share/sheet'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { tip } from '../ui/tip'
import { useWidth } from '../ui/width'
import { carName, drivenNote, paint, teamIn, times } from './DominantCars'

/** How far down the drawing goes; the cars further back are left out. */
const DEEP = 4.4

/** Every season: the best car at the top, its clear road below it as a beam, the other cars as dots, and above them how long each reign lasted. */
export function ReignCard({ d, road, toRoad }: { d: DominantCars; road: number[]; toRoad: (y: number) => void }) {
  const [el, W] = useWidth<HTMLDivElement>(280, 1500, 2), theme = useTheme()
  const phone = W < 640, L = phone ? 30 : 46, T = 62, U = phone ? 50 : 62, bottom = T + DEEP * U, H = bottom + 30
  const from = d.seasons[0].season, n = d.seasons[d.seasons.length - 1].season - from + 1, w = (W - L - 4) / n
  const X = (y: number) => L + (y - from) * w, Y = (v: number) => T + v * U, beam = Math.min(12, w * .62)
  const by = new Map(d.seasons.map(s => [s.season, s])), long = [...d.reigns].sort((a, b) => b.to - b.from - a.to + a.from)[0]
  const rows = d.seasons.flatMap(s => s.cars.map((c, i) => ({ s, c, i })))
  return <Card eyebrow={`${d.seasons.length} seasons, every car`} title="Who had the best car, and how alone it was"
    actions={<p className="mt-3 flex flex-wrap gap-x-4.5 gap-y-1 text-muted text-[12.5px]"><span className="flex items-center gap-1.5"><i className="h-3.5 w-1.5 rounded-[2px] bg-[linear-gradient(var(--muted),transparent)]"/>clear road behind the best car</span>
      <span className="flex items-center gap-1.5"><i className="size-2 rounded-full bg-ink"/>second best</span><span className="flex items-center gap-1.5"><i className="size-1.25 rounded-full bg-ink-45"/>the rest</span></p>}
    table={sheet(rows, { Season: r => r.s.season, Place: r => r.i + 1, Car: r => teamIn(r.c.team, r.s.season), 'Behind the best (usual teammate gaps)': r => r.c.behind, 'Races won': r => r.c.wins })}>
    <div ref={el}><svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} className="block [&_text]:fill-muted [&_text]:text-[11.5px]" role="img" aria-label="The best car of every season and its lead over the others">
      {[0, 1, 2, 3, 4].map(v => <g key={v}><path d={`M${L} ${Y(v)}H${W - 4}`} className={v ? 'stroke-line' : 'stroke-ink-34'}/><text x={L - 7} y={Y(v) + 4} textAnchor="end">{v ? v + '×' : phone ? '' : 'best'}</text></g>)}
      {d.reigns.map(r => { const x = X(r.from), wide = (r.to - r.from + 1) * w, name = teamIn(r.car, r.from), id = `reign-${r.from}`
        return <g key={r.from} {...paint(r.car.name, r.from)}>
          <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop style={{ stopColor: 'var(--series)' }}/><stop offset="1" style={{ stopColor: 'var(--series)' }} stopOpacity=".22"/></linearGradient></defs>
          <g {...tip({ who: name, side: r.from === r.to ? String(r.from) : `${r.from}–${r.to}`, big: r.from === r.to ? '1 season' : `${r.to - r.from + 1} in a row`, say: 'with the best car' })}>
            <rect x={x + .75} y="26" width={Math.max(1.5, wide - 1.5)} height="22" rx={Math.min(6, wide / 3)} className="fill-(--series)" fillOpacity=".92"/>
            {wide > name.length * 6.8 + 8 && <text x={x + wide / 2} y="41" textAnchor="middle" className="font-bold" style={{ fill: inkOn(r.car.name, r.from, theme === 'light' ? 'light' : 'dark'), fontSize: 11 }}>{name}</text>}</g>
          {Array.from({ length: r.to - r.from + 1 }, (_, i) => by.get(r.from + i)!).map(s => { const mid = X(s.season) + w / 2, on = road.includes(s.season)
            return <g key={s.season} className="group cursor-pointer" onClick={() => toRoad(s.season)} {...tip({ who: `${carName(s)} ${s.season}`, rows: [['Clear road', times(s.lead.x)], ['Second best', teamIn(s.second, s.season)], ['Races won', `${s.wins} of ${s.races}`]], go: on ? undefined : 'onto the road' })}>
              <rect x={X(s.season)} y="50" width={w} height={bottom - 44} rx="6" className={`transition-[fill,stroke] duration-150 ${on ? 'fill-ink-6 stroke-ink-45' : 'fill-transparent group-hover:fill-ink-8'}`}/>
              <rect x={mid - beam / 2} y={T} width={beam} height={Math.max(1, s.lead.x * U)} rx={Math.min(3.5, beam / 2)} fill={`url(#${id})`}/>
              {s.cars.slice(1).filter(c => c.behind < DEEP).map((c, i) => <circle key={c.team.id} cx={mid} cy={Y(c.behind)} r={i ? phone ? 1.1 : 2.1 : phone ? 2 : 3.6} className={i ? 'fill-ink-45' : 'fill-ink'}/>)}
            </g> })}
        </g> })}
      {Array.from({ length: n }, (_, i) => from + i).filter(y => y % (phone ? 20 : 10) === 0).map(y => <text key={y} x={X(y) + w / 2} y={H - 8} textAnchor="middle">{y}</text>)}
    </svg></div>
    <Method m={dominantReigns} lead={`The longer the beam, the more alone the best car was. The longest reign: ${teamIn(long.car, long.from)}, ${long.from} to ${long.to}.`} notes={[drivenNote(d.seasons),
      ['Cars left out', `Cars more than ${DEEP}× behind the best are not drawn, and a car needs figures from at least half of the season's Grands Prix.`]]}/>
  </Card>
}
