import { T } from '../ui/Term'
import { method } from './method'

export const laps = method<{ mini: number }>({ id: 'lap-explorer', area: 'Lap explorer', card: 'Lap explorer', at: '/laps', parts: c => [
  ['The laps', "Each lap is the car's own telemetry (speed, throttle, brake, gear) and position feed, laid every 10 m on its session's reference lap (the median of the five quickest drivers' laps), so the laps line up metre by metre. A lap of another session is scaled to the first lap's reference; the references differ by a few metres."],
  ['Quickest lap', <>The driver's <T k="measured">measured lap</T>. A run's lap: the quickest lap of one run from the pits, marked when another car was within 2 s ahead.</>],
  ['Race and sprint laps (2025 on)', "Every lap with car telemetry, with the running position at the end of the lap, the tyres and their age, pit stops and the track status. A race's first lap starts from the grid, so it is timed from before the line."],
  ['Wet laps', 'They can be ridden like any other, but the site compares corner speeds in the dry only.'],
  ['Gap', 'How much later a lap reached each point than the first lap.'],
  ['Mini-sectors', `${c.mini ?? 'Equal'} equal stretches of the lap, each in the colour of the lap that was quickest through it.`],
  ['Sectors', 'The official sector lines where the measured laps crossed them; times from telemetry, so they can differ from the official ones by a few hundredths.'],
  ['3D', "The height of the track comes from the cars' position feed (its vertical axis, in metres), smoothed over about 50 m and drawn exaggerated so the climbs show; the stated range is the real one."],
  ['Brake', 'On or off as the feed gives it, not a pressure.']] })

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

export const venueClimate = method({ id: 'calendar-climate', area: 'Calendar', card: 'Build your own: climate of a venue', at: '/calendar/build', parts: () => [
  ['The weather', 'Every day at the circuit from 1996 to 2025, from a weather model run over past observations. It describes an area of several kilometres, not the track itself, and by the sea it can read cooler than the land.'],
  ['The weekend', 'Friday to Sunday of that weekend in each of the 30 years.'],
  ['Blocked', 'Snow (0.5 cm or more) or a day that stays at 3 °C or below, in at least 30 % of the years.'],
  ['Heat warning', 'A day with a heat index of 31 °C or more in at least half of the years (the level of the FIA\'s driver heat rule), or of 40 °C or more in the shade in at least 30 %. The heat index counts humidity: it comes from the day\'s top temperature and its mean dew point.'],
  ['Rain', 'The share of days with 1 mm or more, within 10 days of the Sunday.'],
  ['Source', 'Open-Meteo (CC BY 4.0).']] })

export const weekendRain = method({ id: 'weekend-rain', area: 'Weekend', card: 'Rain', at: '/', parts: () => [
  ['Long before', 'How often it rains there at that time of year: the share of days from 1996 to 2025 with 1 mm or more, within 10 days of the race.'],
  ['From a week before', "The forecast's highest hourly chance of rain during the session: the race until the weekend starts, then the session running or next. Fetched again every hour."],
  ['During a session', 'Whether it is raining comes from the timing feed, which says yes or no and gives no chance.'],
  ['Source', 'Open-Meteo (CC BY 4.0).']] })
