import { T } from '../ui/Term'
import { method } from './method'

export const laps = method({ id: 'lap-explorer', area: 'Lap explorer', card: 'Lap explorer', at: '/laps', parts: () => [
  ['The laps', "Each lap is the car's own telemetry (speed, throttle, brake, gear) and position feed, laid every 10 m on its session's reference lap (the median of the five quickest drivers' laps), so the laps line up metre by metre. A lap of another session is scaled to the first lap's reference; the references differ by a few metres."],
  ['Time along the lap', 'The feed gives a car\'s position about four times a second and not evenly. So each lap runs at its measured speed, and the positions only bend it, by the smoothest curve through their differences. Checked against the official sector times, that leaves a few hundredths of a second of error.'],
  ['Quickest lap', <>The driver's <T k="measured">measured lap</T>. A run's lap: the quickest lap of one run from the pits, marked when another car was within 2 s ahead.</>],
  ['Race and sprint laps (2025 on)', "Every lap with car telemetry, with the running position at the end of the lap, the tyres and their age, pit stops and the track status. A race's first lap starts from the grid, so it is timed from before the line."],
  ['Wet laps', 'They can be ridden like any other, but the site compares corner speeds in the dry only.'],
  ['Gap', 'How much later a lap reached each point than the first lap.'],
  ['Turn by turn', 'The lap is cut half way between every two turns. Each stretch has the colour of the lap that was quickest through it; the figure is how much it gained there on the next one.'],
  ['The picture', "The road is the circuit's measured outline. Riding along in 3D, the line under each car has the colour of what is chosen above, and is red where the car brakes. Over the whole lap in 3D and in 2D the light beside the road is the speed: the higher the wall or the wider the band, the faster the car. A third lap is a line on the first one's side. Which side of the road a car drives on says nothing: the feed does not place a car across the road, so in 3D all cars follow one calculated line, the one that bends least."],
  ['Ghost car', "Two laps driven at the same moment on the same line. You ride with one car; the other is see-through and can drive through yours. The gap is the distance along the lap and the time between them. The coloured lines across the road are where each of them starts to brake for the next turn."],
  ['The surroundings in 3D', "Real, from OpenStreetMap: buildings, grandstands, roads, gravel, water, woods and walls, as far as volunteers have mapped them. The shape of the land comes from public height data and the width of the road from measurements of racing circuits, from the map, or is a usual width where neither has one. Filled in by us: rails and fences where none is mapped, kerbs, the look of the buildings, the kind of tree and the spectators. The sun stands where it stood at that circuit on that date, in the middle of the afternoon or, at evening races, at dusk; races under floodlights are drawn at night; a wet session has a wet road. All cars are one model of our own in the team's colour."],
  ['A frozen corner', 'One car every 0.3 s. All laps enter the stretch of the turn at the same moment, so the distance between the cars on the way out is what this turn alone gave.'],
  ['Why a turn was won', 'The first of these that holds: no braking at all, never leaving the throttle, braking at least 10 m later, a higher speed at the slowest point, back on the throttle at least 10 m earlier.'],
  ['Sectors', 'The official sector lines where the measured laps crossed them; times from telemetry, so they can differ from the official ones by a few hundredths.'],
  ['Height', "The height of the track comes from the cars' position feed (its vertical axis, in metres), smoothed over about 40 m. The 3D picture draws it as it is, and the land around it is moved to meet the road."],
  ['Brake', 'On or off as the feed gives it, not a pressure, and known every 10 m: braking points are to the nearest 10 m. Where the feed loses the brake for up to 30 m and the driver is not back on the throttle, it is one braking.'],
  ['2D or 3D', 'Both show the same. The page starts in 3D when the device draws it on its graphics chip and goes to 2D when that does not run smoothly; your own choice is remembered.']] })

export const newParts = method({ id: 'new-parts', area: 'Car', card: 'What was new on the cars', at: '/community', parts: () => [
  ['Where it comes from', 'The list each team hands to the FIA before a Grand Prix. It has to name what is new on the car and why, in its own words.'],
  ['The figure', 'For all teams: how many of them changed that part. For one team: how many parts it declared there.'],
  ['The colour', 'The reason most often given for it: performance, this circuit only, or reliability.'],
  ['The places', 'Teams name one part in several ways; the first part named decides where it is drawn. Mirrors, exhausts and crash structures have no place of their own.'],
  ['What it does not say', 'How much quicker a part made the car, or parts a team did not have to declare.']] })

export const calendarList = method({ id: 'calendar-list', area: 'Calendar', card: 'The season, weekend by weekend', at: '/calendar', parts: () => [
  ['Cancelled', 'A weekend that never got results while a later race of the season did, or that left the schedule and its date passed.'],
  ['Added', 'Weekends that joined after the calendar was first published.'],
  ['Under lights', "The race (about 1 h 45 min from its start) ends after local sunset, worked out from the circuit's position and the race date."],
  ['Dates', 'The race days.']] })

export const calendarTravel = method({ id: 'calendar-travel', area: 'Calendar', card: 'This calendar: travel', at: '/calendar', parts: () => [
  ['Travel', "The great-circle distance between consecutive venues, the shortest way over the Earth's surface; freight and people travel further."],
  ['Back-to-back', 'Two races on consecutive weekends; a triple-header is three in a row.'],
  ['Regions', 'Europe (with Baku, Istanbul and Sochi), the Middle East, Asia and Oceania, the Americas and Africa.'],
  ['Map', 'Land outline: Natural Earth (public domain).']] })

export const calendarRoute = method({ id: 'calendar-route', area: 'Calendar', card: 'Could the season travel less?', at: '/calendar', parts: () => [
  ['Raced', "The great-circle distance between consecutive races, cancelled weekends left out; races still to come as planned."],
  ['Shortest order', "The same venues in the order that travels least, from the builder's route search: it tries every order, dropping one as soon as it cannot beat the best found. When it stops before the end (after 30 seconds), the shortest order shown is at most the gap given above the shortest possible."],
  ['The rules', "The builder's: races from the first weekend of March to the second of December, no venue on a weekend its climate blocks (snow or freezing days), at most three races in a row, two free weekends after a triple, a summer break of four free weekends in July and August. Weekends are spread as evenly as the rules allow."],
  ['Compared', 'Seasons of 16 to 24 races with every venue raced once, as the builder takes them. Since 1970; earlier seasons had fewer races.'],
  ['What it leaves out', 'Contracts, hosting fees, freight by sea, the weather beyond the blocked weekends, and races outside the season the builder allows.']] })

export const calendarBuild = method({ id: 'calendar-build', area: 'Calendar', card: 'Build your own season', at: '/calendar/build', parts: () => [
  ['The weekends', 'A season has the same 42 weekends every year, from the first of March to the second of December. A circuit keeps its weekend; two or three on one weekend take turns, one each year. With twos and threes together the whole pattern repeats after six years.'],
  ['The rules', '16 to 24 races, no circuit twice. At most three races in a row, then two free weekends; after one or two races one. Four free weekends in a row in July and August. At most half the weekends are shared. No race where its weekend had snow or a freezing day in 30 % of the years.'],
  ['Kilometres', 'The shortest way over the Earth from one race to the next. With shared weekends the figure is the mean of the years until the turns repeat.'],
  ['The best order', 'Every order is tried, one dropped as soon as it cannot beat the best found; on long seasons the search stops after two seconds and shortens what it has as far as it can. It also decides who races first on a shared weekend. While races are missing, those placed only change places among their weekends; a whole season keeps its weekends if the best order is allowed on them, else they are spread evenly.'],
  ['Filling the rest', 'The circuits that raced last, in the shares the parts of the world have in the real season. Races already placed stay.'],
  ['A circuit', 'It races on the layout last used there, at the time it last raced.']] })

export const calendarSimulation = method({ id: 'calendar-simulation', area: 'Calendar', card: 'A fan calendar, simulated', at: '/community', parts: () => [
  ['What it says', 'A what-if: the season of a fan calendar with the cars and drivers as they are after the latest real race. It is not a forecast of a real season.'],
  ['How it is simulated', 'After each real race weekend, every circuit is raced 2,000 times on every weekend its climate allows. The same 2,000 seasons stand behind every race: each draws how strong every car and driver is and lets it drift from weekend to weekend. Any calendar is then the sum of its races, season by season.'],
  ['Champion', 'The share of the 2,000 seasons a driver or team ends first. Level on points, the wins decide, then the second places and so on.'],
  ['Points', 'The mark is the average, the bar holds eight seasons in ten. Grands Prix only: 25 points for a win down to 1 for tenth. There are no sprints.'],
  ['Estimated', 'A circuit without a race since 2018 has no measured passing, tyre wear or safety cars. It is raced as an average circuit, on the layout last used there.'],
  ['Weather', 'Rain changes qualifying only, as often as it rains there on that weekend. The race itself is dry.'],
  ['Who it suits', "A team's points against the same cars simulated on the real calendar of the season, without its sprints and as if it had as many races. The simulation alone moves this by a few points: the card says how many."],
  ['When it is decided', 'The first race after which nobody could catch the leader by winning every race left.'],
  ['What it leaves out', 'Upgrades and driver changes during the season, penalties, and how a circuit nobody has raced lately suits one car more than another.']] })

export const venueClimate = method({ id: 'calendar-climate', area: 'Calendar', card: 'Build your own: climate of a venue', at: '/calendar/build', parts: () => [
  ['The weather', 'Every day at the circuit from 1996 to 2025, from a weather model run over past observations. It describes an area of several kilometres, not the track itself, and by the sea it can read cooler than the land.'],
  ['The weekend', 'Friday to Sunday of that weekend in each of the 30 years.'],
  ['Blocked', 'Snow (0.5 cm or more) or a day that stays at 3 °C or below, in at least 30 % of the years.'],
  ['Heat warning', 'A day with a heat index of 31 °C or more in at least half of the years (the level of the FIA\'s driver heat rule), or of 40 °C or more in the shade in at least 30 %. The heat index counts humidity: it comes from the day\'s top temperature and its mean dew point.'],
  ['Rain', 'The share of days with 1 mm or more, within 10 days of the Sunday.'],
  ['Source', 'Open-Meteo (CC BY 4.0).']] })

export const weekendRain = method({ id: 'weekend-rain', area: 'Weekend', card: 'Rain', at: '/', parts: () => [
  ['Long before', 'How often it rains there at that time of year: the share of days from 1996 to 2025 with 1 mm or more, within 10 days of the session.'],
  ['From a week before', "The forecast's highest hourly chance of rain during each session. Fetched again every hour."],
  ['During a session', 'Whether it is raining comes from the timing feed, which says yes or no and gives no chance.'],
  ['Source', 'Open-Meteo (CC BY 4.0).']] })

export const trackFacts = method({ id: 'track-facts', area: 'Weekend', card: 'What this track does to a race', at: '/', parts: () => [
  ['Where the winner started', 'The place on the grid of the winners of the last ten Grands Prix here. A start from the pit lane counts as not known.'],
  ['Passes', "Every pass on track in the races here since 2018, averaged, and its place among the circuits of the last two seasons. Places won in the pits are not passes."],
  ['Safety car', 'The races here since 2018 in which it came out. A virtual safety car alone does not count.'],
  ['A pit stop', 'The time a stop without a safety car usually lost here: the middle of the last three races.'],
  ['Most passes', 'The turns with the most passes on the present layout.'],
  ['Most used tyres', 'The order of tyres the most classified cars used in the latest dry race here, of the last three.']] })

export const raceForecast = method({ id: 'race-forecast', area: 'Weekend', card: 'How the race could end', at: '/', parts: () => [
  ['Where it comes from', "The race is simulated tens of thousands of times, lap by lap: each car's pace, its tyres and stops, overtaking, the start, safety cars and retirements. How strong a car and its driver are is learned from every session before the forecast was made."],
  ['A tower', 'In how many of 100 simulated races the driver ends in that place. A car that retires is placed behind those that finish, as in the official result, so the last places also hold the retirements.'],
  ['Bright', 'The fewest places next to each other that hold 8 of 10 simulated races.'],
  ['Points', 'The chance of a place in the first ten.'],
  ['Out', 'The car does not finish: a failure, an accident or a disqualification. At most moments the figure is nearly the same for everyone: the forecast cannot tell whose car will fail.'],
  ['Dry or rain', 'Two versions, one for a dry race and one for a race in rain. The card opens on the one the weather forecast makes more likely. Before the weekend both are the same.'],
  ['When it is made', 'Before the weekend and again after every session, and once more with the final grid. When the race starts it is frozen and never changed.']] })
export const poleForecast = method({ id: 'pole-forecast', area: 'Weekend', card: 'Who could be fastest in qualifying', at: '/', parts: () => [
  ['The chance', 'Qualifying is simulated tens of thousands of times with what the sessions before it showed. The figure is how often the driver was the quickest.'],
  ['The bands', 'Each band is one driver. Its width is their chance before the weekend and after each session, so it shows who gained. The grey rest is everybody else.'],
  ['Grid penalties', 'This is the fastest driver in qualifying, not pole position. Pole goes to the driver who starts first, so a driver with a grid penalty can be fastest here and start further back.'],
  ['Frozen', 'The last forecast before qualifying starts stays as it was.']] })
export const titleForecast = method({ id: 'title-forecast', area: 'Weekend', card: 'Who becomes champion', at: '/', parts: () => [
  ['The chance', 'From the points as they are, every race and sprint left is simulated thousands of times with the cars as strong as they are now. The figure is how often the driver ended up champion; level on points, the better places decide.'],
  ['And after the race, if', 'The same seasons again, only those in which that driver wins the next race. "With a win" is the same for one driver.'],
  ['One driver far ahead', 'With a chance above 95 % the card shows where every season ends instead of bars: the points today, and the points at the end in 8 of 10 simulated seasons. "28 seasons" means the driver was champion in 28 of all of them.'],
  ['Never 100 %', 'Not before nobody else can reach the leader on points; until then at most ">99.9 %". "<0.1 %" is a driver who can still win on points but does so in hardly any simulated season, or in none.'],
  ['The champion', 'Shown as soon as nobody else can reach the leader on points any more. The ring has one part for each race of the season.'],
  ['When it is made', 'Before each weekend and after each race.'],
  ['What it does not know', 'Upgrades to come, and penalties not yet given.']] })
export const fiveThings = method({ id: 'five-things', area: 'Weekend', card: 'Five things', at: '/', parts: () => [
  ['The five', 'The five rarest of fourteen kinds of finding, the best of each kind in the race: how late it was decided, a fall from pole, places lost or won within a few laps, a climb through the field, an attack held off, a place won in the pits or behind the safety car, pace, time lost in traffic, a long stint, a slow stop, cars that did not finish, and the number of passes. Nobody is in more than two of them.'],
  ['One race in …', 'Of the races so far that can be compared, this one included, so many had something as large or larger. Results, places and chances are compared since 1996; laps, tyres, pit stops and passes since 2018. Without the line, more than half the races had as much.'],
  ['The river', 'The chance of winning after every lap, as on the Turning point card: one colour for each driver, the winner at the foot. All who never had a chance of 2 % are one grey band.'],
  ['The numbers', 'Each stands on the lap it happened on. What is about the whole race has no lap and stands last.'],
  ['Places lost in three laps', 'At least two places, and only on the track: not with a stop, not while the field is slowed, and only by a driver who got to the flag.'],
  ['Places won by a stop', 'What the same stop costs at racing speed is the usual stop of that race. A stop at which a penalty was served is not counted.'],
  ['When it changes', 'After every Grand Prix, once its laps are in. Until the next race it stays.']] })
export const recordReach = method({ id: 'record-reach', area: 'Weekend', card: 'Records within reach', at: '/', parts: () => [
  ['The light', 'The first race where the record can have a new holder: the driver does it at every race from now on, and a holder who still races adds nothing. Sprint wins count only at sprint weekends.'],
  ['The dotted line', "Where it would happen at the driver's average of the last 24 starts. A holder who still adds to the record moves it at their own average. Without a circle at its end: not this season."],
  ['Which records', 'Those that grow race by race: over a career, with one team, at one circuit, in one season and in a row. A record is within reach when it can fall this season and the pace of the driver leads there within two seasons, 48 starts. A record of one season is shown when the pace leads there before its end, a run once it is half as long as the record.'],
  ['One driver a record', 'The one who can take it first.'],
  ['Already this weekend', 'Records that this weekend alone is enough for, also those a holder moves on. The four best known ones are shown, a new holder first; the table has all of them.'],
  ['Not in it', 'Titles, which a season decides and not a race; laps raced, because how many a race will have is not known; ages; and the records of having done something without something else. Points can bring a light, but are not listed for this weekend alone.'],
  ['Who races', 'Everyone who started a race of the latest season, with the team of their latest race. Before a new season its line-ups are not known here: a driver who stops or changes teams leaves the list after the first race.'],
  ['When it changes', 'After every race, once its result is in.']] })

export const weekendStakes = method({ id: 'weekend-stakes', area: 'Weekend', card: 'What the race can change', at: '/', parts: () => [
  ['The bar', "From a driver's points before the weekend to the points with a win; on a sprint weekend with both wins. Once the sprint's official result is published, from the points with the sprint's to the points with a win in the race."],
  ['The mark', "The points at the start of the bar and those the newest race forecast gives the driver on average. A sprint still to come is not in it."],
  ['The figure on the right', 'The points the driver gains in the race on average over the same simulated races.']] })
