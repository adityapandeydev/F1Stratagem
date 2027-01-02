import type { Findings } from '../../api/types/findings'
import { surname } from '../../analysis/picked'
import { at, KIND, nth } from '../../analysis/turning/figures'
import { ordinal, TYRE_NAMES } from '../../analysis/Tyre'
import { capital, word } from '../number'

export type Found = Findings['findings'][number]
export type Race = Findings['race']
export type Driver = Race['drivers'][number]
/** A finding with its drivers, its picture's facts and its words. */
export type Thing = Found & { no: number; who?: Driver; than?: Driver; head: string; text: string; go: readonly [card: string, view: string] }

export const named = (d?: Driver) => surname(d?.driver.name ?? '')
/** The place after a lap; none once the car is out. */
export const placeAt = (d: Driver | undefined, lap: number) => d?.places[lap] || null
const seconds = (v: number) => `${Math.abs(v) < 10 ? Math.abs(v).toFixed(1) : Math.round(Math.abs(v))} s`
export const tenths = (v: number) => `${Math.abs(v).toFixed(1)} s`
export const tight = (v: number) => `${Math.abs(v).toFixed(Math.abs(v) < 1 ? 2 : 1)} s`
const HOW: Record<string, string> = { sc: 'Behind the safety car', vsc: 'Under the virtual safety car', red: 'Around the red flag' }
/** "one race in 37"; nothing when it is no rarer than every other race, or when too few races can be compared. */
export const rarity = (f: Found) => f.races < 20 || f.had * 2 > f.races ? null : Math.round(f.races / f.had)

/** What each kind says: a heading, one sentence, and the card with more of it. */
function tell(f: Found, race: Race, who?: Driver, than?: Driver): [head: string, text: string, card: string, view: string] {
  const g = f.figures, n = named(who), o = named(than), laps = race.laps
  switch (f.kind) {
    case 'turn': {
      const left = g.left ?? 0, head = g.cause === 'stewards' ? 'The win changed hands after the flag' : left === 0 ? 'The win changed hands on the last lap' : left <= 10 ? `The win changed hands ${word(left)} ${left === 1 ? 'lap' : 'laps'} from the end` : `The race turned on lap ${f.lap}`
      // the one who lost it, with the best chance they had
      const best = `${Math.round(Math.min(.99, g.peak ?? 0) * 100)} %`, was = ` It had looked like a win for ${o}: ${best}.`
      const text = g.passed ? `${n} passed ${o}${g.turn ? ` into turn ${g.turn}` : ''}.` : g.cause === 'stewards' ? `The stewards took it from ${o}.` : g.cause === 'out' ? `${o} went out, with a chance of winning of up to ${best} before.` : g.cause === 'stop' ? `${o} had to stop, with a chance of winning of up to ${best} before.` : g.cause === 'own_stop' ? `${n} had made the stop.` : g.cause === 'slow' ? 'The field slowed down.' : g.cause === 'pass' ? `${n} went ahead of ${o}.` : ''
      return [head, g.passed || g.cause === 'out' || g.cause === 'stop' ? text : (text + was).trim(), 'Turning point', 'race-story']
    }
    case 'slump': {
      const from = g.before ?? 1, to = g.after ?? 1, slow = g.slower != null && g.slower > .05 ? `${g.slower.toFixed(1)} s a lap slower than ${o}` : '', old = g.age ? `on tyres ${g.age > 10 ? g.age : word(g.age)} ${g.age === 1 ? 'lap' : 'laps'} old` : ''
      const text = [slow, old].filter(Boolean).join(', ') || `The chance of winning fell by ${Math.round((g.lost ?? 0) * 100)} points`
      return [`${n} went from ${nth(from)} to ${nth(to)} in ${word(g.laps ?? 3)} laps`, capital(text) + '.', ...(g.age && g.age >= 10 ? ['Tyre wear', 'tyres'] as const : ['Positions', 'race-story'] as const)]
    }
    case 'pole': {
      const first = placeAt(who, 1), start = first && first > 1 ? `${capital(nth(first))} after the first lap` : `In the lead until lap ${(f.lap ?? 1) - 1}`, made = g.passes
      return [`${n} fell from pole to ${nth(who?.finish ?? 2)}`, made == null ? `${start}.` : made === 0 ? `${start}, and not one pass in ${laps} laps.` : `${start}, and ${word(made)} ${made === 1 ? 'pass' : 'passes'} on the track.`, 'Passes lap by lap', 'overtaking']
    }
    case 'climb': return [`${n} came from ${nth(g.from ?? 2)} to ${nth(who?.finish ?? 1)}`, g.at ? `${capital(nth(g.from ?? 2))} as late as lap ${g.at}.` : `${capital(word((g.from ?? 2) - (who?.finish ?? 1)))} places better than the grid.`, 'Positions', 'race-story']
    case 'held_off': {
      const n100 = Math.round((g.likely ?? 0) * 100), k = g.on_laps?.length ?? 0
      return [`${n} kept ${o} behind for ${word(k)} ${k === 1 ? 'lap' : 'laps'}`, n100 > 99 ? 'An attack like this nearly always gets past.' : `An attack like this gets past in ${n100} of 100.`, 'Held off', 'overtaking']
    }
    case 'undercut': return [`${n} passed ${o} in the pits`, `Stopping ${word(g.earlier ?? 1)} ${g.earlier === 1 ? 'lap' : 'laps'} earlier turned ${tenths(g.before ?? 0)} behind into ${tenths(g.after ?? 0)} ahead.`, 'Undercuts', 'strategies']
    case 'neutral': {
      const won = (g.before ?? 0) - (g.after ?? 0), usual = Math.round(g.usual ?? 0), cost = Math.round(g.cost ?? 0), cheap = cost < usual
      return [`${cheap ? 'A cheap stop' : 'A well-timed stop'} lifted ${n} ${word(won)} ${won === 1 ? 'place' : 'places'}`, cheap ? `${HOW[g.neutralisation ?? 'sc']} it cost ${cost} s, not ${usual}.` : `${HOW[g.neutralisation ?? 'sc']}, when others had stopped already.`, 'Safety car luck', 'strategies']
    }
    case 'start': { const won = (g.before ?? 0) - (g.after ?? 0); return [`${n} won ${word(won)} ${won === 1 ? 'place' : 'places'} on the first lap`, `${ordinal(g.before ?? 1)} on the grid, ${ordinal(g.after ?? 1)} a lap later.`, 'Who got away best', 'overtaking'] }
    case 'pace': return [`${n} was ${(g.ahead ?? 0).toFixed(1)} s a lap quicker than anyone`, `The quickest of all on ${g.quickest} of ${g.compared} laps.`, 'Who was quick, and when', 'race-story']
    case 'traffic': return [`${n} lost ${seconds(g.lost ?? 0)} behind slower cars`, `In traffic on ${g.behind} of ${g.racing} laps.`, 'Clear air and traffic', 'race-story']
    case 'stint': return [`${n} drove ${(g.to ?? 0) - (g.from ?? 0) + 1} laps on one set of tyres`, `${g.compound ? TYRE_NAMES[g.compound] ?? 'One set' : 'One set'}, from lap ${g.from} to ${(g.to ?? 0) >= laps - 1 ? 'the flag' : `lap ${g.to}`}.`, 'Every stint', 'strategies']
    case 'stop': return [`One stop cost ${n} ${seconds(g.cost ?? 0)}`, `A usual stop in this race cost ${seconds(g.usual ?? 0)}.`, 'Every stop', 'strategies']
    case 'out': return [`${capital(word(g.out ?? 0))} ${g.out === 1 ? 'car' : 'cars'} did not finish`, `Of the ${g.started} that started.`, 'Cars that did not finish', 'race-story']
    default: return [`${g.passes} passes on the track`, `A usual race has ${Math.round(g.usual ?? 0)}.`, 'Passes lap by lap', 'overtaking']
  }
}

/** A number stays on the line of its unit, and of the word before it. */
const joined = (t: string) => t.replace(/(\d) (s|%)(?![a-z])/g, '$1\u00a0$2').replace(/\b(turn|lap) (?=\d)/g, '$1\u00a0')

/** The findings in the order of the laps, those about the whole race last. */
export function things(d: Findings): Thing[] {
  const of = (id: string | null) => d.race.drivers.find(x => x.driver.id === id)
  return [...d.findings].sort((a, b) => (a.lap ?? 999) - (b.lap ?? 999)).map((f, i) => {
    const who = of(f.driver), than = of(f.other), [head, text, card, view] = tell(f, d.race, who, than)
    return { ...f, no: i + 1, who, than, head: joined(head), text: joined(text), go: [card, view] as const }
  })
}

/** Who took the win, and who lost it: a slump of a driver more likely to win until then than all the others together. */
export function headline(d: Race, list: Thing[]): string {
  const w = named(d.drivers.find(x => x.driver.id === d.winner)), { lap, cause, from } = d.turn
  const lost = list.find(t => t.kind === 'slump' && t.driver !== d.winner && t.figures.before === 1 && t.lap! < lap && at(t.who!, t.lap! - 1) >= .5)
  if (cause === 'stewards') return `The stewards took the win from ${named(d.drivers.find(x => x.driver.id === from))}`
  if (!lap) return `${w} was the favourite from the start to the flag`
  return lost ? `${named(lost.who)} lost the win on lap ${lost.lap}, ${w} took it on lap ${lap}` : lap === d.laps ? `${w} took the win on the last lap` : `${w} took the win on lap ${lap}`
}

/** "Hatched: virtual safety car." for what slowed this race. */
export function hatched(d: Race): string {
  const kinds = [...new Set(d.neutral.filter(n => n.from_lap != null).map(n => KIND[n.kind]))]
  return kinds.length ? ` Hatched: ${kinds.join(', ')}.` : ''
}
