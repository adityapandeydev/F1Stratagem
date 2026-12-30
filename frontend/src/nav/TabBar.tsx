import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { Link, useLocation } from 'react-router'
import { useSelectionPill } from '../components/useSelectionPill'
import { useLeave } from '../motion/leave'
import { MENU_ID, Menu } from './Menu'
import { lastOf, menuOf, placeOf, staying, tabs, type Tab, type TabId } from './places'

const ahead = (load: () => Promise<unknown>) => { load().catch(() => {}) }
/** How long the pointer rests on a tab before its menu opens, so a pointer passing by opens nothing, and how long it may be off. */
const REST = 110, GRACE = 220

/** The page behind an open menu. It lets the pointer through: it only shows that the menu is in front. */
function Dim() {
  const ref = useRef<HTMLDivElement>(null)
  useLeave(ref, 'tip')
  return createPortal(<div ref={ref} aria-hidden="true" className="fixed inset-0 z-15 pointer-events-none bg-(--nav-dim) backdrop-blur-[3px] animate-[info-fade_.2s_ease-out]"/>, document.body)
}

/** The tabs of the site. A tab leads to the page last read in it, and the tab that is open to its first page. Resting on one shows
 *  what it holds; from the keyboard the arrow down does. */
export function TabBar({ active }: { active: TabId | null }) {
  const { pathname, key } = useLocation()
  const { group, pill } = useSelectionPill<HTMLElement>(active ?? '')
  const [open, setOpen] = useState<{ tab: TabId; from: number } | null>(null)
  const zone = useRef<HTMLDivElement>(null), timer = useRef(0), touched = useRef(false), into = useRef(false)
  const wait = (ms: number, then: () => void) => { clearTimeout(timer.current); timer.current = window.setTimeout(then, ms) }
  const show = (id: TabId) => setOpen(o => o?.tab === id ? o : menuOf(id).length ? { tab: id, from: o ? Math.sign(tabs.findIndex(t => t.id === id) - tabs.findIndex(t => t.id === o.tab)) : 0 } : null)
  const close = () => { clearTimeout(timer.current); setOpen(null) }
  // the page that is open, or the first; a menu on its way out is passed over
  const enterMenu = () => { const m = zone.current?.querySelector(`#${MENU_ID}:not([data-leaving])`); (m?.querySelector<HTMLElement>('a[aria-current]') ?? m?.querySelector<HTMLElement>('a'))?.focus({ preventScroll: true }) }
  const link = (id: TabId) => group.current?.querySelector<HTMLElement>(`[data-tab="${id}"]`)

  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(close, [key])
  useEffect(() => {
    if (!open) return
    if (into.current) { into.current = false; enterMenu() }
    const top = scrollY
    const scrolled = () => { if (Math.abs(scrollY - top) > 8) close() }
    const down = (e: globalThis.PointerEvent) => { if (!zone.current?.contains(e.target as Node)) close() }
    const esc = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return
      const inside = document.activeElement?.closest(`#${MENU_ID}`)
      close()
      if (inside) link(open.tab)?.focus({ preventScroll: true })
    }
    addEventListener('scroll', scrolled, { passive: true }); addEventListener('pointerdown', down); addEventListener('keydown', esc)
    return () => { removeEventListener('scroll', scrolled); removeEventListener('pointerdown', down); removeEventListener('keydown', esc) }
  }, [open])

  const enter = (t: Tab) => (e: PointerEvent) => { if (e.pointerType !== 'mouse') return; ahead(t.load); wait(REST, () => show(t.id)) }
  const keys = (t: Tab, i: number) => (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' && menuOf(t.id).length) { e.preventDefault(); if (open?.tab === t.id) enterMenu(); else { into.current = true; show(t.id) } }
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); link(tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length].id)?.focus(); if (open) close() }
  }
  const shown = open && tabs.find(t => t.id === open.tab)!, stay = open?.tab === 'analysis' ? staying() : null
  return <div ref={zone} className="contents" onPointerLeave={e => { if (e.pointerType === 'mouse') wait(GRACE, close) }} onPointerEnter={e => { if (e.pointerType === 'mouse') clearTimeout(timer.current) }}
    onBlur={e => { if (e.relatedTarget && !zone.current?.contains(e.relatedTarget as Node)) close() }}>
    <nav ref={group} className="tabs" aria-label="Main navigation">
      <span aria-hidden="true" ref={pill} className="navigation-pill"/>
      {tabs.map((t, i) => { const menu = t.id !== 'weekend', on = open?.tab === t.id
        return <Link key={t.id} data-tab={t.id} to={t.id === active ? t.path : lastOf(t)} aria-current={t.id === active ? 'page' : undefined} aria-haspopup={menu || undefined} aria-expanded={menu ? on : undefined} aria-controls={on ? MENU_ID : undefined}
          onPointerEnter={enter(t)} onPointerLeave={e => { if (e.pointerType === 'mouse' && !open) clearTimeout(timer.current) }} onFocus={() => ahead(t.load)} onKeyDown={keys(t, i)}
          onPointerDown={e => { touched.current = e.pointerType !== 'mouse' }}
          // on a wide touch screen the first tap shows the menu, the second opens the page
          onClick={e => { if (touched.current && menu && !on) { e.preventDefault(); show(t.id) } else close(); touched.current = false }}
          className="aria-expanded:not-aria-[current=page]:text-ink aria-expanded:not-aria-[current=page]:bg-surface-hover">
          <span className="tab-label gap-1.5 inline-flex items-center">{t.label}{menu && <svg aria-hidden="true" width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.700" strokeLinecap="round" className={`opacity-55 transition-transform duration-200 motion-reduce:transition-none ${on ? 'rotate-180' : ''}`}><path d="M2 3.500 5 6.500 8 3.500"/></svg>}</span>
        </Link> })}
    </nav>
    {shown && <><Dim/><Menu tab={shown} groups={menuOf(shown.id, stay)} at={active === shown.id ? placeOf(pathname) : null} stay={stay} from={open.from} bar={group} close={close}/></>}
  </div>
}
