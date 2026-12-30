import { useLayoutEffect, useRef } from 'react'

type Spot = { x: number; y: number; w: number; gone: number }
/** Where the pill of a bar that is on several pages stood last (`gone`: when its page left). */
const spots = new Map<string, Spot>()

/** The pill behind the chosen one of a bar; it slides there from where it was. `bar`: the name of a bar that every page of a kind
 *  draws for itself: its pill slides on from the page before. */
export function useSelectionPill<T extends HTMLElement>(selection: string, bar?: string) {
  const group = useRef<T>(null)
  const pill = useRef<HTMLSpanElement>(null)
  const animation = useRef<Animation | null>(null)
  const placed = useRef(false)
  useLayoutEffect(() => {
    const box = group.current!
    const ink = pill.current!
    const item = box.querySelector<HTMLElement>('[aria-current="page"], [aria-pressed="true"]')
    if (!item) { placed.current = false; ink.hidden = true; return }
    const active = item
    const before = bar ? spots.get(bar) : undefined, carried = !placed.current && before && performance.now() - before.gone < 800 ? before : undefined
    const spot: Spot = { x: 0, y: 0, w: 0, gone: Infinity }
    function align(animate: boolean) {
      const previous = ink.getBoundingClientRect()
      animation.current?.cancel()
      const target = active.getBoundingClientRect()
      Object.assign(ink.style, { left: active.offsetLeft+'px', top: active.offsetTop+'px',
        width: target.width+'px', height: target.height+'px' })
      ink.hidden = false
      const from = carried && !placed.current ? carried : null
      const dx = from ? from.x-active.offsetLeft : previous.left-target.left, dy = from ? from.y-active.offsetTop : previous.top-target.top, width = from?.w ?? previous.width
      if (animate && (placed.current || from) && Math.hypot(dx,dy)>1 && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        // the bounce stays inside the bar: past its edge it would overflow the scrollable bar and flash a scrollbar
        const stretch = target.width*.018
        const room = dx < 0 ? box.clientWidth-(active.offsetLeft+active.offsetWidth)-stretch : active.offsetLeft
        const overshoot = -Math.sign(dx)*Math.max(0, Math.min(4, Math.abs(dx)*.045, room-1))
        animation.current = ink.animate([
          { transform: 'translate('+dx+'px,'+dy+'px) scaleX('+width/target.width+')', easing: 'cubic-bezier(.24,.75,.24,1)' },
          { transform: 'translateX('+overshoot+'px) scale(1.018,.98)', offset: .72, easing: 'ease-out' },
          { transform: 'none' },
        ], { duration: 325 })
      }
      placed.current = true
      Object.assign(spot, { x: active.offsetLeft, y: active.offsetTop, w: active.offsetWidth })
    }
    align(true)
    if (bar) spots.set(bar, spot)
    const observer = new ResizeObserver(() => {
      if (active.offsetWidth !== ink.offsetWidth || active.offsetLeft !== ink.offsetLeft ||
          active.offsetTop !== ink.offsetTop || active.offsetHeight !== ink.offsetHeight) align(false)
    })
    observer.observe(box)
    for (const child of box.querySelectorAll('a,button')) observer.observe(child)
    return () => { observer.disconnect(); spot.gone = performance.now() }
  }, [selection, bar])
  return {group,pill}
}
