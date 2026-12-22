import { useState } from 'react'
import { useNavigate } from 'react-router'
import type { DirectoryEntry, EngineYear } from '../api/types/history-directory'
import { TEAM_TONE } from '../analysis/picked'
import { count } from '../analysis/Tyre'
import { engineTint } from '../championship/standings'
import { sheet } from '../share/sheet'
import { teamDisplayName } from '../theme/teamColours'
import { usePhone } from '../ui/phone'
import { tip } from '../ui/tip'

const MAIN = 12, CHIPS = 12
const WIDE = { W: 1282, x0: 158, x1: 1092, row: 52, top: 32, half: 22, band: 26, font: 15, dot: 4 }
const NARROW: typeof WIDE = { W: 440, x0: 4, x1: 436, row: 78, top: 30, half: 17, band: 50, font: 15.5, dot: 3 }

/** Every season of every maker shown, for the file. */
export const engineYearsTable = (rows: DirectoryEntry[]) => sheet(rows.flatMap(e => e.years.map(y => ({ e, y }))), { Engine: r => r.e.name, Season: r => r.y.season, Races: r => r.y.races, Wins: r => r.y.wins,
  Winners: r => r.y.winners.map(w => `${w.driver.name} (${teamDisplayName(w.team.name, r.y.season)}) ${w.wins}`).join(', ') || null, "Powered the drivers' champion": r => r.e.title_years.includes(r.y.season), "Powered the constructors' champion": r => r.e.constructor_title_years.includes(r.y.season) })

/** Every engine maker on one line through the years: the band is as thick as the wins of the season. */
export function EngineYears({ rows, last, pick }: { rows: DirectoryEntry[]; last: number; pick: (name: string) => void }) {
  const phone = usePhone(), go = useNavigate(), [all, setAll] = useState(false)
  const main = rows.slice(0, MAIN), others = rows.slice(MAIN), g = phone ? NARROW : WIDE
  const w = (g.x1 - g.x0) / (last - 1949), x = (year: number) => g.x0 + (year - 1950) * w, most = Math.max(1, ...rows.flatMap(e => e.years.map(y => y.wins)))
  const H = g.top + main.length * g.row + 4, h = (y: EngineYear) => 1.5 + y.wins / most * (g.half - 1.5)
  const about = (e: DirectoryEntry, y: EngineYear) => ({ who: e.name, side: String(y.season), big: y.wins ? count(y.wins, 'win') : 'No win', say: `${y.wins ? 'from' : 'in'} ${count(y.races, 'race')}`,
    rows: y.winners.slice(0, 6).map(v => [`${v.driver.name}, ${teamDisplayName(v.team.name, y.season)}`, v.wins] as const),
    foot: [e.title_years.includes(y.season) && "powered the drivers' champion", e.constructor_title_years.includes(y.season) && "powered the constructors' champion"].filter(Boolean).join(' · ') || undefined, go: 'open the season' })
  return <>
    <svg data-whole="" className="mt-1 block w-full h-auto overflow-visible" viewBox={`0 0 ${g.W} ${H}`} fontSize={g.font} role="img" aria-label="The wins of every engine maker, season by season">
      {last > 1950 && <rect x={x(last)} y={g.top - 6} width={w} height={H - g.top + 6} className="fill-ink-5"/>}
      {[1950, 1960, 1970, 1980, 1990, 2000, 2010, 2020].filter(y => y <= last && (!phone || y % 20 === 10)).map(y => <g key={y}><path d={`M${x(y)} ${g.top - 6}V${H}`} stroke="var(--line)"/><text x={x(y)} y={g.top - 14} textAnchor={phone && y === 1950 ? 'start' : 'middle'} fontSize="12" className="fill-muted">{y}</text></g>)}
      {!phone && <g fontSize="12" className="fill-muted" textAnchor="end"><text x="1176" y={g.top - 14}>wins</text><text x={g.W} y={g.top - 14}>drivers' titles</text></g>}
      {main.map((e, i) => { const y0 = g.top + i * g.row, mid = y0 + g.band, titles = count(e.titles, 'title')
        return <g key={e.id} className={TEAM_TONE} style={engineTint(e.name)}>
          <path d={`M${g.x0} ${mid}H${g.x1}`} stroke="var(--line)"/>
          {phone ? <><text x="4" y={y0 + 20} className="fill-ink font-bold">{e.name}</text><text x={g.x1} y={y0 + 20} textAnchor="end" className="fill-ink font-bold tabular-nums">{e.wins}<tspan className="fill-muted font-medium" fontSize="13">{` ${e.wins === 1 ? 'win' : 'wins'}${e.titles ? ` · ${titles}` : ''}`}</tspan></text></>
            : <><text x="0" y={mid + 5} className="fill-ink font-bold">{e.name}</text><text x="1176" y={mid + 8} textAnchor="end" fontSize="24" className="fill-ink font-[250] tracking-[-.04em] tabular-nums">{e.wins}</text>
              <text x={g.W} y={mid + 5} textAnchor="end" fontSize="13" className="fill-muted" {...tip({ who: e.name, rows: [["Drivers' titles", e.titles], ["Constructors' titles", e.constructor_title_years.length]] })}>{e.titles ? titles : '–'}</text></>}
          {runs(e.years).map(run => <path key={run[0].season} d={band(run.map(y => [x(y.season), h(y)]), w, mid)} fill="var(--c)"/>)}
          {e.title_years.map(y => <circle key={y} cx={x(y) + w / 2} cy={mid} r={g.dot} fill="#ffd66b" stroke="#16120a" strokeWidth="1.2"/>)}
          {e.years.map(y => <rect key={y.season} x={x(y.season)} y={mid - g.half - 2} width={w} height={2 * g.half + 4} rx="3" className="fill-transparent cursor-pointer hover:fill-ink-10" onClick={() => go(`/history/seasons/${y.season}`)} {...tip(about(e, y))}/>)}
        </g> })}
    </svg>
    <p className="mt-3 gap-x-5 gap-y-1.5 flex flex-wrap text-muted text-[12.5px]"><span className="gap-2 inline-flex items-center"><i className="size-2.25 rounded-circle bg-[#ffd66b] shadow-[0_0_0_1px_#16120a]"/>powered the drivers' champion</span><span>The thicker the band, the more wins that season; a thin line is a season without one.</span></p>
    {others.length > 0 && <div data-screen="" className="mt-5"><p className="eyebrow mb-2.5">The other {others.length} makers</p>
      <div className="gap-2 flex flex-wrap">{others.slice(0, all ? undefined : CHIPS).map(e => <button key={e.id} type="button" onClick={() => pick(e.name)} {...tip({ who: e.name, text: 'Show only this maker.' })}
        className="px-3 h-8 rounded-[11px] border border-line bg-surface text-[13px] font-[650] cursor-pointer hover:bg-pressed">{e.name}<span className="ml-1.75 text-muted font-medium">{e.wins ? count(e.wins, 'win') : e.podiums ? count(e.podiums, 'podium') : e.first_season === e.last_season ? e.first_season : `${e.first_season}–${e.last_season}`}</span></button>)}
        {others.length > CHIPS && <button type="button" onClick={() => setAll(!all)} className="px-3 h-8 rounded-[11px] border border-line text-[13px] font-[650] cursor-pointer hover:bg-pressed">{all ? 'Fewer' : `${others.length - CHIPS} more`}</button>}</div></div>}
  </>
}

/** Seasons in a row, one list for each spell. */
const runs = (years: EngineYear[]) => years.reduce<EngineYear[][]>((all, y) => { const last = all[all.length - 1]; if (last && last[last.length - 1].season === y.season - 1) last.push(y); else all.push([y]); return all }, [])

/** The outline of one spell: `half` thick on each side in the middle of its season, level curves between. */
function band(points: [left: number, half: number][], w: number, mid: number) {
  const first = points[0], last = points[points.length - 1], thin = Math.min(1.5, first[1])
  const edge: [number, number][] = [[first[0] + 1, thin], ...points.map(([l, v]): [number, number] => [l + w / 2, v]), [last[0] + w - 1, thin]]
  const side = (list: [number, number][], s: 1 | -1) => list.slice(1).map(([px, v], i) => { const [bx, bv] = list[i], m = (bx + px) / 2; return `C${m.toFixed(1)} ${(mid + s * bv).toFixed(1)} ${m.toFixed(1)} ${(mid + s * v).toFixed(1)} ${px.toFixed(1)} ${(mid + s * v).toFixed(1)}` }).join('')
  const back = [...edge].reverse()
  return `M${edge[0][0].toFixed(1)} ${mid - thin}${side(edge, -1)}L${back[0][0].toFixed(1)} ${mid + thin}${side(back, 1)}Z`
}
