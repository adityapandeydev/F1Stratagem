import { useLayoutEffect, useRef, type ReactNode } from 'react'

/** A title in a box of fixed height (two lines at the full size): a long title gets a smaller font, never a taller box. */
export function FitTitle({ id, children, max = 76, min = 28 }: { id?: string; children: ReactNode; max?: number; min?: number }) {
  const box = useRef<HTMLDivElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  useLayoutEffect(() => {
    const fit = () => {
      const b = box.current, t = title.current
      if (!b || !t) return
      const full = Math.min(max, parseFloat(getComputedStyle(b).getPropertyValue('--title-size')) || max)
      let size = full
      t.style.fontSize = size + 'px'
      while (size > min && (t.scrollHeight > b.clientHeight + 1 || t.scrollWidth > b.clientWidth + 1)) {
        size -= 2
        t.style.fontSize = size + 'px'
      }
    }
    fit()
    const ro = new ResizeObserver(fit)
    if (box.current) ro.observe(box.current)
    return () => ro.disconnect()
  }, [children, max, min])
  return <div className="title-box" ref={box}><h1 id={id} ref={title}>{children}</h1></div>
}
