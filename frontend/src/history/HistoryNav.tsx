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
    <span aria-hidden="true" className="selection-pill" ref={pill}/>
    {historyParts.map(p => <NavLink key={p.path} to={p.path}><span className="tab-label">{p.label}</span></NavLink>)}
  </nav>
}
