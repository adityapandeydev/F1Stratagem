import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { useApi } from '../api/useApi'
import { calendarApi } from '../calendar/builderApi'
import { setThemeChoice, useThemeChoice } from '../components/ThemeSwitch'
import { auth, closeAccount, initials, openAccount, useAccount, useAccountDialog } from './account'
import { zoneName } from '../ui/time'

const amWhoSpan = 'mt-0.5 block text-[12.5px] text-muted [overflow-wrap:anywhere]'
const amStatsB = 'block text-[18px] tabular-nums'
const amStatsDiv = 'py-2.75 border-l border-l-line text-center'
const amSec = 'px-3 pt-3 pb-0.5 gap-0.5 grid'
const amSecP = 'mx-2 mb-1 text-[10.5px] font-bold tracking-[.14em] uppercase text-quiet'
const amItem = 'p-2 gap-3 rounded-xl grid grid-cols-[32px_minmax(0,1fr)_auto] items-center text-ink [font-family:inherit] text-[14px] [font-weight:inherit] [font-style:inherit] [line-height:inherit] [font-variant-numeric:inherit] no-underline bg-transparent text-left w-full cursor-pointer transition-[background] hover:bg-surface-hover hover:[outline:none] focus-visible:bg-surface-hover focus-visible:[outline:none]'
const amItemSmall = 'block text-muted text-[12px] whitespace-normal'
const amItemEm = 'not-italic text-quiet text-[13px]'
const amItemClass = 'p-2 gap-3 rounded-xl grid grid-cols-[32px_minmax(0,1fr)_auto] items-center text-ink [font-family:inherit] text-[14px] [font-weight:inherit] [font-style:inherit] [line-height:inherit] [font-variant-numeric:inherit] no-underline bg-transparent text-left w-full cursor-default transition-[background] focus-visible:bg-surface-hover focus-visible:[outline:none]'
const amOutButton = 'rounded-xl border border-line flex-1 h-10 bg-transparent text-ink text-[13.5px] font-semibold cursor-pointer transition-[background,border-color] hover:bg-surface-hover enabled:cursor-pointer'

const icon = (d: string) => <i className="size-8 rounded-[10px] border border-line grid items-center justify-items-center bg-surface text-ink not-italic" aria-hidden="true"><svg className="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={d}/></svg></i>
const CAL = 'M4 6.5h16M4 6.5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2V19a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19zM8 2.5v4M16 2.5v4'
const PLUS = 'M12 5v14M5 12h14'
const FLAG = 'M5 21V4h11l-2 4 2 4H5'
const BOOK = 'M5 4.5h5.5a2 2 0 0 1 2 2V20a1.5 1.5 0 0 0-1.5-1.5H5zM19 4.5h-5.5a2 2 0 0 0-2 2V20a1.5 1.5 0 0 1 1.5-1.5H19z'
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
  return <div ref={refEl} className="right-0 top-[calc(100%_+_12px)] overflow-hidden rounded-[22px] border border-dialog-line absolute z-40 w-[min(380px,calc(100vw_-_24px))] bg-dialog [box-shadow:0_40px_90px_-30px_rgb(0_0_0/.6)] origin-[top_right] animate-[am-in_.2s_cubic-bezier(.2,.9,.25,1.05)] text-left data-closing:animate-[am-out_.16s_ease-in_forwards] motion-reduce:[animation-duration:.01ms] motion-reduce:data-closing:[animation-duration:.01ms]" data-closing={closing ? '' : undefined} role="dialog" aria-label="Your account">
    <div className="px-5 pt-5 pb-4 gap-3.5 grid grid-cols-[54px_1fr] items-center bg-transparent bg-[radial-gradient(300px_160px_at_0%_0%,var(--glow-1),transparent_70%)]">
      <span className="size-13.5 rounded-circle grid items-center justify-items-center font-[750] text-[18px] tracking-[.02em] bg-transparent bg-(image:--tab-ink) text-tab-ink-text [box-shadow:0_8px_24px_rgb(0_0_0/.25)]" aria-hidden="true">{initials(user.display_name)}</span>
      <div><b className="block text-[16.5px]">{user.display_name}</b><span className={amWhoSpan}>{user.email}</span><span className={amWhoSpan}>Member since {since}</span></div>
    </div>
    <div className="mx-3.5 rounded-[15px] border border-line grid grid-cols-[repeat(3,1fr)] bg-surface" aria-label="Your calendars">
      <div className="py-2.75 text-center"><b className={amStatsB}>{mine.status === 'ok' ? list.length : '–'}</b><span className="text-[11.5px] text-muted">calendars</span></div>
      <div className={amStatsDiv}><b className={amStatsB}>{mine.status === 'ok' ? published : '–'}</b><span className="text-[11.5px] text-muted">published</span></div>
      <div className={amStatsDiv}><b className={amStatsB}>{mine.status === 'ok' ? list.length - published : '–'}</b><span className="text-[11.5px] text-muted">drafts</span></div>
    </div>
    <section className={amSec}>
      <p className={amSecP}>Calendars</p>
      {list.slice(0, 3).map(c => <Link key={c.id} className={amItem} to={`/calendar/build/${c.id}`} onClick={() => closeAccount()}>
        {icon(CAL)}<div className="truncate min-w-0">{c.title}<small className={amItemSmall}>{c.races} races · {c.venues} venues</small></div><em className={'px-2 py-0.5 rounded-pill border border-line not-italic text-quiet text-[11px] font-[650] [&.published]:text-ink ' + c.status}>{c.status === 'published' ? 'Published' : 'Draft'}</em>
      </Link>)}
      <Link className={amItem} to="/calendar/build" onClick={() => closeAccount()}>{icon(PLUS)}<div className="truncate min-w-0">Build a new calendar<small className={amItemSmall}>Start blank or from this season</small></div><em className={amItemEm}>→</em></Link>
      <span className="off p-2 gap-3 rounded-xl grid grid-cols-[32px_minmax(0,1fr)_auto] items-center text-muted [font-family:inherit] text-[14px] [font-weight:inherit] [font-style:inherit] [line-height:inherit] [font-variant-numeric:inherit] no-underline bg-transparent text-left w-full cursor-default transition-[background] focus-visible:bg-surface-hover focus-visible:[outline:none]">{icon(FLAG)}<div className="truncate min-w-0">My simulations <em className="px-1.75 py-px ml-1.5 rounded-pill border border-line not-italic text-[10.5px] font-bold tracking-[.04em] uppercase text-quiet align-[1px]">Soon</em><small className={amItemSmall}>Championships run on your calendars</small></div><em className={amItemEm}/></span>
    </section>
    <section className={amSec}>
      <p className={amSecP}>This site</p>
      <div className={amItemClass}>{icon(THEME)}<div className="truncate min-w-0">Theme</div>
        <span className="p-0.75 rounded-[10px] border border-line inline-flex bg-surface" role="group" aria-label="Theme">
          {([[null, 'System'], ['dark', 'Dark'], ['light', 'Light']] as const).map(([v, l]) =>
            <button className="px-2.25 py-1 rounded-[7px] bg-transparent text-[12px] font-semibold text-muted cursor-pointer enabled:cursor-pointer aria-pressed:bg-pressed aria-pressed:text-ink" key={l} type="button" aria-pressed={theme === v} onClick={() => setThemeChoice(v)}>{l}</button>)}
        </span></div>
      <Link className={amItem} to="/methods" onClick={() => closeAccount()}>{icon(BOOK)}<div className="truncate min-w-0">How we measure<small className={amItemSmall}>Every method and the glossary</small></div><em className={amItemEm}>→</em></Link>
      <div className={amItemClass}>{icon(CLOCK)}<div className="truncate min-w-0">Time zone<small className={amItemSmall}>From your browser: {zone()}</small></div><em className={amItemEm}/></div>
    </section>
    <section className={amSec}>
      <p className={amSecP}>Account</p>
      <button type="button" className="p-2 gap-3 rounded-xl grid grid-cols-[32px_minmax(0,1fr)_auto] items-center text-ink text-[14px] no-underline bg-transparent text-left w-full cursor-pointer transition-[background] hover:bg-surface-hover hover:[outline:none] enabled:cursor-pointer focus-visible:bg-surface-hover focus-visible:[outline:none]" onClick={() => openAccount({ mode: 'password' })}>{icon(KEY)}<div className="truncate min-w-0">Change password<small className={amItemSmall}>Signs out your other devices</small></div><em className={amItemEm}>→</em></button>
    </section>
    {error && <p className="mx-4 mt-2 text-error text-[12.5px]" role="alert">{error}</p>}
    <div className="am-out px-3.5 pt-3 pb-4 mt-2 gap-2.5 border-t border-t-line flex">
      {confirmAll
        ? <><button type="button" className="danger rounded-xl border flex-1 h-10 bg-transparent text-[13.5px] font-semibold cursor-pointer transition-[background,border-color] hover:bg-surface-hover enabled:cursor-pointer" disabled={busy} onClick={() => out(true)}>Yes, sign out everywhere</button>
            <button className={amOutButton} type="button" onClick={() => setConfirmAll(false)}>Cancel</button></>
        : <><button className={amOutButton} type="button" disabled={busy} onClick={() => out(false)}>Sign out</button>
            <button type="button" className="dim rounded-xl border border-line flex-1 h-10 bg-transparent text-muted text-[13.5px] font-semibold cursor-pointer transition-[background,border-color] hover:bg-surface-hover enabled:cursor-pointer" onClick={() => setConfirmAll(true)}>Sign out everywhere</button></>}
    </div>
  </div>
}
