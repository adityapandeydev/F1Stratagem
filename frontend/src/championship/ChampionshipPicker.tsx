import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useLeave } from '../motion/leave'

export type FilterChoice = { id: string; label: string; detail?: string; short?: string }

/** The bar at the bottom of a phone screen that holds the pickers of a page scrolled past its heading. */
function dockHost(): HTMLElement {
  let host = document.getElementById('picker-dock')
  if (!host) {
    host = document.createElement('div')
    host.id = 'picker-dock'
    document.body.appendChild(host)
  }
  return host
}

function Sheet({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  useLeave(box, 'pop')
  return <div ref={box} className="dock-sheet p-1.5 inset-x-3 bottom-[calc(70px_+_var(--phone-bar)_+_env(safe-area-inset-bottom))] gap-0.5 overflow-y-auto rounded-2xl border border-line fixed max-h-[min(62vh,520px)] [overscroll-behavior:contain] grid grid-cols-2 [background:var(--glass),var(--canvas)] shadow-(--card-shadow) animate-[dock-sheet-in_200ms_cubic-bezier(.2,.8,.2,1)] [&&]:motion-reduce:animate-none" id={id} role="group" aria-label={label}>{children}</div>
}

/** A picker docked at the bottom of a phone screen: a pill with the current choice that opens the choices as a sheet. */
function DockedPicker({ options, value, label, caption, onChange }: {
  options: FilterChoice[]; value?: string; label: string; caption: string; onChange: (key: string) => void
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const id = useId()
  useEffect(() => {
    if (!open) return
    const current = root.current?.querySelector<HTMLButtonElement>('.dock-sheet [aria-current="true"]')
    const box = current?.parentElement
    if (current && box) box.scrollTop = current.offsetTop - (box.clientHeight - current.offsetHeight) / 2
    function dismiss(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    function escape(event: KeyboardEvent) { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('pointerdown', dismiss); document.removeEventListener('keydown', escape) }
  }, [open])
  return <div className="pointer-events-auto min-w-0" ref={root}>
    {open && <Sheet id={id} label={label}>
      {options.map(option => <button className="px-3 py-3 gap-2 rounded-xl flex items-baseline text-muted text-[14px] text-left aria-current:font-[650] [&&]:aria-current:bg-pressed [&:is(:hover,:focus-visible,[aria-current=true])]:text-ink [&:is(:hover,:focus-visible,[aria-current=true])]:bg-surface-hover" type="button" key={option.id} aria-current={value === option.id}
        onClick={() => { onChange(option.id); setOpen(false) }}>
        {option.detail && <small className="min-w-[3ch] text-quiet tabular-nums">{option.detail}</small>}{option.label}
      </button>)}
    </Sheet>}
    <button type="button" className="dock-pill px-4 py-3 gap-2 rounded-pill border border-line flex items-center max-w-full [background:var(--glass),var(--canvas)] text-ink text-[13px] font-[650] shadow-(--card-shadow) animate-[dock-pill-in_220ms_cubic-bezier(.2,.8,.2,1)] [&&]:motion-reduce:animate-none" aria-controls={id} aria-expanded={open} aria-label={label + ', ' + caption}
      disabled={options.length < 2} onClick={() => setOpen(!open)}>
      <span className="truncate">{caption}</span>
      <svg className="flex-none transition-[transform] duration-180 [.dock-pill[aria-expanded=true]_&]:transform-[rotate(180deg)]" aria-hidden="true" width="14" height="14" viewBox="0 0 16 16"><path d="m4 10 4-4 4 4" fill="none" stroke="currentColor" strokeWidth="1.6"/></svg>
    </button>
  </div>
}

export function ChampionshipPicker({ options, value, label, caption, docked, onChange }: {
  options: FilterChoice[]
  docked: boolean
  value?: string
  label: string
  caption: string
  onChange: (key: string) => void
}) {
  const id = useId()
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (!open) return
    const current = root.current?.querySelector<HTMLButtonElement>('[aria-current="true"]')
    current?.focus({ preventScroll: true })
    // a list that scrolls opens with the current choice in view
    const box = current?.parentElement
    if (current && box && box.scrollHeight > box.clientHeight) box.scrollTop = current.offsetTop - (box.clientHeight - current.offsetHeight) / 2
    function dismiss(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [open])

  useEffect(() => { if (docked) setOpen(false) }, [docked])

  function close() {
    setOpen(false)
    trigger.current?.focus({ preventScroll: true })
  }

  return <div className="round-picker" ref={root}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false) }}
    onKeyDown={event => {
      if (event.key === 'Escape' && open) { event.preventDefault(); close(); return }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
      event.preventDefault()
      if (!open) { setOpen(true); return }
      const buttons = Array.from(root.current!.querySelectorAll<HTMLButtonElement>('.round-options button'))
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
      buttons[(index + buttons.length + (event.key === 'ArrowDown' ? 1 : -1)) % buttons.length]?.focus()
    }}>
    {docked && createPortal(<DockedPicker options={options} value={value} label={label} caption={caption} onChange={onChange}/>, dockHost())}
    <button style={{visibility: docked ? 'hidden' : undefined}} className="round-trigger" type="button" ref={trigger} aria-controls={id} aria-expanded={open}
      aria-label={label + ', ' + caption} disabled={options.length < 2} onClick={() => setOpen(!open)}>
      {caption}
      <svg className="transition-[transform] duration-180 [&&]:motion-reduce:transition-none [.round-trigger[aria-expanded=true]_&]:transform-[rotate(180deg)]" aria-hidden="true" width="14" height="14" viewBox="0 0 16 16"><path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6"/></svg>
    </button>
    <div id={id} className="round-options motion-reduce:transition-none data-[open=true]:opacity-100 data-[open=true]:transform-none data-[open=true]:visible data-[open=true]:[transition-delay:0s]" data-open={open} inert={!open} role="group" aria-label={label}>
      {options.map(option => <button className="aria-current:font-[650] [&&]:aria-current:bg-pressed [&:is(:hover,:focus-visible,[aria-current=true])]:text-ink [&:is(:hover,:focus-visible,[aria-current=true])]:bg-surface-hover" type="button" key={option.id}
        aria-current={value === option.id} onClick={() => { onChange(option.id); close() }}>
        {option.detail && <small>{option.detail}</small>}{option.label}
      </button>)}
    </div>
  </div>
}
