import { T } from '../ui/Term'
import { method, type Part } from './method'
import { KINDS_SAID } from '../analysis/cornerKinds'

const at = (view: string) => `/analysis?view=${view}`

export const storyGaps = method<{ max: number }>({ id: 'story-gaps', area: 'Race', card: 'Gaps to the leader', at: at('race-story'), parts: c => [
  ['The figure', "Each car's gap to the leader at the end of every lap."], ['Edge', `Gaps beyond ${c.max ?? 'the chart\'s limit in'} s are drawn at the bottom edge.`]] })

export const storyPace = method({ id: 'story-pace', area: 'Race', card: 'Who was quick, and when', at: at('race-story'), parts: () => [
  ['The laps', <>Every racing lap against the middle (median) of the field's <T k="clean">clean laps</T> with the same number, so fuel and the state of the track change nothing. A lap needs at least five clean cars. The first lap, laps in and out of the pits, deleted laps and laps behind a safety car are left empty; a lap in traffic or with a yellow flag is drawn smaller.</>],
  ['Colour', 'Teal is quicker than the field, rose slower; the tenth of the laps furthest from the field in full colour. A purple edge: the quickest car of that lap.'],
  ['Middle', "The median of the driver's clean laps against the field; at least five laps. Laps in traffic do not count, they say more about the car ahead."],
  ['The lines', <>A rolling median of five <T k="clean">clean laps</T>; higher is quicker.</>],
  ['Lines in colour', 'The six highest finishers in colour, the rest of the field in grey (everyone in colour with All).'],
  ['Edge', 'The slowest 5 % of the smoothed values are drawn at the bottom edge.']] })

export const storyStints = method({ id: 'story-stints', area: 'Race', card: 'Stint by stint', at: at('race-story'), parts: () => [
  ['The gap', "The time between the two cars at the end of each lap. Above the level line the first driver is ahead, under it the second."],
  ['Passes', 'A ring stands where the one behind came out ahead without either of them stopping.'],
  ['The strips', "Each driver's sets of tyres on the same laps; a used set is paler."],
  ['Who was quicker', <>Each lap both drove <T k="clean">clean</T>, in the colour of the quicker one: the longer the bar, the bigger the difference. The biggest few are cut off at the top.</>],
  ['The brackets', 'The average difference while neither changed tyres, from at least three laps both drove clean. Under 0.05 s a lap they are level.']] })

export const storyPlans = method<{ enough: number }>({ id: 'story-plans', area: 'Race', card: 'What each plan was worth', at: at('strategies'), parts: c => [
  ['A plan', 'The order of compounds a car ran, from its first set to its last. A used set counts as its compound, and a change under a red flag counts as a stop.'],
  ['A usual race on it', 'The middle of the laps the cars on that plan did on each set. Only cars that reached the flag count, unless none of them did.'],
  ['From the grid', 'The middle of the places its finishers won or lost from the grid to the flag. A car from the pit lane counts as starting last.'],
  ['Gained the most', `Only plans with ${c.enough ?? 3} finishers or more can be named: one car's race says little about its tyres.`],
  ['What it is not', 'Proof that the tyres did it: quick cars and good starts are in the places too.']] })

export const stopTiming = method({ id: 'stop-timing', area: 'Race', card: 'When they stopped', at: at('strategies'), parts: () => [
  ['Each ring', 'One stop on the lap the car came in. The ring is the compound fitted, the centre the colour of the car.'],
  ['When most of them stopped', 'The shortest run of laps that holds four in five of the first stops, of the second stops and so on. It needs five cars.'],
  ['Longest first stint', 'Among the cars that stopped at least once.'],
  ['Under a safety car', 'Stops made while the race was neutralised, a virtual safety car and tyre changes under a red flag included.']] })

export const safetyCarLuck = method({ id: 'safety-car-luck', area: 'Race', card: 'Who the safety car moved', at: at('strategies'), parts: () => [
  ['Place', "Each car's place once every car has made the stops it still had to make: a car that has not stopped yet is not really ahead of one that has. Its gap to the first car, plus each stop it still made, at the race's usual cost of a stop under green (the median of its green stops, without long stops and stops with a penalty served, as on What a stop cost)."],
  ['Before and after', 'Before: when the safety car, virtual safety car or red flag started, from each car’s last completed lap. After: at the end of the first green lap after it, with only the stops still to come. A car in the pit lane as that lap ends has lost only part of the time, so it still owes the rest, usually about four fifths of a stop.'],
  ['One after another', 'When half of the cars had not completed a green lap between two of them (a safety car that becomes a red flag, another one on the restart lap), they are compared once, from the start of the first to the first green lap after the last.'],
  ['A stop under it', 'The median time lost by the stops made while it was out, against the race’s usual green stop; only stops that can be compared with cars that stayed out, no long stops and none with a penalty served, and at least three of them. The places a car gains come mostly from that cheaper stop, and from the gaps the field lost while it was bunched up.'],
  ['Not owed', 'Of several stops under it only the first; in the last 15 % of the race that of a car that had stopped before; and a stop with a penalty served, or within 8 laps of the fresh tyres a red flag allowed. Nobody had to make those: without them the car would simply have stayed out.'],
  ['How they took it', 'By when the car entered the pit lane. Stopped under it; had just stopped (in the 8 laps before); stayed out while still owing a stop (the team’s choice, not luck); or had stopped earlier.'],
  ['Compared', 'Cars classified at the finish, at most 3 laps behind the first car, with a time at the end of the first green lap and at most two more stops afterwards. Places count from 1 among them.'],
  ['Not measured', 'Wet races, neutralisations in the first 15 % of a race (stops there are mostly for damage) or the last 5 %, one that lasted to the flag, and fewer than 8 cars to compare. Grands Prix from 2018.'],
  ['What it is not', 'Places and seconds at that moment, not at the flag: the race went on after it, and tyres fitted under it were fresher.']] })

export const storySummary = method({ id: 'story-summary', area: 'Race', card: 'Race summary, lap by lap', at: at('race-story'), parts: () => [
  ['Track', "Each lap's status: the safety car, virtual safety car and red flag periods from race control; yellow where any car's lap had a yellow flag."],
  ['Rain', 'The share of the cars running that lap on intermediates or wets.'], ['Stops', 'Cars entering the pit lane on that lap.'],
  ["Winner and margin", 'From the official result, after penalties and disqualifications.'], ['×', 'A car out of the race on that lap.']] })

export const seasonFastest = method({ id: 'season-fastest', area: 'Race', card: 'Who was quickest, race by race', at: at('fastest-laps'), parts: () => [
  ['The lap', "The quickest lap of the session that counted, and the seconds from it to the next driver's best, or to the best of the next team. In qualifying from any part, so it is not always pole."],
  ['Sectors', 'The best time in each from any flying lap, not only the quickest lap.'],
  ['Speed trap', 'The highest speed at the speed trap on any lap that stood. It is measured in whole km/h, so several cars can be level.'],
  ['Level', 'Cars with the same time or speed share the cell, and each counts.'],
  ['How often', 'Counted over the races of the season with lap data. A team counts once a race, also when both of its cars are level.'],
  ['Shades', "The two cars of a team are told apart by shade, the lower car number in the team's own colour."]] })

export const fastestLaps = method<{ quali: boolean; weather: React.ReactNode }>({ id: 'fastest-laps', area: 'Race', card: 'Where every quickest lap lost its time', at: at('fastest-laps'), parts: c => [
  ['The lap', `Each driver's quickest lap of the session${c.quali ? ', from any part of qualifying (not the qualifying order)' : ''}. Deleted laps never count, nor do out-laps and in-laps.`],
  ...(c.quali !== false ? [['In qualifying', "Laps more than 10 s off the session's best (a crash, a flag, a cool-down) do not count either."] as const] : []),
  ['Lost in a sector', "The lap's sector time less the session's best time in that sector, from anybody's lap; purple where the lap itself holds the best. The three add up to the distance from every best sector on one lap."],
  ['Dashed', "Time the driver found in single sectors on other laps: their lap less their own three best sectors. It shows what was there, not a lap that was driven."],
  ['A lap far off', 'It is drawn shortened, with an arrow and its loss in seconds.'],
  ['Best sectors', "The driver's three quickest sectors from any of their laps, added up."],
  ['Track', 'The track temperature the timing feed reported nearest the middle of the lap (readings about once a minute).'],
  ...(c.weather ? [['This session', c.weather] as const] : [])] })

export const fastestParts = method<{ table: boolean }>({ id: 'fastest-parts', area: 'Race', card: 'Qualifying part by part', at: at('fastest-laps'), parts: c => [
  ['The figure', "Each driver's quickest lap in each part of qualifying."],
  ...(c.table !== false ? [['Table', 'The change from the part before; − is quicker.'] as const] : []),
  ...(c.table !== true ? [['Chart', 'The gap to the quickest in that part. Below the line: the drivers with no time in the next part (knocked out, or through without a lap that stood).'] as const] : []),
  ['Order', 'By the furthest part reached, then the time in it. Purple: the quickest in that part.']] })

export const fastestTraps = method<{ chart: boolean }>({ id: 'fastest-traps', area: 'Race', card: 'Speed traps', at: at('fastest-laps'), parts: c => [
  ['The figure', 'km/h, the highest reading of the session at each point, from any lap that stood (a slipstream counts). Purple: the session\'s highest.'],
  ...(c.chart !== false ? [['Chart', 'One timing point at a time: press one of the four to see its list. The table has all four side by side.'] as const] : [])] })

export const fastestOwners = method({ id: 'fastest-owners', area: 'Race', card: 'Who owned each sector', at: at('fastest-laps'), parts: () => [
  ['The map', "Each sector in the colour of the driver with the session's best time in it, from any flying lap."],
  ['Sector lines', "The timing feed gives the sector times but not where the lines are, so they are placed where the share of lap time along the circuit's measured speed trace matches each sector's share of the best sectors: close, not exact."]] })

const WEAR: Part[] = [
  ['The laps', <>Each <T k="stint">stint's</T> <T k="clean">clean laps</T>: green flag, 2 s clear of the car ahead, no pit laps.</>],
  ['Taken out', "The race's lap-by-lap effect: the fuel burning off and the track rubbering in, the same for every car on the same lap."],
  ['The rate', <>What is left grows with <T k="tyreAge">tyre age</T>; its slope is the time lost per lap of tyre age.</>],
  ['Not measured', 'A race whose cars all stopped at about the same time cannot tell tyre wear from fuel.']]

export const tyresSeason = method({ id: 'tyres-season', area: 'Race', card: 'Tyre degradation', at: at('tyres'), parts: () => WEAR })

export const tyresRace = method({ id: 'tyres-race', area: 'Race', card: 'What the tyres cost as they age', at: at('tyres'), parts: () => [...WEAR,
  ['Each compound', 'One rate for the race, from all its laps together, times the age you pick. The line runs to the oldest set measured.'],
  ['The ring', "What is left of the race's longest stint on that compound at the age you pick."],
  ['Shaded and ±', <>The <T k="range">80 % range</T>, from how much the stints on the compound differ from each other. It needs three of them.</>],
  ['Dots', <>A stint measured on its own, at its last lap: its own rate times the age of the set. Ring: the compound; centre: the car. It needs 6 clean laps over at least 5 laps of tyre age.</>],
  ['Below zero', 'The car got quicker as the tyre aged: a drying track, or tyres that needed time to work.'],
  ['Dry and wet tyres', 'Never on one scale: a wet race can move a compound by tens of seconds, a dry one by a fraction.']] })

export const tyresStints = method({ id: 'tyres-stints', area: 'Race', card: 'Every stint on its own', at: at('tyres'), parts: () => [
  ['Bar', <>Seconds lost per lap of <T k="tyreAge">tyre age</T>; whisker: the <T k="range">80 % range</T>; line: the race's rate on that compound.</>],
  ['Which stints', 'Those with 6 clean laps over at least 5 laps of tyre age. A hatched label is a used set.'],
  ['Below zero', 'The car got quicker as the tyre aged: a drying track, or a driver who was saving the tyres early in the stint.']] })

export const tyresRaces = method({ id: 'tyres-races', area: 'Race', card: 'Which races ate the tyres', at: at('tyres'), parts: () => [
  ['The figure', 'Seconds lost per lap of tyre age, each race and compound measured from all its stints together.'], ['The bar', 'The average of the dry tyres used, each counting by its number of stints.'],
  ['After 20 laps', 'Twenty times that average. Below nought: the track gained grip faster than the tyres lost it.'], ['An arrow', 'A tyre far outside the scale of the others, as intermediates on a drying track or a compound with very few stints: its figure stands beside it.'], ...WEAR] })

const LOST: Part = ['Time lost', "The car's time from the timing line before the pit lane to the one after it, against the cars that stayed on the track and passed the first line just before and after it. In green running the driver's usual pace is taken out, and a car in trouble itself is not compared with. Under a safety car the field is slow too, so a stop costs less."]
const HOW_SURE: Part = ['How sure', 'Tried on cars that did not stop, where the answer is nought: typically 0.5 s off in green running, about 1 s under a safety car or a virtual one.']

const UNDER_SC = (needed = 3): Part => ['Under a safety car', `A stop only counts while its time says what the stop cost: until the cars queue behind the safety car (then a stopping car simply catches the queue), after the first three laps, and with a car that stayed out within 10 s of it. A race needs ${needed} such stops.`]

export const pitStops = method<{ full: number }>({ id: 'pit-stops', area: 'Race', card: 'Every stop', at: at('strategies'), parts: c => [
  ['Pit lane', 'From the pit entry line to the exit line.'], LOST, UNDER_SC(), HOW_SURE, ['Colours', `A stop is coloured against the middle stop of the race: teal is quicker, rose slower, full rose ${c.full ?? 5} s slower. Brown: a long stop, or one with a penalty.`],
  ['Lost in all', "The time lost by the car's stops together. Grey when some of its stops could not be measured."],
  ['Hatched tyre', 'A used set.'],
  ['Long stops', "More than 10 s over the race's median pit lane time: left out of the race's typical cost. A car that stood in its garage for ten minutes or more has no cost."],
  ['Penalties', "A time penalty is served at the driver's first stop after it was given. Such a stop is named, and left out of the typical cost."],
  ['Not a stop', 'When the whole field came through the pit lane together.']] })

export const pitCrews = method({ id: 'pit-crews', area: 'Race', card: 'Pit crews', at: at('strategies'), parts: () => [
  ['The figure', "The whole time in the pit lane, from the entry line to the exit line, against the typical stop (the median) of the same race, because pit lanes differ in length. The time standing still is not in the data."],
  ['What counts', "Stops under green in Grands Prix. Left out, because their time is not the crew's work: stops with a penalty served, stops in the first three laps (damage), the second car when a team stops both on one lap, and stops over 10 s longer than typical (repairs)."],
  ['Typical stop', "The median of the crew's stops. Below zero is quicker than the race's typical stop."],
  ['Slow stop', 'More than 2 s over the typical stop of its race. Time lost adds up what those stops took over it.'],
  ['Since 2018', 'A crew keeps its record when its team changes name: Sauber, Alfa Romeo and Audi are one. Only seasons up to the one shown are used.'],
  ['The range', 'One season has too few slow stops to judge a crew by, so the share runs over every season. The bar is the 80 % range: where the true share lies eight times in ten.']] })

export const pitTracks = method<{ needed: number }>({ id: 'pit-tracks', area: 'Race', card: 'What a stop cost', at: at('strategies'), parts: c => [
  ['The figure', 'The median time lost per stop at each race. Long stops and stops with a penalty served are left out.'], LOST,
  UNDER_SC(c.needed), HOW_SURE, ['Usually saved', 'A safety car stop against a green flag stop of the same race, the middle of the races with both.'],
  ['Cheapest and dearest', 'Among green flag figures, from races with at least three such stops.'], ['More', 'Pick a race above for every stop.']] })

export const pitRace = method({ id: 'pit-race', area: 'Race', card: 'Time lost per stop', at: at('strategies'), parts: () => [
  ['The figure', "Each team's median time lost per green-flag stop at this race; long stops and stops with a penalty are left out."], LOST, HOW_SURE,
  ['Reading it', 'The stopwatch: what a stop cost the quickest crew. The bars: the seconds more each other crew took. Point at a team for its stops.']] })

const PAIR: Part[] = [
  ['A pair', 'Two cars within 3 s of each other on the lap before the first one stops, the other stopping 1 to 5 laps later; every lap green, no long stops, no penalty served at either stop, neither stopping again.'],
  ['Undercut and overcut', <>An <T k="undercut">undercut</T>: the car behind stops first. An overcut: the car ahead stops first and the car behind stays out.</>],
  ['Worked', 'When the car that was behind came out ahead once both had stopped. Gain: seconds the first stop made up.']]

export const undercuts = method({ id: 'undercuts', area: 'Race', card: 'Stop first, or stay out: one race', at: at('strategies'), parts: () => [...PAIR,
  ['The road', 'Each car stands at its gap behind the other on the lap before the first stop; in full colour when it came out ahead.'],
  ['Before and after', 'How far the first stopper was behind (+) or ahead (−) of the other car.']] })
export const undercutOdds = method({ id: 'undercut-odds', area: 'Race', card: 'Stop first, or stay out: the season', at: at('strategies'), parts: () => [...PAIR,
  ['The gap', 'Between the two cars at the end of the lap before the first one stops.'],
  ['Which races', 'Every Grand Prix from 2018 up to the season shown.'],
  ['What it is not', 'A count of what happened, not a forecast: teams try an undercut when they expect it to work, and the quicker car is often the one behind.'],
  ['Colours', 'Teal where it worked at least half the time, rose where it did not; stronger the further from half.'],
  ['Circuits', 'Those with at least 10 undercuts. In the list, the bar is the 80 % range: where the true share lies eight times in ten.'],
  ['Made up', "The team's median seconds made up over the pairs where its car stopped first, and how many."]] })
export const undercutTracks = method({ id: 'undercut-tracks', area: 'Race', card: 'What stopping first gained', at: at('strategies'), parts: () => [
  ['The bar', 'The median seconds the first stop made up at each race: right of the line gained, left of it lost.'],
  ['The boxes', 'Every undercut (the car behind stopped first) and overcut (it stayed out longer); filled when the car behind came out ahead once both had stopped.'],
  ['Best race', 'The biggest gain among the races with at least three pairs.'], PAIR[0], ['A dash', 'No two cars within 3 s stopped a few laps apart under green.']] })

export const traffic = method({ id: 'traffic', area: 'Race', card: 'Clear air and traffic', at: at('race-story'), parts: () => [
  ['Racing laps', 'Green flag, after lap 1, no pit laps.'], ['Clear air', 'More than 2 s behind the car ahead at all three timing lines.'],
  ['Traffic', 'Within 2 s at any of them, the car ahead a rival or a car being lapped; close: within 1 s.'],
  ['Time lost', "Each traffic lap against what that driver ran in clear air on that lap and those tyres, from their clear-air laps with the fuel burn, the track and tyre wear taken out."],
  ['Time gained', 'Following can also be quicker (the slipstream, DRS): those laps count as time gained.']] })

const STEADY: Part[] = [
  ['Which laps', 'Every lap at racing speed, in clear air or behind another car: not the start, not an in-lap or out-lap, not a lap under yellow flags, the safety car, VSC or red flag, not the restart lap after one, and not a lap the whole field ran slowly.'],
  ['Taken out', "What the whole field felt on each lap (fuel, track, wind, a drying line: the median of everyone's time on it), then the driver's own drift through each run of laps between stops: a straight line through the run, the tyres wearing."],
  ['The figure', 'The spread of what is left. Lower is more consistent. Needs 10 such laps.'],
  ['The car', 'A slower car is harder to drive at one pace, whoever drives it. What a car usually adds, learned from every race of 2018 to 2025, is taken off: the figure is the scatter as it would be in the middle car of the field. The scatter as measured is in the box on each driver and in the table.']]
export const steadyRace = method({ id: 'steady-race', area: 'Drivers', card: 'Who drove the steadiest laps', at: at('race-story'), parts: () => [
  ['The line', "Each counted lap against the driver's own pace: slower above the middle, quicker below. A flat line is a steady driver. It breaks where a lap does not count."],
  ['The band', 'The lap scatter as measured, to the same scale for every driver of the race; a lap far off leaves its row.'], ...STEADY] })
export const steadySeason = method<{ need: number; races: number }>({ id: 'steady-season', area: 'Drivers', card: 'Most consistent drivers', at: at('race-story'), parts: c => [
  ['The ranking', "The middle one (median) of the driver's lap scatter over the season's Grands Prix, in seconds; lower is steadier. One wild race does not move it."],
  ['The bar', "That scatter drawn to both sides of the driver's own pace: about two laps in three lie within it."],
  ['Who is placed', `Drivers with the figure in at least half of the season's races so far${c.need ? ` (${c.need} of ${c.races})` : ''}, so a few steady races do not beat a steady season. The others are named below the list.`],
  ...STEADY] })

export const raceDetails = method<{ session: string; warnings: number }>({ id: 'race-details', area: 'Race', card: 'The details', at: at('race-story'), parts: c => [
  ['Pole', 'The driver credited with it, who started first. When the quickest in qualifying was moved back by a grid penalty, both are named. At a sprint: the first three on the grid.'],
  ['Most laps led', 'Laps ended in first place.'],
  ['Grid to finish', 'Places won from the grid, after penalties, by cars that reached the flag.'],
  ['Quickest pit lane', "Each driver's quickest time from the pit entry to the exit, so it depends on the circuit too. Long stops and stops under a red flag are left out."],
  ['The start', 'Places from the grid, after penalties, to the end of lap 1: the three who won most and the three who lost most.'],
  ['Out of the race', 'The causes are as recorded for the race.'],
  ['Penalties', `From race control during the ${c.session ?? 'race'}, and grid penalties served here. Penalties given after the ${c.session ?? 'race'} are in the final result.${c.warnings ? ` Also ${c.warnings} black and white flag${c.warnings === 1 ? '' : 's'}: warnings, mostly for track limits.` : ''}`]] })
export const reliability = method({ id: 'reliability', area: 'Race', card: 'Cars that did not finish', at: at('race-story'), parts: () => [
  ['Which races', 'Grands prix only (sprints left out).'], ['Accident', 'A crash, a collision or the damage from one, a spin, a puncture.'],
  ['Car failure', 'Any other fault of the car; what broke is as recorded for the race.'], ['Finished', 'The share of the starts that ended with a finish. A car that did not start is not counted.']] })
export const neutralised = method<{ year: number }>({ id: 'neutralised', area: 'Race', card: 'Safety cars by circuit', at: at('race-story'), parts: c => [
  ['The figure', `For the circuits of ${c.year ?? 'the season'}: the share of their grands prix from 2018 with a safety car, a virtual safety car or a red flag, each counted once per race.`],
  ['The squares', 'One for each race: its colours are the kinds it had. Point at one for the laps. Two narrow squares: two races there in one season.'],
  ['The totals', 'The same share over every race at these circuits together.'],
  ['How sure', 'Few races per circuit, so these are rough.']] })

const PASS: Part = ['A pass', <>A <T k="pass">position change on track</T> between the ends of two laps: both cars running, neither stopping, the lap green (no
  safety car, virtual safety car or red flag). Lap 1 is the start and is not counted.</>]
export const passesEvery = method({ id: 'passes-every', area: 'Race', card: 'Every race', at: at('race-story'), parts: () => [PASS,
  ['The line', 'The average Grand Prix. Sprints, the narrow columns, are not in it: they are about a third as long.'],
  ['The squares', 'One for each time the race was behind a safety car or a virtual safety car, or stopped by a red flag.'],
  ['Cars out', 'The cars that did not finish.'], ['Level', 'Of races with the same figure, the tiles name the earlier one.']] })
export const passesLaps = method<{ window: number }>({ id: 'passes-laps', area: 'Race', card: 'Passes lap by lap', at: at('overtaking'), parts: c => [PASS,
  ['Busiest laps', `The ${c.window === 5 ? 'five' : 'ten'} laps in a row with the most passes; five in a sprint or a race cut short.`],
  ['Longest without one', 'The longest run of green laps after the first without a pass. A safety car or a red flag ends the run.'],
  ['Into the points', 'Passes for a place that scores: the first ten in a race, the first eight in a sprint (three in 2021).']] })
const FIGHT: Part[] = [
  ['A fight', 'A car within three seconds behind another at the line, lap after lap, until it is past or no longer there. Both cars are racing: no lap into or out of the pits, no start, no lap behind a safety car and not the two laps after one.'],
  ['Likely', 'The chance that such a fight ends with a pass, learned from every fight of 2018 to 2025: how close the car was, how much quicker, the tyres of both, the circuit, rain, yellow flags and how long it lasted. So holding a quick car off where passing is easy counts for much, and a queue in Monaco for little.'],
  ['Held off', 'The passes that were likely less those that happened. Below nought, more places were lost than was likely.'],
  ['Teammates', 'A teammate behind counts like any other car but is drawn in stripes: they may have been told to stay there.'],
  ['Cars that stopped', 'They count up to the lap they stopped. A car that was breaking down let others past: from the lap on which it was more than 2 % slower than in the twelve laps before, and stayed so until it stopped, nothing counts.']]
export const heldOffRace = method({ id: 'held-off-race', area: 'Race', card: 'Held off, one race', at: at('overtaking'), parts: () => [
  ['The lanes', 'One lane a driver, one lap after the other. A block is the nearest car within a second behind at the line, in its own colour; an arrow is a place lost on that lap. Cars up to three seconds behind are in the figures too, but are not drawn.'], ...FIGHT,
  ['Order', 'By passes held off, never by laps in front of somebody.']] })
export const heldOffSeason = method({ id: 'held-off-season', area: 'Race', card: 'Held off, the season', at: at('overtaking'), parts: () => [
  ['The bars', 'As long as the passes that were likely, or those suffered when there were more. Grey are the places lost, the coloured end was held off; red stripes are places lost beyond the likely.'],
  ['Which races', 'Every Grand Prix a driver started, sprints left out; the number behind the figure says how many. On the right up to eight races of the driver picked, the most held off first.'], ...FIGHT] })
export const passesDrivers = method<{ chart: boolean }>({ id: 'passes-drivers', area: 'Race', card: 'Places made on track', at: at('overtaking'), parts: c => [
  ...(c.chart !== false ? [['Chart', 'Passes made to the right, times passed to the left, on one scale; net is the first minus the second. The buttons put the highest figure first. The table has passes per race and the places made at the start.'],
    ['Hardest to pass', 'Passed the fewest times, among the drivers of at least half of the races. A car with clear air around it is also passed less.']] as const : []),
  ['Which races', 'Grands prix only.'],
  ['Passes made', 'Times the driver moved ahead of another car on track between the ends of two laps, both cars running, neither on an in-lap or out-lap, and the lap green. Passed: the other way round. A car slowing with a problem counts as passed.'],
  ['Places at the start', 'Grid slot (after penalties; the back of the field for a pit lane start) to the end of lap 1, added over the season. A driver starting further back has more cars to pass, so compare with the grid in mind.'],
  ['Ranking', 'Click a column to rank by it.']] })
export const passesRaces = method({ id: 'passes-races', area: 'Race', card: 'Passes per race', at: at('overtaking'), parts: () => [
  ['The figure', 'Passes on track at each Grand Prix of the season; sprints are left out. The dashed line is the average race, and the bars below it are paler.'], PASS] })
export const passesRace = method({ id: 'passes-race', area: 'Race', card: "Each driver's race", at: at('overtaking'), parts: () => [
  ['Left', "Each driver's grid slot (after penalties; PL a pit lane start), place at the end of lap 1 and at the flag. The four who moved most are in colour, or the driver picked."],
  ['Right', 'Passes made on track and times passed, the places gained at the start and the net from passes. Click a driver to light them up and list every pass.'], PASS] })
export const passPlaces = method<{ drs: boolean }>({ id: 'pass-places', area: 'Race', card: 'Passing places', at: at('overtaking'), parts: c => [
  ['Placing a pass', "From the cars' positions: the moment the passer's distance into the race went past the other car's for good, put at the numbered turn it led into (or the turn just behind, when it came on the exit)."],
  ['The map', `The height of a column follows the number of passes; the thin line beside the road marks the ${c.drs === true ? 'DRS' : c.drs === false ? 'straight mode' : 'DRS (to 2025) or straight mode (from 2026)'} zones.`],
  ['Unplaced', 'Passes the positions do not show, such as an order change with no crossing on track at a restart, are left off the map.']] })

const COUNTED: Part = ['What counts', <>A <T k="pass">position change on track</T> between the ends of two laps: both cars running, neither stopping, the lap
  green. Lap 1 is the start and is not counted; passes on a restart after a safety car or a red flag are.</>]
const LAUNCH: Part = ['The launch', 'The time from the start of the session to 50 metres from the grid slot, read from the car\'s positions (about four a second), against the middle car of the same start. A negative figure is quicker.']
const LAUNCH_READ: Part = ['Not read', 'A car that started from the pit lane, whose positions break off or jump, or whose positions and speed disagree about a launch far from the others.']
const REACTION: Part = ['Reaction', 'The moment the lights go out is not in the data, so a driver\'s reaction is part of the launch and cannot be shown on its own.']

export const startsSeason = method<{ needed: number }>({ id: 'starts-season', area: 'Race', card: 'Who gets away best, the season', at: at('overtaking'), parts: c => [
  LAUNCH, ['A usual start', 'The middle of a driver\'s (or both cars\') Grand Prix starts of the season, so one bad launch does not set the figure. Sprints are left out.'],
  ['The range', 'The 80 % range of that middle value, from the starts themselves. With fewer than 4 starts there is none.'],
  ['Side by side', 'Each team\'s drivers, the quicker one at the left, the team with the quickest first. A slot takes the colour of its launch, stronger the further from the middle of the grid.'],
  ['Who is ranked', `A driver needs 5 starts; early in the season, half of those measured so far${c.needed ? ` (here: ${c.needed})` : ''}.`],
  ['Places, lap 1', 'Places gained by the end of lap 1, the average of the same starts. The first corners decide part of it, not only the launch.'],
  ['The driver and the car', 'Both are in the figure: the clutch and the software are the car\'s. Teammates are the fair comparison.'], LAUNCH_READ, REACTION] })

export const startsRace = method({ id: 'starts-race', area: 'Race', card: 'Who got away best, one race', at: at('overtaking'), parts: () => [
  LAUNCH, ['Grid and lap 1', 'The grid slot after penalties and the place at the end of the first racing lap.'],
  ['On the grid', 'Each slot takes the colour of its car\'s launch, stronger the further from the middle of the grid. Cars without a colour could not be read; a dashed box is a pit lane start.'], LAUNCH_READ, REACTION] })

export const ocMore = method({ id: 'oc-more', area: 'Race', card: 'Is there more overtaking?', at: at('overtaking'), parts: () => [COUNTED,
  ['Which races', 'Grands prix only.'],
  ['The comparison', 'Each season against the one before it at the circuits raced in both, so a change of calendar does not count as a change in the racing.'],
  ['Circuit by circuit', 'Passes a race there this season less the season before.'],
  ['What it says', 'That there was more or less passing, not why: rules, tyres, weather and a closer field all play a part.']] })
export const ocHarder = method<{ share: number | null }>({ id: 'oc-harder', area: 'Race', card: 'Harder or easier to pass', at: at('overtaking'), parts: c => [COUNTED,
  ['Which races', 'Grands prix only; a race stopped within ten laps is left out. A race is marked for rain when a tenth of its laps or more were on intermediates or wets.'],
  ['Harder or easier than most', <>Each race is compared with its own season, a circuit with few races is drawn towards the average, and its <T k="range">80 %
    range</T> has to lie on one side of the typical circuit.{c.share != null && ` The circuit explains about ${Math.round(c.share * 100)} % of the difference between races; the rest is the day.`}</>],
  ['Layouts', 'Changed layouts count as the same circuit.']] })
export const ocWhere = method({ id: 'oc-where', area: 'Race', card: 'Where they pass', at: at('overtaking'), parts: () => [COUNTED,
  ['The map', 'A column on each numbered turn the passes led into; its height follows their number.'],
  ['The shares', 'They let one race be set against several. Only races on the same layout are added up.']] })
export const ocFollow = method({ id: 'oc-follow', area: 'Race', card: 'How closely can they follow?', at: at('overtaking'), parts: () => [
  ['Which laps', 'Grands prix from 2018 on dry tyres: green flag, after lap 1, no pit lap, and not the two laps after a safety car, virtual safety car or red flag. A race with no such laps (rain) is left out.'],
  ['Time lost', "A lap's time against what the race pace fit gives for that driver, on that lap and those tyres, in clear air (his pace from his laps more than 2 s behind). As a share of the race's usual lap, or in the seconds measured."],
  ['Close behind', 'Within 1 s of the car ahead: the smallest gap at the three timing lines. The tow and DRS (from 2026 the overtake mode) are part of it: the figure is what following costs once they are counted.'],
  ['Laps left out', 'A lap behind a car slower than the driver could go alone (he was held up), or behind one pulling away by more than 1.5 % of a lap, and a lap where his place changed either side: a pass makes the loss look two to three times larger.'],
  ['The range', <><T k="range">80 % range</T>, from the season's races drawn again at random 2,000 times. A season needs 3 races and 40 laps.</>],
  ['No loss from', 'The gap from which every band further back has a range that reaches nought.'],
  ['Where it goes', `The laps within 1 s laid on the car traces, against the same driver's clear laps in the same race with his tyres' age and the lap number taken out: the lowest speed in each corner as a share of the race's usual clear lap there (${KINDS_SAID}), and the lap's top speed. A kind of corner needs 8 races.`],
  ['What it says', "How the cars of a season cope as a whole. Not each team: a team's figure mostly follows how quick its car is."]] })
export const ocNormal = method({ id: 'oc-normal', area: 'Race', card: 'A normal race here?', at: at('overtaking'), parts: () => [COUNTED,
  ['Which races', 'Grands prix only, every one measured at this circuit from 2018 up to this race.'], ['The average', 'Of the races before this one.'], ['Rain', 'A drop marks a race with a tenth of its laps or more on intermediates or wets.']] })

export const tyresWho = method({ id: 'tyres-who', area: 'Race', card: 'Easier or harder on the tyres', at: at('tyres'), parts: () => [
  ['The figure', "Each stint's time lost per lap of tyre age against the race's rate on the same compound, stints pooled over the season; longer stints count more."],
  ['Reading it', <>Left of the line: easier on the tyres. The soft band behind a bar: the <T k="range">80 % range</T>, from how much the stints scatter; two cars whose bands overlap could be the other way round.</>],
  ['Easiest and hardest', 'Named among those measured in at least half as many races as the one measured most; everyone is in the list.'],
  ['Which races', 'Dry tyres only; races that could not separate tyre wear from fuel are left out.'], ...WEAR] })

export const trafficSeason = method({ id: 'traffic-season', area: 'Race', card: 'Clear air and traffic over the season', at: at('race-story'), parts: () => [
  ['Typical race', "The median over the season's races, so one race stuck in a train does not set the season. A team's race: both cars together."],
  ['Named at the top', 'Only those measured in at least half of the season\'s races; everyone is in the list.'],
  ...traffic.parts({})] })

/** What the chance of winning is worked out from; the same on every card that shows it. */
export const CHANCE: Part[] = [
  ['The chance', 'How often a driver in that position went on to win: the place, the gap to the first, the stops still to come and what one costs at that circuit, the pace of the last ten free laps, the laps left, the place on the grid, qualifying, and how the driver and the car had finished before that race.'],
  ['Learnt from', 'Every Grand Prix since 1996. A race is judged only by earlier seasons, never by its own result; the races of 1996 to 2005 by the other seasons of those ten years. Older races count less.'],
  ['Three laps', 'A favourite, a best and a lowest chance count once they held for three laps, so a round of pit stops is no turn.']]
const tested = ({ said, won }: { said?: number; won?: number }): Part => ['Tested', said != null && won != null
  ? `On races it had not learnt from: of the drivers given about ${said} %, ${won} % won.` : 'On races it had not learnt from: of the drivers given about 70 %, about 70 % have to win, and the same at every other level.']

export const turningPoint = method<{ said: number; won: number }>({ id: 'turning-point', area: 'Race', card: 'Turning point', at: at('race-story'), parts: c => [...CHANCE,
  ['The turn', 'The lap from which the winner stayed the favourite until the flag.'],
  ['The laps that moved it most', 'Neighbouring laps on which one driver’s chance moved the same way, ranked by what was left of the change three laps later. The turn is always among them.'],
  ['The bands', 'Each driver with a chance of 8 % or more at some moment has a band; the others share the grey one. The bands always add up to 100 %.'], tested(c)] })

export const howClose = method({ id: 'how-close', area: 'Race', card: 'How close they came', at: at('race-story'), parts: () => [
  ['The place on the road', 'The highest chance of winning a driver had, once it held for three laps. The winner stands at the flag.'],
  ['Lost wins', 'A driver who was likelier to win than all the others together, and did not. The place is among every such driver since 1996.'], ...CHANCE.slice(0, 2)] })

export const turningSeason = method({ id: 'turning-season', area: 'Race', card: 'Turning point, race by race', at: at('race-story'), parts: () => [
  ['The bars', 'Every race from the start to the flag. The colour is the favourite: the driver most likely to win at that moment.'],
  ['The turn', 'The lap from which the winner stayed the favourite. A race without a white mark had its winner as the favourite from the start.'],
  ['Biggest surprise', 'The winner with the lowest chance at the start.'], ['Biggest lost win', 'The highest chance of a driver who did not win.'], ...CHANCE] })
