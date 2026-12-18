import { useLayoutEffect, type RefObject } from 'react'

/** How each kind of pop-up goes: the way it came, shorter. */
const WAYS = {
  pop: { to: { opacity: 0, transform: 'translateY(8px) scale(.98)' }, ms: 160 },
  menu: { to: { opacity: 0, transform: 'translateY(-6px)' }, ms: 140 },
  tip: { to: { opacity: 0 }, ms: 90 },
  sheet: { to: { opacity: 0 }, ms: 180 },
}

/** Something that opened with motion also closes with it: when React takes it away it stays a moment longer, out of reach,
 *  and leaves. `sheet` is the dark page behind a panel at the bottom of a phone: it fades while its panel goes down. */
export function useLeave(ref: RefObject<HTMLElement | null>, way: keyof typeof WAYS) {
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    return () => {
      const parent = el.parentNode, inside = el.querySelector('[role=dialog]') ?? el, top = inside.scrollTop
      queueMicrotask(() => {
        if (el.isConnected || !parent?.isConnected) return
        el.setAttribute('data-leaving', ''); el.setAttribute('aria-hidden', 'true')
        el.inert = way !== 'sheet' // the tap that closes a sheet ends on it, not on the page behind
        parent.appendChild(el)
        if (el.popover) el.showPopover()
        inside.scrollTop = top
        const quiet = matchMedia('(prefers-reduced-motion: reduce)').matches, { to, ms } = WAYS[way]
        const o = { duration: quiet ? 80 : ms, easing: 'ease-in', fill: 'forwards' } as const
        if (way === 'sheet' && !quiet) inside.animate({ transform: 'translateY(28px)' }, o)
        el.animate(quiet ? { opacity: 0 } : to, o).finished.catch(() => {}).finally(() => el.remove())
      })
    }
  }, [ref, way])
}
