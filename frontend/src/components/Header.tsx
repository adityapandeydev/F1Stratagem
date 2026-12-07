import { Link, NavLink, useLocation } from 'react-router'
import { useSelectionPill } from './useSelectionPill'
import { sections } from '../routes'
import { ThemeSwitch } from './ThemeSwitch'

export function Header() {
  const { pathname } = useLocation()
  const { group, pill } = useSelectionPill<HTMLElement>(pathname)
  return (
    <header className="masthead">
      <Link to="/" className="brand" aria-label="F1 Stratagem home">
        <img width="34" height="34" src="/favicon.svg" alt="" />
        <span>F1 Stratagem<small>Race intelligence</small></span>
      </Link>
      <nav ref={group} className="tabs" aria-label="Main navigation">
        <span aria-hidden="true" ref={pill} className="navigation-pill" />
        {sections.map(s => (
          <NavLink key={s.path} to={s.path} end={s.path === '/'}>
            <span className="tab-label">{s.label}</span>
          </NavLink>
        ))}
      </nav>
      <div className="tools">
        <ThemeSwitch />
        <span className="search" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="10" cy="10" r="7" /><path d="m15 15 5 5" /></svg></span>
        <span className="avatar" aria-hidden="true"><svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0z"/></svg></span>
      </div>
    </header>
  )
}
