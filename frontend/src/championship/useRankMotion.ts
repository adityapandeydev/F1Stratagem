import { useLayoutEffect, useRef } from 'react'

// Reorder existing rows using transforms. Measure once per data change.
export function useRankMotion<T extends HTMLElement>(rows: readonly unknown[]) {
  const list = useRef<T>(null)
  const previous = useRef(new Map<Element, number>())
  useLayoutEffect(() => {
    const positions = new Map<Element, number>()
    const moves: [HTMLElement, number][] = []
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    for (const row of Array.from(list.current?.children ?? []) as HTMLElement[]) {
      const top = row.offsetTop
      positions.set(row, top)
      const last = previous.current.get(row)
      if (!reduced && last !== undefined && last !== top) moves.push([row, last-top])
    }
    previous.current = positions
    const animations = moves.map(([row, distance]) => row.animate(
      [{transform: 'translateY('+distance+'px)'}, {transform: 'translateY(0)'}],
      {duration: 350, easing: 'cubic-bezier(.2,.8,.25,1)'},
    ))
    return () => animations.forEach(animation => animation.cancel())
  }, [rows])
  return list
}
