import { useId, type CSSProperties, type MouseEvent } from 'react'
import { Link, useNavigate } from 'react-router'
import { getJson } from '../api/client'
import type { RecordReach } from '../api/types/record-reach'
import type { Weekend } from '../api/types/season-calendar'
import { useApi } from '../api/useApi'
import { surname, TEAM_TONE } from '../analysis/picked'
import { colour, fmt } from '../championship/standings'
import { recordReach } from '../methods/other'
import { sheet, stack } from '../share/sheet'
import { Card } from '../ui/Card'
import { useOutlines } from '../ui/Drawing'
import { Method } from '../ui/Method'
import { Shape } from '../ui/Shape'
import { tip } from '../ui/tip'
import { useWidth } from '../ui/width'
import type { NextWeekend } from './calendar'

type Chance = RecordReach['chances'][number]
type Now = RecordReach['now'][number]
type Racer = Chance['racer']

const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty']
const word = (n: number) => WORDS[n] ?? fmt(n)
const times = (n: number) => n === 1 ? 'once' : n === 2 ? 'twice' : `${word(n)} times`
const capital = (s: string) => s[0].toUpperCase() + s.slice(1)

/** What is counted: one of it, several, how it is done at one race, and what the holder has to do for it to fall. */
const COUNTED: Record<string, [one: string, many: string, by: string, spared: (n: number) => string]> = {
  starts: ['start', 'starts', 'by starting', n => `misses ${word(n)} ${n === 1 ? 'race' : 'races'}`],
  finishes: ['finish', 'finishes', 'by finishing', n => `stops ${times(n)}`],
  wins: ['win', 'wins', 'by winning', n => `does not win ${times(n)}`],
  sprint_wins: ['sprint win', 'sprint wins', 'by winning the sprint', n => `does not win ${times(n)}`],
  podiums: ['podium', 'podiums', 'by finishing on the podium', n => `misses the podium ${times(n)}`],
  poles: ['pole', 'poles', 'by taking pole', n => `does not take pole ${times(n)}`],
  fastest_laps: ['fastest lap', 'fastest laps', 'by setting the fastest lap', n => `does not set it ${times(n)}`],
  points: ['point', 'points', 'by scoring', () => 'scores nothing until then'],
  points_finishes: ['finish in the points', 'finishes in the points', 'by scoring points', n => `scores nothing ${times(n)}`],
  wins_from_pole: ['win from pole', 'wins from pole', 'by winning from pole', n => `does not do it ${times(n)}`],
  hat_tricks: ['hat trick', 'hat tricks', 'with pole, win and fastest lap', n => `does not do it ${times(n)}`],
  front_rows: ['start from the front row', 'starts from the front row', 'by starting from the front row', n => `misses the front row ${times(n)}`],
}
/** What it takes: "nine wins", "only if Hamilton stops twice". */
function needs(c: Chance): string {
  const [one, many, , spared] = COUNTED[c.counted] ?? COUNTED.wins
  if (c.rival) return `only if ${surname(c.holder)} ${spared(c.missing)}`
  if (c.counted === 'starts') return 'every start'
  return `${word(c.missing)} ${c.missing === 1 ? one : many}${c.streak && c.missing > 1 ? ' in a row' : ''}`
}
const tone = (r: Racer) => colour(r.team, r.season)
const page = (record: string) => `/history/records/drivers?record=${record}`
const gp = (w?: Weekend) => w ? w.name : ''
const either = (names: string[]) => names.length < 2 ? names.join() : `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`
const titleOf = (n: Now, w: Weekend) => n.here ? `${n.title} in ${w.circuit.locality}` : n.title
/** The best known records are shown; the table of the card has all of them. */
const SHOWN = 4

/** Records within reach: for every record that can have a new holder this season a line to the first race where it can happen,
 *  dotted on to where it would at the driver's pace; beside it what this weekend alone is enough for. */
export function Reach({ next }: { next: NextWeekend }) {
  const { season, weekend } = next, round = weekend.round
  const got = useApi(async signal => round ? await getJson<RecordReach>(`/api/v1/seasons/${season}/rounds/${round}/records`, signal) : null, [season, round])
  const d = got.status === 'ok' ? got.data : null
  // a weekend that is not on the schedule has no round: nothing can be said about it
  if (got.status === 'ok' && !d) return null
  const races = next.races, n = d?.chances.length ?? 0, first = d?.chances[0]?.first, at = races.find(w => w.round === first), once = !!d?.chances.every(c => c.first === first)
  const title = !d ? 'What can fall this season' : d.waiting ? 'Waiting for the last result' : !n ? `No record is close to a new holder in ${season}`
    : `${capital(word(n))} ${n === 1 ? 'record' : 'records'} can fall ${once && first === round ? 'this weekend' : `in ${season}, ${once ? '' : 'the first '}${first === round ? 'this weekend' : `in ${at?.circuit.locality}`}`}`
  const name = (r?: number | null) => gp(races.find(w => w.round === r)), cols = <T,>(rows: readonly T[], record: (x: T) => string, who: (x: T) => string, value: (x: T) => number, more: (x: T) => [string | null, number | null, string, string | null]) => sheet(rows,
    { Record: record, Driver: who, 'Takes it with': value, 'Holder now': x => more(x)[0], 'Holder has': x => more(x)[1], 'Earliest race': x => more(x)[2], "At the driver's pace": x => more(x)[3] })
  const table = d && (n || d.now.length) ? stack(cols(d.now, x => titleOf(x, weekend), x => either(x.racers.map(r => r.name)), x => x.value, () => [null, null, gp(weekend), null]),
    cols(d.chances, x => x.title, x => x.racer.name, x => x.value, x => [x.holder, x.held, name(x.first), x.pace ? name(x.pace) : 'not this season'])) : false
  return <Card className="flex flex-col" eyebrow={`Records within reach · before the ${weekend.name}`} title={title} table={table}>
    {got.status === 'error' ? <p className="py-10 text-center text-muted text-[14px]">The records could not be loaded. Try again in a moment.</p> : !d ? <Shape name="bars" rows={6} label="Loading the records"/>
      : d.waiting ? <p className="py-10 text-center text-muted text-[14px]">What can fall next is worked out once the result of the last race is in.</p>
      : <div className={`mt-2 gap-12 grid ${n && d.now.length ? 'grid-cols-[minmax(0,1fr)_340px] upto-1280:grid-cols-[minmax(0,1fr)] upto-1280:gap-6.5' : 'grid-cols-[minmax(0,1fr)]'}`}>
        {n > 0 && <Lanes d={d} races={races}/>}
        {d.now.length > 0 && <div><h3 className="mb-2.5 upto-1280:mb-1 text-[14px] font-bold">Already this weekend</h3>
          <ul className="[&&]:list-none [&&]:p-0">{d.now.slice(0, SHOWN).map(x => <NowRow key={x.record} n={x} w={weekend}/>)}</ul></div>}
      </div>}
    <Method m={recordReach} lead={n ? 'Light: the first race it can happen. Dotted: when it would at the pace of the last 24 starts.' : undefined}/>
  </Card>
}

function NowRow({ n, w }: { n: Now; w: Weekend }) {
  const one = n.racers.length === 1 ? n.racers[0] : null, title = titleOf(n, w)
  return <li data-driver={one?.id} className="py-3.75 upto-700:py-3 gap-3.5 grid grid-cols-[108px_minmax(0,1fr)] upto-700:grid-cols-[84px_minmax(0,1fr)] items-center border-t border-line">
    <span className="text-[50px] upto-700:text-[40px] leading-none font-extralight tracking-[-.05em] tabular-nums">{fmt(n.value)}</span>
    <span><b className="gap-2.25 flex items-center text-[14.5px]"><span className="gap-1 flex flex-none">{n.racers.map(r => <i key={r.id} className={`${TEAM_TONE} size-2 rounded-circle bg-(--c)`} style={tone(r)}/>)}</span>
      {n.here ? title : <Link to={page(n.record)} className="text-ink hover:underline">{title}</Link>}</b>
      <span className="block mt-0.5 text-muted text-[13px]">{either(n.racers.map(r => surname(r.name)))}, {(COUNTED[n.counted] ?? COUNTED.wins)[2]}</span></span>
  </li>
}

function Lanes({ d, races }: { d: RecordReach; races: Weekend[] }) {
  const [el, W] = useWidth<HTMLDivElement>(260, 1500, 2), phone = W < 560, id = useId().replaceAll(':', ''), go = useNavigate()
  const lane = phone ? 74 : 72, top = phone ? 14 : 20, L = 8, n = races.length, base = top + d.chances.length * lane + 4, every = phone || (W - L) / n > 30 ? 1 : 2, size = phone ? 26 : Math.min(34, (W - L) / n * every - 8), H = base + size + 32
  const X = (i: number) => L + (i + .5) / n * (W - L - 6), index = (round: number) => races.findIndex(w => w.round === round), coming = index(d.round)
  const outlines = useOutlines(races.flatMap(w => w.circuit.drawing ?? []))
  // the circuits named under the line: all, every second one where there is no room, or six on a phone; always the coming one
  const six = Array.from({ length: Math.min(6, n) }, (_, k) => Math.round(k * (n - 1) / Math.max(1, Math.min(6, n) - 1))), near = six.reduce((a, b) => Math.abs(b - coming) < Math.abs(a - coming) ? b : a, six[0])
  const named = (i: number) => phone ? i === coming || i !== near && six.includes(i) : i % every === coming % every
  const lanes = d.chances.map((c, i) => {
    const y = top + i * lane + (phone ? 52 : 50), x = X(index(c.first)), end = c.pace ? X(index(c.pace)) : W - 2, far = Math.max(x, c.pace ? end : W), who = surname(c.racer.name), what = needs(c)
    // the words beside the light where there is room, else behind the figures above
    const beside = far + 18 + what.length * 6.3 < W, figures = `${fmt(c.value)}, before: ${surname(c.holder)} ${fmt(c.held)}`, both = `${figures} · ${what}`, small = beside || phone && !c.rival ? figures : phone && both.length * 5.6 > W - L ? `${fmt(c.value)}, ${what}` : both
    const wide = (who.length + c.title.length + 3) * 7.4 + small.length * 5.6, right = x - 6 + wide < W, anchor = right || phone ? 'start' as const : 'end' as const, tx = phone ? L : right ? Math.max(L, x - 6) : Math.min(W, Math.max(x + 6, wide))
    return { c, y, x, end, far, who, what, beside, small, anchor, tx, words: anchor === 'end' ? [tx - wide, tx] : [tx, tx + wide] }
  })
  /** The thin line from a light down to its circuit, open where the words of a later record stand. */
  const drop = (i: number) => { const { x, y } = lanes[i]; let from = y + 8, path = ''
    for (const l of lanes.slice(i + 1)) if (l.words[0] - 8 < x && x < l.words[1] + 8) { path += `M${x} ${from}V${l.y - 36}`; from = l.y - 10 }
    return `${path}M${x} ${from}V${base}` }
  return <div ref={el}>
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ height: 'auto' }} className="block overflow-visible" role="group" aria-label="When the records can fall, race by race">
      <defs><filter id={id + 'b'} filterUnits="userSpaceOnUse" x="-30" y="0" width={W + 60} height={H}><feGaussianBlur stdDeviation="7"/></filter></defs>
      <path d={`M${L - 4} ${base}H${W}`} className="stroke-line"/>
      {lanes.map(({ c, y, x, end, far, who, what, beside, small, anchor, tx }, i) => {
        const open = (e: MouseEvent) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); go(page(c.record)) }
        const say = tip({ who: c.racer.name, side: c.racer.team, big: fmt(c.value), say: `${c.title.toLowerCase()}, before: ${surname(c.holder)} with ${fmt(c.held)}`,
          rows: [['Has now', fmt(c.value - c.missing)], ['It takes', what], ['Earliest', gp(races[index(c.first)])], ...(c.streak ? [] : [['At this pace', c.pace ? gp(races[index(c.pace)]) : 'not this season'] as const])], go: 'open the record' })
        return <a key={c.record} href={page(c.record)} onClick={open} className={`${TEAM_TONE} cursor-pointer`} style={tone(c.racer) as CSSProperties} {...say}>
          <defs>
            <linearGradient id={`${id}r${i}`} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2={x} y2="0"><stop offset="0" stopColor="var(--c)" stopOpacity=".04"/><stop offset=".55" stopColor="var(--c)" stopOpacity=".38"/><stop offset="1" stopColor="var(--c)"/></linearGradient>
            <linearGradient id={`${id}d${i}`} gradientUnits="userSpaceOnUse" x1="0" y1={y} x2="0" y2={base}><stop offset="0" stopColor="var(--c)" stopOpacity=".55"/><stop offset="1" stopColor="var(--c)" stopOpacity=".12"/></linearGradient>
            <radialGradient id={`${id}g${i}`}><stop offset="0" stopColor="var(--c)" stopOpacity=".75"/><stop offset=".45" stopColor="var(--c)" stopOpacity=".22"/><stop offset="1" stopColor="var(--c)" stopOpacity="0"/></radialGradient>
          </defs>
          <path d={`M${L - 4} ${y}H${far}`} stroke="transparent" strokeWidth="26"/>
          <path d={`M${L - 4} ${y}H${x}`} stroke={`url(#${id}r${i})`} strokeWidth="12" strokeLinecap="round" filter={`url(#${id}b)`} className="opacity-55 light:opacity-35"/>
          <path d={`M${L - 4} ${y}H${x}`} stroke={`url(#${id}r${i})`} strokeWidth="4" strokeLinecap="round"/>
          {!phone && <path d={drop(i)} fill="none" stroke={`url(#${id}d${i})`} strokeWidth="1.2" className="pointer-events-none"/>}
          {end > x + 14 && <path d={`M${x + 11} ${y}H${end - (c.pace ? 6 : 0)}`} className="stroke-(--c)" strokeWidth="2" strokeDasharray="2 6" strokeLinecap="round" opacity=".8"/>}
          {c.pace != null && end > x + 1 && <circle cx={end} cy={y} r="4" className="fill-canvas stroke-(--c)" strokeWidth="2"/>}
          <circle cx={x} cy={y} r="24" fill={`url(#${id}g${i})`}/><circle cx={x} cy={y} r="5.5" fill="#fff" className="light:stroke-(--c) light:[stroke-width:2.5px]"/>
          <text x={tx} y={y - (phone ? 32 : 18)} textAnchor={anchor} className="fill-ink text-[14px] font-bold">{who} · {c.title}{!phone && <tspan className="fill-muted text-[.893em] font-[450]">{'  ' + small}</tspan>}</text>
          {phone && <text x={tx} y={y - 15} className="fill-muted text-[12px]">{small}</text>}
          {beside && !phone && <text x={far + 18} y={y + 4} className="fill-muted text-[12.5px]">{what}</text>}
        </a> })}
      {races.map((w, i) => { if (!named(i)) return null
        const hit = d.chances.find(c => index(c.first) === i), now = i === coming, x = X(i), k = size / 500
        return <g key={w.round} className={TEAM_TONE} style={hit && tone(hit.racer)} {...tip({ who: w.name, side: `Round ${w.round}`, rows: d.chances.filter(c => c.first === w.round).map(c => [surname(c.racer.name), c.title] as const) })}>
          <rect x={x - size / 2} y={base + 8} width={size} height={size + 22} fill="transparent"/>
          <svg x={x - size / 2} y={base + 10} width={size} height={size} viewBox="0 0 500 500" overflow="visible" fill="none" strokeLinejoin="round" className={hit ? 'stroke-(--c)' : now ? 'stroke-ink' : `stroke-muted ${i < coming ? '[stroke-opacity:.35]' : '[stroke-opacity:.6]'}`}>
            {outlines.get(w.circuit.drawing ?? '')?.map(p => <path key={p} d={p} strokeWidth={(now ? 2.4 : 1.6) / k}/>)}</svg>
          <text x={x} y={base + size + 26} textAnchor="middle" className={`text-[11px] ${now ? 'fill-ink font-[750]' : 'fill-muted font-[550]'}`}>{w.circuit.code}</text>
        </g> })}
    </svg>
  </div>
}
