import { Link, NavLink } from 'react-router'
import { motion, useReducedMotion } from 'motion/react'
import { sections } from '../routes'
import { ThemeSwitch } from './ThemeSwitch'

export function Header() {
  const reduced = useReducedMotion()
  return (
    <header className="masthead">
      <Link to="/" className="brand" aria-label="F1 Stratagem home">
        <img width="34" height="34" src="/favicon.svg" alt="" />
        <span>F1 Stratagem<small>Race intelligence</small></span>
      </Link>
      <motion.nav layoutScroll className="tabs" aria-label="Main navigation">
        {sections.map(s => (
          <NavLink key={s.path} to={s.path} end={s.path === '/'}>
            {({ isActive }) => <>
              {isActive && <motion.span aria-hidden="true" className="tab-pill"
                layoutId={reduced ? undefined : 'section-pill'} style={{ borderRadius: 99 }}
                transition={{ type: 'spring', stiffness: 465, damping: 35, mass: .9 }}>
                <span className="tab-ink" />
              </motion.span>}
              <span className="tab-label">{s.label}</span>
            </>}
          </NavLink>
        ))}
      </motion.nav>
      <div className="tools">
        <ThemeSwitch />
        <span className="search" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="10" cy="10" r="7" /><path d="m15 15 5 5" /></svg></span>
        <span className="avatar" aria-hidden="true"><svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0z"/></svg></span>
      </div>
    </header>
  )
}
