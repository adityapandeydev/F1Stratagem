import { useEffect, useRef, type ReactNode } from 'react'
import { Link } from 'react-router'
import type { SeasonRaces } from '../api/types/season-races'
import { colour } from '../championship/standings'
import { raceCode } from '../championship/season'
import { useSelectionPill } from '../components/useSelectionPill'
import { shortName } from '../seasons/shared'
import { tip } from '../ui/tip'
import { groups, readyView, views, type View } from './views'

/** The view each group opens on: the one last read there. */
const last: Record<View['group'], string> = { Car: 'race-pace', Race: 'race-story', Drivers: 'teammates' }
const ahead = (id: string) => ({ onPointerEnter: () => { readyView(id).catch(() => {}) }, onFocus: () => { readyView(id).catch(() => {}) } })

/** Brings the chosen one of a row that scrolls sideways into view, without moving the page. */
function useInView<T extends HTMLElement>(chosen: string) {
  const row = useRef<T>(null)
  useEffect(() => {
    const box = row.current, on = box?.querySelector<HTMLElement>('[aria-current="page"]')
    if (box && on && box.scrollWidth > box.clientWidth) box.scrollTo({ left: on.offsetLeft - (box.clientWidth - on.offsetWidth) / 2, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }, [chosen])
  return row
}

const scrolls = 'relative overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden'

/** The way through the analysis: the group and its views, with the season picker (`children`) at the end of the line. `to` gives a view's address. */
export function AnalysisMenu({ view, to, children }: { view: View; to: (id: string) => string; children?: ReactNode }) {
  const { group, pill } = useSelectionPill<HTMLDivElement>(view.group)
  const row = useInView<HTMLDivElement>(view.id)
  last[view.group] = view.id
  return <nav className="gap-2.5 flex items-center upto-1080:flex-wrap" aria-label="Analysis views">
    <div ref={group} className="p-1 gap-0.75 rounded-[15px] border border-line flex flex-none relative bg-surface">
      <span ref={pill} aria-hidden="true" className="rounded-[11px] absolute pointer-events-none bg-(image:--tab-ink) shadow-(--tab-ink-shadow)"/>
      {groups.map(g => <Link key={g} to={to(last[g])} {...ahead(last[g])} aria-current={g === view.group ? 'page' : undefined}
        className="px-4 py-2 rounded-[11px] relative text-muted text-[14px] font-[650] transition-colors duration-200 hover:text-ink [&&]:aria-[current=page]:text-tab-ink-text">{g}</Link>)}
    </div>
    <div ref={row} className={`gap-0.5 flex min-w-0 upto-1080:w-full upto-1080:order-1 ${scrolls}`}>
      {views.filter(v => v.group === view.group).map(v => <Link key={v.id} to={to(v.id)} {...ahead(v.id)} aria-current={v.id === view.id ? 'page' : undefined}
        className="px-3.5 py-2.5 rounded-xl flex-none text-muted text-[14px] font-semibold whitespace-nowrap transition-colors duration-200 hover:text-ink hover:bg-surface aria-[current=page]:text-ink [&&]:aria-[current=page]:bg-pressed">{v.label}</Link>)}
    </div>
    {children}
  </nav>
}

/** The season's races in one row, each with its winner's team colour; the first box is the whole season. */
export function RaceRibbon({ year, races, round, to }: { year: number; races: SeasonRaces['races']; round?: number; to: (round?: number) => string }) {
  const row = useInView<HTMLElement>(`${year} ${round ?? 0} ${races.length}`)
  const box = 'h-10.5 rounded-[10px] border border-transparent grid place-items-center content-center gap-0.5 bg-surface-2 text-muted text-[11.5px] font-bold transition-colors duration-150 hover:text-ink hover:bg-surface-hover aria-[current=page]:text-ink [&&]:aria-[current=page]:border-line [&&]:aria-[current=page]:bg-pressed'
  return <nav ref={row} className={`gap-1 grid grid-flow-col auto-cols-[minmax(42px,1fr)] grid-cols-[minmax(104px,2.4fr)] ${scrolls}`} aria-label={`Races of ${year}`}>
    <Link to={to()} className={box} aria-current={round ? undefined : 'page'}>Whole season</Link>
    {races.map(({ event: e }) => <Link key={e.round} to={to(e.round)} className={box} aria-label={`${shortName(e.name)}, round ${e.round}`} aria-current={e.round === round ? 'page' : undefined}
      {...tip({ who: e.name, side: `Round ${e.round}`, rows: e.winners.map(w => ['Winner', w.driver.name] as const) })}>
      {raceCode(e)}
      <i className="championship tint rounded-[2px] block w-4 h-0.75 bg-(--series)" style={e.winners[0] && colour(e.winners[0].constructor.name, year)}/>
    </Link>)}
  </nav>
}
