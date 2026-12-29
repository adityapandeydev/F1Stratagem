import type { RatingRaceDriver, RatingRule } from '../api/types/ratings-race'
import type { RatingSeasonDriver } from '../api/types/ratings-season'
import { T } from '../ui/Term'
import { method, type Part } from './method'

const NAMES: Record<string, string> = { qualifying: 'Qualifying', race_pace: 'Race pace', racecraft: 'Racecraft', consistency: 'Consistency', result: 'Result', mistakes: 'Mistakes' }
/** The weights in %, for the methods page (a card passes the ones its figures were worked out with). */
const WEIGHTS: Record<string, number> = { qualifying: 20, race_pace: 25, racecraft: 15, consistency: 10, result: 20, mistakes: 10 }
const two = (v: number) => v.toFixed(2), one = (v: number) => v.toFixed(1)
/** The rating from the sum of score × weight (out of 10): above 9 it nears 10 and never reaches it. */
const below10 = (x: number) => x > 9 ? 10 - Math.exp(9 - x) : x

/** The categories, one line each; `w`: a category's weight in %. */
const categories = (w: (k: string) => number): Part[] => [
  [`Qualifying (${w('qualifying')} %)`, <>The place by the time set against the <T k="potential">place the car was good for</T>. A grid penalty that meant the back anyway and was known before the session leaves nothing to gain, so a poor place then counts as the average drive. So does one decided by a red flag that ended the session part while the driver was out on a run.</>],
  [`Race pace (${w('race_pace')} %)`, 'The race pace, wet or dry, with fuel and tyres taken out, against the pace of the car. Where a race gives no race pace, or fewer than 10 laps of it, all green laps are used and compared with the others on the same laps; that is less sure, so it counts closer to an average drive.'],
  [`Racecraft (${w('racecraft')} %)`, 'Places won or lost at the start and at every restart against what is usual from there, and the passes made and places lost in fights against the number that was likely. A fight is a car within 3 s of the one ahead, however many laps it lasts. At a start only cars on the same kind of tyre, slick or rain, are compared. A start on which somebody else hit the driver is not judged.'],
  [`Consistency (${w('consistency')} %)`, 'The lap scatter against the field’s, with the car allowed for: a slower car is harder to drive at one pace. The fewer laps, the closer to an average drive. The same scatter as in the race story.'],
  [`Result (${w('result')} %)`, 'The finish against what that car usually gets from that place on the grid, learned from every race of 2018 to 2025. Halving the position always counts the same: P2 to P1 as much as P20 to P10. A driver put back by somebody else’s mistake is judged from where that left them. Places lost to a slow stop are given back, up to 15 s a stop; after a longer stop or a penalty that was the team’s doing the result does not count. A wet race is measured against wet races.'],
  [`Mistakes (${w('mistakes')} %)`, 'Penalties that were the driver’s doing: a 5 s penalty costs about 12 points, 10 s about 18, a drive-through or worse about 30, a collision 12 more. A race ended by the driver’s own mistake costs 61, here and in the result. Without any it is 87, and nothing is above that: driving cleanly is what is expected.'],
]

export const ratingsDrive = method<{ rules: RatingRule[]; season: boolean; best: RatingSeasonDriver; race: RatingRaceDriver; year: number }>({
  id: 'ratings', area: 'Ratings', card: 'How a drive is rated', at: '/ratings', parts: c => {
    const rule = (k: string) => c.rules?.find(r => r.key === k), w = (k: string) => Math.round((rule(k)?.weight ?? WEIGHTS[k] / 100) * 100)
    const parts: Part[] = [
      ['One scale', 'Every category asks what was to be expected of that car from that place. An average drive in that car scores 87 in each of them, and a step as large as the usual spread between drives is 12 points, so all of them can be compared. Beyond 100 is possible, and all of it counts.'],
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
        : 'k is how many races a category needs until a driver’s own results count for half. It is larger where figures swing more from race to race (consistency) and small where a few races already show the driver (qualifying, race pace). Learned from 2018 to 2025 and fixed.'])
    parts.push(['Who is rated', 'Every classified finisher, and a driver whose own mistake ended the race. Two things prove a mistake: race control or the stewards put a collision down to the driver, or, for a crash without another car, the driver or the team said so or the reports are clear. A crash with another cause, or without a known one, is never held against a driver: that race is not rated and does not count in the season.'])
    return parts
  } })

export const ratingsAllTime = method({ id: 'ratings-all-time', area: 'Ratings', card: 'The all-time rating', at: '/ratings/all-time', parts: () => [
  ['The rating', 'One number for a whole career. 1500 is the average of the grid once every driver has settled in. After every race and sprint since 1950 its drivers win points from each other or lose them, and the points are added to the rating. Before every season the average of the grid is set back to 1500.'],
  ['Who was beaten', 'Every driver is compared with every other in the race. Beating a stronger driver earns more, losing to a weaker one costs more. What some win the others lose: every race adds up to zero.'],
  ['Lasting level and form', 'Behind the one number are two: the lasting level, which changes only a little each winter, and the form a driver is in, which comes and goes. Half of the form is gone after a winter. A driver who has been below or above their usual level and keeps moving back towards it gets there a little sooner.'],
  ['New drivers', 'A new driver is not yet as good as later on, so less is expected at first: beating a newcomer earns less, and losing to one costs more. With every race there is less left to learn. The rating shows the level a new driver drives at right now, not the one expected later. In the first five races no weekend moves it by more than about 60 points. Drivers of the first season, 1950, do not count as new, because many had raced for years.'],
  ['The car', 'Every car has its own rating, learned from the same results and lap times, and it can change during a season. What is expected is driver and car together, so a win in the best car earns little. The further two cars are apart, the less a result between them counts, because the cars decide it.'],
  ['The teammate', 'Same car, so this comparison counts most: on a grid of 20 about two and a half times as much as one with any other driver. A driver who beats the teammate, race and qualifying together, but would still lose points is let off: the whole loss against an equal or stronger teammate, less of it the weaker the teammate is.'],
  ['How clearly', 'A big gap at the flag counts more than a narrow one, measured against the usual gap of the three seasons before. Qualifying counts about as much as a race, a sprint about two thirds. Starting further back because of a penalty makes a result worth more, and qualifying does not count when a heavy penalty was known before it.'],
  ['Speed', 'The lap times count as well: the best lap in qualifying and the pace in the race. They show how quick driver and car were when the result does not.'],
  ['Rain', 'In the wet the car matters less and the driver more, so beating better cars says more about the driver.'],
  ['Not finishing', 'A failure of the car does not count. An own mistake counts about a quarter of a defeat, a collision about an eighth.'],
  ['Peak and current', 'Peak: the highest rating held after a race, from the 20th race on. Current: the rating after the latest race, so it is below the peak or equal to it. For a driver who has stopped it is the final rating.'],
  ['Likely range', 'The rating is worked out from results and lap times, so it is not exact. The range is a careful one: in simulated careers, where the true level is known, it held that level in about 99 of 100.']] })

export const ratingsPair = method({ id: 'ratings-pair', area: 'Ratings', card: 'Head to head', at: '/ratings', parts: () => [
  ['The ratings', 'As on the rest of the page: every Grand Prix rates what a driver did with that car that weekend, so two cars can be compared.'],
  ['Every rated race', "Each driver's whole season, so one's retirement never hides the other's drive."],
  ['Both finished', 'Only the Grands Prix in which both were rated. The record always counts those.'],
  ['Categories', 'A category counts for a race when both had something to measure there; figures equal as shown are level. The line under the blades is what an average drive in that car scores.']] })

export const bestDrives = method<{ rules: RatingRule[] }>({ id: 'best-drives', area: 'Drivers', card: 'Best drives', at: '/analysis?view=best-drives', parts: c => [
  ['The ratings', 'The same race ratings as on the Ratings page, ranked over the whole season: six categories against what was to be expected of that car from that place, where an average drive scores 87 in each.'],
  ...categories(k => Math.round((c.rules?.find(r => r.key === k)?.weight ?? WEIGHTS[k] / 100) * 100)),
  ['Out of 10', 'Score × weight, added up; above 9 it nears 10 and never reaches it, and the order stays.'],
  ['Which drives', 'Classified finishers with at least three quarters of the weight measured: a race that was hardly run says too little.'],
  ['Clear or close', 'The weights are a judgement. They are moved at random by up to a quarter, 2,000 times, and the season’s best drive is found again each time. When the same drive wins at least 80 of every 100 times it is clear, otherwise close.']] })
