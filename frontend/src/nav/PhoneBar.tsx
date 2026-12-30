import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { Link, useLocation } from 'react-router'
import { useSelectionPill } from '../components/useSelectionPill'
import { useLeave } from '../motion/leave'
import { Drawing } from './Drawings'
import { PlaceLink, StayLine } from './Menu'
import { menuOf, placeOf, staying, tabs, type Tab, type TabId } from './places'

const item = 'relative py-2 gap-0.5 rounded-[20px] grid min-w-0 flex-1 basis-0 justify-items-center text-[10.5px] font-[620] text-muted [-webkit-tap-highlight-color:transparent] aria-[current=page]:text-ink aria-expanded:text-ink [&_svg]:h-6 [&_svg]:opacity-50 aria-[current=page]:[&_svg]:opacity-100 aria-expanded:[&_svg]:opacity-100'

/** The tabs of the site at the bottom of a phone screen. A tap on one shows its pages in a sheet above the bar. */
export function PhoneBar({ active }: { active: TabId | null }) {
  const { pathname, key } = useLocation()
  const [open, setOpen] = useState<TabId | null>(null)
  const { group, pill } = useSelectionPill<HTMLElement>(active ?? '')
  const tab = tabs.find(t => t.id === open)
  useEffect(() => setOpen(null), [key])
  return createPortal(<>
    {tab && <Sheet key={tab.id} tab={tab} at={active === tab.id ? placeOf(pathname) : null} close={() => setOpen(null)}/>}
    <nav ref={group} aria-label="Main navigation" className="phone-bar fixed z-31 inset-x-2.5 bottom-[calc(10px_+_env(safe-area-inset-bottom))] p-1 rounded-3xl border border-dialog-line flex bg-(image:--nav-panel) shadow-[0_18px_44px_-12px_rgb(0_0_0/.6)]">
      <span ref={pill} aria-hidden="true" className="absolute rounded-[20px] pointer-events-none bg-pressed"/>
      {tabs.map(t => {
        const inside = <><Drawing id={t.drawing} className="transition-opacity duration-200"/><span>{t.label}</span></>, here = t.id === active ? 'page' as const : undefined
        return t.id === 'weekend' ? <Link key={t.id} to="/" className={item} aria-current={here} onClick={() => setOpen(null)}>{inside}</Link>
          : <button key={t.id} type="button" className={item} aria-current={here} aria-haspopup="dialog" aria-expanded={open === t.id} onClick={() => { t.load().catch(() => {}); setOpen(o => o === t.id ? null : t.id) }}>{inside}</button> })}
    </nav>
  </>, document.body)
}

/** The pages of a tab, over the page and under the bar. It closes with a tap beside it, a pull down, Escape or a choice. */
function Sheet({ tab, at, close }: { tab: Tab; at: string | null; close: () => void }) {
  const all = useRef<HTMLDivElement>(null), box = useRef<HTMLDivElement>(null), pull = useRef<number | null>(null)
  useLeave(all, 'sheet')
  const [stay] = useState(() => tab.id === 'analysis' ? staying() : null), groups = menuOf(tab.id, stay)
  const [pick, setPick] = useState(() => (groups.find(g => g.places.some(p => p.id === at)) ?? groups[0]).label), shown = groups.find(g => g.label === pick)!
  const { group, pill } = useSelectionPill<HTMLDivElement>(pick)
  const done = useRef(close); done.current = close
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null, key = (e: KeyboardEvent) => { if (e.key === 'Escape') { done.current(); before?.focus({ preventScroll: true }) } }
    box.current?.focus({ preventScroll: true })
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [])
  const by = (e: PointerEvent) => Math.max(0, e.clientY - pull.current!)
  const let_go = (e: PointerEvent) => {
    if (pull.current == null) return
    const far = by(e) > 70, el = box.current!
    pull.current = null
    if (far) return close()
    el.style.transition = 'transform .2s ease-out'; el.style.transform = ''
  }
  // the most pages any of the groups has: the sheet keeps its height when the group changes
  const most = Math.max(...groups.map(g => g.places.length))
  return createPortal(<div ref={all} className="fixed inset-0 z-30 bg-(--nav-dim) animate-[info-fade_.18s_ease-out]" onClick={e => { if (e.target === e.currentTarget) close() }}>
    <div ref={box} role="dialog" aria-modal="true" aria-label={tab.label} tabIndex={-1} className="absolute inset-x-0 bottom-0 max-h-[88dvh] px-2.5 pb-[calc(var(--phone-bar)_+_18px_+_env(safe-area-inset-bottom))] flex flex-col rounded-t-[28px] border-t border-dialog-line bg-(image:--nav-panel) outline-none animate-[nav-sheet_.28s_cubic-bezier(.2,.85,.25,1)] motion-reduce:animate-none">
      <div className="px-2 pt-2.5 pb-3.5 touch-none flex-none" onPointerDown={e => { pull.current = e.clientY; e.currentTarget.setPointerCapture(e.pointerId); box.current!.style.transition = 'none' }}
        onPointerMove={e => { if (pull.current != null) box.current!.style.transform = `translateY(${by(e)}px)` }} onPointerUp={let_go} onPointerCancel={let_go}>
        <i aria-hidden="true" className="mx-auto mb-4 block w-9.5 h-1 rounded-lg bg-surface-hover"/>
        <div className="text-[13.5px] text-muted">{stay ? <StayLine stay={stay}/> : tab.say}</div>
      </div>
      {groups.length > 1 && <div ref={group} role="group" aria-label={`Parts of ${tab.label}`} className="mx-1.5 mb-2.5 p-1 rounded-2xl border border-line relative flex flex-none bg-surface">
        <span ref={pill} aria-hidden="true" className="rounded-xl absolute pointer-events-none bg-(image:--tab-ink) shadow-(--tab-ink-shadow)"/>
        {groups.map(g => <button key={g.label} type="button" aria-pressed={g.label === pick} onClick={() => setPick(g.label)} className="relative flex-1 py-2.5 rounded-xl text-[14px] font-[650] text-muted transition-colors duration-200 [&&]:aria-pressed:text-tab-ink-text">{g.label}</button>)}
      </div>}
      <div className="min-h-0 overflow-y-auto [overscroll-behavior:contain] [scrollbar-width:none]" ><div key={pick} style={{ minHeight: most * 62 }} className="animate-[info-fade_.18s_ease-out]">
        {shown.places.map(p => <PlaceLink key={p.id} place={p} here={p.id === at} lit={p.id === at} onClick={close}/>)}</div></div>
    </div>
  </div>, document.body)
}
