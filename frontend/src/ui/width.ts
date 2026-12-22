import { useLayoutEffect, useRef, useState } from 'react'

/** How wide a drawing is on the page (in steps, within bounds), so it can be drawn at that size and its text stays equally large. Never wider than
 * its place, which would bring a scroll bar. */
export function useWidth<E extends Element>(low: number, high: number, step = 20) {
  const el = useRef<E>(null), [width, set] = useState(high)
  useLayoutEffect(() => {
    if (!el.current) return
    const fit = () => { const w = el.current?.getBoundingClientRect().width; if (w) set(Math.min(high, Math.max(low, Math.floor(w / step) * step))) }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el.current)
    return () => ro.disconnect()
  }, [low, high, step])
  return [el, width] as const
}
