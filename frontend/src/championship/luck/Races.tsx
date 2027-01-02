import type { WithoutLuck } from '../../api/types/without-luck'
import { luckRaces } from '../../methods/championship'
import { race } from '../../analysis/turning/figures'
import { sheet } from '../../share/sheet'
import { Card } from '../../ui/Card'
import { Method } from '../../ui/Method'
import { usePhone } from '../../ui/phone'
import { tip } from '../../ui/tip'
import { useWidth } from '../../ui/width'
import { raceCode } from '../season'
import { Sign } from './CarShape'
import { KINDS, signed, tell, whole, type Row, type Side } from './figures'

const SHOWN = 10

/** Every race of the first ten: what luck cost there (teal: points without it) or gave. */
export function Races({ d, rows, side, undone }: { d: WithoutLuck; rows: Row[]; side: Side; undone: number }) {
  const phone = usePhone(), [el, W] = useWidth<HTMLDivElement>(260, 1700, 2), shown = rows.slice(0, SHOWN), n = d.rounds.length
  const L = phone ? 40 : 130, R = phone ? 38 : 70, cw = (W - L - R) / n, H = phone ? 30 : 42, top = 26
  const luck = (r: Row, event: string) => d.moments.filter(m => m.event_key === event && m.kind & undone && (side === 'Drivers' ? m.driver === r.id : m.team === r.id))
  const names = new Map(d.drivers.map(x => [x.driver.id, x.driver.name.split(' ').at(-1)!]))
  const table = sheet(rows, { [side === 'Drivers' ? 'Driver' : 'Team']: r => r.full, ...Object.fromEntries(d.rounds.map((x, i) => [x.name, (r: Row) => Math.round(r.races[i] * 10) / 10])), Season: r => whole(r.mean) - r.real })
  return <Card eyebrow="Race by race" title="Where luck gave and took" table={table}>
    {!phone && <ul className="-mt-1 mb-4.5 flex flex-wrap items-center gap-x-4.5 gap-y-1.5 text-muted text-[12.5px]">{KINDS.filter(k => k.id & undone).map(k => <li key={k.id} className="flex items-center gap-1.75"><svg width="14" height="14" aria-hidden="true"><Sign kind={k.id} x={7} y={7}/></svg>{k.sign}</li>)}</ul>}
    <div ref={el}><svg width={W} height={top + shown.length * H} viewBox={`0 0 ${W} ${top + shown.length * H}`} className="block overflow-visible" role="img" aria-label="Points without luck against the real ones, race by race">
      {d.rounds.map((x, i) => (!phone || !(i % 4)) && <text key={x.event_key} x={L + cw * (i + .5)} y="12" textAnchor="middle" fontSize={phone ? 9.5 : 10.5} fontWeight="650" letterSpacing=".04em" className="fill-quiet">{phone ? x.round : raceCode(x)}</text>)}
      {!phone && <text x={W} y="12" textAnchor="end" fontSize="10.5" fontWeight="650" className="fill-quiet">SEASON</text>}
      {shown.map((r, j) => <g key={r.id} transform={`translate(0 ${top + j * H})`} {...(side === 'Drivers' ? { 'data-driver': r.id } : { 'data-team': r.id })} data-cells="">
        <text x="0" y={H / 2 + 4} fontSize={phone ? 12 : 14} fontWeight="650" className="fill-ink">{phone ? r.code : r.name}</text>
        {r.races.map((v, i) => { const x = d.rounds[i], list = luck(r, x.event_key), big = Math.abs(v) >= .95, signs = [...new Set(list.map(m => m.kind))].slice(0, cw > 42 ? 3 : 2), cx = cw / 2, both = big && signs.length > 0
          const strong = Math.round(12 + Math.min(1, Math.sqrt(Math.abs(v) / 20)) * 52)
          return <g key={x.event_key} transform={`translate(${L + cw * i} 0)`} {...tip({ who: r.name, side: race(x.name), big: `${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.abs(v).toFixed(1)}`, say: 'points without luck', text: list.length ? list.map(m => tell(m, d, names.get(m.driver) ?? '').head).join('. ') : big ? 'Somebody else’s luck moved them' : undefined })}>
            <rect x="1" y="1" width={Math.max(1, cw - 2)} height={H - 2} rx={phone ? 3 : 7} fill={big ? `color-mix(in srgb, var(--${v > 0 ? 'better' : 'worse'}) ${strong}%, transparent)` : 'var(--surface-2)'}/>
            {!phone && <>{signs.map((k, z) => <Sign key={k} kind={k} x={cx + (z - (signs.length - 1) / 2) * 13} y={both ? 13 : H / 2} faint={!big}/>)}
              {big && <text x={cx} y={both ? 32 : H / 2 + 4.5} textAnchor="middle" fontSize={cw > 34 ? 12.5 : 11} fontWeight="650" className="fill-ink">{signed(v)}</text>}</>}
          </g> })}
        <text x={W} y={H / 2 + 5} textAnchor="end" fontSize={phone ? 13 : 18} fontWeight={phone ? 650 : 300} className="fill-ink">{signed(whole(r.mean) - r.real)}</text></g>)}
    </svg></div>
    <Method m={luckRaces} lead={<><b className="text-better">+</b> points without luck that were missing, <b className="text-worse">−</b> points that luck gave. No sign: somebody else’s luck moved them.</>}/>
  </Card>
}
