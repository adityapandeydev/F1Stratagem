import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { tip } from '../ui/tip'
import { useGarage } from './garage'
import { Marks } from './Marks'
import { tones } from './tones'

const picker = () => import('./Picker')
const Picker = lazy(() => picker().then(m => ({ default: m.Picker })))

/** My garage in the header, beside the account: the colours and letters of the picks, or the door of a garage while there are none.
 *  It opens the choice under it. On screens too narrow for it the account button carries the colours, and leads to the page. */
export function GarageBadge() {
  const { driver, team } = useGarage(), box = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); button.current?.focus() } }
    document.addEventListener('pointerdown', away); document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc) }
  }, [open])
  const half = 'px-2.75 h-full grid place-items-center text-white [text-shadow:0_1px_2px_rgb(0_0_0/.35)]'
  return <div ref={box} className="upto-1250:hidden"><Marks/>
    <button ref={button} type="button" aria-label="My garage" aria-expanded={open} {...(open ? {} : tip('My garage'))} onPointerEnter={() => { picker().catch(() => {}) }} onClick={() => setOpen(!open)} style={{ ...tones('a', driver), ...tones('b', team) }}
      className={driver || team ? 'h-10 overflow-hidden rounded-pill border border-line flex text-[12px] font-[760] tracking-[.03em] cursor-pointer transition-[scale] active:scale-95 [--a:var(--ad)] [--b:var(--bd)] light:[--a:var(--al)] light:[--b:var(--bl)]'
        : 'avatar cursor-pointer transition-[background-color,scale] active:scale-95'}>
      {driver && <span className={`${half} bg-[linear-gradient(160deg,var(--a),color-mix(in_srgb,var(--a)_55%,#000))]`}>{driver.code}</span>}
      {team && <span className={`${half} bg-[linear-gradient(160deg,var(--b),color-mix(in_srgb,var(--b)_55%,#000))]`}>{team.code}</span>}
      {!driver && !team && <DoorIcon/>}
    </button>
    {open && <div role="dialog" aria-label="My garage" className="right-0 top-[calc(100%_+_12px)] absolute z-40 p-5.5 w-150 max-h-[calc(100dvh_-_84px)] overflow-y-auto [scrollbar-width:thin] [scrollbar-color:var(--line)_transparent] rounded-3xl border border-dialog-line bg-(image:--nav-panel) shadow-(--nav-shadow) origin-top-right animate-[am-in_.18s_ease-out] motion-reduce:animate-none">
      <div className="mb-4.5 flex items-center justify-between"><h2 className="text-[22px] font-[720] tracking-[-.03em]">My garage</h2>
        <Link to="/garage" onClick={() => setOpen(false)} className="px-4 h-8.75 rounded-pill grid place-items-center bg-(image:--tab-ink) text-tab-ink-text text-[13px] font-[650]">Open the page</Link></div>
      <Suspense fallback={<div className="h-120"/>}><Picker/></Suspense></div>}
  </div>
}

export const DoorIcon = () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3.500 20V9.500L12 4l8.500 5.500V20M7.500 20v-8h9v8M7.500 16h9"/></svg>

/** The line that leads to the page from what the account button opens, on screens where the header has no badge. */
export function GarageLine({ onClick, className = '' }: { onClick: () => void; className?: string }) {
  const { driver, team } = useGarage(), said = [driver?.name, team?.name].filter(Boolean).join(' and ')
  return <Link to="/garage" onClick={onClick} style={{ ...tones('a', driver ?? team), ...tones('b', team ?? driver) }}
    className={`min-[1251px]:hidden px-3 py-2 gap-3 rounded-xl grid grid-cols-[32px_minmax(0,1fr)_auto] items-center text-[14px] transition-[background] hover:bg-surface-hover focus-visible:bg-surface-hover [--a:var(--ad)] [--b:var(--bd)] light:[--a:var(--al)] light:[--b:var(--bl)] ${className}`}>
    {said ? <i className="size-8 rounded-lg bg-[linear-gradient(90deg,var(--a)_50%,var(--b)_50%)]" aria-hidden="true"/> : <i className="size-8 rounded-lg border border-line grid place-items-center bg-surface [&>svg]:size-4" aria-hidden="true"><DoorIcon/></i>}
    <span className="min-w-0"><b className="block font-[inherit]">My garage</b><small className="block truncate text-muted text-[12px]">{said || 'Your driver and your team'}</small></span><em className="not-italic text-quiet text-[13px]" aria-hidden="true">→</em></Link>
}
