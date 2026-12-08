import { useLayoutEffect, useRef } from 'react'

export function useSelectionPill<T extends HTMLElement>(selection: string) {
  const group = useRef<T>(null)
  const pill = useRef<HTMLSpanElement>(null)
  const animation = useRef<Animation | null>(null)
  const placed = useRef(false)
  useLayoutEffect(() => {
    const bar = group.current!
    const ink = pill.current!
    const item = bar.querySelector<HTMLElement>('[aria-current="page"], [aria-pressed="true"]')
    if (!item) { placed.current = false; ink.hidden = true; return }
    const active = item
    function align(animate: boolean) {
      const previous = ink.getBoundingClientRect()
      animation.current?.cancel()
      const target = active.getBoundingClientRect()
      Object.assign(ink.style, { left: active.offsetLeft+'px', top: active.offsetTop+'px',
        width: target.width+'px', height: target.height+'px' })
      ink.hidden = false
      const dx = previous.left-target.left, dy = previous.top-target.top
      if (animate && placed.current && Math.hypot(dx,dy)>1 && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        // the bounce stays inside the bar: past its edge it would overflow the scrollable bar and flash a scrollbar
        const stretch = target.width*.018
        const room = dx < 0 ? bar.clientWidth-(active.offsetLeft+active.offsetWidth)-stretch : active.offsetLeft
        const overshoot = -Math.sign(dx)*Math.max(0, Math.min(4, Math.abs(dx)*.045, room-1))
        animation.current = ink.animate([
          { transform: 'translate('+dx+'px,'+dy+'px) scaleX('+previous.width/target.width+')', easing: 'cubic-bezier(.24,.75,.24,1)' },
          { transform: 'translateX('+overshoot+'px) scale(1.018,.98)', offset: .72, easing: 'ease-out' },
          { transform: 'none' },
        ], { duration: 325 })
      }
      placed.current = true
    }
    align(true)
    const observer = new ResizeObserver(() => {
      if (active.offsetWidth !== ink.offsetWidth || active.offsetLeft !== ink.offsetLeft ||
          active.offsetTop !== ink.offsetTop || active.offsetHeight !== ink.offsetHeight) align(false)
    })
    observer.observe(bar)
    for (const child of bar.querySelectorAll('a,button')) observer.observe(child)
    return () => observer.disconnect()
  }, [selection])
  return {group,pill}
}
