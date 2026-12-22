import { Link } from 'react-router'
import { surname } from '../analysis/picked'
import type { SeasonSummary } from '../api/types/seasons'
import { colour, fmt } from '../championship/standings'
import { championsWall } from '../methods/history'
import { sheet } from '../share/sheet'
import { teamDisplayName } from '../theme/teamColours'
import { Card } from '../ui/Card'
import { Method } from '../ui/Method'
import { usePhone } from '../ui/phone'
import { tip } from '../ui/tip'

const ordinal = (n: number) => `${n}${n % 100 > 3 && n % 100 < 21 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`
const decided = (s: SeasonSummary) => !!s.drivers_champion
const driverOf = (s: SeasonSummary) => s.drivers_champion ?? s.drivers_leader
const teamOf = (s: SeasonSummary) => s.drivers_leader && s.drivers_leader.id === driverOf(s)?.id ? s.drivers_leader.constructor.name : undefined
const makerOf = (s: SeasonSummary) => decided(s) ? s.constructors_champion : s.constructors_leader
const BLOCK = 'bg-[linear-gradient(90deg,var(--series),color-mix(in_srgb,var(--series)_58%,#0b0c10))]'

/** Seasons in a row that belong together; one that is not decided stands alone. */
function runs(list: SeasonSummary[], key: (s: SeasonSummary) => string | undefined) {
  const out: SeasonSummary[][] = []
  for (const s of list) { const l = out.at(-1), k = key(s); if (l && k && decided(s) && key(l[0]) === k) l.push(s); else out.push([s]) }
  return out
}

/** Every season on one wall: a row for each decade, titles in a row joined into one block; a season opens its page. */
export function ChampionsWall({ seasons }: { seasons: SeasonSummary[] }) {
  const phone = usePhone(), columns = phone ? 5 : 10
  const all = [...seasons].sort((a, b) => a.season - b.season), last = all[all.length - 1].season
  // how many titles in a row each season's champion had by then, whatever the team
  const nth = new Map<number, number>()
  all.forEach((s, i) => nth.set(s.season, decided(s) && i && decided(all[i - 1]) && all[i - 1].drivers_champion!.id === s.drivers_champion!.id ? nth.get(s.season - 1)! + 1 : 1))
  // two champions with one family name keep their initial
  const families = new Map<string, Set<string>>()
  for (const s of all) { const d = driverOf(s); if (d) families.set(surname(d.name), (families.get(surname(d.name)) ?? new Set()).add(d.id)) }
  const short = (name: string) => (families.get(surname(name))?.size ?? 0) > 1 ? `${name[0]}. ${surname(name)}` : surname(name)
  const rows: { from: number; list: SeasonSummary[] }[] = []
  for (let y = 1950; y <= last; y += columns) rows.push({ from: y, list: all.filter(s => s.season >= y && s.season < y + columns) })
  const about = (s: SeasonSummary) => {
    const d = driverOf(s), team = teamOf(s), c = makerOf(s), rows: [string, string | number][] = []
    if (d) rows.push([decided(s) ? 'Champion' : 'Leading', `${d.name}${team ? `, ${teamDisplayName(team, s.season)}` : ''}`])
    if (s.drivers_points != null) rows.push(['Points', fmt(s.drivers_points)])
    if (c) rows.push(['Constructor', teamDisplayName(c.name, s.season)])
    if (c && s.constructors_points != null) rows.push(['Its points', fmt(s.constructors_points)])
    rows.push(['Races', s.rounds])
    if (s.sprints) rows.push(['Sprints', s.sprints])
    return { who: String(s.season), side: decided(s) ? undefined : 'not decided yet', rows, foot: s.has_notes ? 'its standings have notes on the season page' : undefined, go: 'open the season' }
  }
  /** The seasons of a block, each its own link over the block. */
  const links = (run: SeasonSummary[], hidden?: boolean) => <span className="absolute inset-0 flex" aria-hidden={hidden}>{run.map((s, i) => <Link key={s.season} to={`/history/seasons/${s.season}`} tabIndex={hidden ? -1 : undefined} aria-label={`${s.season}${driverOf(s) ? `, ${driverOf(s)!.name}` : ''}`}
    className={`flex-1 relative transition-colors duration-150 hover:bg-white/14 focus-visible:bg-white/20 ${i ? "before:absolute before:bottom-0 before:left-0 before:h-2 before:w-px before:bg-white/35 before:content-['']" : ''}`} {...tip(about(s))}/>)}</span>
  const line = (run: SeasonSummary[]) => {
    const a = run[0], b = run[run.length - 1], n = nth.get(b.season)!
    if (!decided(a)) return `${a.season} · leading`
    if (phone && run.length === 1) return String(a.season)
    const span = run.length > 1 ? `${a.season} to ${phone ? String(b.season).slice(2) : b.season}` : String(a.season)
    return n === 1 ? span : n === run.length ? `${span} · ${n} in a row` : `${span} · ${ordinal(n)} in a row`
  }
  const grid = phone ? 'gap-x-1.25 grid grid-cols-5' : 'gap-x-1.25 grid grid-cols-10', at = (run: SeasonSummary[], from: number) => ({ gridColumn: `${run[0].season - from + 1} / span ${run.length}` })
  return <Card className="champ-full" eyebrow="1950 to today" title="Every champion, and every run of titles" table={sheet(all, { Season: s => s.season, "Drivers' champion": s => s.drivers_champion?.name, Team: s => decided(s) && teamOf(s) ? teamDisplayName(teamOf(s)!, s.season) : null, Points: s => decided(s) ? s.drivers_points : null,
    "Constructors' champion": s => s.constructors_champion ? teamDisplayName(s.constructors_champion.name, s.season) : null, "Constructors' points": s => s.constructors_champion ? s.constructors_points : null, Races: s => s.rounds, Sprints: s => s.sprints })}>
    <div className="mt-3 gap-3.5 grid">{rows.map(({ from, list }) => <div key={from} className="gap-x-5 grid grid-cols-[64px_minmax(0,1fr)] items-start [&&]:upto-700:grid-cols-[minmax(0,1fr)]">
      {(!phone || from % 10 === 0) && <h3 className="text-[21px] font-[250] tracking-[-.02em] leading-13.5 upto-700:leading-8">{Math.floor(from / 10) * 10}s</h3>}
      <div>
        <div className={grid}>
          {runs(list, s => `${driverOf(s)?.id} ${teamOf(s)}`).map(run => <div key={run[0].season} style={{ ...at(run, from), ...colour(teamOf(run[0]), run[0].season) }}
            className={`tint h-13.5 px-3 upto-700:px-2 relative overflow-hidden rounded-xl flex flex-col justify-center text-white ${BLOCK} ${decided(run[0]) ? '' : 'opacity-75'}`}>
            <b className={`truncate tracking-[-.01em] leading-[1.25] ${run.length > 1 ? 'text-[17px]' : 'text-[14.5px] upto-700:text-[12.5px]'}`}>{driverOf(run[0]) ? short(driverOf(run[0])!.name) : '–'}</b>
            <small className="truncate text-[11.5px] opacity-88 tabular-nums upto-700:text-[10.5px]">{line(run)}</small>{links(run)}</div>)}
          {Array.from({ length: Math.max(0, from + columns - 1 - last) }, (_, i) => last + 1 + i).map(y => <span key={y} style={{ gridColumn: y - from + 1 }} className="h-13.5 px-3 upto-700:px-2 rounded-xl border border-dashed border-line flex items-center text-quiet text-[12px] tabular-nums">{y}</span>)}
        </div>
        <div className={`mt-1 ${grid}`}>
          {from === 1950 && <span className="col-span-5 text-quiet text-[11px] leading-5">no title for constructors until 1958</span>}
          {runs(list.filter(makerOf), s => makerOf(s)?.id).map(run => <div key={run[0].season} style={{ ...at(run, from), ...colour(makerOf(run[0])!.name, run[0].season) }}
            className="tint h-5 px-2.5 upto-700:px-2 relative overflow-hidden rounded-md bg-[color-mix(in_srgb,var(--series)_55%,#0b0c10)] text-white"><small className="block truncate text-[11px] font-semibold leading-5">{phone ? teamDisplayName(makerOf(run[0])!.name, run[0].season).split('-')[0] : teamDisplayName(makerOf(run[0])!.name, run[0].season)}</small>{links(run, true)}</div>)}
        </div>
      </div>
    </div>)}</div>
    <Method m={championsWall} lead={`Large: the driver. Below: the constructor. Click a year to open the season.${decided(all[all.length - 1]) ? '' : ` ${last} is not decided yet.`}`}/>
  </Card>
}
