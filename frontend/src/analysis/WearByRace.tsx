import { useState } from 'react'
import { Link } from 'react-router'
import type { SeasonWearRace } from '../api/types/season-tyre-wear'
import type { RaceSummary } from '../api/types/season-races'
import { raceCode } from '../championship/season'
import { Segments } from '../championship/Segments'
import { tyresRaces } from '../methods/race'
import { shortName } from '../seasons/shared'
import { sheet } from '../share/sheet'
import { Card } from '../ui/Card'
import { Drawing } from '../ui/Drawing'
import { Method, type Note } from '../ui/Method'
import { usePhone } from '../ui/phone'
import { tip } from '../ui/tip'
import { count, TYRE_NAMES } from './Tyre'

const ORDER = ['SOFT', 'MEDIUM', 'HARD', 'INTERMEDIATE', 'WET'], WET = ['INTERMEDIATE', 'WET']
const RING: Record<string, string> = { SOFT: 'c-soft', MEDIUM: 'c-medium', HARD: 'c-hard', INTERMEDIATE: 'c-intermediate', WET: 'c-wet' }
const HIGH = 320
const signed = (v: number, digits = 1) => `${v < 0 ? '−' : v > 0 ? '+' : ''}${Math.abs(v).toFixed(digits)} s`

type Entry = SeasonWearRace & { code: string; name: string; drawing: string | null }

/** How hard each race of a season was on the tyres: a ring for each compound, their average as a bar, and what 20 laps on a dry tyre cost. */
export function WearByRace({ races, all, year }: { races: SeasonWearRace[]; all: RaceSummary[]; year: number }) {
  const [order, setOrder] = useState<'Hardest first' | 'Calendar'>('Hardest first'), phone = usePhone()
  const list: Entry[] = races.map(r => { const e = all.find(x => x.event.event_key === r.event_key); return { ...r, code: e ? raceCode(e.event) : `R${r.round}`, name: e ? shortName(e.event.name) : `Round ${r.round}`, drawing: e?.drawing ?? null } })
  const dry = list.filter(r => r.dry_s != null).sort((a, b) => b.dry_s! - a.dry_s!), missing = list.filter(r => r.reason)
  const shown = order === 'Calendar' ? list : [...dry, ...list.filter(r => r.dry_s == null)]
  const values = list.flatMap(r => r.compounds.filter(c => !WET.includes(c.compound)).map(c => c.rate_s)), base = values.length ? values : list.flatMap(r => r.compounds.map(c => c.rate_s))
  // the scale is that of nearly all dry tyres: one far outside it is drawn at the edge, with its figure
  const most = [...base].sort((a, b) => a - b)[Math.floor(base.length * .9)] ?? .05, high = Math.min(Math.max(.05, ...base), Math.max(.05, most * 1.7)) * 1.08, low = Math.max(Math.min(0, ...base), -most * .4) * 1.3, step = [.01, .02, .05, .1, .2].find(s => (high - low) / s <= 6) ?? .5
  const marks: number[] = []; for (let v = Math.ceil(low / step) * step; v <= high; v += step) marks.push(Math.round(v * 1000) / 1000)
  const at = (v: number) => (Math.max(low, Math.min(v, high)) - low) / (high - low) * 100
  const compared = dry.filter(r => r.softest_worst != null), used = ORDER.filter(c => list.some(r => r.compounds.some(x => x.compound === c)))
  const lost = (r: Entry) => r.lost_20_s! < 0 ? 'the track got quicker faster than the tyres wore' : `a tyre 20 laps old is ${r.lost_20_s!.toFixed(1)} s a lap slower`
  const stats = dry.length > 1 ? [['Hardest', dry[0].name, lost(dry[0])], ['Easiest', dry[dry.length - 1].name, lost(dry[dry.length - 1])], ['Softest tyre, worst wear', `${compared.filter(r => r.softest_worst).length} of ${compared.length} races`, 'elsewhere a harder tyre lost more']] : []
  const say = (r: Entry) => tip({ who: r.name, side: `Round ${r.round}`, ...(r.compounds.length ? { big: r.dry_s != null ? signed(r.dry_s, 3) : undefined, say: r.dry_s != null ? 'a lap of tyre age, dry tyres' : undefined, rows: r.compounds.map((c): [string, string] => [TYRE_NAMES[c.compound] ?? c.compound, `${signed(c.rate_s, 3)} · ${count(c.stints, 'stint')}`]) } : { why: r.reason || 'Not measured.' }), go: 'open the race' })
  const to = (r: Entry) => `/analysis/${year}/tyres?race=${r.round}`
  const notes: Note[] = missing.length ? [['Not measured', missing.map(r => `${r.name}: ${r.reason}`).join(' · ') + '.']] : []
  const deep = list.some(r => r.compounds.some(c => c.rate_s < low))
  return <Card className="champ-full" eyebrow={`${year} season · every Grand Prix`} title="Which races ate the tyres" actions={<Segments label="Order" options={['Hardest first', 'Calendar'] as const} value={order} change={setOrder}/>}
    table={sheet(list, { Round: r => r.round, Race: r => r.name, ...Object.fromEntries(used.map(c => [`${TYRE_NAMES[c]} (s a lap)`, (r: Entry) => r.compounds.find(x => x.compound === c)?.rate_s])), 'Dry tyres, average (s a lap)': r => r.dry_s, 'After 20 laps (s)': r => r.lost_20_s, 'Not measured': r => r.reason })}>
    {stats.length > 0 && <div className="mt-1 mb-6 gap-3 grid grid-cols-3 upto-700:grid-cols-1 upto-700:gap-2">{stats.map(([label, big, text]) => <div key={label} className="px-4.5 py-3.5 rounded-[18px] border border-line bg-surface-2"><p className="text-muted text-[12.5px]">{label}</p><p className="mt-0.5 text-[25px] font-light tracking-[-.025em] leading-tight">{big}</p><p className="mt-1 text-muted text-[12px]">{text}</p></div>)}</div>}
    {phone ? <ol>{shown.map(r => <li key={r.event_key} className="border-t border-line first:border-t-0"><Link to={to(r)} className="h-11 gap-2 grid grid-cols-[30px_36px_minmax(0,1fr)_52px] items-center no-underline text-ink" {...say(r)}>
        <Drawing id={r.drawing} className="[&&]:w-7 [&&]:h-6 [&&]:m-0"/><b className="text-[12.5px]">{r.code}</b>
        <span className="h-full relative"><i className="absolute inset-y-0 w-px bg-ink-34" style={{ left: `${at(0)}%` }}/>{r.dry_s != null && <i className="absolute inset-y-2.5 rounded-r-[5px] bg-linear-to-r from-[#d0405a14] to-[#d0405a99]" style={{ left: `${at(Math.min(0, r.dry_s))}%`, width: `${Math.abs(at(r.dry_s) - at(0))}%` }}/>}
          {r.compounds.map(c => <Ring key={c.compound} c={c.compound} style={{ left: `${at(c.rate_s)}%`, top: '50%' }}/>)}{!r.compounds.length && <small className="absolute inset-0 grid items-center text-quiet text-[11.5px]">not measured</small>}</span>
        <span className="text-right text-muted text-[12px] tabular-nums">{r.lost_20_s != null ? signed(r.lost_20_s) : '–'}</span></Link></li>)}</ol>
      : <div className="pl-13 relative">
        <div className="absolute left-13 right-0 top-9" style={{ height: HIGH }}>{marks.map(v => <div key={v} className={`absolute inset-x-0 border-t ${v ? 'border-line' : 'border-ink-34'}`} style={{ bottom: `${at(v)}%` }}><span className="absolute right-full mr-2.5 -translate-y-1/2 text-muted text-[11.5px] whitespace-nowrap">{v ? `${v.toFixed(2)} s` : 0}</span></div>)}</div>
        <ol className="flex">{shown.map(r => { const spots = place(r.compounds.map(c => ({ c: c.compound, v: c.rate_s, y: at(c.rate_s) / 100 * HIGH }))), one = (list: typeof r.compounds, side: number) => list.sort((a, b) => (b.rate_s - a.rate_s) * side).slice(0, 1), off = one(r.compounds.filter(c => c.rate_s > high), 1), under = one(r.compounds.filter(c => c.rate_s < low), -1)
          return <li key={r.event_key} className="flex-1 min-w-0"><Link to={to(r)} className="pt-9 pb-2 block rounded-xl no-underline text-ink text-center hover:bg-surface-hover" {...say(r)}>
            <span className="block relative" style={{ height: HIGH }}>
              {r.dry_s != null && <i className={`absolute inset-x-[11%] from-[#d0405a08] to-[#d0405a8c] ${r.dry_s < 0 ? 'rounded-b-[8px] bg-linear-to-b' : 'rounded-t-[8px] bg-linear-to-t'}`} style={{ bottom: `${at(Math.min(0, r.dry_s))}%`, height: `${Math.abs(at(r.dry_s) - at(0))}%` }}/>}
              {spots.length > 0 && <i className="absolute left-1/2 w-px bg-ink-20" style={{ bottom: Math.min(at(0) / 100 * HIGH, ...spots.map(s => s.y)), height: Math.max(at(0) / 100 * HIGH, ...spots.map(s => s.y)) - Math.min(at(0) / 100 * HIGH, ...spots.map(s => s.y)) }}/>}
              {spots.map(s => <Ring key={s.c} c={s.c} style={{ left: `calc(50% + ${s.dx}px)`, bottom: s.y, transform: 'translate(-50%, 50%)' }}/>)}
              {off.map(c => <b key={c.compound} className={`${RING[c.compound]} absolute left-1/2 -top-8.5 -translate-x-1/2 text-[12px] leading-none`}>{c.rate_s.toFixed(2)}<small className="block mt-1 text-(--compound) text-[10px]">▲</small></b>)}
              {under.map(c => <b key={c.compound} className={`${RING[c.compound]} absolute left-1/2 -bottom-9 -translate-x-1/2 text-[12px] leading-none`}><small className="block mb-1 text-(--compound) text-[10px]">▼</small>−{Math.abs(c.rate_s).toFixed(2)}</b>)}
              {!spots.length && <small className="absolute left-1/2 bottom-6 text-quiet text-[11.5px] [writing-mode:vertical-rl] rotate-180 -translate-x-1/2">not measured</small>}</span>
            <Drawing id={r.drawing} className={`[&&]:w-full [&&]:max-w-11 [&&]:h-10 [&&]:mx-auto [&&]:mb-1.5 ${deep ? '[&&]:mt-11' : '[&&]:mt-4'}`}/><b className="block text-[12.5px]">{r.code}</b><small className="block text-muted text-[11.5px] tabular-nums whitespace-nowrap">{r.lost_20_s != null ? signed(r.lost_20_s) : '–'}</small></Link></li> })}</ol></div>}
    <p className="mt-3 gap-x-5 gap-y-1.5 flex flex-wrap items-center text-muted text-[12.5px]">{used.map(c => <span key={c} className="gap-2 flex items-center"><i className={`${RING[c]} size-3.5 rounded-full border-[3.5px] border-(--compound)`}/>{TYRE_NAMES[c]}</span>)}<span className="ml-auto upto-700:ml-0">{phone ? 'right' : 'under each circuit'}: lost after 20 laps, dry tyres</span></p>
    <Method m={tyresRaces} notes={notes} lead={`${phone ? 'Further right' : 'Higher up'}: more seconds lost with every lap a tyre gets older, once fuel and track are taken out. Click a race to open it.`}/>
  </Card>
}

const Ring = ({ c, style }: { c: string; style: React.CSSProperties }) => <i className={`${RING[c] ?? 'c-unknown'} absolute size-4 rounded-full border-[4px] border-(--compound) bg-canvas ${style.top ? '-translate-1/2' : ''}`} style={style}/>

/** Rings that would lie on each other step aside, left and right in turn. */
function place(spots: { c: string; v: number; y: number }[]) {
  const out: { c: string; y: number; dx: number }[] = []
  for (const s of [...spots].sort((a, b) => a.y - b.y)) out.push({ c: s.c, y: s.y, dx: [0, 13, -13, 26].find(dx => !out.some(o => Math.abs(o.dx - dx) < 12 && Math.abs(o.y - s.y) < 15)) ?? 0 })
  return out
}
