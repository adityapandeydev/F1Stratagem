import type { WeekendStakes } from '../api/types/weekend-stakes'
import type { LiveSnapshot } from './live'

/** Which of a team's two colours a driver has, by code. */
export type Shades = (code: string) => number

/** The team's own colour goes to the driver ahead in the championship, as on the Championship page, the lighter one to the
 *  teammate; without standings the codes' order decides. */
export function shadesOf(stakes: WeekendStakes | null, snap: LiveSnapshot | null): Shades {
  const seen = new Map<string, number>(), step = new Map<string, number>()
  const add = (code: string, team: string) => { if (code && !step.has(code)) { const n = seen.get(team) ?? 0; step.set(code, n); seen.set(team, n + 1) } }
  const known = new Map(stakes?.drivers.map((d, i) => [d.code, i]))
  const field = snap?.drivers.length ? snap.drivers.map(d => ({ code: d.code, team: d.team })) : stakes?.drivers ?? []
  for (const d of [...field].sort((a, b) => (known.get(a.code) ?? 99) - (known.get(b.code) ?? 99) || a.code.localeCompare(b.code))) add(d.code, d.team)
  return code => step.get(code) ?? 0
}
