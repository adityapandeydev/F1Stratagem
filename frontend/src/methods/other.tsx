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
