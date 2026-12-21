import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import type { SeasonRaces } from '../api/types/season-races'
import { colour } from '../championship/standings'
import { raceCode } from '../championship/season'
import { useSelectionPill } from '../components/useSelectionPill'
import { shortName } from '../seasons/shared'
import { tip } from '../ui/tip'
import { groups, readyView, views, type View } from './views'

const ICONS = { line: 'M2 14 8 8l5 4 6-8 7 3', columns: 'M3 16V9m6 7V4m6 12V7m6 9v-4', bars: 'M3 4h20M3 10h13M3 16h8', dots: 'M4 15h.1M10 9h.1M16 12h.1M22 4h.1', cross: 'M3 4c10 0 10 12 20 12M3 16C13 16 13 4 23 4' }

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

/** The way through the analysis: the group, its views, and every view at once on "All views". `to` gives a view's address. */
export function AnalysisMenu({ view, to }: { view: View; to: (id: string) => string }) {
  const { group, pill } = useSelectionPill<HTMLDivElement>(view.group)
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLElement>(null), button = useRef<HTMLButtonElement>(null), row = useInView<HTMLDivElement>(view.id)
  last[view.group] = view.id
  useEffect(() => setOpen(false), [view.id])
  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false) }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); button.current?.focus({ preventScroll: true }) } }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', key) }
  }, [open])
  return <nav ref={root} className="gap-2.5 flex items-center relative z-4 upto-1080:flex-wrap" aria-label="Analysis views"
    onBlur={e => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false) }}>
    <div ref={group} className="p-1 gap-0.75 rounded-[15px] border border-line flex flex-none relative bg-surface">
      <span ref={pill} aria-hidden="true" className="rounded-[11px] absolute pointer-events-none bg-(image:--tab-ink) shadow-(--tab-ink-shadow)"/>
      {groups.map(g => <Link key={g} to={to(last[g])} {...ahead(last[g])} aria-current={g === view.group ? 'page' : undefined}
        className="px-4 py-2 rounded-[11px] relative text-muted text-[14px] font-[650] transition-colors duration-200 hover:text-ink [&&]:aria-[current=page]:text-tab-ink-text">{g}</Link>)}
    </div>
    <div ref={row} className={`gap-0.5 flex min-w-0 upto-1080:order-3 upto-1080:w-full ${scrolls}`}>
      {views.filter(v => v.group === view.group).map(v => <Link key={v.id} to={to(v.id)} {...ahead(v.id)} aria-current={v.id === view.id ? 'page' : undefined}
        className="px-3.5 py-2.5 rounded-xl flex-none text-muted text-[14px] font-semibold whitespace-nowrap transition-colors duration-200 hover:text-ink hover:bg-surface aria-[current=page]:text-ink [&&]:aria-[current=page]:bg-pressed">{v.label}</Link>)}
    </div>
    <button ref={button} type="button" aria-expanded={open} aria-controls="analysis-all" onClick={() => setOpen(!open)}
      className="ml-auto px-3.5 gap-2.5 h-10 rounded-[13px] border border-line inline-flex flex-none items-center bg-surface text-ink text-[13px] font-[650] whitespace-nowrap transition-colors duration-200 hover:bg-surface-hover aria-expanded:bg-pressed">
      All {views.length} views
      <svg className={`transition-transform duration-180 motion-reduce:transition-none ${open ? 'rotate-180' : ''}`} aria-hidden="true" width="14" height="14" viewBox="0 0 16 16"><path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6"/></svg>
    </button>
    <div id="analysis-all" inert={!open} data-open={open} className="p-5 gap-x-6 gap-y-5 rounded-3xl border border-line grid grid-cols-3 absolute inset-x-0 top-[calc(100%+10px)] [background:var(--glass),var(--canvas)] shadow-[0_50px_90px_-20px_#000a] light:shadow-(--card-shadow) opacity-0 invisible origin-top transform-[translateY(-6px)_scale(.99)] transition-[opacity,transform,visibility] duration-180 motion-reduce:transition-none data-[open=true]:opacity-100 data-[open=true]:visible data-[open=true]:transform-none upto-900:grid-cols-2 upto-600:grid-cols-1 upto-600:p-3">
      {groups.map(g => <div key={g}>
        <p className="eyebrow mb-2 ml-3">{g}</p>
        {views.filter(v => v.group === g).map(v => <Link key={v.id} to={to(v.id)} {...ahead(v.id)} aria-current={v.id === view.id ? 'page' : undefined}
          className="group px-3 py-2 gap-3 rounded-[14px] grid grid-cols-[38px_minmax(0,1fr)] items-center transition-colors duration-150 hover:bg-surface-hover focus-visible:bg-surface-hover [&&]:aria-[current=page]:bg-pressed">
          <svg className="p-1.25 rounded-[7px] w-9.5 h-7 bg-surface text-muted group-aria-[current=page]:text-[#ff5a2c]" viewBox="0 0 26 20" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICONS[v.icon]}/></svg>
          <span><b className="block text-ink text-[14.5px] font-[650]">{v.label}</b><small className="text-muted text-[12.5px]">{v.line}</small></span>
        </Link>)}
      </div>)}
    </div>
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
