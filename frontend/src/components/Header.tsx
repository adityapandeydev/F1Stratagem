import { Link, NavLink, useLocation } from 'react-router'
import { useSelectionPill } from './useSelectionPill'
import { sections } from '../routes'
import { ThemeSwitch } from './ThemeSwitch'
import { SignatureMark, Wordmark } from '../brand/SignatureMark'
import { AccountDialog } from '../account/AccountDialog'
import { closeAccount, initials, openAccount, useAccount, useAccountDialog } from '../account/account'
import { AccountMenu } from '../account/AccountMenu'

export function Header() {
  const { pathname } = useLocation()
  const { group, pill } = useSelectionPill<HTMLElement>(pathname)
  const account = useAccount()
  const dialog = useAccountDialog()
  // signed in, the account button opens the account panel under it and closes it again
  const menuOpen = dialog.open && dialog.mode === 'panel' && account.status === 'in'
  return (
    <header className="masthead">
      <Link to="/" className="brand" aria-label="F1 Stratagem home">
        <SignatureMark className="brand-mark" />
        <Wordmark />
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
        <button type="button" className="avatar" data-in={account.status === 'in' ? '' : undefined} aria-expanded={account.status === 'in' ? menuOpen : undefined}
          onClick={() => menuOpen ? closeAccount() : openAccount()}
          aria-label={account.status === 'in' ? `Account: ${account.user!.display_name}` : 'Sign in'} title={account.status === 'in' ? account.user!.display_name : 'Sign in'}>
          {account.status === 'in' ? initials(account.user!.display_name)
            : <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0z"/></svg>}
        </button>
        <AccountMenu />
      </div>
      <AccountDialog />
    </header>
  )
}
