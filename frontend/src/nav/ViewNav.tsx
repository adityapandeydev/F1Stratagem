import { useEffect, useRef, type ReactNode } from 'react'
import { Link } from 'react-router'
import { useSelectionPill } from '../components/useSelectionPill'
import { historyGroups, type Group } from './places'

const ahead = (load: () => Promise<unknown>) => { const go = () => { load().catch(() => {}) }; return { onPointerEnter: go, onFocus: go } }

/** Brings the chosen one of a row that scrolls sideways into view, without moving the page. */
export function useInView<T extends HTMLElement>(chosen: string) {
  const row = useRef<T>(null)
  useEffect(() => {
    const box = row.current, on = box?.querySelector<HTMLElement>('[aria-current="page"]')
    if (box && on && box.scrollWidth > box.clientWidth) box.scrollTo({ left: on.offsetLeft - (box.clientWidth - on.offsetWidth) / 2, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }, [chosen])
  return row
}
export const scrolls = 'relative overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden'

/** The page each group of a tab opens on: the one last read there. */
const last = new Map<string, string>()

/** The way through a tab, on its pages: the group and its pages, with a picker (`children`) at the end of the line. `opens`: where
 *  each group starts. */
export function ViewNav({ label, groups, at, opens, children }: { label: string; groups: Group[]; at: string; opens?: Record<string, string>; children?: ReactNode }) {
  const here = groups.find(g => g.places.some(p => p.id === at)) ?? groups[0]
  const { group, pill } = useSelectionPill<HTMLDivElement>(here.label, label)
  const row = useInView<HTMLDivElement>(at)
  last.set(label + here.label, at)
  const first = (g: Group) => { const id = last.get(label + g.label) ?? opens?.[g.label]; return g.places.find(p => p.id === id) ?? g.places[0] }
  return <nav className="gap-2 flex items-center min-w-0 upto-1080:flex-wrap" aria-label={label}>
    <div ref={group} className="p-1 gap-0.75 rounded-2xl border border-line flex flex-none relative bg-surface">
      <span ref={pill} aria-hidden="true" className="rounded-xl absolute pointer-events-none bg-(image:--tab-ink) shadow-(--tab-ink-shadow)"/>
      {groups.map(g => { const to = first(g); return <Link key={g.label} to={to.to} {...ahead(to.load)} aria-current={g === here ? 'page' : undefined}
        className="px-4 py-2 rounded-xl relative text-muted text-[14px] font-[650] transition-colors duration-200 hover:text-ink [&&]:aria-[current=page]:text-tab-ink-text">{g.label}</Link> })}
    </div>
    <div ref={row} className={`gap-0.5 flex min-w-0 upto-1080:w-full upto-1080:order-1 ${scrolls}`}>
      {here.places.map(p => <Link key={p.id} to={p.to} {...ahead(p.load)} aria-current={p.id === at ? 'page' : undefined}
        className="px-3 py-2 rounded-xl flex-none text-muted text-[14px] font-semibold whitespace-nowrap transition-colors duration-200 hover:text-ink hover:bg-surface aria-[current=page]:text-ink [&&]:aria-[current=page]:bg-pressed">{p.label}</Link>)}
    </div>
    {children}
  </nav>
}

/** The way through History, under the title of its pages. */
export const HistoryNav = ({ at }: { at: string }) => <ViewNav label="History" groups={historyGroups} at={at}/>
