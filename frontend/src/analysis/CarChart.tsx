import type { ChampionSeason } from '../api/types/champion-driver'
import { tip } from '../ui/tip'

const LIMIT = 1.5, W = 1300, H = 216, LEFT = 46, ZERO = 84, SCALE = 60 / LIMIT

/** One driver's cars, season by season: above the line by how far the car was ahead of every other car, below it by how far it was
 *  behind the quickest. Title seasons in full colour with a star; under each year the quickest other car. `of`: the columns, so the
 *  charts of several drivers line up. */
export function CarChart({ id, name, seasons, of }: { id: string; name: string; seasons: ChampionSeason[]; of: number }) {
  const step = (W - LEFT) / of, w = Math.min(34, step * .62), room = Math.floor(step / 5.2)
  const short = (t: string) => t.length > room ? t.slice(0, Math.max(3, room - 1)) + '.' : t
  return <div className="upto-900:overflow-x-auto"><svg viewBox={`0 0 ${W} ${H}`} width="100%" className="upto-900:min-w-205 [&_text]:fill-muted" role="img" aria-label={`${name}: each season's car against the quickest other car`}>
    <defs><pattern id={`weak-${id}`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" className="stroke-canvas" strokeWidth="4"/></pattern></defs>
    {[LIMIT, 0, -LIMIT].map(v => <g key={v}><line x1={LEFT} x2={W} y1={ZERO - v * SCALE} y2={ZERO - v * SCALE} className={v ? 'stroke-line' : 'stroke-muted'}/>
      <text x={LEFT - 8} y={ZERO - v * SCALE + 4} textAnchor="end" fontSize="11">{v ? Math.abs(v) + ' %' : '0'}</text></g>)}
    {seasons.map((s, i) => {
      const x = LEFT + (i + .5) * step, n = s.car?.vs_next
      const year = <text x={x} y={H - 24} textAnchor="middle" fontSize="12" className={s.champion ? 'fill-ink! font-[750]' : 'font-medium'}>{String(s.season).slice(2)}{s.champion && ' ★'}</text>
      const hit = <rect x={x - step / 2} y="4" width={step} height={H - 4} fill="transparent" className="hover:fill-ink-5"/>
      if (!n) return <g key={s.season} {...tip({ who: `${s.team.name} ${s.season}`, why: s.car_why ?? 'not ranked' })}><text x={x} y={ZERO - 6} textAnchor="middle" fontSize="12">–</text>{year}{hit}</g>
      const v = Math.max(-LIMIT, Math.min(LIMIT, -n.pct)), h = Math.max(2, Math.abs(v) * SCALE), bar = { x: x - w / 2, y: v > 0 ? ZERO - h : ZERO, width: w, height: h, rx: 3 }
      return <g key={s.season} {...tip({ who: s.team.name, side: `${s.season}${s.champion ? ' · champion' : ''}`, big: `${Math.abs(n.pct).toFixed(2)} %`, say: `${n.pct > 0 ? 'behind' : 'ahead of'} ${s.car!.next_team}, the quickest other car`,
          range: { at: -n.pct, lo: -n.hi, hi: -n.lo }, foot: `80 % range: ${[n.lo, n.hi].map(r => `${Math.abs(r).toFixed(2)} % ${r > 0 ? 'behind' : 'ahead'}`).join(' to ')}` })}>
        <rect {...bar} fill="var(--c)" opacity={s.champion ? 1 : .45}/>{s.car!.weak && <rect {...bar} fill={`url(#weak-${id})`} opacity=".55"/>}
        <text x={x} y={v > 0 ? ZERO - h - 5 : ZERO + h + 13} textAnchor="middle" fontSize="10.5" className="tabular-nums">{Math.abs(n.pct).toFixed(2)}</text>
        {year}<text x={x} y={H - 8} textAnchor="middle" fontSize="9.5">{short(s.car!.next_team ?? '')}</text>{hit}
      </g>
    })}
  </svg></div>
}
