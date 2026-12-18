import { useEffect, useRef, useState, type ReactNode } from 'react'
import { DoneIcon } from './icons'
import { tip } from './tip'

const LOOK = 'px-4.5 py-3 gap-2.5 rounded-[14px] border inline-flex items-center justify-center text-[14.5px] font-[650] whitespace-nowrap cursor-pointer transition-[background,border-color,opacity] duration-150'

/** A button of a window that does one thing and says when it is done. `why`: it cannot be used here, and the reason. */
export function Action({ icon, label, done = 'Done', run, main, why, className = '' }: {
  icon?: ReactNode; label: string; done?: string; run: () => unknown; main?: boolean; why?: string | null; className?: string }) {
  const [state, setState] = useState<'' | 'busy' | 'done' | 'failed'>(''), timer = useRef(0), box = useRef<HTMLButtonElement>(null)
  useEffect(() => () => clearTimeout(timer.current), [])
  const press = async () => {
    if (why || state === 'busy') return
    setState('busy')
    let next: 'done' | 'failed' = 'done'
    try { await run() } catch (e) { if ((e as Error).name === 'AbortError') return setState(''); next = 'failed' } // closed the phone's own menu
    if (!box.current) return
    setState(next); clearTimeout(timer.current); timer.current = window.setTimeout(() => setState(''), next === 'done' ? 1800 : 3500)
  }
  const look = why ? 'bg-transparent border-line text-quiet opacity-60 cursor-not-allowed' : main ? 'border-transparent bg-(image:--tab-ink) text-tab-ink-text shadow-(--tab-ink-shadow)' : 'bg-surface border-line text-ink hover:bg-surface-hover'
  return <button ref={box} type="button" className={`${LOOK} ${look} ${className}`} aria-disabled={why ? true : undefined} aria-live="polite" onClick={press} {...tip(why ? { who: label, why } : null)}>
    {state === 'done' ? <DoneIcon/> : icon}{state === 'done' ? done : state === 'failed' ? 'That did not work' : label}
  </button>
}
