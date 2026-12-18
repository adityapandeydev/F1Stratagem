import { useLayoutEffect, useRef } from 'react'
import { fmt } from './standings'

// One animation frame for all visible values, including interrupted round changes.
const updates = new Set<(now: number) => boolean>()
let frame = 0
function tick(now: number) {
  updates.forEach(update => { if (!update(now)) updates.delete(update) })
  frame = updates.size ? requestAnimationFrame(tick) : 0
}

export function Counter({ value }: { value?: number | null }) {
  const node = useRef<HTMLSpanElement>(null)
  const current = useRef(value)
  useLayoutEffect(() => {
    const target = value
    const from = current.current
    const el = node.current!
    if (target == null || from == null || target === from || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      delete el.dataset.moving
      el.textContent = target == null ? '–' : fmt(target)
      if (target != null) current.current = target
      return
    }
    const duration = Math.min(900, 75 + 68 * Math.sqrt(Math.abs(target - from)))
    const precision = Number.isInteger(target) && Number.isInteger(from) ? 1 : 100
    const start = performance.now()
    function update(now: number) {
      const t = Math.max(0, Math.min(1, (now - start) / duration))
      const next = t === 1 ? target! : Math.round((from! + (target! - from!) * (1 - (1-t)**2)) * precision) / precision
      if (next !== current.current || t === 1) el.textContent = fmt(next)
      current.current = next
      if (t === 1) delete el.dataset.moving
      return t < 1
    }
    el.textContent = fmt(from)
    el.dataset.moving = ''
    updates.add(update)
    if (!frame) frame = requestAnimationFrame(tick)
    return () => { updates.delete(update) }
  }, [value])
  return <span data-own-motion="" className="tabular-nums" ref={node}/>
}
