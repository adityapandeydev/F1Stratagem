import { useMemo } from 'react'
import type { WithoutLuck } from '../../api/types/without-luck'
import { luckStandings } from '../../methods/championship'
import { sheet } from '../../share/sheet'
import { Card } from '../../ui/Card'
import { Method } from '../../ui/Method'
import { usePhone } from '../../ui/phone'
import { tip } from '../../ui/tip'
import { useWidth } from '../../ui/width'
import { colour } from '../standings'
import { CAR, CarShape } from './CarShape'
import { signed, verdict, whole, type Row, type Side } from './figures'

const SHOWN = 10
const MOVE = 'transition-transform duration-500 ease-[cubic-bezier(.2,.8,.25,1)] motion-reduce:transition-none'
const GROW = 'transition-[x,width] duration-500 ease-[cubic-bezier(.2,.8,.25,1)] motion-reduce:transition-none'

/** The standings as cars on their lanes: the outline where the season ended, the full car where it ends without luck. */
export function Lanes({ d, rows, side, undone }: { d: WithoutLuck; rows: Row[]; side: Side; undone: number }) {
  const phone = usePhone(), [el, W] = useWidth<HTMLDivElement>(260, 1700, 2), shown = rows.slice(0, SHOWN)
  // the scale stays when a kind is switched on or off
  const top = useMemo(() => Math.max(1, ...d.sets.flatMap(s => (side === 'Drivers' ? s.drivers : s.teams).map(r => r.high)), ...(side === 'Drivers' ? d.drivers : d.teams).map(x => x.points)) * 1.02, [d, side])
  const step = [10, 20, 25, 50, 100, 200, 250].find(s => top / s <= (phone ? 3 : 5)) ?? 500, ticks = Array.from({ length: Math.floor(top / step) + 1 }, (_, i) => i * step)
  const L = phone ? 68 : side === 'Drivers' ? 190 : 200, R = phone ? 62 : 118, H = phone ? 50 : 54, head = 30, s = phone ? .34 : .62, len = CAR * s, x = (v: number) => L + len + (W - L - len - R) * v / top
  const table = sheet(rows, { Place: r => r.now, [side === 'Drivers' ? 'Driver' : 'Team']: r => r.full, 'Points without luck': r => whole(r.mean), 'Real points': r => r.real, Difference: r => whole(r.mean) - r.real, 'Lowest (8 of 10)': r => whole(r.low), 'Highest (8 of 10)': r => whole(r.high), 'Wins the title (%)': r => Math.round(r.title * 1000) / 10, 'Real place': r => r.was })
  return <Card eyebrow={`${side} · ${d.season}`} title={undone ? verdict(rows, d.over) : 'Pick what to take out'} table={table}>
    <div ref={el}><svg width={W} height={head + shown.length * H} viewBox={`0 0 ${W} ${head + shown.length * H}`} className="block overflow-visible" role="img" aria-label={`${side === 'Drivers' ? 'Drivers’' : 'Constructors’'} championship ${d.season} without luck: ${shown.map(r => `${r.full} ${whole(r.mean)}`).join(', ')}`}>
      {ticks.map(t => <g key={t}><path d={`M${x(t)} ${head - 8}V${head + shown.length * H}`} stroke="var(--line)"/><text x={x(t)} y={head - 16} textAnchor="middle" fontSize="11.5" className="fill-quiet">{t}</text></g>)}
      {[...shown].sort((a, b) => a.id < b.id ? -1 : 1).map(r => {
        const a = x(r.real), b = x(r.mean), up = r.was ? r.was - r.now : 0, low = x(r.low), gain = whole(r.mean) - r.real
        return <g key={r.id} style={{ ...colour(r.team, d.season, r.step), transform: `translateY(${head + (r.now - .5) * H}px)` }} className={`tint ${MOVE}`} {...(side === 'Drivers' ? { 'data-driver': r.id } : { 'data-team': r.id })}>
          <g {...tip({ who: r.full, big: `${whole(r.mean)} points`, say: 'without luck', rows: [['Really', `${r.real}${r.was ? `, P${r.was}` : ''}`], ['Difference', signed(gain)], ['8 of 10 reruns', `${whole(r.low)} to ${whole(r.high)}`], ['Wins the title', r.title >= .0005 ? `${r.title > .999 ? 100 : (r.title * 100).toFixed(1)} %` : 'never']] })}>
            <rect x="0" y={-H / 2} width={W} height={H} fill="transparent"/>
            <path d={`M${L} 0H${W - R + 6}`} stroke="var(--line)"/>
            <linearGradient id={`luck-${r.id}`}><stop stopColor="var(--series)" stopOpacity="0"/><stop offset="1" stopColor="var(--series)" stopOpacity=".42"/></linearGradient>
            <rect y="-6" height="12" rx="6" fill={`url(#luck-${r.id})`} className={GROW} style={{ x: L, width: Math.max(0, b - len - L) } as React.CSSProperties}/>
            <rect y="-6" height="12" fill="var(--series)" opacity=".55" className={GROW} style={{ x: Math.max(L, a), width: Math.max(0, b - len * .5 - Math.max(L, a)) } as React.CSSProperties}/>
            <g transform={`translate(${a} 0)`} opacity=".75"><CarShape scale={s} hollow/></g>
            <g style={{ transform: `translateX(${b}px)` }} className={MOVE}><CarShape scale={s}/></g>
            <rect y={21 * s + 3.75} height="2.5" rx="1.25" fill="var(--series)" opacity=".6" className={GROW} style={{ x: low, width: Math.max(0, x(r.high) - low) } as React.CSSProperties}/>
            {phone ? <><text x="0" y="4" fontSize="12.5" fontWeight="650" className="fill-muted">{r.now}</text><text x="20" y="4" fontSize="12.5" fontWeight="700" className="fill-ink">{r.code}</text>
              <text x={W} y="0" textAnchor="end" fontSize="17" fontWeight="300" className="fill-ink">{whole(r.mean)}</text><text x={W} y="14" textAnchor="end" fontSize="11" className="fill-muted">{signed(gain)}</text></>
              : <><text x="0" y="5" fontSize="21" fontWeight="250" className="fill-ink">{r.now}</text><text x="34" y="5" fontSize="15" fontWeight="680" className="fill-ink">{r.name}</text>
                <text x={W - 48} y="8" textAnchor="end" fontSize="26" fontWeight="250" letterSpacing="-.8" className="fill-ink">{whole(r.mean)}</text><text x={W} y="6" textAnchor="end" fontSize="14" fontWeight="650" className="fill-muted">{signed(gain)}</text></>}
            {up !== 0 && <text x={phone ? 52 : L - 14} y="4" textAnchor={phone ? 'start' : 'end'} fontSize={phone ? 9 : 12} fontWeight="700" fill={`var(--${up > 0 ? 'better' : 'worse'})`}>{up > 0 ? '▲' : '▼'}{!phone && ` ${Math.abs(up)}`}</text>}
          </g></g> })}
    </svg></div>
    <Method m={luckStandings} lead="Outline: the real points. Full car: the points without luck. Line under it: 8 of 10 reruns of the season end there. Crashes stay in, unless the car caused them."
      notes={rows.filter(r => r.was == null).map(r => ['Put out of the championship', `${r.name} cannot be champion here either and stands last${r.real ? '' : ', without points'}.`])}/>
  </Card>
}
