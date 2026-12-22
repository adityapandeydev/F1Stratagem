import { useLayoutEffect, useRef, useState } from 'react'

/** How wide a drawing is on the page (in steps of 20, within bounds), so it can be drawn at that size and its text stays equally large. */
export function useWidth<E extends Element>(low: number, high: number) {
  const el = useRef<E>(null), [width, set] = useState(high)
  useLayoutEffect(() => {
    if (!el.current) return
    const fit = () => { const w = el.current?.getBoundingClientRect().width; if (w) set(Math.min(high, Math.max(low, Math.round(w / 20) * 20))) }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el.current)
    return () => ro.disconnect()
  }, [low, high])
  return [el, width] as const
}
