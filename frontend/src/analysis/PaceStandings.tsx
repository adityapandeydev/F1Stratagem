import { useMemo, useState } from 'react'
import type { DriverPace, PacePoint } from '../api/types/season-driver-pace'
import { useApi } from '../api/useApi'
import { Segments } from '../championship/Segments'
import { colour } from '../championship/standings'
import { fieldPace } from '../methods/drivers'
import { seasonRaces } from '../seasons/shared'
import { teamDisplayName } from '../theme/teamColours'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { usePhone } from '../ui/phone'
import { Empty, Loading } from '../ui/States'
import { tip } from '../ui/tip'
import { code, median } from './picked'
import { driverPaceTable } from './tables'
import { count } from './Tyre'

/** Form: the last five measured sessions, the latest weighted 5, then 4, 3, 2 and 1. */
const FORM_WEIGHTS = [5, 4, 3, 2, 1], STEADY = .02
type Unit = 'Percent' | 'Seconds'
const gap = (p: PacePoint, unit: Unit) => unit === 'Percent' ? p.gap_pct : p.gap_s
function form(points: PacePoint[], unit: Unit) {
  const last = points.slice(-5).reverse().map((p, i) => ({ v: gap(p, unit), w: FORM_WEIGHTS[i] })).filter((x): x is { v: number; w: number } => x.v != null)
  if (last.length < 3) return null
  return last.reduce((a, x) => a + x.v * x.w, 0) / last.reduce((a, x) => a + x.w, 0)
}
/** The middle half of a sorted list, from four values up. */
const half = (s: number[]) => { const at = (q: number) => { const i = (s.length - 1) * q, k = Math.floor(i); return s[k] + (s[Math.min(k + 1, s.length - 1)] - s[k]) * (i - k) }
  return s.length < 4 ? null : [at(.25), at(.75)] as const }

const WIDE = { W: 1282, row: 35, top: 30, bottom: 34, x0: 178, x1: 958, avg: 1062, last: 1166, font: 14 }
const NARROW: typeof WIDE = { W: 440, row: 46, top: 8, bottom: 32, x0: 88, x1: 338, avg: 440, last: 440, font: 15 }

/** Every driver's gap to the quickest one: a dot for each session, the middle half of them as a band, the season's figure and the form. */
export function PaceStandings({ year, drivers, loading }: { year: number; drivers: DriverPace[]; loading: boolean }) {
  const [session, setSession] = useState<'Race' | 'Qualifying'>('Race')
  const [unit, setUnit] = useState<Unit>('Percent')
  const [how, setHow] = useState<'Median' | 'Mean'>('Median')
  const races = useApi(signal => seasonRaces(year, signal), [year]), phone = usePhone()
  const rows = useMemo(() => {
    const shade = new Map<string, number>()
    return drivers.map(d => {
      const pts = (session === 'Race' ? d.race : d.qualifying).filter(p => gap(p, unit) != null), vals = pts.map(p => gap(p, unit)!).sort((a, b) => a - b)
      const avg = how === 'Median' ? median(vals) : vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null, step = shade.get(d.team.id) ?? 0
      shade.set(d.team.id, step + 1)
      return { d, pts, vals, avg: avg ?? 0, form: form(session === 'Race' ? d.race : d.qualifying, unit), step }
    }).filter(r => r.vals.length).sort((a, b) => a.avg - b.avg)
  }, [drivers, session, unit, how])
  const sign = unit === 'Percent' ? '%' : 's', digits = unit === 'Percent' ? 2 : 3, what = session.toLowerCase(), sessions = session === 'Race' ? 'race' : 'session'
  const show = (v: number) => `+${v.toFixed(digits)} ${sign}`, name = (p: PacePoint) => races.status === 'ok' ? races.data.races.find(r => r.event.round === p.round)?.event.name ?? `Round ${p.round}` : `Round ${p.round}`

  const every = rows.flatMap(r => r.vals).sort((a, b) => a - b), g = phone ? NARROW : WIDE
  const reach = Math.max(every[Math.floor((every.length - 1) * .97)] ?? 1, ...rows.map(r => Math.max(r.avg, r.form ?? 0)))
  const step = [.1, .2, .25, .5, 1, 2, 5, 10].find(s => reach / s <= (phone ? 4 : 7)) ?? 20, end = Math.max(step, Math.ceil(reach / step - .1) * step)
  const x = (v: number) => g.x0 + Math.min(1, v / end) * (g.x1 - g.x0), H = g.top + rows.length * g.row + g.bottom, foot = g.top + rows.length * g.row

  return <Card className="champ-full" eyebrow={`Every driver against the quickest of each ${session === 'Race' ? 'race' : 'qualifying'} · ${year} season`} title={`${session} pace standings`}
    actions={<><Segments label="Session" options={['Race', 'Qualifying'] as const} value={session} change={setSession}/><Segments label="Average" options={['Median', 'Mean'] as const} value={how} change={setHow}/><Segments label="Unit" options={['Percent', 'Seconds'] as const} value={unit} change={setUnit}/></>}
    table={driverPaceTable(rows.map(r => ({ name: r.d.driver.name, team: teamDisplayName(r.d.team.name, year), average: r.avg, form: r.form, n: r.vals.length })), how, sign)}>
    {loading ? <Loading shape="ranges" rows={20}/> : !rows.length ? <Empty>{session === 'Race' && year < 2018 ? 'Race pace is measured from 2018, when full lap data starts.' : `No ${what} sessions of ${year} measured yet.`}</Empty> : <>
      <svg data-whole="" className="mt-1 block w-full h-auto overflow-visible" viewBox={`0 0 ${g.W} ${H}`} fontSize={g.font} role="img" aria-label={`The ${what} pace of every driver of ${year}, quickest first`}>
        {rows.map((r, i) => i % 2 === 0 && <rect key={r.d.driver.id} x="0" y={g.top + i * g.row} width={g.W} height={g.row} rx="10" className="fill-ink-3"/>)}
        {Array.from({ length: Math.round(end / step) + 1 }, (_, i) => i * step).map(v => <g key={v}><path d={`M${x(v)} ${g.top - 4}V${foot}`} stroke="var(--line)"/>
          <text x={x(v)} y={foot + 20} textAnchor="middle" fontSize={g.font - 2} className="fill-muted tabular-nums">{v ? `+${Number(v.toFixed(2))} ${sign}` : 'quickest'}</text></g>)}
        {!phone && <g fontSize="12.5" className="fill-muted"><text x={x(0)} y={g.top - 12}>← <tspan className="font-bold">quicker</tspan></text><text x={g.avg} y={g.top - 12} textAnchor="end">{how.toLowerCase()} gap</text><text x={g.last} y={g.top - 12} textAnchor="end">last five</text><text x={g.W - 14} y={g.top - 12} textAnchor="end">measured</text></g>}
        {rows.map((r, i) => { const y0 = g.top + i * g.row, y = y0 + g.row / 2, mid = y - 2, band = half(r.vals), trend = r.form == null ? null : r.form - r.avg, way = trend == null ? '' : trend < -STEADY ? 'up' : trend > STEADY ? 'down' : 'steady'
          const ink = way === 'up' ? 'fill-better' : way === 'down' ? 'fill-worse' : 'fill-muted', team = teamDisplayName(r.d.team.name, year)
          const about = r.form == null ? { who: r.d.driver.name, why: 'Form needs three of the last five sessions measured.' } : { who: r.d.driver.name, side: 'the last five', big: show(r.form), say: way === 'steady' ? `about the season's ${how.toLowerCase()}` : `${way === 'up' ? 'quicker' : 'slower'} than the season's ${how.toLowerCase()}` }
          const last = trend == null ? '–' : way === 'steady' ? 'steady' : `${way === 'up' ? '▲' : '▼'} ${Math.abs(trend).toFixed(2)}`
          return <g key={r.d.driver.id} className="tint" style={colour(r.d.team.name, year, r.step)}>
            <g {...tip({ who: r.d.driver.name, side: team, big: show(r.avg), say: `${how.toLowerCase()} gap to the quickest`, rows: [...(band ? [['Half of them', `${show(band[0])} to ${show(band[1])}`] as const] : []), ['Best', show(r.vals[0])], ['Worst', show(r.vals[r.vals.length - 1])]], foot: `${count(r.vals.length, sessions)} measured` })}>
              <rect x="0" y={y0} width={g.x0 - 14} height={g.row} fill="transparent"/>
              {!phone && <text x="24" y={y + 5} textAnchor="end" fontSize="12.5" className="fill-muted tabular-nums">{i + 1}</text>}
              <rect x={phone ? 6 : 39} y={y - 10} width="4" height="20" rx="2" className="fill-(--series)"/><text x={phone ? 18 : 53} y={y + 5} className="fill-ink font-bold">{code(r.d.driver.name)}</text>
              {!phone && <text x="93" y={y + 5} fontSize="12.5" className="fill-muted">{team}</text>}
              {band && <rect x={x(band[0])} y={mid - 8} width={Math.max(3, x(band[1]) - x(band[0]))} height="16" rx="8" className="fill-(--series)" opacity=".26"/>}</g>
            {r.pts.map((p, k) => { const v = gap(p, unit)!, over = v > end, cy = mid + ((k * 7) % 5 - 2) * 1.9, cx = x(v)
              return <g key={p.event_key} {...tip({ who: r.d.driver.name, side: name(p), big: v < .0005 ? 'The quickest' : show(v), say: v < .0005 ? undefined : 'to the quickest driver', foot: [p.unsure && 'less sure: in traffic most of the race', over && 'past the end of the scale'].filter(Boolean).join(' · ') || undefined })}>
                <circle cx={cx} cy={cy} r="7" fill="transparent"/>{over ? <path d={`M${cx + 2} ${cy - 4}l5 4l-5 4`} fill="none" stroke="var(--series)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/> : p.unsure ? <circle cx={cx} cy={cy} r="3" className="fill-ink-3" stroke="var(--series)" strokeWidth="1.5"/> : <circle cx={cx} cy={cy} r="3.4" className="fill-(--series)" opacity=".82"/>}</g> })}
            <rect x={x(r.avg) - 1.75} y={mid - 12} width="3.5" height="24" rx="1.75" className="fill-ink pointer-events-none"/>
            {r.form != null && <path d={`M${x(r.form) - 5} ${mid + 18}h10l-5 -7z`} className={ink} {...tip(about)}/>}
            <text x={g.avg - (phone ? 6 : 0)} y={phone ? y - 1 : y + 5} textAnchor="end" className="fill-ink font-bold tabular-nums">{show(r.avg)}</text>
            <text x={g.last - (phone ? 6 : 0)} y={phone ? y + 16 : y + 5} textAnchor="end" fontSize="13" className={`${ink} font-[650] tabular-nums`} {...tip(about)}>{last}</text>
            {!phone && <text x={g.W - 14} y={y + 5} textAnchor="end" fontSize="13" className="fill-muted tabular-nums">{count(r.vals.length, sessions)}</text>}
          </g> })}
      </svg>
      <p className="mt-2 gap-x-6 gap-y-1.5 flex flex-wrap text-muted text-[12.5px] [&>span]:gap-2 [&>span]:inline-flex [&>span]:items-center"><span><i className="size-2 rounded-circle bg-muted"/>one {sessions}</span>{rows.some(r => r.pts.some(p => p.unsure)) && <span><i className="size-2 rounded-circle border-[1.5px] border-muted"/>less sure: in traffic most of the race</span>}<span><i className="w-6 h-2.5 rounded-pill bg-ink-20"/>half of their {sessions}s</span>
        <span><i className="w-0.75 h-4 rounded-[2px] bg-ink"/>{how.toLowerCase()} gap</span><span><i className="text-better not-italic">▲</i>last five: green quicker than the season, red slower</span></p></>}
    <Method m={fieldPace} c={{ how, race: session === 'Race' }} lead={rows.length ? 'A narrow band: much the same every time. A wide one: good and bad days.' : undefined}/>
  </Card>
}
