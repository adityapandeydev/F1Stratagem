import type { RatingRaceDriver, RatingRule } from '../api/types/ratings-race'
import type { RatingSeasonDriver } from '../api/types/ratings-season'
import { T } from '../ui/Term'
import { method, type Part } from './method'

const NAMES: Record<string, string> = { qualifying: 'Qualifying', race_pace: 'Race pace', racecraft: 'Racecraft', consistency: 'Consistency', result: 'Result', overtaking: 'Overtaking', defending: 'Defending' }
/** The weights in %, for the methods page (a card passes the ones its figures were worked out with). */
const WEIGHTS: Record<string, number> = { qualifying: 10, race_pace: 20, racecraft: 14, consistency: 16, result: 18, overtaking: 11, defending: 11 }
const two = (v: number) => v.toFixed(2), one = (v: number) => v.toFixed(1)
/** The rating from the sum of score × weight (out of 10): above 9 it nears 10 and never reaches it. */
const below10 = (x: number) => x > 9 ? 10 - Math.exp(9 - x) : x

/** The categories, one line each; `w`: a category's weight in %. */
const categories = (w: (k: string) => number): Part[] => [
  [`Qualifying (${w('qualifying')} %)`, <>The place by the time set against the <T k="potential">place the car was good for</T>: that place scores 90, pole 100, the last place 30. A grid penalty that meant the back anyway and was known before the session leaves nothing to gain, so a poor place then counts as the average drive. So does one decided by a red flag that ended the session part while the driver was out on a run.</>],
  [`Race pace (${w('race_pace')} %)`, 'The pace on laps in clear air, wet or dry, with fuel and tyres taken out, against the pace of the car. Needs 10 such laps; the fewer the laps and the less sure the car, the closer to 90.'],
  [`Result (${w('result')} %)`, 'The finish against what that car usually gets from that place on the grid, learned from every race of 2018 to 2025. Halving the position always counts the same: P2 to P1 as much as P20 to P10. Only cars that finished are compared, and places lost to a slow stop are given back. Results vary more in the wet, so a wet race is measured against wet races.'],
  [`Racecraft (${w('racecraft')} %)`, 'The start and every restart: holding the place scores 90, gaining more, less 10 for each penalty that was the driver’s doing.'],
  [`Consistency (${w('consistency')} %)`, '80 at the field’s middle lap scatter, more for steadier laps: 80 + 35 × ln(the field’s middle scatter / the driver’s). The same scatter as in the race story.'],
  [`Overtaking (${w('overtaking')} %)`, 'The passes made against the number that was likely. Every fight since 2018 (a car within 3 s of the one ahead, however many laps it lasts) gives the chance of a pass for that gap, those cars, tyres and that circuit.'],
  [`Defending (${w('defending')} %)`, 'The places lost against the number that was likely in those same fights. Holding one car off for twenty laps is one fight.'],
]

export const ratingsDrive = method<{ rules: RatingRule[]; season: boolean; best: RatingSeasonDriver; race: RatingRaceDriver; year: number }>({
  id: 'ratings', area: 'Ratings', card: 'How a drive is rated', at: '/ratings', parts: c => {
    const rule = (k: string) => c.rules?.find(r => r.key === k), w = (k: string) => Math.round((rule(k)?.weight ?? WEIGHTS[k] / 100) * 100)
    const parts: Part[] = [
      ['90 and beyond', 'Every category asks what was to be expected of that car from that place. 90 is exactly that. Race pace, result, overtaking and defending have no ceiling: 12 points for every step as large as the usual spread between drives, so an extraordinary drive can score 110 or 130. All of it counts.'],
      ['The car', 'How quick the car was comes from its earlier races, the latest counting most, with its drivers’ own skill taken out, and from the teammate that day. Never from the drive being rated: a brilliant drive does not make the car look good, and no later race changes a rating.'],
      ...categories(w),
      ['Nothing to measure', 'A category with nothing to measure shows a dash, and its weight goes to the others. A score that says nothing about the driver (the car failed in qualifying) counts as the average drive. A reviewed score names its reason under the !.'],
    ]
    const d = c.race, used = d?.categories.filter(x => x.score != null) ?? [], ws = used.reduce((a, x) => a + x.weight, 0)
    const sum = used.reduce((a, x) => a + x.score! * x.weight, 0) / (ws || 1) / 10
    parts.push(['The rating', <>Every score times its weight, added up and divided by 10. Up to 9 that is the rating. Above 9 it is 10 − e<sup>(9 − sum)</sup>: it comes closer to 10 and never reaches it, and a higher sum always stays the higher rating.
      {d?.overall != null && ws > 0 && <> {d.driver.name} here: {used.map(x => `${Math.round(x.score!)} × ${Math.round(x.weight * 100)}`).join(' + ')}{ws < .995 && `, divided by the ${Math.round(ws * 100)} % that could be measured`}, gives {two(sum)}, so {two(below10(sum))}.</>}</>])
    if (c.season !== false) parts.push(
      ['The season', <>Worked out again after every race from the category scores of all races so far, everything beyond 100 included. Per category: (races × the driver’s mean + k × the average of all drivers) / (races + k). Everyone starts as the average driver, and every race moves the score towards what the driver does. Only then come the weights and, once, the step that keeps it below 10. So it is not the plain mean of the race ratings, and one brilliant race is never lost.</>],
      ['k and the average', c.rules?.length ? `k is how many races a category needs until a driver’s own results count for half. It is larger where results swing more from race to race. ${c.rules.map(r => `${NAMES[r.key]}: k ${one(r.season_races)}, average ${one(r.average)}`).join('; ')}. Learned from 2018 to 2025 and fixed.`
        : 'k is how many races a category needs until a driver’s own results count for half. It is larger where results swing more from race to race (defending) and small where a few races already show the driver (qualifying). Learned from 2018 to 2025 and fixed.'])
    parts.push(['Who is rated', 'Every classified finisher. A driver who did not finish is not rated and the race does not count in the season.'])
    return parts
  } })

export const ratingsAllTime = method({ id: 'ratings-all-time', area: 'Ratings', card: 'The all-time rating', at: '/ratings/all-time', parts: () => [
  ['The rating', 'One number for a whole career. 1500 is the average of the grid. A new driver starts at 1440, and in the first five races no weekend moves the rating by more than about 60 points. After every race and sprint since 1950 its drivers win points from each other or lose them, and the points are added to the rating. Before every season the average of the grid is set back to 1500.'],
  ['Who was beaten', 'Every driver is compared with every other in the race. Beating a stronger driver earns more, losing to a weaker one costs more. What some win the others lose: every race adds up to zero.'],
  ['The car', 'Every car has its own rating, learned from the same results, and it can change during a season. What is expected is driver and car together, so a win in the best car earns little.'],
  ['The teammate', 'Same car, so this comparison counts most. A driver who beats the teammate, race and qualifying together, and brings the car home at least where it belongs never loses points in that race. Finishing below that takes away part of the loss: the harder the teammate was to beat, the more.'],
  ['How clearly', 'A big gap at the flag counts more than a narrow one, measured against the usual gap of the three seasons before. Qualifying and a sprint each count about two thirds of a race. Starting further back because of a penalty makes a result worth more, and qualifying does not count when a heavy penalty was known before it.'],
  ['Not finishing', 'A failure of the car does not count. An own mistake counts about a quarter of a defeat, a collision about an eighth.'],
  ['Peak and current', 'Peak: the highest rating held after a race, from the 20th race on. Current: the rating after the latest race, so it is below the peak or equal to it. For a driver who has stopped it is the final rating.'],
  ['Likely range', 'The rating is worked out from results, so it is not exact. The true level lies inside the range in about three of four cases for a peak, and in nine of ten for a current or final rating.']] })

export const ratingsPair = method({ id: 'ratings-pair', area: 'Ratings', card: 'Head to head', at: '/ratings', parts: () => [
  ['The ratings', 'As on the rest of the page: every Grand Prix rates what a driver did with that car that weekend, so two cars can be compared.'],
  ['Every rated race', "Each driver's whole season, so one's retirement never hides the other's drive."],
  ['Both finished', 'Only the Grands Prix in which both were rated. The record always counts those.'],
  ['Categories', 'A category counts for a race when both had something to measure there; figures equal as shown are level. The line under the blades is what an average drive in that car scores.']] })

export const bestDrives = method<{ rules: RatingRule[] }>({ id: 'best-drives', area: 'Drivers', card: 'Best drives', at: '/analysis?view=best-drives', parts: c => [
  ['The ratings', 'The same race ratings as on the Ratings page, ranked over the whole season: seven categories against what was to be expected of that car from that place, where 90 is exactly that.'],
  ...categories(k => Math.round((c.rules?.find(r => r.key === k)?.weight ?? WEIGHTS[k] / 100) * 100)),
  ['Out of 10', 'Score × weight, added up; above 9 it nears 10 and never reaches it, and the order stays.'],
  ['Which drives', 'Classified finishers with at least three quarters of the weight measured: a race that was hardly run says too little.'],
  ['Clear or close', 'The weights are a judgement. They are moved at random by up to a quarter, 2,000 times, and the season’s best drive is found again each time. When the same drive wins at least 80 of every 100 times it is clear, otherwise close.']] })
