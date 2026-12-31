import { T } from '../ui/Term'
import { method } from './method'
import { CHANCE } from './race'

export const raceResult = method({ id: 'race-result', area: 'History', card: 'From the grid to the flag', at: '/history/seasons', parts: () => [
  ['The lines', 'From the place on the grid to the place in the classification, in the colour of the car. Dotted: a car that is not in the classification.'],
  ['Behind the winner', 'The time behind the winner at the flag, drawn to scale. A car one lap or more down has a full bar, because its time belongs to another lap.'],
  ['Places', 'The place on the grid against the place at the flag. A car from the pit lane counts as starting last.'],
  ['Did not finish', 'A car that stopped after nine tenths of the race can still be classified: its reason stands beside the laps it was down.'],
  ['Shared cars', 'Until 1957 drivers could take over a teammate\'s car. They share one row, with the points of each.']] })

export const otherPoints = method({ id: 'points-systems', area: 'History', card: 'Titles under other points systems', at: '/history/seasons', parts: () => [
  ['The idea', "The same race results, scored with another era's rules. The era a season belongs to is never re-scored: it is the championship as it was."],
  ['Points', '2010 to today 25-18-15-12-10-8-6-4-2-1; 2003 to 2009 10-8-6-5-4-3-2-1; 1991 to 2002 10-6-4-3-2-1; 1961 to 1990 9-6-4-3-2-1; 1950 to 1959 8-6-4-3-2 and one for the fastest lap (split when shared). 1960 had its own: 8-6-4-3-2-1.'],
  ['Results that count', "Every race from 1991 on. Before that only a driver's best results did, and how many depended on the calendar: for 1961 to 1990 the best 11 of 16 (its rule from 1981), for 1950 to 1959 the best 5 of 8 (its rule in 1956 and 1957). A longer or shorter season counts the same share of its races, to the nearest one."],
  ['Places', 'Each finisher has the place he was paid for on the day, so a disqualified car\'s empty place stays empty and a car that could not score does not.'],
  ['Shared cars', 'Until 1957 the drivers who shared a car split its points. From 1958 such a car scored for nobody, so under the later systems it does not.'],
  ['Shortened races', "A race paid at half points stays at half; today's rules give it their own reduced points for the distance run. Double points (the 2014 finale) count once."],
  ['Sprints', 'Only the seasons that had them count them, in their own era.'],
  ['Level on points', 'The driver with more wins is ahead, then more second places, and so on.']] })

export const circuitMap = method({ id: 'circuit-map', area: 'History', card: 'The map of a circuit', at: '/history/circuits', parts: () => [
  ['The road', "Drawn from the cars' positions on the quickest qualifying laps, in the colour of their speed."],
  ['Heights', 'The middle of all measured laps of one qualifying session, smoothed over 70 m. Drawn larger than they are, so that hills can be seen; the line under the map says how much.'],
  ['No heights', 'Circuits without timing data (it starts in 2018) are shown as an outline or a drawing.']] })

export const circuitYears = method({ id: 'circuit-years', area: 'History', card: 'How the circuit changed, and who won on it', at: '/history/circuits', parts: () => [
  ['Layouts', "Before 2018 they are F1DB's; from 2018 they are our own, checked against Formula 1's official maps, so 2018 starts a layout of its own also where the track did not change. Drawings from F1DB (CC BY 4.0)."],
  ['Bands', 'From a layout to the races on it. A layout that was left and used again has more than one.'],
  ['A tile', "A race and its winner in the colour of the team. Two races in a year share the year's place; a car that drivers shared has all their names."],
  ['Won from pole', 'The winner is the driver credited with pole position. Counted over the races whose pole is known.']] })

export const closestGrids = method({ id: 'closest-grids', area: 'History', card: 'The closest grids', at: '/history/seasons', parts: () => [
  ['A team\'s gap', <>How far the team's quicker driver was behind the quickest team at each Grand Prix, in % of lap time: the best lap in qualifying, or <T k="racePace">race pace</T>. The season's figure is the middle Grand Prix, so one odd weekend hardly counts.</>],
  ['Counted', "Teams measured in at least half of the season's Grand Prix."],
  ['The order', 'Seasons are ranked by the gap of the middle team to the quickest one. With an even number of teams it lies halfway between the two in the middle. "Last team" ranks them by the slowest team instead.'],
  ['Could be', <>The <T k="range">80 % range</T> of the place, from drawing the Grand Prix of every season again 1,000 times.</>],
  ['Seconds', 'What the gap is worth on a lap of 80 seconds.'],
  ['Same figures as', 'The team pace in "How close the field was" on the Champions page.']] })

export const careerYears = method({ id: 'career-years', area: 'History', card: 'Their career, year by year', at: '/history/drivers', parts: () => [
  ['Speed', <>The driver's <T k="skill">skill</T> in each season against the average driver of that season, in % of lap time. The car is taken out, mostly by the gap to teammates in the same car.</>],
  ['A season', 'Needs five counted comparisons with a teammate. It is judged by everything up to its end and nothing after it: the average over the races started, with the form the driver was in at each. Nothing is assumed about age.'],
  ['The best three seasons', 'Three measured seasons in a row (one may be missing) with the highest average, seasons with more comparisons counting more. The same seasons as in "The fastest drivers": they are chosen looking back over the whole career, later seasons included, so they can differ a little from the highest part of the line.'],
  ['Could be', <>Where the best three seasons lie in 1,000 draws of all the figures together: the <T k="range">80 % range</T>.</>],
  ['Year in F1', 'Counted from the season of the first start, also through seasons away.'],
  ['A typical career', 'Every driver with four measured seasons or more, each compared only with themselves in other years. The line is the average of those drivers, who are a little quicker than the whole field.'],
  ['On Across eras', '"How quick they were, year by year" shows the same speeds from 1996 on.']] })

export const careerStarts = method({ id: 'career-starts', area: 'History', card: 'Every start of a career', at: '/history/drivers', parts: () => [
  ['A start', 'Counted as the official records do: the car stood on the grid, or at the end of the pit lane, for the start. Stopping on the formation lap is not a start, and neither is a first start that was cancelled and run again without the driver. Taking over another driver\'s car during the race, as in the 1950s, is one.'],
  ['A tile', 'One Grand Prix the driver started, in the colour of the car that day. Points: a finish in the points as they were given that year. Did not finish: the car stopped and has no place in the classification, also when its fastest lap brought a point.'],
  ['Order', 'By result: the best at the bottom of each season. In race order: the first race at the bottom.'],
  ['The figures', 'They follow the seasons chosen at the top; the other seasons are drawn faint. The percentages are of the starts.'],
  ['From the grid', 'Wins out of the starts from that place. Third or lower includes the pit lane.'],
  ['The quickest car', "The car's pace against the other cars of the season, as in the card about their cars. The view chosen at the top applies: qualifying or race, the car alone or the team as driven."]] })

export const championsWall = method({ id: 'champions-wall', area: 'History', card: 'Every champion, and every run of titles', at: '/history/seasons', parts: () => [
  ['A block', 'Titles in a row by one driver in one team, in the colour of the team of the last race of the season. The strip below: the same for constructors.'],
  ['In a row', 'Counted over the years whatever the team, so a run goes on when the champion changes teams or the decade ends.'],
  ['Points', "As counted for the title under that season's rules, so dropped results are not in them."],
  ['A season still running', 'Shows who leads, paler, until the title is decided.'],
  ['Constructors', 'Their championship began in 1958.']] })

export const raceByRace = method({ id: 'race-by-race', area: 'History', card: 'A season, race by race', at: '/history/seasons', parts: () => [
  ['The bar', 'Grands Prix won, without sprints. Until 1957 two drivers could share a car: a shared win counts for both.'],
  ['Pole', 'The driver credited with pole position. In 2022 on sprint weekends that is the quickest in qualifying.'],
  ['Fastest lap', 'Before 2004 from F1DB (CC BY 4.0). When several drivers set the same time, the first of them.'],
  ['S', 'A weekend with a sprint.']] })

export const careers = method({ id: 'careers', area: 'History', card: 'Careers, season by season', at: '/history/drivers', parts: () => [
  ['A bar', 'One season. Its height is the share of that season\'s Grands Prix won, so a season of seven races and one of twenty-four compare fairly. The shortest bar: raced, did not win. No bar: did not race.'],
  ['Colour', 'The team of that season; for an engine the maker, for a nation one colour.'],
  ['The gold line', "Champion that season: the drivers' title, for a constructor the constructors' title. An engine has it when the champion's car had it in the champion's last race of the season; the constructors' titles it powered are in the note of each season."],
  ['Engines', 'By the company that built the engine, not the name it raced under.'],
  ['Nations', "By the drivers' nationality."],
  ['Poles', 'The car that started from grid position 1.'],
  ['A shared win', 'Until 1957 two drivers could share a car: the win counts once, and both are named.']] })

export const engineReliability = method({ id: 'reliability-history', area: 'History', card: 'How often cars broke down', at: '/history/engines', parts: () => [
  ['What counts', 'A car that stopped because something on it failed, also when it was still classified, and one that failed before the start. Crashes, punctures, running out of fuel and an ill driver do not count. A car that drivers shared is one car.'],
  ['The share', 'Breakdowns over starts, in Grands Prix only.'],
  ['Engine makers', 'An engine counts for the company that built it, whatever name it was entered under. The five makers with the most starts can be chosen, those still racing first.'],
  ['Engine only', "Starts for each failure of the engine, the turbo or the hybrid system. Cooling, fuel and electrical failures are not in it: they can be the team's work."],
  ['Runs', 'Every start of every car with that engine, over races in a row in which none of them had an engine failure.'],
  ['Older seasons', 'The causes are as recorded at the time, and early records are shorter: "Engine" can cover what would now be named a leak or an ignition fault.']] })

export const myGarage = method({ id: 'my-garage', area: 'History', card: 'My garage', at: '/garage', parts: () => [
  ['Points of a weekend', 'Those of the Grand Prix and of the sprint, as they count for the championship. For a team, all its cars together. The driver and the team are drawn on one scale.'],
  ['The place taken', "The driver's place in the Grand Prix. \"out\": not classified, or stopped on the way."],
  ['Next race', 'Every Grand Prix on the same circuit, whatever the race was called and whichever layout was driven. A team counts each race once, a podium for each of its cars, and shows the place of its best car.'],
  ['Wins and titles', 'Of the whole career, or of the team since it first raced under this name. Teams have had a championship since 1958.'],
  ['Marks', 'Switched on, every row about your driver or your team carries a wash of their colour. It changes no figure and no order.']] })

export const recordSkyline = method({ id: 'records', area: 'History', card: 'One record through the years', at: '/history/records/drivers', parts: () => [
  ['Who holds it', 'A record is taken by beating it. Someone who only equals it stands behind the one who got there first; in the same race the better place decides.'],
  ['The careers', 'Each filled shape is the career of someone who held the record, race by race, in the colour of the team they won most with. The thin lines are the others.'],
  ['Counting', 'Every Grand Prix of the championship since 1950, the Indianapolis 500 of 1950 to 1960 among them. Starts are counted as the official records count them; sprints have a record of their own and add only their points.'],
  ['Points', 'As they were scored at the time, with the dropped results of older seasons counted.'],
  ['In a row', 'At every race of the championship: a race missed ends a run.'],
  ['Without a win', 'Belongs to those who have none so far. A first win takes a driver out, and the record goes back to the next one.'],
  ['Racing', 'Started a race of the latest season.']] })

export const recordAges = method({ id: 'records-ages', area: 'History', card: 'Youngest and oldest', at: '/history/records/drivers', parts: () => [
  ['The age', 'From the date of birth to the day of the race. A title is dated to the last race of its season, also when it was decided earlier.'],
  ['The dots', 'Every driver who did it, at the age of the first time. The oldest named here is the oldest at a first time; the oldest ever to do it has a record of their own among the tiles.'],
  ['Pole', 'The driver who started from the first place on the grid.']] })

export const recordQuickest = method({ id: 'records-quickest', area: 'History', card: 'Fewest starts', at: '/history/records/drivers', parts: () => [
  ['The thick line', 'For every number, the career that got there in the fewest starts. Its colour changes where another career was quicker to the next number.'],
  ['The thin lines', 'Those careers in full, and the ones with the highest totals.'],
  ['Points', 'Finishes in the points, not points: a win has been worth between 8 and 25, so points of different years cannot be laid side by side.'],
  ['Teams, engines and nations', 'Counted in races with at least one car, and every car adds: two podiums in one race count twice.']] })

export const recordWall = method({ id: 'records-all', area: 'History', card: 'Every record', at: '/history/records/drivers', parts: () => [
  ['When they change', 'All records are worked out again after every race, from the same results as the rest of the site.'],
  ['The second source', "The drivers' records are worked out a second time with the results of another source. Where the holder or the figure is not the same, the tile carries a “!”."],
  ['The shape', 'How the record rose, from its first holder to today, in the colours of its holders.'],
  ['One season, one circuit', 'The season so far counts too. A circuit is the place, whatever the race was called; layouts are not told apart.'],
  ['Next one close', 'The record that would fall first if the drivers behind its holder go on as in their last 24 starts.']] })

export const strikeClimb = method({ id: 'strike-climb', area: 'History', card: 'The same race of every career', at: '/history/strike-rate', parts: () => [
  ['The line', 'Stands on one race of every career at once, the first, the hundredth or any other, whenever it was run. So a long career is not ahead only because it was long.'],
  ['The filled shapes', 'What each driver had done by every start. After the line they are paler.'],
  ['Counting', 'Starts are counted as the official records count them, at every Grand Prix of the championship since 1950. Sprints are left out.'],
  ['The place', 'Among the drivers picked who started that often. When two are equal, the one who got there in fewer starts is ahead.'],
  ['Most of anyone', 'For every number of races, the driver who had done it most by then, among all who started at least that often. One who only equals the leader stands behind; of two who are equal at the same start, the earlier career.'],
  ['Colours', 'A driver has the colour of their last team, or a shade of it when two would look the same. The strips show the teams of the whole career.']] })

export const strikeWays = method({ id: 'strike-ways', area: 'History', card: 'Three ways to count', at: '/history/strike-rate', parts: () => [
  ['In total', 'Over the whole career. It favours long careers.'],
  ['Share of starts', 'How many of the starts brought it. It can fall again in the last years of a career.'],
  ['After as many races', 'What each had done by the race the line above stands on. A career that ended before is shown paler, with all it had.'],
  ['Poles', 'Belong to the driver credited with pole position, also when they then did not start the race.'],
  ['The columns', 'Each stat has its own scale: the highest column is the best of the drivers picked.']] })

export const strikeField = method<{ from: number }>({ id: 'strike-field', area: 'History', card: 'How long, and how often', at: '/history/strike-rate', parts: ({ from }) => [
  ['The field', 'Every dot and car is a career: to the right the longer ones, up those that did it in a larger share of their starts.'],
  ['The ranking', `By the share of the starts, for drivers with ${from ?? 'enough'} starts or more. When two are equal, the one with the larger share of podiums is ahead, then of finishes in the points, then the longer career.`],
  ['Colours', 'The team the driver won most with; without a win, the one they started most for.'],
  ['Who has a name', 'The driver picked, those of the climb, the highest shares and the longest careers, where there is room.']] })

export const comebacks = method<{ said: number; won: number; races: number }>({ id: 'comebacks', area: 'History', card: 'Comebacks and lost wins', at: '/history/comebacks', parts: c => [
  ['Comebacks', 'Every winner by the lowest chance of the race. The lower it was, the bigger the comeback.'],
  ['Lost wins', 'Every driver who did not win although they were given at least 50 %, by the highest chance.'], ...CHANCE,
  ['Tested', c.said != null && c.won != null ? `On ${c.races} races, each judged only by others: of the drivers given about ${c.said} %, ${c.won} % won.` : 'Every race is judged only by others: of the drivers given about 70 %, about 70 % have to win.']] })

export const rewatch = method<{ races: number }>({ id: 'rewatch', area: 'History', card: 'Races worth watching', at: '/history/records/rewatch', parts: () => [
  ['Every part', 'Is compared with every other race since 1996: a bar at 90 % means that nine of ten races had less of it. So laps, chances and seconds can be added without one of them counting more for its unit.'],
  ['Thrillers', 'How open the race was in its last third (35 %) and overall (20 %), how often the favourite changed (20 %) and how small the winner’s chance once was (25 %). The end counts most, because that is what one stays for.'],
  ['Comebacks', 'Races won from a chance of 10 % or less, or in which one driver beat 15 cars or more that had been ahead. By the winner’s lowest chance (60 %) and that drive through the field (40 %). Cars that went out are not counted: nobody drove past them.'],
  ['Masterclass', 'Races whose winner was quicker than everyone, the teammate too, by 20 seconds or more over the distance, about one stop in the pits, and still quicker than the next driver in the last third. By that lead (60 %), the laps quicker than everybody else’s (20 %) and the lead in the last third (20 %).'],
  ['Pure pace', 'Every lap against the middle of the field on the same lap, so that fuel and the state of the track count for nobody. The first lap, slow laps behind a safety car or in a downpour, and laps into and out of the pits are left out.'],
  ['The chances', 'Those of Comebacks and of the turning point: worked out after every lap from what was known by then.']] })

export const rewatchAll = method<{ races: number }>({ id: 'rewatch-all', area: 'History', card: 'Every race as a tile', at: '/history/records/rewatch', parts: c => [
  ['The colour', `The best place a race has in one of the three lists, so that a great comeback or a masterclass counts as much as a thriller. The best tenth of the ${c.races ?? ''} races is purple.`.replace('  ', ' ')],
  ['Open to the end', 'On a lap of the last tenth of the race nobody had half a chance to win.'],
  ['Rain', 'Races recorded as wet, for all or a part of the distance.'],
  ['Races left out', 'Belgium 2021: it ran no full lap at racing speed.']] })

export const whenDecided = method({ id: 'when-decided', area: 'History', card: 'When the races were decided', at: '/history/comebacks', parts: () => [
  ['A dot', 'One race, at the lap from which its winner stayed the favourite. At the foot: the favourite from the start won. From left to right through the season.'],
  ['A column', 'Up to the middle race of the season: half of the races had turned before, half after.'],
  ['Its colour', 'The team with the most wins; of two teams level on wins, the one with more second places.']] })
