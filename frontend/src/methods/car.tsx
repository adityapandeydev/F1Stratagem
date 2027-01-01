import { T } from '../ui/Term'
import { method, type Part } from './method'
import { KINDS_SAID } from '../analysis/cornerKinds'

const at = (view: string) => `/analysis?view=${view}`

/** How the measured lap and its sections are found (car profile and circuit fit). */
const LAP: Part = ['The lap', <>Each driver's <T k="clean">clean lap</T>: no car within 2 s ahead at the line or either sector line, green flag, dry
  tyres, put on distance from the car's telemetry. Qualifying in the dry only: a session where anyone ran intermediates or wets is left out.</>]
const SECTIONS: Part = ['The sections', <>A straight is at least 200 m at full throttle on the session's reference lap (the median of the five quickest
  drivers). A corner section is everything between two straights, braking, turning and the run back to full throttle, named by its lowest speed:
  {' '}{KINDS_SAID}. A straight's time includes the speed carried in from the corner before it; the sections add up to
  the lap time.</>]
const APEX: Part = ['Apex speed', <>The lowest speed within 60 m of the turn (at most halfway to the next turn), on average over all of a driver's laps within 1 % of their best;
  in a flat-out turn, the speed through it. The track gets quicker during qualifying: what the same drivers gained from one part to the next is evened out, so every figure stands for the last part.</>]
const RATE: Part = ['How exact', 'Car telemetry comes about four times a second, so a speed can read a few km/h off the true lowest.']

const TIMES: Part = ['The times', <>The car's measured speed gives the time from point to point; its position on the track corrects it, and the official sector times hold it exactly at both sector lines and at
  the finish. At a sector line it had not been given, a time worked out this way was typically 0.02 s off.</>]
const WINNER: Part = ['The winner', 'The one driver with the lowest time through the section, however small the gap.']

const TENTH: Part[] = [
  ['The figure', "A tenth of a second is taken off a driver's best time in the part of qualifying that decided the place, everybody else keeps theirs. The cars this gets past are the places it was worth."],
  ['Q1 and Q2', 'With the tenth a driver may have been quick enough for the next part. What they would have done there nobody knows, so they are counted as its last car and no better.'],
  ['Places', 'As they were in qualifying, before any grid penalty. A driver without a time in the deciding part, or put back afterwards, is not counted.'],
  ['The seasons', 'The average over every driver at every qualifying of a season. Since 2006 qualifying has been a knockout in three parts; before, everybody was compared with everybody. At the first races of 2005 two laps were added up. A driver has a point for a season with five qualifyings or more.']]
export const tenthSeason = method({ id: 'tenth-season', area: 'Car', card: 'What a tenth was worth, the season', at: at('qualifying-pace'), parts: () => [
  ['The cars', 'Each column is a qualifying: the car where the driver qualified, and its outline where a tenth would have put it. Purple is pole.'], ...TENTH,
  ['Level', 'Of drivers with as many places, the one who needed fewer qualifyings is ahead.']] })
export const tenthRace = method({ id: 'tenth-race', area: 'Car', card: 'What a tenth was worth, one qualifying', at: at('qualifying-pace'), parts: () => [
  ['The roads', 'One for each part, with the drivers whose place it decided: the quicker, the further right, all to the same scale. The green line is the slowest time that went through. Purple is the tenth of the driver picked.'], ...TENTH] })
export const cpSections = method({ id: 'car-sections', area: 'Car', card: 'Every driver, every section', at: at('car-profile'), parts: () => [
  ['The figure', 'Seconds behind the quickest driver in each section; the stronger the rose, the more time lost there.'],
  ['Under each section', "The reference lap's top speed on a straight, its lowest speed in a corner section. The turns are F1's numbered turns; a turn on a straight is taken flat out."],
  WINNER, LAP, SECTIONS, TIMES] })

export const cpApex = method<{ full: number }>({ id: 'car-apex', area: 'Car', card: 'Every corner, apex speed', at: at('car-profile'), parts: c => [APEX,
  ['The figure', 'Purple: the quickest through the turn, in km/h. The others: how much slower than it.'],
  ['Colours', `Against the middle car in the turn: teal is quicker, rose slower, full colour from ${c.full ?? 12} km/h.`], RATE] })

export const cpCorner = method({ id: 'car-corner', area: 'Car', card: 'Every corner', at: at('car-profile'), parts: () => [
  APEX, ['The gap', 'The figure after each speed: km/h slower than the fastest through the turn.'], RATE,
  ['Moving around', 'Click a turn on the map or use the arrows to move between turns.'],
  ['Under the ranking', "The fastest through the turn on this layout in each season's dry qualifying and sprint qualifying from 2018, up to this weekend. Car speeds differ across rule eras, so the years compare cars as much as drivers."],
  ['Braking point', "How far before the turn each driver begins to brake, with the speed there: the middle one of all their laps within 1 % of their best. Two readings of the same moment are averaged: the first brake signal after the throttle was last open, and where the falling speed, drawn back, meets the speed before it. Only turns taking 30 km/h or more off have one, and a car still braking from the turn before has none."],
  ['Reading it', 'A car arriving faster has more speed to lose, so it brakes earlier for the same turn. The figure after each distance: metres earlier than the latest braker.'],
  ['How exact', 'At these speeds the telemetry gives a reading only every 20 m or so, and the middle of several laps is good to about 4 m.']] })

export const circuitsAsk = method({ id: 'circuits-ask', area: 'Car', card: 'What each circuit asks for', at: at('car-profile'), parts: () => [
  ['Flat out', "The share of the session's quickest lap spent on straights."],
  ['The kinds', `A corner section runs from the end of one straight to the start of the next. Its kind comes from its lowest speed: ${KINDS_SAID}. A corner taken without lifting belongs to the straight.`],
  ['Average through the corners', 'The length of all corner sections over the time spent in them, on the same lap.'],
  ['The map', 'Further right, more of the lap is flat out; higher up, the corners are faster. Drawings that would lie on each other are moved apart: a thin line leads back to the place the figures give.'],
  ['Most like it', 'The three circuits of the season whose shares of straights, slow, medium and fast corners differ least.'],
  ['Which session', 'Qualifying. Sprint qualifying stands in where qualifying was not measured, and the list shows both. A layout raced twice in a season is drawn once.']] })

export const cpLeaders = method({ id: 'car-leaders', area: 'Car', card: 'Who was quickest in each section', at: at('car-profile'), parts: () => [
  ['The map', <>Each section is drawn in the team colour of the driver with the quickest time through it on their <T k="measured">measured lap</T>; the
    dotted line shows the kind of section.</>], ['A section', <>A straight, or a corner section from the end of one straight to the start of the next.</>],
  WINNER, TIMES] })

export const cpWon = method({ id: 'car-won', area: 'Car', card: 'Sections won', at: at('car-profile'), parts: () => [
  ['The squares', 'Each section won, in the colour of its kind.'], WINNER, ['Reading it', 'Point at a driver to light their sections on the map.']] })

export const cpLost = method({ id: 'car-lost', area: 'Car', card: 'Time lost to the best in each kind of section', at: at('car-profile'), parts: () => [
  ['Lap', <>The <T k="measured">measured lap</T>, or its gap to the quickest.</>],
  ['Total lost', "What the lap left against a lap made of every section's best time. A lap can lose less in total than another and still be slower, if it was beaten in different places."],
  TIMES, ['Ranking', 'Click a column to rank by it.']] })

export const carSummary = method({ id: 'car-summary', area: 'Car', card: 'The cars at a glance', at: at('car-profile'), parts: () => [
  ['Lap', <>The driver's <T k="measured">measured lap</T>, their fastest clean lap in free air. The quickest shows its time, the others their gap to it.</>],
  ['Top speed', 'The highest speed on that lap.'],
  ['Corner columns', <>The average <T k="apex">apex speed</T> through the session's fast, medium or slow turns, as in “Every corner”.</>],
  ['Full throttle', 'The share of the lap with the throttle at 98 % or more. A car that is quick through the corners reaches full throttle sooner, so a high share is not only the engine.']] })

const FIT_LAP: Part = ['The lap', <>Each driver's fastest <T k="clean">clean lap</T> of <T k="dry">dry</T> qualifying, split into straights (at least
  200 m at full throttle) and the corner sections between them by their lowest speed: {KINDS_SAID}.</>]
const STRENGTH: Part = ['A strength', <>A car's time in each kind of section against the <T k="median">median car</T>, with its overall lap gap taken out.</>]

export const fitKinds = method<{ who: 'Cars' | 'Drivers'; min: number }>({ id: 'fit-kinds', area: 'Car', card: 'What each car is good at', at: at('circuit-fit'), parts: c => [
  FIT_LAP,
  ['The figure', <>Each time against the session's median {c.who === 'Drivers' ? 'driver' : c.who === 'Cars' ? "car (a car's lap: the average of its drivers')" : "car or driver (a car's lap: the average of its drivers')"}, in % of it, averaged over the season's sessions; P is the rank.</>],
  ['In seconds', "What that % comes to over the time the season's average lap spends in such sections, so the four kinds can be added up: 1 % on the straights costs far more than 1 % in fast corners."],
  ...(c.who !== 'Cars' ? [['Drivers', `A driver's time includes what the car gives: teammates are the fair comparison. Drivers with fewer than ${c.min ?? 'a set number of'} sessions are left out.`] as const] : []),
  ['Wet sessions', 'A session where anyone ran intermediates or wets is left out.']] })

export const cornerRanks = method<{ turns: number; sessions: number }>({ id: 'corner-ranks', area: 'Car', card: 'Who is best in each type of corner', at: at('car-profile'), parts: c => [
  ['The figure', 'How much slower than the best a car or driver is at the slowest point of such a corner, in km/h or in % of that speed. Every numbered turn of every dry qualifying and sprint qualifying of the season counts, from all laps within 1 % of the driver’s own best.'],
  ['Slow, medium, fast', `By how fast the quickest laps go through the slowest point of the turn: ${KINDS_SAID}. A turn taken flat out tells more of the engine and the wings than of cornering and is left out.`],
  ['The season', 'Every turn has its own speed, and what is compared is the difference from it, turn by turn. So a missed weekend, or one without fast corners, costs nobody anything.'],
  ['The track gets quicker', 'From one part of qualifying to the next. What the same drivers gained in those corners is taken off, so nobody looks slow only for being out in the first part.'],
  ['Teams and drivers', 'A team is its quicker driver of each session. A driver’s speed includes what the car gives: teammates are the fair comparison.'],
  ['Left out', `Sessions on a wet track, and anyone with fewer than ${c.turns ?? 8} such turns or ${c.sessions ?? 3} sessions.`]] })

export const fitMatrix = method<{ clear: number }>({ id: 'fit-matrix', area: 'Car', card: 'Which circuits suit which car, on paper', at: at('circuit-fit'), parts: c => [
  STRENGTH, ['Never itself', "Each strength is averaged over the season's other circuits: a race never predicts itself."],
  ['On paper', "Each strength is multiplied by how much more or less of the lap that kind takes here than at the season's average circuit, and the kinds are added up."],
  ['Circuit types', 'From the quickest lap: slow and twisty has at least half of it in slow corners and at most 42 % on straights; flowing has at least 24 % in medium and fast corners; flat out has at least 55 % on straights; the rest are stop and go.'],
  ['A call', `Only a figure of ${(c.clear ?? 0.08).toFixed(2)} s a lap or more is a call: coloured here, and counted in the check. A smaller one is about as often wrong as right, so it stays grey.`], ['Drawings', 'From F1DB (CC BY 4.0).']] })

const CAR_PACE: Part = ['Qualifying and race pace', <>The <T k="carOnly">car-only</T> figures, the drivers' skill taken out: the car's gap minus its
  own average, with the shift the whole field shared that weekend (the median of those differences) taken out, in seconds a lap.</>]

export const fitCar = method<{ clear: number }>({ id: 'fit-car', area: 'Car', card: 'One car, circuit by circuit', at: at('circuit-fit'), parts: c => [
  ['On paper', "From the car's strengths alone, as in the table of every car and circuit."], CAR_PACE,
  ['No figure', 'Weekends the season\'s pace table does not count (wet or managed) have none.'],
  ['A call', `A circuit suits a car, or does not, from ${(c.clear ?? 0.08).toFixed(2)} s a lap on paper. A smaller figure is about as often wrong as right, so it is not shown as a call.`],
  ['Did it hold up', 'Counts those calls only.']] })

export const fitRound = method<{ full: number; clear: number }>({ id: 'fit-round', area: 'Car', card: 'Who it suits, and what happened', at: at('circuit-fit'), parts: c => [
  FIT_LAP, STRENGTH,
  ['On paper', "Only the car's strengths at the races before this one, each multiplied by how much more or less of the lap that kind takes here than at the season's average circuit so far."],
  ['A call', `From ${(c.clear ?? 0.08).toFixed(2)} s a lap on paper. A smaller figure is grey: it is about as often wrong as right.`],
  CAR_PACE, ['A dash', "Not measured, or not counted in the season's pace table (wet or managed)."], ['Bars', `They stop at ±${(c.full ?? 0.5).toFixed(2)} s.`]] })

const TRAP: Part = ['Top speed', 'The highest of a lap\'s four speed traps: first and second intermediate, finish line, speed trap.']
const NO_TOW = (old?: boolean): Part => ['No tow', <>Laps more than 1 s behind the car ahead at every timing line. A <T k="tow">tow</T>{old === false ? '' : ' (and, before 2026, DRS in races)'} can add 10 km/h or more.</>]

export const tsSeason = method<{ who: string }>({ id: 'top-season', area: 'Car', card: 'Qualifying top speed', at: at('top-speed'), parts: c => [
  ['The figure', <>In each qualifying session, the {c.who === 'Teams' ? "team's" : c.who === 'Drivers' ? "driver's" : "team's or driver's"} highest speed at any of the four speed traps on a lap with no tow (more than 1 s behind the car ahead at every timing line), against the median's. The season figure averages those, leaving out each one's best and worst session; + is faster than the median.</>],
  ['Which laps', "Laps within 107 % of the session's fastest."],
  ['In the corners', 'How much slower than the quickest at the slowest point of the corners, in % of that speed: the average of slow, medium and fast corners in “Who is best in each type of corner” (Car profile).'],
  ['Reading it', "A line that falls from left to right is a car trimmed for low drag, one that climbs a car with more wing. Top speed shows that trim (wing level and engine), not only the engine's power."]] })

export const tsLaps = method<{ year: number; quali: boolean }>({ id: 'top-laps', area: 'Car', card: 'Every lap\'s top speed', at: at('top-speed'), parts: c => [
  TRAP, NO_TOW(c.year == null ? undefined : c.year <= 2025),
  ...(c.quali !== false ? [['Qualifying', <>Laps within 107 % of the session's fastest. Gear and rpm: at the top speed of the driver's <T k="measured">measured lap</T> (Car profile), from car telemetry.</>] as const] : []),
  ...(c.quali !== true ? [['Races', 'Green laps after the first, without a pit stop.'] as const] : []),
  ['Ranking', 'Click a column to rank by it; the quickest in each column is in purple.']] })

export const tsDrag = method({ id: 'top-drag', area: 'Car', card: 'Low drag or high downforce', at: at('top-speed'), parts: () => [
  ['On the straight', "The driver's best top speed on a lap without a tow (their best if every lap was towed)."],
  ['In the corners', <>The average <T k="apex">apex speed</T> over the session's corners, as in “Every corner” (Car profile), flat-out turns left out.</>],
  ['Reading it', "Both lists run from the quickest down. A line that falls from left to right is a car trimmed for low drag, one that climbs a car with more wing."]] })

export const tsTow = method<{ year: number }>({ id: 'top-tow', area: 'Car', card: 'What the tow gave', at: at('top-speed'), parts: c => [
  ['The figure', 'The median top speed on laps within 1 s of the car ahead at a timing line, minus the median on laps in clear air; drivers with at least 3 laps of each.'],
  ['Why', <>A <T k="tow">tow</T>{c.year != null && c.year > 2025 ? '' : ' (and, before 2026, DRS in races)'} cuts the drag of the car behind.</>]] })

export const tsGear = method({ id: 'top-gear', area: 'Car', card: 'Gearing', at: at('top-speed'), parts: () => [
  ['The figure', <>Gear and rpm at the top speed of the driver's <T k="measured">measured lap</T> (Car profile), from car telemetry.</>],
  ['Reading it', 'A car reaching its top speed at high rpm is geared short, or is still pulling at the end of the straight; low rpm in top gear points to a long gear or a car that has run out of push.']] })

export const energy = method<{ full: number }>({ id: 'car-energy', area: 'Car', card: 'Speed lost at full throttle', at: at('car-profile'), parts: c => [
  ['The lap', <>The driver's <T k="measured">measured lap</T>, put on the session's reference lap every 10 m.</>],
  ['The figure', `On each straight: the highest speed, then the speed where the driver last had the throttle at ${c.full ?? 98} % or more; the difference is shown when the throttle stayed fully open between the two. "Lift" means the driver came off it first, which is a driving choice, not the car.`],
  ['Why', 'From 2026 the cars run out of electrical energy on long straights, so their speed falls while the driver is still flat out; before 2026 this is close to zero. We have no battery data: this is read from speed and throttle only.'],
  ['Line to line', 'The speed crossing the line at the end of the lap minus at its start; a car that saved energy early can finish faster than it began.']] })

export const envelope = method<{ race: boolean; year: number; fade: boolean }>({ id: 'car-envelope', area: 'Car', card: 'Acceleration, braking and cornering', at: at('car-profile'), parts: c => [
  ['The figure', `Against the ${c.race ? "session's" : 'session'} field median of the same measure, so + is always stronger. Acceleration: km/h more gained each second. Braking: % harder. Cornering: km/h more through the corners.`],
  ['Colours', 'The strongest in each column is outlined in purple. Teal is stronger than the median, rose weaker; the stronger the colour, the further from it. Hatched: not measured.'],
  ['The laps', <>Each driver's fastest <T k="clean">clean laps</T> in free air (up to 3, within 1 % of their best) in <T k="dry">dry</T> qualifying and sprint qualifying.</>],
  ['The bands', `Acceleration: speed gained per second at full throttle in each speed band${c.year != null && c.year >= 2026 ? '' : ' (before 2026 with DRS shut)'}. Braking: speed lost per second through each braking zone, by the speed braking starts from. Cornering: the lowest speed in each slow, medium and fast corner, the same speeds as in "Every corner", on average over the corners of that kind.`],
  ['Under 150 km/h', 'Acceleration starts at 150 km/h: below that the car is at full throttle for too short a time to be measured.'],
  ...(c.race !== false ? [['Under each band', 'How much of this lap it covers: time at full throttle in that band; braking zones and turns per km.'] as const] : []),
  ...(c.race !== true ? [['Season', "The median over the sessions; a team's figure in a session is the average of its drivers."] as const] : []),
  ...(c.fade !== false ? [['Energy fade (2026)', 'How much acceleration drops late in long full-throttle stretches against early, compared with the field (m/s²; + fades less).'] as const] : []),
  ['A dash', `The band is not on ${c.race ? 'this circuit' : c.race === false ? 'enough circuits' : 'the circuit (or enough circuits)'}, or fewer than 3 drivers had it. Acceleration above 300 km/h and braking from under 150 km/h are short and rare, so their figures move a lot.`],
  ['Reading it', 'These figures describe the car as driven: setup, fuel load and the driver all play a part. Telemetry at about four samples a second reads the absolute levels low, which is why only comparisons are shown.']] })

export const envSeason = method<{ columns: { group: string; unit: string; full: number }[] }>({ id: 'car-season', area: 'Car', card: 'The car through the season', at: at('car-profile'), parts: c => [
  ['The bands', 'As in "Acceleration, braking and cornering": acceleration is speed gained per second at full throttle in each speed band; braking, speed lost per second from each speed; cornering, the lowest speed in slow, medium and fast corners.'],
  ['Colour', c.columns ? `Full at ${[...new Map(c.columns.map(x => [x.group, `±${x.full} ${x.unit} (${x.group})`])).values()].join(', ')}.` : 'Each group has its own full colour, about as far from the field as cars get.'],
  ['Parts', "From the FIA's car presentation documents, counting the items declared for performance (not reliability or circuit-specific parts)."],
  ['How sure', 'Acceleration above 300 km/h is short on most laps, so its figures swing most.']] })

export const envPair = method<{ clear: number; min: number }>({ id: 'car-pair', area: 'Car', card: 'Who gets what from the car', at: at('car-profile'), parts: c => [
  ['The difference', "Both drivers share the car, so the difference in a band is the drivers' own: over a season the median of the sessions both were measured in. In each band's own unit: km/h gained each second, braking in %, km/h through the corners."],
  ['The bands', 'As in "Acceleration, braking and cornering".'],
  ['Named', `The driver who got more out of the band. In a single session the colour is full at 2 km/h a second, 6 % or 4 km/h; over a season it is brighter the more sessions they were better in. A bar is at its longest at twice that.`],
  ['Even', `A band is even when neither driver was better in at least ${c.clear != null ? c.clear * 100 : 'a set share'} % of the sessions; for the season a band needs ${c.min ?? 'a few'} sessions with both drivers measured.`],
  ['How sure', "One lap's band can be a few metres of track, so a single session's difference says less than the season's."]] })

/** The pace pages' car-only figures and the Dominant cars page are one calculation. */
const sameAsDominant = (session: 'race' | 'qualifying'): Part => ['Same as Dominant cars', `“Car only” here and the Dominant cars page use the same method and, ${session === 'race' ? 'from 2018' : 'from 2008'}, the same figure for every weekend. Only the season is put together differently: this page opens on the mean and leaves out weekends on which a car's drivers cannot be compared surely enough; Dominant cars takes the median, counts those weekends and writes the distance in usual teammate gaps (×). In a close season, such as 2018, the two can name a different car.`]

export const paceTeamRace = method({ id: 'pace-team-race', area: 'Car', card: 'Race pace, team by team', at: at('race-pace'), parts: () => [
  ['The figure', "Each team's pace over the race from its quicker driver, as the gap to the quickest team in percent and seconds."],
  ['Which laps', <>Green flag, no pit laps. <T k="clean">Clean laps</T>, more than 2 seconds clear of the car ahead, count in full.</>],
  ['Laps behind another car', 'Such a lap is either the car\'s own speed in disturbed air or that of the car it is stuck behind. So it counts as "at least this quick": close behind a slower car it says little, close behind a quick one nearly as much as a clean lap. What following usually costs is the same for every car, measured over whole seasons.'],
  ['When a team has no figure', 'A figure is shown when its 80 % range is within 0.75 % of a lap either way. Two early retirements, or a race spent almost wholly in traffic, leave more room than that.'],
  ['Taken out', 'Laps are compared lap number by lap number, which takes out the changing track and fuel load.'],
  ['Tyre age', 'Corrected for where the race allows it; races where it could not be are flagged.'],
  ['Against their own average', "Each race against the team's own mean over the season's races that count in its average. Teal: closer to the fastest than usual for them; rose: further away."],
  ['80 % range', 'How far the pace could be off with the laps this race gave. Wider for a car in traffic most of the race, and every car has one, the quickest too.'],
  sameAsDominant('race')] })

export const paceCarRace = method({ id: 'pace-car-race', area: 'Car', card: 'Race pace, car only', at: at('race-pace'), parts: () => [
  ['The figure', <>An estimate of each car's <T k="racePace">race pace</T> after adjusting for its drivers' estimated contributions (<T k="carOnly">car-only pace</T>).</>],
  ['No look ahead', "Each driver's contribution is estimated only from teammate comparisons made before that weekend."],
  ['Against their own average', "Each race against the team's own mean over the season's races that count in its average. Teal: closer to the fastest than usual for them; rose: further away."],
  ['80 % range', 'It and the chance of being the quickest car include the uncertainty of the race pace and of the driver estimates.'],
  sameAsDominant('race')] })

export const paceTeamQuali = method({ id: 'pace-team-quali', area: 'Car', card: 'One-lap pace, team by team', at: at('qualifying-pace'), parts: () => [
  ['The figure', "Each team's quickest valid lap across the eligible parts of qualifying, from either driver, as the gap to the quickest team."],
  ['Knocked out early', 'A team knocked out early had fewer chances to set a time on a faster track.'],
  ['Changing conditions', 'When conditions changed during the session, only the part every team ran in the same conditions is compared.'],
  ['Range', 'A single lap has none.'],
  ['Against their own average', "Each race against the team's own mean over the season's races that count in its average. Teal: closer to the fastest than usual for them; rose: further away."],
  ['Older seasons', 'Before 2018 these come from the official lap times. Before 2006 qualifying ran in a different format, so compare those seasons with each other rather than with later ones.'],
  sameAsDominant('qualifying')] })

export const paceCarQuali = method({ id: 'pace-car-quali', area: 'Car', card: 'One-lap pace, car only', at: at('qualifying-pace'), parts: () => [
  ['The figure', <>An estimate of each car's qualifying pace after adjusting for its drivers' estimated contributions (<T k="carOnly">car-only pace</T>).</>],
  ['Knocked out early', "A driver knocked out early has their lap moved to the final part of qualifying by how much the track improved for the drivers who went through."],
  ['Against their own average', "Each race against the team's own mean over the season's races that count in its average. Teal: closer to the fastest than usual for them; rose: further away."],
  ['80 % range', 'It, the chance of being the quickest car and the rank range include the uncertainty of the driver estimates and of that track improvement.'],
  ['Seasons before 2008', 'Not shown. Teammates were usually further apart on one lap then, so how much of a lap was the driver and how much the car is not known surely enough. A fifth to a third of the cars would be missing, on some days the quickest one, and the order would mislead.'],
  sameAsDominant('qualifying')] })

export const paceSplit = method({ id: 'pace-split', area: 'Car', card: 'What the car could do, and what the drivers made of it', at: at('race-pace'), parts: () => [
  ['Filled car', "The team's pace as in the card above: the gap to the quickest team, in qualifying from its quickest lap and in the race from its quicker driver."],
  ['Outline', <>The same car with an average driver (<T k="carOnly">car-only pace</T>): the gap to the quickest car once each driver's own part is taken out.</>],
  ['How the two are told apart', 'Every driver is measured against every teammate they have had. Those pairs link every team to every other, so cars can be compared as if the same driver sat in each. Each race uses only what was known before it. This is the driver’s own skill: how well the car suited them is counted with the car.'],
  ['The arrow', 'Both cars are set against the quickest of their kind. Pointing right: its drivers made the car look quicker than it is; left: slower. Over a season the two are compared at the races where both were measured.'],
  ['The triangle', 'Places the team is ahead of or behind the place of its car, among the teams whose car was measured.'],
  ['Each driver', <>Lap time against the average driver (<T k="skill">skill</T>), before the race or before the latest race of the season; minus is quicker. A season shows each team's two drivers of the most races.</>],
  ['Seconds', "For the drivers: their percentage of a lap as long as the season's average lap."]] })

export const paceDevelopment = method<{ min: number }>({ id: 'pace-development', area: 'Car', card: 'Who developed their car?', at: at('race-pace'), parts: c => [
  ['The figure', <>Each car's <T k="racePace">race pace</T> as its gap to the quickest car of each race, in % of a lap, averaged over the first and over the last third of the season. Minus: it closed in.</>],
  ['In seconds', "The same % on the season's average lap. One lap for all races, so that a long circuit does not count for more. On the race pace cards the seconds are those of each circuit's own lap."],
  ['Car only or team pace', <>With the drivers' estimated contributions taken out (<T k="carOnly">car-only pace</T>), or as the team's quicker driver drove it.</>],
  ['Against the quickest car', 'What every car gains cancels out. When the quickest car stops gaining, all the others close in; the quickest car itself can only stay at nought or fall back.'],
  ['The thirds', `The races measured, in order: the first and the last third are equally long, the middle takes the rest. A team needs ${c.min ?? 'a few'} races with a figure in each of the two.`],
  ['80 % range', 'From how much the car\'s gap moves from race to race within each third. Clear of nought: closer or further back. With no real change at all, about one team in five would still come out clear.'],
  ['The circuits', 'The two thirds are driven on different circuits, so a car suited to those of the last third can look improved.'],
  ['Parts', 'Performance parts each team declared to the FIA before the races, from 2024. Bringing more parts goes only weakly with gaining pace, and no single package can be judged on its own.']] })

export const lapCompare = method<{ mini: number }>({ id: 'lap-compare', area: 'Car', card: 'Two laps compared', at: at('car-profile'), parts: c => [
  ['The laps', <>Each driver's <T k="measured">measured lap</T>, laid on the session's reference lap.</>],
  ['Time along the lap', 'The feed gives a car\'s position about four times a second and not evenly. So each lap runs at its measured speed, and the positions only bend it, by the smoothest curve through their differences. Checked against the official sector times, that leaves a few hundredths of a second of error.'],
  ['Speeds', 'The two speeds along the lap; the area between them has the colour of the quicker car there. The strip below: straights, slow, medium and fast corners.'],
  ['Gap', 'Who was ahead at each point and by how much, building up through the lap: above the line the first driver, below it the second. Averaged over 160 m.'],
  ['Map', `Who was quicker in each of ${c.mini ?? 'a set number of'} equal stretches of the lap.`],
  ['Sectors', "The official sector lines, where the measured laps crossed them. The times are from the car's telemetry, so they can differ from the official sector times by a few hundredths."],
  ['Bars', 'A bar points to the side the figure favours. Full: 0.3 s in a sector, 10 km/h, 5 points of the lap at full throttle, 500 engine revs.'],
  ['Full throttle', 'The share of the lap with the throttle at 98 % or more.']] })

export const qualiRuns = method({ id: 'quali-runs', area: 'Car', card: 'One driver, every run', at: at('car-profile'), parts: () => [
  ['The lap of a run', "The quickest timed, accurate, undeleted lap of the run under green flags, within 107 % of the driver's best in the session, so an aborted run's cooling lap is left out."],
  ['Q1, Q2, Q3', "From the session's own start and finish signals."],
  ['Traffic', 'Another car was within 2 s ahead at a timing line on that lap.'],
  ['Lining up', 'The two laps are put on the same reference lap as every measured lap, so the speed trace, the gap building up and the map line up turn by turn.'],
  ['Sectors', 'In the table, the official times; in the chart, from the telemetry, so they can differ by a few hundredths. A lap whose speed feed froze is left out.']] })

const SAT_SUN: Part[] = [
  ['The figures', "Each car's qualifying pace and race pace (as on this page and the qualifying page), each against the median team of that day, so it does not matter which team was quickest on Saturday or on Sunday."],
  ['Shift', 'Sunday minus Saturday. Left of the line: the car was relatively quicker in the race than in qualifying; right: it fell back on Sunday.'],
  ['In seconds', "The same % on one lap for both days: the race's own, and for the season the average lap of its races. A lap on Saturday is a little quicker, so seconds of two different laps could not be compared."],
  ['Which races', 'Only races with a dry qualifying and a measured race.']]
export const satSunSeason = method({ id: 'sat-sun-season', area: 'Car', card: 'Saturday vs Sunday: the season', at: at('race-pace'), parts: () => [['Season', 'Medians over the races.'], ...SAT_SUN] })
export const satSunRace = method({ id: 'sat-sun-race', area: 'Car', card: 'Saturday vs Sunday: this race', at: at('race-pace'), parts: () => SAT_SUN })

const COUNTS: Part[] = [
  ['What counts', 'A car that stopped because something on it failed, also when it was still classified, and one that failed before the start. Crashes, damage from them, punctures, running out of fuel and an ill driver do not count.'],
  ['Where the cause comes from', 'The cause given for each car in the race records. A retirement with no cause given is never counted as a breakdown.'],
  ['The groups', "Engine and hybrid: the engine, the turbo, the battery. Cooling, fuel and electrics: leaks, overheating, wiring; these can be the engine maker's work or the team's, so they stand apart. Gearbox, drive and hydraulics, and brakes, suspension and body, are the team's."]]
export const reliabilitySeason = method({ id: 'reliability-season', area: 'Car', card: 'Reliability: the season', at: at('reliability'), parts: () => [
  ...COUNTS,
  ['Engine makers', 'An engine counts for the company that built it, whatever name it was entered under. "1 in 40 starts" counts only the engine and hybrid failures, over every start of every car it powered.'],
  ['Few starts', 'A maker with one team has some 40 starts a season, so one failure more or less moves its figure a lot. Read it with the counts beside it.'],
  ['Season by season', 'The same count for every season since 2018, as a share of the starts. "The most since" compares with every season from 1950.']] })
export const reliabilityRace = method({ id: 'reliability-race', area: 'Car', card: 'Reliability: one race', at: at('reliability'), parts: () => COUNTS })

const ALONE: Part = ['The car alone', 'Each driver’s own skill, as known before that weekend, is taken out of the lap times, so what is left is the car. How well the car suited its driver is counted with the car. From 1996 the race is measured from the lap times; before that from each finisher’s average speed, a lapped car counted half a lap further than its laps. Qualifying counts from 1950.']
const RULER: Part = ['1×', 'The usual gap between two teammates of the time (the middle one of all pairs in the three seasons before; for 1950 to 1952 a fixed value). Fields were much further apart in 1950 than today, so a gap in % would only reward old seasons.']
const TOGETHER: Part = ['Qualifying and race', 'Both count the same, and a car needs a figure in both. A car is counted when it was measured in at least half of the season’s Grands Prix. The Indianapolis 500 is left out.']
const SAME: Part = ['Same as Race pace and Qualifying pace', 'The “Car only” view of those pages uses the same method and the same figure for every weekend: the race from 2018, qualifying from 2008. Qualifying of 1996 to 2002, 2006 and 2007 counts here but is not shown there, because its drivers’ skill is not known surely enough. Only the season is put together differently: this page takes the median, counts every weekend measured and writes the distance in usual teammate gaps (×); those pages open on the mean, in %, and leave out weekends on which a car’s drivers cannot be compared surely enough. In a close season, such as 2018, the two can name a different car.']
const UNSURE: Part = ['Unsure figures count less', 'The cars of a season are drawn towards the middle of the field by how unsure they are on average, so a few odd weekends cannot make a dominant car. It is the same part for every car of the season, so the order stays the measured one.']

export const dominantRoad = method({ id: 'dominant-road', area: 'History', card: 'The most dominant cars', at: '/history/dominant-cars', parts: () => [
  ['The road', 'Every car at its real distance behind the best one of its season. The coloured stretch is the clear road.'], ALONE, RULER, TOGETHER, UNSURE,
  ['The two leads', 'To the second best: how alone the car was. To the middle car: how far it stood from the ordinary car of its year. The lead in one session is over the best other car there, which can be a different one in qualifying and in the race.'],
  ['Likely', 'The lead lies in this range with 80 % certainty: 1,000 repeats of the season with its Grands Prix drawn at random and every driver’s skill moved by how unsure it is, the same way all season.'],
  ['Best car', 'In the full list: the share of those repeats in which the car was the best of its season.'],
  SAME] })

export const dominantReigns = method({ id: 'dominant-reigns', area: 'History', card: 'Who had the best car, and how alone it was', at: '/history/dominant-cars', parts: () => [
  ['The beams', 'From the best car down to the second best; the dots are the other cars of the season.'], ['The band', 'Seasons in a row with the same team’s car as the best.'], ALONE, RULER, TOGETHER,
  SAME] })

export const dominantSeason = method({ id: 'dominant-season', area: 'History', card: 'The season as it happened', at: '/history/dominant-cars', parts: () => [
  ['The lines', 'Each car behind the best one, smoothed over about three Grands Prix; a weekend far off the line weighs little. The dots are the single weekends.'],
  ['The strip', 'The best car of that weekend alone, as measured. A weekend counts with whatever was measured: qualifying, the race or both.'],
  ['The figures on top', 'Best car, most alone and beaten come from the single weekends; the biggest climb from the line, first Grand Prix to last, among the cars that end the season in the front half.'], ALONE, RULER,
  SAME] })

export const dominantWins = method({ id: 'dominant-wins', area: 'History', card: 'Did the best car win?', at: '/history/dominant-cars', parts: () => [
  ['The map', 'To the right: more clear road to the second best car. Upwards: a larger share of the season’s Grands Prix won.'],
  ['Cars like it usually win', 'The average share of races won by the 15 best cars of other seasons with the closest lead.'],
  ['Breakdowns', 'Starts of the car that ended because something on it broke.'], ['Title', 'Whether the drivers’ champion drove the best car for most of the season.'], ALONE, RULER,
  SAME] })
