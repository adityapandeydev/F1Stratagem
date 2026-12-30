import type { Title, TitleChances } from '../api/types/title-chances'
import { FAR_AHEAD, titlePercent } from '../championship/standings'
import { titleForecast } from '../methods/other'
import { sheet } from '../share/sheet'
import { teamDisplayName } from '../theme/teamColours'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { dayTime } from '../ui/time'
import { tip } from '../ui/tip'
import { EmptySmall, INK, paint, percent } from './Forecasts'
import type { Shades } from './shades'

type Props = { chances: TitleChances; shades: Shades; season: number; round?: number | null; day: string }
const gp = (name: string) => name.replace(/Grand Prix$/, 'GP')

/** Who becomes champion. Bars while the title is open; where every season ends once one driver is far ahead; the champion once nobody can pass them. */
export function TitleForecast({ chances, ...rest }: Omit<Props, 'chances'> & { chances?: TitleChances | null }) {
  if (!chances) return <EmptySmall pole={false}/>
  const p = { chances, ...rest }
  return chances.champion ? <Won {...p}/> : (chances.drivers[0]?.chance ?? 0) > FAR_AHEAD ? <FarAhead {...p}/> : <Open {...p}/>
}

const Issued = ({ c }: { c: TitleChances }) => <span className="chip" {...tip({ who: c.as_of ? `After the ${c.as_of.name}` : 'Before the season', text: `Made ${dayTime(c.issued_at)} from ${c.simulated_seasons.toLocaleString()} simulated ends of the season` })}>{c.as_of ? `Issued after round ${c.as_of.round}` : 'Issued before the season'}</span>
const table = ({ chances: c, season }: Props) => sheet(c.drivers, { Driver: d => d.name, Team: d => teamDisplayName(d.team, season), Points: d => d.points, 'Title (%)': d => titlePercent(d.chance, d.can_win, !!c.champion, true),
  'Points at the end, on average': d => d.final, 'Points at the end, from (8 of 10 seasons)': d => d.low, 'Points at the end, to (8 of 10 seasons)': d => d.high })

/** The chances side by side, and what each likely winner of the next race makes of them. */
function Open(p: Props) {
  const { chances, shades, season, round, day } = p, named = chances.drivers.filter((d, i) => i < 5 && d.chance >= .02), who = new Map(chances.drivers.map(d => [d.id, d]))
  const bar = (of: (id: string) => number, big: boolean) => { const rest = 1 - named.reduce((a, d) => a + of(d.id), 0)
    return <div className={`gap-0.5 flex overflow-hidden ${big ? 'h-14.5 rounded-lg' : 'h-6 rounded-lg'}`}>{named.map(d => of(d.id) > 0 && <i key={d.id} className={`tint min-w-0 grid place-items-center not-italic tabular-nums bg-(color:--series) ${INK} ${big ? 'text-[17px]' : 'text-[12.5px] font-[650]'} transition-[flex-grow] duration-440 motion-reduce:transition-none`} style={{ ...paint(d, season, shades), flex: `${of(d.id)} 1 0` }}
      {...tip({ who: d.name, big: `${titlePercent(of(d.id), true, false, true)} %`, say: 'chance of the title' })}>{of(d.id) >= (big ? .06 : .1) ? titlePercent(of(d.id), true, false, false) + (big ? ' %' : '') : ''}</i>)}
      {rest > .002 && <i className="min-w-0 bg-ink/12" style={{ flex: `${rest} 1 0` }} {...tip({ who: 'All others', big: `${percent(rest, 1)} %`, say: 'chance of the title' })}/>}</div> }
  const after = chances.next?.round === round ? chances.if_wins.slice(0, 4) : []
  return <Card className="flex flex-col" eyebrow="Title forecast · every race left, simulated" title="Who becomes champion" actions={<Issued c={chances}/>} table={table(p)}>
    <div className="mt-3">{bar(id => who.get(id)!.chance, true)}</div>
    <ul className="mt-3 mb-6 gap-x-6 gap-y-2 flex flex-wrap text-[13px] font-[650] [&&]:list-none">{named.map(d => <li key={d.id} data-driver={d.id} className="tint gap-2 flex items-center" style={paint(d, season, shades)}><i className="size-2.25 rounded-[3px] bg-(color:--series)" aria-hidden="true"/>{d.short}</li>)}
      {named.reduce((a, d) => a - d.chance, 1) > .002 && <li className="gap-2 flex items-center text-muted"><i className="size-2.25 rounded-[3px] bg-ink/12" aria-hidden="true"/>Others</li>}</ul>
    {after.length > 0 && <><h3 className="mb-2 text-[14px] font-bold">And after {day}, if</h3>
      {after.map(w => <div key={w.id} className="h-11.75 gap-3 grid grid-cols-[134px_minmax(0,1fr)] upto-760:grid-cols-[104px_minmax(0,1fr)] items-center border-t border-line text-[13.5px] font-[650]" {...tip({ who: `${who.get(w.id)?.name ?? w.id} wins`, big: `${percent(w.chance)} %`, say: 'chance of that' })}><span className="truncate">{who.get(w.id)?.short ?? w.id} wins</span>{bar(id => w.titles.find(t => t.id === id)?.chance ?? 0, false)}</div>)}</>}
    <span className="mt-auto"/><Method m={titleForecast}/>
  </Card>
}

/** Points today (dot) and where 8 of 10 simulated seasons end (bar, with the average), on one scale for every row. */
function Road({ d, x, reach, low }: { d: Title; x: (v: number) => number; reach?: number; low?: boolean }) {
  const top = low ? 'top-3.25' : 'top-4', from = Math.min(x(d.points), x(d.low))
  return <div className={`relative ${low ? 'h-12' : 'h-13.5'}`} aria-hidden="true">
    {reach != null && <i className="absolute inset-y-0 border-l-[1.5px] border-dashed border-l-ink/45" style={{ left: `${x(reach)}%` }}/>}
    <i className={`absolute ${low ? 'top-5.5' : 'top-6.25'} h-0.5 bg-(--series) opacity-55`} style={{ left: `${from}%`, width: `${x(d.low) - from}%` }}/>
    <i className={`absolute ${low ? 'top-4.5' : 'top-5.25'} -ml-1.25 size-2.5 rounded-circle bg-(--series)`} style={{ left: `${x(d.points)}%` }}/>
    <i className={`absolute ${top} h-5 min-w-1 rounded-lg bg-(--series) transition-[left,width] duration-440 motion-reduce:transition-none`} style={{ left: `${x(d.low)}%`, width: `${x(d.high) - x(d.low)}%` }}/>
    <i className={`absolute ${low ? 'top-2.5' : 'top-3.25'} h-6.5 w-0.75 -ml-px rounded-xs bg-ink`} style={{ left: `${x(d.final)}%` }}/>
    <span className={`absolute ${low ? 'top-8.75' : 'top-9.5'} -translate-x-1/2 text-[11.5px] leading-none font-[650] tabular-nums`} style={{ left: `${x(d.final)}%` }}>{d.final}</span></div>
}
const road = (d: Title) => tip({ who: d.name, side: d.team, steps: [[String(d.points), 'today'], [String(d.final), 'at the end, on average'], [`${d.low} to ${d.high}`, 'in 8 of 10 seasons']] })
const scale = (rows: Title[]) => { const lo = Math.min(...rows.map(d => Math.min(d.points, d.low))), hi = Math.max(...rows.map(d => d.high)); return (v: number) => 3 + (v - lo) / Math.max(1, hi - lo) * 93 }

/** One driver far ahead: where everybody's season ends, and in how many of the simulated seasons each of them is champion. */
function FarAhead(p: Props) {
  const { chances, shades, season, round, day } = p, first = chances.drivers[0], n = chances.drivers.filter(d => d.can_win).length
  const rows = chances.drivers.slice(0, Math.min(6, Math.max(4, n))), x = scale(rows), next = chances.next?.round === round
  const cols = next ? 'grid-cols-[82px_minmax(0,1fr)_82px_64px] upto-760:grid-cols-[78px_minmax(0,1fr)_78px]' : 'grid-cols-[82px_minmax(0,1fr)_82px] upto-760:grid-cols-[78px_minmax(0,1fr)_78px]'
  return <Card className="flex flex-col" eyebrow={`Title forecast · ${chances.simulated_seasons.toLocaleString()} simulated seasons`} title="Who becomes champion" actions={<Issued c={chances}/>} table={table(p)}>
    <div className={`mt-2 pb-2 gap-3 grid ${cols} items-end text-muted text-[12px] leading-tight`}><span/><span>points: today, and at the end of the season</span><span className="text-right">champion</span>{next && <span className="text-right upto-760:hidden">with a win on {day}</span>}</div>
    <ol className="[&&]:list-none">{rows.map(d => { const own = chances.if_wins.find(w => w.id === d.id)?.titles.find(t => t.id === d.id)?.chance ?? (chances.if_wins.some(w => w.id === d.id) ? 0 : null)
      return <li key={d.id} data-driver={d.id} className={`tint gap-3 grid ${cols} items-center border-t border-line text-[14px]`} style={paint(d, season, shades)} {...road(d)}>
        <b className="truncate">{d.short}</b><Road d={d} x={x} reach={first.low}/>
        <span className="text-right tabular-nums"><b className="block text-[17px] font-[650] leading-tight whitespace-nowrap">{titlePercent(d.chance, d.can_win, false, true)} %</b><small className="block text-muted text-[11.5px] whitespace-nowrap">{!d.can_win ? 'too far behind' : d.seasons ? `${d.seasons.toLocaleString()} ${d.seasons === 1 ? 'season' : 'seasons'}` : 'no season'}</small></span>
        {next && <span className="text-right text-muted text-[16px] tabular-nums whitespace-nowrap upto-760:hidden">{own === null ? '–' : `${titlePercent(own, d.can_win, false, true)} %`}</span>}</li> })}</ol>
    <p className="mt-3 text-muted text-[12.5px]">Dot: today. Bar: where 8 of 10 seasons end. Dashed: what {first.short} reaches in 9 of 10.</p>
    <span className="mt-auto"/><Method m={titleForecast}/>
  </Card>
}

/** The title is won: the champion with every race of the season as a ring, and the places still open behind them. */
function Won(p: Props) {
  const { chances, shades, season } = p, c = chances.champion!, d = chances.drivers.find(x => x.id === c.id)!, behind = chances.drivers.filter(x => x.id !== c.id).sort((a, b) => b.points - a.points).slice(0, 3)
  const n = c.races.length, x = scale(behind), over = chances.races_left === 0, first = d.name.endsWith(d.short) ? d.name.slice(0, -d.short.length).trim() : ''
  const arc = (i: number) => { const g = .032, at = (a: number) => `${112 + 94 * Math.cos(a - Math.PI / 2)} ${112 + 94 * Math.sin(a - Math.PI / 2)}`; return `M${at(i / n * 2 * Math.PI + g)}A94 94 0 0 1 ${at((i + 1) / n * 2 * Math.PI - g)}` }
  const facts: [string, string][] = [[c.wins == null ? '–' : String(c.wins), c.wins === 1 ? 'win' : 'wins'], [c.podiums == null ? '–' : String(c.podiums), c.podiums === 1 ? 'podium' : 'podiums'], ...(behind[0] ? [[`+${d.points - behind[0].points}`, `over ${behind[0].short}`] as [string, string]] : [])]
  return <Card className="flex flex-col" eyebrow="Drivers’ championship · decided" title="The champion" table={table(p)}
    actions={<span className="chip">{over ? 'Season over' : `${chances.races_left} ${chances.races_left === 1 ? 'race' : 'races'} left`}</span>}>
    <div className="mt-3 gap-8 upto-760:gap-6 flex items-center upto-760:flex-col upto-760:items-start">
      <svg viewBox="0 0 224 224" className="tint flex-none size-56 [filter:drop-shadow(0_0_24px_color-mix(in_srgb,var(--series)_36%,transparent))]" style={paint(d, season, shades)} role="img" aria-label={`${d.name}: ${d.points} points`}>
        {c.races.map((r, i) => <path key={r.round} d={arc(i)} fill="none" strokeWidth={r.run ? 17 : 3} className={!r.run ? 'stroke-ink/18' : r.position === 1 ? 'stroke-[#f0b03a]' : 'stroke-(--series)'}
          {...tip({ who: gp(r.name), side: `R${r.round}`, big: r.position ? `P${r.position}` : undefined, text: !r.run ? 'Still to come.' : r.position ? undefined : r.result ? 'Not classified.' : 'No result published.' })}/>)}
        <text x="112" y="121" textAnchor="middle" className="fill-ink text-[56px] font-[250] tracking-[-.05em]">{d.points}</text><text x="112" y="144" textAnchor="middle" className="fill-muted text-[13px]">points</text></svg>
      <div className="min-w-0"><p className="eyebrow [&&]:text-[#ffd66b] light:[&&]:text-[#8a6d00]">World champion {season}</p>
        <p className="mt-2 text-[clamp(28px,2.6vw,38px)] font-[720] tracking-[-.035em] leading-[1.08]">{first && <>{first}<br/></>}{d.short}</p>
        {c.won && <p className="mt-2 text-muted text-[13.5px] leading-normal">Won at the {c.won.name},<br/>{c.left ? `with ${c.left} ${c.left === 1 ? 'race' : 'races'} left` : 'the last race'}.</p>}
        <dl className="mt-4 gap-6 flex">{facts.map(([v, k]) => <div key={k} className="flex flex-col-reverse"><dt className="text-muted text-[12px]">{k}</dt><dd className="text-[25px] font-light tracking-[-.03em] leading-tight tabular-nums">{v}</dd></div>)}</dl></div>
    </div>
    <h3 className="mt-4 mb-2 text-[14px] font-bold">{over ? 'Behind them' : 'Still open: the places behind'}</h3>
    <ol className="[&&]:list-none">{behind.map(b => <li key={b.id} data-driver={b.id} className={`tint min-h-11 gap-3 grid ${over ? 'grid-cols-[minmax(0,1fr)_auto]' : 'grid-cols-[82px_minmax(0,1fr)_84px]'} items-center border-t border-line text-[14px]`} style={paint(b, season, shades)} {...(over ? {} : road(b))}>
      <b className="truncate">{b.short}</b>{!over && <Road d={b} x={x} low/>}<span className="text-right text-muted text-[12.5px] tabular-nums">{over ? `${b.points} points` : `${b.low} to ${b.high}`}</span></li>)}</ol>
    <p className="mt-3 text-muted text-[12.5px]">Ring: one part for each race, gold: won.{!over && ' Bars: points at the end in 8 of 10 simulated seasons.'}</p>
    <span className="mt-auto"/><Method m={titleForecast}/>
  </Card>
}
