import { T } from '../ui/Term'
import { method, type Part } from './method'
import { FAST_FROM } from '../analysis/cornerKinds'

const at = (view: string) => `/analysis?view=${view}`

const CORNER_LAP: Part = ['The laps', <>All of a driver's laps within 1 % of their best, on average, every 10 m of the session's reference lap. "One corner, two drivers" draws each driver's <T k="measured">measured lap</T>.</>]
const LEVEL = (m?: number): Part => ['Colours', `Coloured when at least 1 km/h from the field: teal is more speed, rose less. Full throttle: sooner or later than the field by ${m ?? 10} m or more, else level.`]

export const cornerStyle = method<{ tol: number; clear: number; level: number; season: boolean }>({ id: 'corner-style', area: 'Drivers', card: 'Through a corner', at: at('cornering-style'), parts: c => [
  CORNER_LAP,
  ['The corners', `A slow or medium corner section is everything between two straights whose lowest speed on the reference lap is under ${FAST_FROM} km/h.`],
  ['The figures', 'In each: the lowest speed, and the speed where the section ends (the start of the next straight), each against the median of the drivers measured in that section. Speed gained = exit speed minus lowest speed.'],
  ...(c.season !== false ? [['The season', <>The median over a driver's <T k="dry">dry</T> qualifying and sprint qualifying sessions; each session's figure is the median over its corners. A driver who raced for two teams is listed with the latest.</>] as const] : []),
  ...(c.season !== true ? [['One race', "The median over the session's slow and medium corners the driver was measured in."] as const] : []),
  LEVEL(c.level),
  ['Teammates', `A car with more grip moves every figure, which is why teammates are the fair comparison. Ahead: by more than 0.3 km/h, or back on full throttle by more than ${c.tol ?? 'a few'} m. A driver is named only when ahead in at least ${c.clear != null ? c.clear * 100 : 60} % of the comparisons, with the median gap.`],
  ['What the telemetry can show', "The car's data arrives about four times a second: at 100 km/h that is one reading every 7 m. The speeds at the slowest point and at the exit are solid; the point where a driver is back on full throttle is known only to about 10 m, and counts only when they then stay on it for 50 m, so it is shown as sooner, level or later and no driver is ranked on it."],
  ['The drawing', 'The corner is drawn to explain the three points; it is not a real one, and the two lines are not driving lines.']] })

export const swapPace = method<{ car: string; race: boolean; replacing: string }>({ id: 'swap-pace', area: 'Drivers', card: 'Driver swap: pace rank', at: at('driver-swap'), parts: c => [
  ['His pace', <>His pace in {c.car ?? 'the car'} = the car's pace with its own drivers taken out (<T k="carOnly">car-only pace</T>), plus his skill.</>],
  ["The car's pace", `From both of its drivers ${c.race ? 'at this race' : c.replacing ? `in ${c.replacing}'s races (the median over them)` : 'at the race, or over the replaced driver\'s races'}: each driver's gap to the quickest driver minus his skill, the two combined by how certain each is.`],
  ['Skill', <>A driver's <T k="skill">skill</T> is his speed with the car taken out, from everything measured up to the end of the picked season. Nothing after it counts. It is worked out for every race, lasting level and form of that day together, and each race is driven with its own.</>],
  ['Assumed', 'This is the driver\'s own skill. How well a car would suit him is not included.'],
  ['The bars', <>They spread the place by the uncertainty of the skills and of the car's pace: the <T k="range">80 % range</T>.</>]] })

export const swapRaces = method<{ car: string; race: boolean; replacing: string; draws: number; visitor: boolean }>({ id: 'swap-races', area: 'Drivers', card: 'Driver swap: the season simulated', at: at('driver-swap'), parts: c => [
  ['What it is', <>A theoretical "what if", not a forecast. {c.car ? `${c.car}'s` : "The car's"} pace with its own drivers taken out, plus the driver's skill, and then the races run lap by lap{c.draws ? ` ${c.draws.toLocaleString('en')} times` : ''}.</>],
  ['Assumed', 'The skill carries over in full. It is the driver\'s own: how well a car would suit them is not included.'],
  ['The driver', <>As good at every race as they were at it: lasting level and form of that day together, from everything up to the end of their season and nothing after it. The car's own drivers are taken out race by race in the same way. A race a driver missed lies between the ones around it.</>],
  ...(c.visitor !== true ? [['Same season', 'A straight exchange of seats: each drives the other\'s car, in the races the replaced driver started in it.'] as const] : []),
  ...(c.visitor !== false ? [['Another season', 'The replaced driver sits out and everybody else races on. The visitor brings that whole season in order: its first race at the first race here, its last at the last, the others spread between. At each they are as far from the average driver here as they were from the one there.'] as const] : []),
  ['Dominant seasons', 'A season one driver ruled comes out too low: Max Verstappen scored 575 points in 2023 and gets about 420 in his own car. Both sides of a comparison are simulated the same way, so the difference between two cars still holds.'],
  ['Seasons', 'A season joins, its cars and its drivers, once it is over and its numbers are final after the check of 31 December. 2026 is the one exception.'],
  ['Each race', "The grid from qualifying with the real grid penalties, then every lap: the pace measured at that race, tyres, stops, traffic, passing and safety cars. A car that really broke down or was disqualified is out again; accidents are drawn. How well a driver looks after tyres is not simulated."],
  ['Range', 'Eight out of ten simulated seasons lie in it. The points and the championship place are the middle of them.'],
  ['Own car', 'The driver\'s real season simulated in the same way, so both sides are compared like with like. "Really" is what happened.']] })

export const fieldBest = method<{ n: number; year: number; asOf: string }>({ id: 'field-best', area: 'Drivers', card: 'Every driver, measure by measure', at: at('drivers'), parts: c => [
  ['The lines', 'Each driver stands at their own figure, from the worst on the left to the best on the right. A figure more than three times as far from the best as the middle of the field stands at the left end.'],
  ['Run ahead of the teammate', 'The current run of races finished ahead of the teammate, both classified. Races finished and top ten: the share of starts.'],
  ['Ranks', `Among the ${c.n ?? 'all the'} drivers who started in ${c.year ?? 'the season'}; ties share a rank.${c.asOf ? ` As of ${c.asOf}.` : ''}`]] })

export const fieldPace = method<{ how: string; race: boolean }>({ id: 'field-pace', area: 'Drivers', card: 'Pace standings', at: at('drivers'), parts: c => [
  ['Dots', 'One for each session measured, at the gap to its quickest driver. An arrow at the right edge: further away than the scale shows.'],
  ['Band', 'The middle half of them (from four sessions up).'],
  ['White line', `The ${c.how?.toLowerCase() ?? 'median or mean'} gap of the season, which sets the order.`],
  ['Triangle', "The form: the last five sessions weighted 5, 4, 3, 2 and 1 from the latest (from three up). Green is quicker than the season's figure, red slower, and within 0.02 it is steady."],
  ...(c.race !== false ? [['Race', <><T k="racePace">Race pace</T> with fuel, tyre age and compound taken out (2018 on). A driver needs five green-flag laps and an 80 % range within 1 % of a lap either way. A ring: a range of more than 0.75 %, so less sure.</>] as const] : []),
  ...(c.race !== true ? [['Qualifying', "Each driver's best lap, projected to the last part of qualifying through the drivers who ran in both; dry sessions only."] as const] : [])] })

export const mates = method({ id: 'mates', area: 'Drivers', card: 'Teammates head to head', at: at('teammates'), parts: () => [
  ['Ahead in qualifying', 'By the qualifying classification (the grid before it was published).'],
  ['Ahead in the race', 'Only when both were classified, so a retirement or disqualification leaves the race undecided.'],
  ['Chart', "Each round's qualifying gap as a bar toward the quicker driver (values past the scale printed at the edge) and the race-pace gap as a ring; the sprint sessions are in the race by race card below."],
  ['Gaps', 'Measured as in the race by race card.']] })

const MATE_QUALI: Part = ['Qualifying', 'The two best laps in the last part of qualifying both drivers set a valid time in, a dry part preferred.']
const MATE_RACE: Part = ['Race and sprint', <>Each driver's <T k="racePace">race pace</T>, as in the race pace view. A race gap with a ≈: one of the two was in traffic most of the race, so it is less sure. The sprint is measured on <T k="clean">clean laps</T> alone.</>]
export const mateGaps = method({ id: 'mate-gaps', area: 'Drivers', card: 'Session by session, one race', at: at('teammates'), parts: () => [
  MATE_QUALI, MATE_RACE, ['Bars', 'Each points to the quicker driver: up for the name on the left, down for the one on the right. The tallest is the largest gap of the weekend.'],
  ['The score', 'In how many of the sessions shown each was the quicker one.'],
  ['Closest and furthest', "The pair's average gap over its sessions, whoever was ahead."]] })

export const mateRaces = method<{ how: string }>({ id: 'mate-races', area: 'Drivers', card: 'Teammates, race by race', at: at('teammates'), parts: c => [
  MATE_QUALI, MATE_RACE,
  ['Bars', 'Up: the driver on the left was quicker. Down: the driver on the right. A bar past the scale stops at its edge, with its figure in bold.'],
  ['The big figures', `How many sessions each was the quicker one in, and the pair's ${c.how?.toLowerCase() ?? 'average'} gap over them.`],
  ['Ahead', 'Under the names: who was classified ahead. A race counts only when both were classified.'],
  ['The list', 'Every pair of the season by the size of its qualifying gap, the quicker driver in bold.']] })

export const mateTug = method<{ short: number; how: string }>({ id: 'mate-tug', area: 'Drivers', card: 'Tug of war', at: at('teammates'), parts: c => [
  ['Which pairs', `Each pair that raced together at least 5 times; before round 9, in at least half of the races so far${c.short ? ` (here: ${c.short})` : ''}. Stand-ins are left out.`],
  ['Bar and diamond', `Bar: the ${c.how?.toLowerCase() ?? 'average'} qualifying gap (qualifying and sprint qualifying), drawn toward the quicker driver; diamond: the race-pace gap (race and sprint).`],
  ['Q and R', 'Qualifying sessions and races each driver finished ahead. Ordered by the size of the qualifying gap.'], ['Units', 'The unit, average and conditions below apply here too.']] })

const CAR_SEASON: Part = ['A car\'s season', <>Two views. Team pace: at every Grand Prix the team's gap to the quickest team, as driven. Car only: the same with the drivers' <T k="skill">skill</T> taken out (<T k="carOnly">car-only pace</T>). The season is the median over its Grand Prix.</>]
const CAR_SESSION: Part = ['Qualifying and race', <>Qualifying, from 1950: the team's quickest lap. Dry sessions, before 2018 also those of undecided weather, before 1996 every one. Race, from 1996: the <T k="racePace">race pace</T> of the team's quicker driver. From 2018 it is the race pace shown on each race's page; from 1996 to 2017 it comes from lap times and pit stops only, dry races and those of undecided weather.</>]
const DRIVER_OUT: Part = ['Driver out', 'Each driver\'s own skill as known before that weekend, in one chain from 1950 to today. Later results never change an earlier season. How well a car suited its driver is counted with the car. A season whose drivers are not yet linked across the teams, such as 1950 to 1953, shows team pace only.']
const RANGES: Part = ['Ranges', <>The <T k="range">80 % range</T> comes from redrawing the races 1,000 times, and for car only the drivers' skills with them.</>]

export const champHard = method<{ right: number; of: number }>({ id: 'champ-hard', area: 'History', card: 'How hard was it to win?', at: '/history/champions', parts: c => [
  ['The question', 'How often would this title still have been won with an average driver in the champion\'s place? The rivals, their cars and the teammate stay as they were.'],
  ['Pale and full', 'Pale: the car still wins the title, with either of its drivers. Full: the average driver wins it. Added up over a driver\'s titles they give the two figures of the tile. The lower the figure, the more the titles depended on the driver.'],
  ['Pace', <>Each driver's pace in a season is their car's (<T k="carOnly">car only</T>) plus their own <T k="skill">skill</T>, qualifying and race counted equally. The average driver has that season's mean skill, weighted by starts.</>],
  ['From pace to chance', 'The quicker a driver, the likelier the title. How much likelier comes from who really won. For each season that is learned from the other seasons only, so no title explains itself.'],
  ['How good it is', c.of ? `The real champion was the favourite in ${c.right} of the ${c.of} titles measured.` : 'The note on the card says how often the real champion was the favourite.'],
  ['What it leaves out', 'Reliability, luck, strategy, team orders and points systems. It says how hard a title was on pace, not how well it was driven.']] })

export const sameCar = method<{ from: number }>({ id: 'same-car', area: 'History', card: 'Same car', at: '/history/champions', parts: c => [
  ['The question', 'How many of these races would an average driver have won in the same cars? The rivals, all cars and the teammate stay as they were. The rest are the wins the driver added.'],
  ['The average driver', <>Exactly as good as the average of everyone racing that season. How good each driver was is their <T k="skill">skill</T>, the one used for "How hard was it to win?".</>],
  ['The car', <>Its speed with the drivers taken out (<T k="carOnly">car only</T>), qualifying and race counted equally. For each race it is read from the season's other races, the nearest counting most, so that a driver's best day is not put down to the car.</>],
  ['From pace to wins', 'The quicker a driver and car together, the likelier the win. How much likelier comes from who really won all these races; for each season it is learned from the other seasons only. The chances of all races added up are the wins of the average driver.'],
  ['Breakdowns', 'A car that broke down wins with nobody in it, so that race counts neither for the driver nor for the average driver. A driver who crashed could have won.'],
  ['Likely', <>The <T k="range">80 % range</T>, from 400 draws of how good every driver was. It is wide where a driver was compared with few teammates.</>],
  ['What counts as added', 'Everything won beyond the average driver: speed, racecraft, strategy and luck alike.'],
  ['Why not earlier', `Race skill is measured from ${c.from ?? 1996}, when lap times of every race begin. Wins before that are left out.`]] })

export const acrossGap = method({ id: 'across-gap', area: 'History', card: 'Two drivers compared', at: '/history/across-eras', parts: () => [
  ['The question', 'Who would have been quicker as teammates, each driving as they did in the chosen season?'],
  ['As known then', 'Each driver is judged by everything up to the end of the chosen season and nothing after it, so choosing an earlier year never uses what they did later. The figure is their average over the races they started in it, with the form they were in at each.'],
  ['The answer', <>The difference between their <T k="skill">skills</T>, in % of lap time. A skill is a driver's speed with the car taken out. Between two seasons it is given in % of a lap of the later one.</>],
  ['The bar', <>The dot is the gap, on the side of the quicker driver. The wide part is the <T k="range">80 % range</T>.</>],
  ['Too close to call', 'The range reaches both sides of level, so the data cannot separate the two drivers.'],
  ['Across eras', 'It compares speed against teammates. Cars, tyres and rules changed between the seasons, and how a driver would adapt to another era is not in the data.']] })

export const acrossSkills = method({ id: 'across-skills', area: 'History', card: 'What they were good at', at: '/history/across-eras', parts: () => [
  ['The place', 'Each driver\'s rank among the drivers of their own season, so the two are ranked against different drivers.'],
  ['Against everyone', <>Qualifying, race pace and wet weather are <T k="skill">skills</T>: the car is taken out. Wet weather is how much better or worse a driver is in a wet race than in a dry one, from every wet race up to the end of the season.</>],
  ['Against the teammate', 'The other three compare the two drivers of one team race by race, over at least 3 races. Tyres: time lost per lap of tyre age on the same compound. Starts: places gained on lap 1. Consistency: how much the lap times scatter.'],
  ['Not shown', 'Overtaking. Against a teammate it counts against whoever starts at the front, with nobody to pass.']] })

export const acrossResults = method({ id: 'across-results', area: 'History', card: 'What they won', at: '/history/across-eras', parts: () => [
  ['Counted', 'Grand Prix starts only, no sprints. Each figure is a count, with its share of their starts below it. Pole: the car that started from grid position 1. Did not finish: retired from the race; disqualifications are not counted.'],
  ['Career', 'Every Grand Prix up to the latest one measured, not only those up to the chosen season.'],
  ['The car', 'Results come from driver and car together. For the driver alone, read the speed at the top.']] })

export const acrossCareers = method({ id: 'across-careers', area: 'History', card: 'How quick they were, year by year', at: '/history/across-eras', parts: () => [
  ['The line', <>The driver's <T k="skill">skill</T> in each season: how much quicker than the average driver of that season, in % of lap time, with the car taken out.</>],
  ['As known then', 'Every season is judged by everything up to its end and nothing after it. It is the average over the races started, with the form the driver was in at each. A season with few comparisons leans on the ones before it.'],
  ['The shade', <>The <T k="range">80 % range</T> of each season's distance to the average driver. It does not decide who of the two was quicker: the bars at the top do.</>],
  ['Age', 'The age on 1 July of the season.']] })

export const acrossRoute = method({ id: 'across-route', area: 'History', card: 'From teammate to teammate', at: '/history/across-eras', parts: () => [
  ['The route', 'The fewest steps from one driver to the other, and of equally short ones the one with the most comparisons. The skills come from every teammate there was, not only from this route.'],
  ['The steps', 'Solid: two teammates in one season. Dotted: one driver between two seasons. They add up to the gap exactly.'],
  ['The speeds', 'Qualifying: the best lap, moved to the final part. Race: from 2018 the race pace, with tyres, fuel and traffic accounted for; from 1996 to 2017 lap times without lap 1, stop laps, neutralised laps and laps close behind another car.'],
  ['Long routes', 'Every step adds uncertainty, so two drivers linked over many steps have a wider range.']] })

export const teammateGraph = method({ id: 'teammate-graph', area: 'History', card: 'The teammate graph', at: '/history/across-eras', parts: () => [
  ['The dots', 'Each driver since 1996 at the middle of their career, larger for more starts. Up and down has no meaning: it keeps teammates close together.'],
  ['The lines', 'Two teammates measured against each other, thicker for more comparisons.'],
  ['Who is missing', 'Drivers who never had a measured teammate. Two teammates who never drove beside anyone else are linked only to each other and cannot be compared with the rest.']] })

export const fastestDrivers = method({ id: 'fastest-drivers', area: 'History', card: 'The fastest drivers', at: '/history/across-eras', parts: () => [
  ['Speed', <>The driver's <T k="skill">skill</T>, looked at over the whole career. Qualifying: each driver's best time of the weekend before 1996, <T k="dry">dry</T> sessions since. Race, from 1996: <T k="racePace">race pace</T>.</>],
  ['Linked', 'Mostly the gap between teammates says how quick a driver is. Teammates change teams, so the gaps link every driver to the others. A driver beside a champion is not marked down for it, and one beside a weak teammate gains nothing.'],
  ['Steps', 'Drivers were much further apart in 1950 than today. So a gap counts in the usual gap between teammates of its time, and one step is how far apart drivers are (the standard deviation): 2 steps mean as much in 1955 as in 2023.'],
  ['Changing over time', 'A driver\'s lasting level may change over every winter, and form comes and goes from race to race. A new driver is expected to be slower at first and to learn, so beating a newcomer says less. Nothing is assumed about age.'],
  ['Their time', 'Every season is measured against the average driver of that season. Whether a whole generation was better than another cannot be known from gaps between teammates.'],
  ['The figure', 'Best three seasons: three measured seasons in a row (one may be missing) with the highest average. Whole career: every measured season. Seasons with more comparisons count more.'],
  ['Place could be', <>The <T k="range">80 % range</T> of the place, from drawing all careers together 1,000 times.</>]] })

export const eraStep = method({ id: 'era-step', area: 'History', card: 'How far apart the drivers were', at: '/history/across-eras', parts: () => [
  ['The road', 'The usual gap as a distance: how far behind the slower of two teammates is after one lap of a 5 km circuit. The cars are not drawn to the scale of the road.'],
  ['The gap', 'How far apart drivers were, in % of lap time: the standard deviation of their speed, from the gaps between teammates who met at least 5 times, with the part that is only scatter from weekend to weekend taken out.'],
  ['Each year', 'From the teammates within five seasons of it, so it moves smoothly.'],
  ['The range', <>The <T k="range">80 % range</T>, from drawing the pairs of teammates again 400 times.</>]] })

export const teammatePairs = method({ id: 'teammate-pairs', area: 'History', card: 'Teammates, from level to one-sided', at: '/history/across-eras', parts: () => [
  ['The gap', <>The average gap between the two over every counted session together, in % of lap time or in seconds on a lap of 90 s, the same for every pair, because circuits and lap lengths changed over the years. Qualifying: <T k="dry">dry</T> Grand Prix qualifying. Race: <T k="racePace">race pace</T>. A gap of 5 % or more is a car in trouble and left out.</>],
  ['Counted', 'Pairs with 15 counted sessions together or more since 1996, over all their seasons and teams.'],
  ['Luck', 'The largest of a hundred gaps is partly luck, so every gap is pulled towards level, the more the less certain it is.'],
  ['The range', <>The <T k="range">80 % range</T>, from how much a gap swings from session to session and how many sessions there were.</>],
  ['The closest', 'Ordered by the largest gap still possible, so two drivers are not called close only because they met too rarely.'],
  ['The top of the page', 'Clicking compares the two in the season they met most. That figure uses every teammate each of them ever had and that one season, so it can differ a little from the average here.']] })

export const bestYears = method({ id: 'best-years', area: 'History', card: 'When drivers are at their best', at: '/history/across-eras', parts: () => [
  ['The drivers', 'Every driver with four measured seasons or more: qualifying from 1950, race pace from 1996.'],
  ['The line', <>Each driver is compared only with themselves in other years, from gaps to teammates against the average driver of each season. Good drivers stay longer, and without this a long career would look like getting quicker.</>],
  ['Assumed', 'Nothing about age goes into the speeds. That a new driver learns in the first seasons does, so the start of the line rests partly on it.'],
  ['Year in F1', 'Counted from the season of the first start, also through seasons away. Age is the age on 1 July.'],
  ['The scale', 'Drivers were much further apart in 1950 than today, so every season counts in the usual gap between two drivers of its time. The line shows that in % of lap time for the latest season.'],
  ['The shade', <>The <T k="range">80 % range</T>, from drawing the drivers again 400 times.</>]] })

export const champField = method({ id: 'champ-field', area: 'History', card: 'How close the field was', at: '/history/champions', parts: () => [
  CAR_SEASON, CAR_SESSION, DRIVER_OUT,
  ['The lines', 'The gap from the quickest car to the 2nd, the 3rd, the middle one and the slowest, counting the cars that ran in at least half of the season\'s Grand Prix.'],
  ['The tiles', 'The middle car\'s gap and the 3rd car\'s gap, averaged over the chosen seasons. They describe the field, not the driver.'],
  RANGES] })

export const champTitleCar = method({ id: 'champ-title-car', area: 'History', card: 'The title car', at: '/history/champions', parts: () => [
  CAR_SEASON, CAR_SESSION, DRIVER_OUT,
  ['The bar', 'The champion\'s car against the quickest other car over the season. Above the line the title car was the quickest; below it another car was quicker.'],
  ['Shared rank', 'Cars within 0.005 % of each other share a rank.'], RANGES] })

export const champSide = method({ id: 'champ-side', area: 'History', card: 'Side by side', at: '/history/champions', parts: () => [
  ['The rings', 'The share of their starts that became a win, a podium, a fastest lap or a pole. A full ring would be every start.'],
  ['Counted', 'Grand Prix starts. Pole: the car that started from grid position 1. Front row: grid 1 or 2. From 2nd to win: started 2nd and won. Won from 3rd or further back counts pit-lane starts too.'],
  ['Teams', 'Every team they started a Grand Prix for in these seasons, in order, by the names used then.'],
  ['Spans', 'Whole career, the first 12 seasons with a start, the title seasons, or the other seasons.'],
  ['Constructors\' titles', 'Seasons in which the team the driver started most races for won the constructors\' championship. It exists from 1958.'],
  ['What they had', 'Seasons in the quickest car and the average gap to it, from the same measure as the title car, of the seasons with a ranked car. In qualifying 2003-2005 are left out of the average.'],
  ['Points', 'Not compared: the scoring changed many times.']] })

export const champSeasons = method({ id: 'champ-seasons', area: 'History', card: 'Their cars, season by season', at: '/history/champions', parts: () => [
  ['Chart', 'The car against the quickest other car, which is named under the year. Above the line it was ahead of every other car, below it behind the quickest. Bars stop at 1.5 %; the figure beside them does not.'],
  ['Strip', 'Where the driver\'s car ranked that season: the team they started most races for. Darker is quicker.'],
  ['The strip\'s averages', 'The car against the quickest other car, averaged over title seasons and over the other seasons. Minus: ahead of it.'],
  CAR_SEASON, CAR_SESSION, RANGES] })

export const champBeat = method({ id: 'champ-beat', area: 'History', card: 'Who they beat', at: '/history/champions', parts: () => [
  ['The runner-up', 'Second in the drivers\' championship, and the points between them in the final standings.'],
  ['The two cars', 'The runner-up\'s car against the champion\'s from the same measure: the same car when they were teammates, as quick within 0.01 %. A bar to the left: the champion had the slower car.'],
  ['Points ahead', 'The figure is the points. The bar is their share of the champion\'s own points that season, so titles won under different scoring can stand side by side. The closest and the clearest title go by that share.']] })

export const champBest50 = method({ id: 'champ-best50', area: 'History', card: 'Best run of 50 races', at: '/history/champions', parts: () => [
  ['The run', 'The 50 Grand Prix starts in a row, within the chosen seasons, with the most wins; ties go to the most podiums, then the earlier run.']] })

const ROOKIE: Part = ['Who is a rookie', 'A driver in the first season with 8 starts or more, with fewer than 8 starts before it. Earlier races count in the number, so someone with 3 races behind them starts at race 4. A Grand Prix the driver tried to qualify for counts too.']
const ROOKIE_QUALI: Part = ['Qualifying gap', 'The best valid lap of the rookie and of the teammate in the last part of qualifying both took part in, a dry part preferred, in % of lap time. 2003 to 2005: the first session, where the fuel was the same. 2006 to 2009: the second or first part, because the third was run on race fuel. Before 1996: each driver\'s best time of the weekend.']
const ROOKIE_RACE: Part = ['Race gap', <>Their <T k="racePace">race pace</T>: the first lap, stop laps and safety cars are out. From 2018 fuel, tyre and tyre age are taken out, and a lap close behind another car counts as the least the car could do. From 1996 to 2017 there are only lap times and such laps are left out, so those gaps are less exact.</>]
const ROOKIE_AGAINST: Part = ['Against an average driver', <>The gap to the teammate, plus that teammate's own <T k="skill">skill</T> that season against the average driver. Without this, a rookie beside a champion would look slow and one beside a weak teammate quick. The teammate is judged by everything up to the end of that season.</>]
const ROOKIE_MATE: Part = ['Against the teammate', 'The plain gap, as measured: the only view before 1996. With two teammates in a race, the average of the two.']
const ROOKIE_COUNTED: Part = ['Which sessions count', <><T k="dry">Dry</T> ones. Wet, mixed and unclear sessions are shown but not counted, and neither is a gap over 5 %, which is a car in trouble. Before 1996 there is one best time for the whole weekend, so every weekend counts.</>]
const ROOKIE_ENOUGH: Part = ['Enough races', 'A season figure needs 8 counted qualifying sessions or 5 races. It is the middle one of the gaps, so one bad weekend does not decide it.']

export const rookieTypical = method({ id: 'rookie-typical', area: 'History', card: 'The typical rookie', at: '/history/rookies', parts: () => [
  ROOKIE, ROOKIE_QUALI, ROOKIE_RACE, ROOKIE_AGAINST, ROOKIE_MATE, ROOKIE_COUNTED,
  ['The typical rookie', 'At each race number, the middle one of all rookies, each with the average gap of that race and the ones beside it. The shaded band holds the middle half of them.'],
  ['The three figures', 'The middle rookie over races 1 to 3, 4 to 12 and from 13. Only rookies measured in all three parts are used, so the change is not caused by slower ones dropping out.'],
  ['The gain', <>Each of those rookies' own change from the first part to the last, and the middle one of them. Its <T k="range">80 % range</T> comes from where that middle could lie with this many rookies. A gain is claimed only when the whole range is one.</>],
  ['A rookie\'s line', 'A straight line fitted around each race, the nearest races counting most. One odd weekend hardly moves it.']] })

export const rookieGrid = method({ id: 'rookie-grid', area: 'History', card: 'Every rookie, race by race', at: '/history/rookies', parts: () => [
  ['A square', 'One Grand Prix of the career: the gap in % of lap time, or in seconds on a lap of 90 s, the same for every circuit and season. Teal is quicker, rose slower, darker is further; hatched is a session that was not measured or does not count.'],
  ['First 5 and after', 'The middle gap of the first five races and of the rest of the season, each from three counted gaps or more.'],
  ROOKIE, ROOKIE_ENOUGH, ROOKIE_COUNTED,
  ['The gaps', 'Measured as for the typical rookie: against the teammate, or against an average driver with the teammate\'s own skill added.']] })

export const rookieLists = method({ id: 'rookie-lists', area: 'History', card: 'Quickest rookies and fastest learners', at: '/history/rookies', parts: () => [
  ROOKIE_ENOUGH,
  ['The range', <>The <T k="range">80 % range</T> comes from how much the gaps of all rookies swing from race to race, how many races this rookie has, and, against an average driver, how sure the teammate's skill is. Two rookies whose bars overlap cannot be told apart.</>],
  ['Gained after five races', 'The middle gap of the first five races minus that of the rest. Listed only when the change is larger than its own range.'],
  ['Luck', 'About one rookie in ten would pass that line by luck alone, in each direction.'],
  ['A slow teammate', 'A rookie far ahead of a slow teammate leans most on the teammate\'s skill, which is less certain for drivers with few seasons.']] })
