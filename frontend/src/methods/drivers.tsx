import { T } from '../ui/Term'
import { method, type Part } from './method'

const at = (view: string) => `/analysis?view=${view}`

const CORNER_LAP: Part = ['The lap', <>Each driver's <T k="measured">measured lap</T>, every 10 m of the session's reference lap.</>]
const LEVEL = (m?: number): Part => ['Colours', `Coloured when at least 1 km/h from the field: teal is more speed, rose less. Full throttle: sooner or later than the field by ${m ?? 10} m or more, else level.`]

export const cornerStyle = method({ id: 'corner-style', area: 'Drivers', card: 'Speed kept to the slowest point, speed gained to the exit', at: at('cornering-style'), parts: () => [
  CORNER_LAP,
  ['The corners', 'A slow or medium corner section is everything between two straights whose lowest speed on the reference lap is under 200 km/h.'],
  ['The figures', 'In each: the lowest speed, and the speed where the section ends (the start of the next straight), each against the median of the drivers measured in that section. Speed gained = exit speed minus lowest speed.'],
  ['Fair comparison', 'A car with more grip moves both figures, which is why teammates are the fair comparison.']] })

export const cornerPairs = method<{ tol: number; clear: number }>({ id: 'corner-pairs', area: 'Drivers', card: 'Same car, two ways through a corner', at: at('cornering-style'), parts: c => [
  ['Ahead', 'At the slowest point and in speed gained to the exit: ahead by more than 0.3 km/h.'],
  ['Full throttle', `Back on full throttle sooner by more than ${c.tol ?? 'a few'} m (the feed's resolution), so the strip says who was sooner, not by how much.`],
  ['Named', `A driver is named only when ahead in at least ${c.clear != null ? c.clear * 100 : 60} % of the comparisons, with the median gap beside the count.`]] })

export const cornerRace = method<{ level: number }>({ id: 'corner-race', area: 'Drivers', card: 'Each driver against the field, this race', at: at('cornering-style'), parts: c => [
  ['Corners', 'The slow and medium corner sections the driver was measured in.'], LEVEL(c.level)] })

export const cornerSeason = method<{ level: number }>({ id: 'corner-season', area: 'Drivers', card: 'Each driver against the field, the season', at: at('cornering-style'), parts: c => [
  ['Which sessions', <><T k="dry">Dry</T> qualifying and sprint qualifying only.</>], ['Two teams', 'A driver who raced for two teams is listed with his latest.'], LEVEL(c.level)] })

const SKILL: Part = ['Skill', <>A driver's <T k="skill">skill</T> is his lap time against every teammate he had, over his whole career, which takes the car out.</>]

export const swapPace = method<{ car: string; race: boolean; replacing: string }>({ id: 'swap-pace', area: 'Drivers', card: 'Driver swap: pace rank', at: at('driver-swap'), parts: c => [
  ['His pace', <>His pace in {c.car ?? 'the car'} = the car's pace with its own drivers taken out (<T k="carOnly">car-only pace</T>), plus his skill.</>],
  ["The car's pace", `From both of its drivers ${c.race ? 'at this race' : c.replacing ? `in ${c.replacing}'s races (the median over them)` : 'at the race, or over the replaced driver\'s races'}: each driver's gap to the quickest driver minus his skill, the two combined by how certain each is.`],
  SKILL,
  ['Assumed', 'His pace carries over to another car: how a driver would adapt to a particular car is not in the data.'],
  ['The bars', <>They spread the place by the uncertainty of the skills and of the car's pace: the <T k="range">80 % range</T>.</>],
  ['Not yet', 'Where he would finish, his points and the championship need the races simulated with him in the car.']] })

export const swapPair = method({ id: 'swap-pair', area: 'Drivers', card: 'Head to head', at: at('driver-swap'), parts: () => [
  ['Skill', "Each driver's skill in a season comes from his lap times against every teammate he had, over all seasons from 1996."],
  ['The chain', 'Two drivers who never shared a car are linked through a chain of teammates (below). The longer the chain, the wider the range; a range over 0.26 % is widened a fifth more, as tested.'],
  ['Before 2018', 'The data are thinner: race skill uses race results and lap times without the tyre and fuel detail of later years.']] })

export const fieldBest = method<{ n: number; year: number; asOf: string }>({ id: 'field-best', area: 'Drivers', card: 'Best and worst classified finish', at: at('drivers'), parts: c => [
  ['Ranks', `Among the ${c.n ?? 'all the'} drivers who started in ${c.year ?? 'the season'}; ties share a rank.${c.asOf ? ` As of ${c.asOf}.` : ''}`]] })

export const fieldPace = method<{ how: string; race: boolean }>({ id: 'field-pace', area: 'Drivers', card: 'Pace standings', at: at('drivers'), parts: c => [
  ['Left', 'Every driver placed at their gap, quickest at the top.'],
  ['Bar and tick', `Bar: the season ${c.how?.toLowerCase() ?? 'figure'}. Tick: the form, the last five sessions weighted 5, 4, 3, 2 and 1 from the latest (shown with three or more). ▲ form quicker than the season, ▼ slower.`],
  ['Line', 'Session by session; lower is quicker.'],
  ...(c.race !== false ? [['Race', <><T k="racePace">Race pace</T> from clean laps with fuel, tyre age and compound taken out (2018 on); a driver needs five clean laps.</>] as const] : []),
  ...(c.race !== true ? [['Qualifying', "Each driver's best lap, projected to the last part of qualifying through the drivers who ran in both; dry sessions only."] as const] : [])] })

export const mates = method({ id: 'mates', area: 'Drivers', card: 'Teammates head to head', at: at('teammates'), parts: () => [
  ['Ahead in qualifying', 'By the qualifying classification (the grid before it was published).'],
  ['Ahead in the race', 'Only when both were classified, so a retirement or disqualification leaves the race undecided.'],
  ['Chart', "Each round's qualifying gap as a bar toward the quicker driver (values past the scale printed at the edge) and the race-pace gap as a ring; the sprint sessions are in the session detail below."],
  ['Gaps', 'Measured as in the session detail.']] })

export const mateGaps = method<{ season: boolean; how: string }>({ id: 'mate-gaps', area: 'Drivers', card: 'Pace gap to the teammate', at: at('teammates'), parts: c => [
  ['Qualifying', 'The two best laps in the last part of qualifying both drivers set a valid time in, a dry part preferred.'],
  ['Race and sprint', <>Each driver's <T k="racePace">race pace</T>, as in the race pace view.</>], ['Bars', 'Each points to the quicker driver.'],
  ...(c.season !== false ? [['Season', `The pair's ${c.how?.toLowerCase() ?? 'average'} over the sessions of that kind (how many in brackets); pairs ordered by the size of the qualifying gap.`] as const] : [])] })

export const mateTug = method<{ short: number; how: string }>({ id: 'mate-tug', area: 'Drivers', card: 'Tug of war', at: at('teammates'), parts: c => [
  ['Which pairs', `Each pair that raced together at least ${c.short ?? 5} times.`],
  ['Bar and diamond', `Bar: the ${c.how?.toLowerCase() ?? 'average'} qualifying gap (qualifying and sprint qualifying), drawn toward the quicker driver; diamond: the race-pace gap (race and sprint).`],
  ['Q and R', 'Qualifying sessions and races each driver finished ahead. Ordered by the size of the qualifying gap.'], ['Units', 'The unit, average and conditions below apply here too.']] })
