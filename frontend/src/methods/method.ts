import type { ReactNode } from 'react'

/** Where a method sits on the "How we measure" page: the Championship, the Analysis groups, then the other tabs. */
export const AREAS = ['Championship', 'Car', 'Race', 'Drivers', 'History', 'Ratings', 'Lap explorer', 'Calendar', 'Weekend'] as const
export type Area = typeof AREAS[number]

/** One short labelled part of a method: "What counts", "The map". */
export type Part = readonly [label: string, text: ReactNode]

/** A card's method: the card it belongs to, where that card is, and its parts. The parts read the figures the card shows when it
 *  passes them (a season, a minimum count); on the "How we measure" page they get none, so each part reads in general terms
 *  without them. */
export type MethodDef<C extends object = object> = {
  id: string; area: Area; card: string
  /** the page the card is on */
  at: string
  parts: (c: Partial<C>) => Part[]
}

/** Every method, in the order the modules define them (module namespaces list their exports alphabetically, so the page reads this). */
export const ALL: MethodDef[] = []
export const method = <C extends object = object>(d: MethodDef<C>) => { ALL.push(d as MethodDef); return d }
