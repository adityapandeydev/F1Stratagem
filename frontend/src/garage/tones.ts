import { colour } from '../championship/standings'
import type { Picked } from './garage'

/** The colour of a pick under a name of its own (`--ad`, `--al`: dark and light), for things that carry both colours. */
export function tones(name: 'a' | 'b', p: Picked | null): Record<string, string> {
  if (!p) return {}
  const c = colour(p.team, p.season) as Record<string, string>
  return { [`--${name}d`]: c['--team-dark'], [`--${name}l`]: c['--team-light'] }
}
