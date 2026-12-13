import { NavLink, useLocation } from 'react-router'
import { useSelectionPill } from '../components/useSelectionPill'

/** The History area's parts. */
export const historyParts = [
  { path: '/history/seasons', label: 'Seasons' },
  { path: '/history/drivers', label: 'Drivers' },
  { path: '/history/constructors', label: 'Constructors' },
  { path: '/history/engines', label: 'Engines' },
  { path: '/history/nations', label: 'Nations' },
  { path: '/history/circuits', label: 'Circuits' },
] as const

/** The pills on top of every History page. */
export function HistoryNav() {
  const { pathname } = useLocation()
  const { group, pill } = useSelectionPill<HTMLElement>(pathname)
  return <nav ref={group} className="seg champ-segments history-nav" aria-label="History">
    <span aria-hidden="true" className="rounded-lg absolute origin-[left_center] pointer-events-none bg-pressed [box-shadow:inset_0_1px_0_var(--line)]" ref={pill}/>
    {historyParts.map(p => <NavLink className="px-3.5 py-1.75 rounded-lg relative z-1 text-muted text-[13px] font-semibold whitespace-nowrap transition-[color] duration-200 hover:text-ink aria-[current=page]:text-ink" key={p.path} to={p.path}><span className="tab-label">{p.label}</span></NavLink>)}
  </nav>
}
