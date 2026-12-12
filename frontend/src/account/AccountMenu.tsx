import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { useApi } from '../api/useApi'
import { calendarApi } from '../calendar/builderApi'
import { setThemeChoice, useThemeChoice } from '../components/ThemeSwitch'
import { auth, closeAccount, initials, openAccount, useAccount, useAccountDialog } from './account'
import { zoneName } from '../ui/time'

const icon = (d: string) => <i aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={d}/></svg></i>
const CAL = 'M4 6.5h16M4 6.5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2V19a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19zM8 2.5v4M16 2.5v4'
const PLUS = 'M12 5v14M5 12h14'
const FLAG = 'M5 21V4h11l-2 4 2 4H5'
const CLOCK = 'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17zM12 7.5V12l3 2'
const KEY = 'M8 11a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM11 12l8-8M16 7l2 2'
const THEME = 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 4v16'

/** The viewer's time zone as the site shows times: the zone's short name (IST, CET) as on every time, with its place. */
function zone(): string {
  try {
    const place = Intl.DateTimeFormat().resolvedOptions().timeZone.split('/').pop()!.replace(/_/g, ' ')
    const short = zoneName(new Date())
    return short ? `${short} · ${place}` : place
  } catch { return 'your browser’s' }
}

/** Signed in, the header's account button opens this panel under it (not a dialog): who you are, your calendars, the
 *  site settings that are yours, the password and signing out. A click outside or Esc closes it. */
export function AccountMenu() {
  const d = useAccountDialog()
  const account = useAccount()
  const open = d.open && d.mode === 'panel' && account.status === 'in'
  // mounted while open and for its closing animation
  const [mounted, setMounted] = useState(open)
  const [closing, setClosing] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (open) { setMounted(true); setClosing(false); return }
    if (!mounted) return
    setClosing(true)
    const t = setTimeout(() => { setMounted(false); setClosing(false) }, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 160)
    return () => clearTimeout(t)
  }, [open, mounted])
  useEffect(() => {
    if (!open) return
    const avatar = () => document.querySelector<HTMLElement>('header .avatar')
    const away = (e: PointerEvent) => {
      const t = e.target as Node
      if (!ref.current?.contains(t) && !avatar()?.contains(t)) closeAccount()
    }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { closeAccount(); avatar()?.focus() } }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', esc)
    ref.current?.querySelector<HTMLElement>('a, button')?.focus({ preventScroll: true })
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc) }
  }, [open])
  if (!mounted || account.status !== 'in') return null
  return <Panel refEl={ref} closing={closing}/>
}

function Panel({ refEl, closing }: { refEl: React.RefObject<HTMLDivElement | null>; closing: boolean }) {
  const user = useAccount().user!
  const mine = useApi(signal => calendarApi.mine(signal), [])
  const theme = useThemeChoice()
  const [confirmAll, setConfirmAll] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const since = new Date(user.created_at).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
  const list = mine.status === 'ok' && mine.data ? [...mine.data.calendars].sort((a, b) => b.updated.localeCompare(a.updated)) : []
  const published = list.filter(c => c.status === 'published').length
  const out = async (all: boolean) => {
    setBusy(true); setError(null)
    try { if (all) await auth.logoutAll(); else await auth.logout(); closeAccount() }
    catch { setError('Could not sign out. Try again.') } finally { setBusy(false) }
  }
  return <div ref={refEl} className="acct-menu" data-closing={closing ? '' : undefined} role="dialog" aria-label="Your account">
    <div className="am-who">
      <span className="am-avatar" aria-hidden="true">{initials(user.display_name)}</span>
      <div><b>{user.display_name}</b><span>{user.email}</span><span>Member since {since}</span></div>
    </div>
    <div className="am-stats" aria-label="Your calendars">
      <div><b>{mine.status === 'ok' ? list.length : '–'}</b><span>calendars</span></div>
      <div><b>{mine.status === 'ok' ? published : '–'}</b><span>published</span></div>
      <div><b>{mine.status === 'ok' ? list.length - published : '–'}</b><span>drafts</span></div>
    </div>
    <section className="am-sec">
      <p>Calendars</p>
      {list.slice(0, 3).map(c => <Link key={c.id} className="am-item" to={`/calendar/build/${c.id}`} onClick={() => closeAccount()}>
        {icon(CAL)}<div>{c.title}<small>{c.races} races · from {c.first_season}</small></div><em className={'am-tag ' + c.status}>{c.status === 'published' ? 'Published' : 'Draft'}</em>
      </Link>)}
      <Link className="am-item" to="/calendar/build" onClick={() => closeAccount()}>{icon(PLUS)}<div>Build a new calendar<small>Start blank or from this season</small></div><em>→</em></Link>
      <span className="am-item off">{icon(FLAG)}<div>My simulations <em className="acct-soon">Soon</em><small>Championships run on your calendars</small></div><em/></span>
    </section>
    <section className="am-sec">
      <p>This site</p>
      <div className="am-item static">{icon(THEME)}<div>Theme</div>
        <span className="am-seg" role="group" aria-label="Theme">
          {([[null, 'System'], ['dark', 'Dark'], ['light', 'Light']] as const).map(([v, l]) =>
            <button key={l} type="button" aria-pressed={theme === v} onClick={() => setThemeChoice(v)}>{l}</button>)}
        </span></div>
      <div className="am-item static">{icon(CLOCK)}<div>Time zone<small>From your browser: {zone()}</small></div><em/></div>
    </section>
    <section className="am-sec">
      <p>Account</p>
      <button type="button" className="am-item" onClick={() => openAccount({ mode: 'password' })}>{icon(KEY)}<div>Change password<small>Signs out your other devices</small></div><em>→</em></button>
    </section>
    {error && <p className="am-error" role="alert">{error}</p>}
    <div className="am-out">
      {confirmAll
        ? <><button type="button" className="danger" disabled={busy} onClick={() => out(true)}>Yes, sign out everywhere</button>
            <button type="button" onClick={() => setConfirmAll(false)}>Cancel</button></>
        : <><button type="button" disabled={busy} onClick={() => out(false)}>Sign out</button>
            <button type="button" className="dim" onClick={() => setConfirmAll(true)}>Sign out everywhere</button></>}
    </div>
  </div>
}
