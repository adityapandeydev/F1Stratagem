import { useMemo } from 'react'
import { Link, useNavigate } from 'react-router'
import type { CareerSeason, DirectoryEntry, EngineYear } from '../api/types/history-directory'
import { TEAM_TONE } from '../analysis/picked'
import { count } from '../analysis/Tyre'
import { colour, engineTint } from '../championship/standings'
import { sheet } from '../share/sheet'
import { teamDisplayName } from '../theme/teamColours'
import { usePhone } from '../ui/phone'
import { tip } from '../ui/tip'
import { useWidth } from '../ui/width'

export type Kind = 'drivers' | 'constructors' | 'engines' | 'nations'
type Season = CareerSeason | EngineYear
export type Figure = 'starts' | 'drivers' | 'wins' | 'podiums' | 'poles' | 'titles'

const seasonsOf = (e: DirectoryEntry): Season[] => e.years.length ? e.years : e.seasons
const teamOf = (e: DirectoryEntry, s: Season, kind: Kind) => kind === 'constructors' ? e.name : 'team' in s ? s.team?.name : undefined
const winnersOf = (s: Season) => 'winners' in s ? s.winners : []
const figures: Record<Kind, [Figure, string][]> = {
  drivers: [['starts', 'Starts'], ['wins', 'Wins'], ['podiums', 'Podiums'], ['poles', 'Poles'], ['titles', 'Titles']],
  constructors: [['starts', 'Starts'], ['wins', 'Wins'], ['podiums', 'Podiums'], ['poles', 'Poles'], ['titles', 'Titles']],
  engines: [['starts', 'Races'], ['wins', 'Wins'], ['podiums', 'Podiums'], ['poles', 'Poles'], ['titles', 'Titles']],
  nations: [['drivers', 'Drivers'], ['wins', 'Wins'], ['podiums', 'Podiums'], ['poles', 'Poles'], ['titles', 'Titles']],
}
const GOLD = '#e8b93c', H = 50, MID = 23
const GRID = 'gap-x-3 grid grid-cols-[30px_196px_minmax(0,1fr)_repeat(5,60px)] items-center [&&]:upto-1280:grid-cols-[26px_164px_minmax(0,1fr)_repeat(5,50px)] [&&]:upto-1280:gap-x-2'

/** Every season of everyone listed, for the file. */
export const careersTable = (rows: DirectoryEntry[], kind: Kind) => sheet(rows.flatMap(e => seasonsOf(e).map(s => ({ e, s }))), { Name: r => r.e.name, Season: r => r.s.season,
  ...(kind === 'drivers' && { Team: (r: { e: DirectoryEntry; s: Season }) => { const t = teamOf(r.e, r.s, kind); return t ? teamDisplayName(t, r.s.season) : null } }),
  Races: r => r.s.races, Wins: r => r.s.wins,
  ...(kind === 'engines' && { Winners: (r: { e: DirectoryEntry; s: Season }) => winnersOf(r.s).map(w => `${w.driver.name} (${teamDisplayName(w.team.name, r.s.season)}) ${w.wins}`).join(', ') || null }),
  [kind === 'constructors' ? "Constructors' champion" : kind === 'engines' ? "Powered the drivers' champion" : "Drivers' champion"]: r => r.e.title_years.includes(r.s.season),
  ...(kind === 'engines' && { "Powered the constructors' champion": (r: { e: DirectoryEntry; s: Season }) => r.e.constructor_title_years.includes(r.s.season) }) })

/** One line a career: a bar for every season, taller with the share of its races won, in the colour of the team. */
export function Careers({ rows, all, kind, last, sort, by }: { rows: DirectoryEntry[]; all: DirectoryEntry[]; kind: Kind; last: number; sort: { key: string; desc: boolean }; by: (key: Figure | 'name') => void }) {
  const phone = usePhone(), go = useNavigate(), [el, W] = useWidth<HTMLDivElement>(260, 900)
  const step = W / (last - 1949), x = (year: number) => (year - 1950) * step
  // the races of a season: as many as the busiest of the list started
  const held = useMemo(() => { const m = new Map<number, number>(); for (const e of all) for (const s of seasonsOf(e)) m.set(s.season, Math.max(m.get(s.season) ?? 1, s.races)); return m }, [all])
  const about = (e: DirectoryEntry, s: Season) => { const team = kind === 'drivers' && teamOf(e, s, kind), made = kind === 'engines' ? 'powered ' : ''
    return { who: e.name, side: String(s.season), big: s.wins ? count(s.wins, 'win') : 'No win', say: `${s.wins ? 'from' : 'in'} ${count(s.races, 'race')}${team ? ` with ${teamDisplayName(team, s.season)}` : ''}`,
      rows: winnersOf(s).slice(0, 6).map(v => [`${v.driver.name}, ${teamDisplayName(v.team.name, s.season)}`, v.wins] as const),
      foot: [e.title_years.includes(s.season) && (kind === 'constructors' ? "constructors' champion" : `${made}${kind === 'nations' ? 'its ' : kind === 'engines' ? 'the ' : ''}${kind === 'nations' ? "driver was champion" : "drivers' champion"}`), e.constructor_title_years.includes(s.season) && "powered the constructors' champion"].filter(Boolean).join(' · ') || undefined, go: 'open the season' } }
  const strip = (e: DirectoryEntry) => <svg className="relative z-1 block overflow-visible pointer-events-none" width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${e.name}: ${count(e.wins, 'win')}, season by season`}>
    <path d={`M0 ${MID}H${W}`} stroke="var(--line)"/>
    {seasonsOf(e).map(s => { const share = s.wins / held.get(s.season)!, h = s.wins ? 11 + share * 31 : 7, champion = e.title_years.includes(s.season), team = teamOf(e, s, kind)
      return <g key={s.season} className={`${TEAM_TONE} group/bar pointer-events-auto cursor-pointer`} style={kind === 'engines' ? engineTint(e.name) : kind === 'nations' ? undefined : colour(team, s.season)} onClick={() => go(`/history/seasons/${s.season}`)} {...tip(about(e, s))}>
        <rect x={x(s.season)} y="0" width={step} height={H} className="fill-transparent group-hover/bar:fill-ink-9"/>
        <rect x={x(s.season) + .7} y={MID - h / 2} width={step - 1.4} height={h} rx="2.4" fill={kind === 'nations' ? 'var(--status-swept)' : 'var(--c)'} opacity={s.wins ? .72 + .28 * share : .5}/>
        {champion && <rect x={x(s.season) + .7} y={H - 4} width={step - 1.4} height="3.6" rx="1.6" fill={GOLD}/>}
      </g> })}
  </svg>
  const span = (e: DirectoryEntry) => `${e.first_season}${e.last_season >= last ? ' to today' : e.last_season > e.first_season ? ` to ${e.last_season}` : ''}`
  const named = (e: DirectoryEntry) => kind === 'drivers' ? <Link to={`/history/drivers/${e.id}`} className="font-[680] text-[14.5px] after:absolute after:inset-0 after:rounded-xl hover:underline underline-offset-3">{e.name}</Link>
    : <span className="font-[680] text-[14.5px]">{kind === 'constructors' ? teamDisplayName(e.name, e.last_season) : e.name}</span>
  const head = (key: Figure | 'name', label: string) => <button key={key} type="button" aria-pressed={sort.key === key} onClick={() => by(key)}
    className={`cursor-pointer whitespace-nowrap text-muted hover:text-ink aria-pressed:text-ink aria-pressed:font-bold ${key === 'name' ? 'text-left' : 'text-right'}`}>{label}{sort.key === key && <i className="ml-1 not-italic" aria-hidden="true">{sort.desc ? '↓' : '↑'}</i>}</button>
  const axis = <svg className="block overflow-visible text-[11px]" width={W} height="14" aria-hidden="true">{[1950, 1960, 1970, 1980, 1990, 2000, 2010, 2020].filter(y => !phone || y % 20 === 10).map(y => <text key={y} x={x(y)} y="11" className="fill-muted">{y}</text>)}</svg>
  return <div className="mt-2 grid grid-cols-[minmax(0,1fr)] text-[13px]">
    {phone ? <><div className="mb-3 gap-x-4 gap-y-1 flex flex-wrap text-[12.5px]">{figures[kind].map(([k, l]) => head(k, l))}</div><div ref={el}>{axis}</div></>
      : <div className={`${GRID} pb-2 text-[11.5px]`}><span className="text-quiet">#</span>{head('name', kind[0].toUpperCase() + kind.slice(1, -1))}<div ref={el}>{axis}</div>{figures[kind].map(([k, l]) => head(k, l))}</div>}
    <ol>{rows.map((e, i) => phone
      ? <li key={e.id} data-driver={kind === 'drivers' ? e.id : undefined} data-team={kind === 'constructors' ? e.id : undefined} className="py-3 relative min-w-0 border-t border-line">
        <div className="gap-3 flex items-baseline"><span className="text-quiet text-[12px] tabular-nums">{i + 1}</span><span className="min-w-0 flex-1">{named(e)}<small className="block text-muted text-[12px]">{[e.nationality, span(e)].filter(Boolean).join(' · ')}</small></span>
          <span className="text-right"><b className="text-[24px] font-[250] tracking-[-.03em] tabular-nums">{e.wins}</b><small className="ml-1 text-muted">{e.wins === 1 ? 'win' : 'wins'}</small></span></div>
        <div className="mt-1">{strip(e)}</div>
        <p className="mt-1 text-muted text-[12px]">{figures[kind].filter(([k]) => k !== 'wins' && k !== 'titles').map(([k, l]) => `${e[k]} ${l.toLowerCase()}`).join(' · ')}{e.titles > 0 && <b className="ml-1.5 text-[#e8b93c] light:text-[#8a5a00]">{count(e.titles, 'title')}</b>}</p>
      </li>
      : <li key={e.id} data-driver={kind === 'drivers' ? e.id : undefined} data-team={kind === 'constructors' ? e.id : undefined} className={`${GRID} relative h-13.5 border-t border-line hover:bg-ink-3`}>
        <span className="text-quiet text-[12px] tabular-nums">{i + 1}</span>
        <span className="leading-[1.3] min-w-0">{named(e)}<small className="block truncate text-muted text-[12px]">{[e.nationality, span(e)].filter(Boolean).join(' · ')}</small></span>
        {strip(e)}
        {figures[kind].map(([k]) => <span key={k} className={`text-right tabular-nums ${k === 'wins' ? 'text-[22px] font-[280] tracking-[-.03em]' : k === 'titles' && e.titles ? 'text-[15px] font-bold text-[#e8b93c] light:text-[#8a5a00]' : 'text-[14.5px] text-muted'}`}>{e[k] || '–'}</span>)}
      </li>)}</ol>
  </div>
}

/** What the marks mean. */
export const CareersKey = ({ kind }: { kind: Kind }) => <p className="mt-4 gap-x-6 gap-y-2 flex flex-wrap items-center text-muted text-[12.5px]">
  <span className="gap-2 inline-flex items-center"><i className="h-2.5 w-1.75 rounded-[2px] bg-ink opacity-50"/><i className="-ml-1 h-6.5 w-1.75 rounded-[2px] bg-ink"/>one season, taller with more of its races won</span>
  <span className="gap-2 inline-flex items-center"><i className="h-1 w-3 rounded-[2px] bg-[#e8b93c]"/>{{ drivers: 'champion', constructors: "constructors' champion", engines: "powered the drivers' champion", nations: 'one of its drivers was champion' }[kind]}</span></p>
