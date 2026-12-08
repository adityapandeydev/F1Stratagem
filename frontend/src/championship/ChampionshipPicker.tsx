import { useEffect, useId, useRef, useState } from 'react'

import { FilterFan, type FilterChoice } from './FilterFan'
import { createPortal } from 'react-dom'

export function ChampionshipPicker({ options, value, label, caption, docked, team = false, onChange }: {
  options: FilterChoice[]
  docked: boolean
  team?: boolean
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
    {docked && createPortal(<FilterFan anchor={trigger} options={options} value={value} label={label} team={team} onChange={onChange}/>, document.body)}
    <button style={{visibility: docked ? 'hidden' : undefined}} className="round-trigger" type="button" ref={trigger} aria-controls={id} aria-expanded={open}
      aria-label={label + ', ' + caption} disabled={options.length < 2} onClick={() => setOpen(!open)}>
      {caption}
      <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16"><path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6"/></svg>
    </button>
    <div id={id} className="round-options" data-open={open} inert={!open} role="group" aria-label={label}>
      {options.map(option => <button type="button" key={option.id}
        aria-current={value === option.id} onClick={() => { onChange(option.id); close() }}>
        {option.detail && <small>{option.detail}</small>}{option.label}
      </button>)}
    </div>
  </div>
}
