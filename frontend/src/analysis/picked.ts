import type { CSSProperties } from 'react'
import type { ChampionDriver } from '../api/types/champion-driver'

/* What the champions' cards share: a driver on screen with their colour, and how names and lists of seasons are written. */

/** A driver on screen: their data and their colour in both themes. */
export type Picked = { d: ChampionDriver; dark: string; light: string }

/** The colour of a picked driver, in the current theme (`var(--c)` inside). */
export const TONE = '[--c:var(--cd)] light:[--c:var(--cl)]'
export const tone = (p: Picked) => ({ '--cd': p.dark, '--cl': p.light }) as CSSProperties
/** A team's colour from `colour()`, as `var(--c)`. */
export const TEAM_TONE = '[--c:var(--team-dark)] light:[--c:var(--team-light)]'

/** The family name with its particles (de la Rosa, van der Garde), without a Jr. */
export const surname = (name: string) => {
  const w = name.replace(/ Jr\.$/, '').split(' '), i = w.findIndex((x, k) => k > 0 && /^(de|la|van|von|der|di|da|del|du|le)$/.test(x))
  return i > 0 ? w.slice(i).join(' ') : w[w.length - 1]
}

/** A three-letter code from a name, where the API gives only the name. */
export const code = (name: string) => surname(name).normalize('NFD').replace(/[\p{M} ]/gu, '').slice(0, 3).toUpperCase()
export const median = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b), m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }

/** "1950–1953, 1996, 1997" from a list of seasons in order. */
export const runs = (ys: number[]) => ys.reduce<number[][]>((a, y) => { const l = a[a.length - 1]; if (l && l[1] === y - 1) l[1] = y; else a.push([y, y]); return a }, [])
  .map(([a, b]) => a === b ? String(a) : `${a}–${b}`).join(', ')

/** The lane of every car, the best in the middle: the nearest free one, so that no car stands on another. */
export function lanes(xs: number[], long: number): number[] {
  const tail = [Infinity, Infinity, Infinity]
  return xs.map((x, i) => {
    let k = 0
    if (i) { const free = [1, 2, 0].filter(j => tail[j] > x + 12); k = free.length ? free[(i - 1) % free.length] : tail.indexOf(Math.max(...tail)) }
    tail[k] = x - long
    return k
  })
}
