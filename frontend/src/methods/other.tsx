import { T } from '../ui/Term'
import { method } from './method'

export const ratingsDrive = method({ id: 'ratings', area: 'Ratings', card: 'How a drive is rated', at: '/ratings', parts: () => [
  ['On its own', <>Every Grand Prix is rated from that weekend alone, against what the car allowed. The car's <T k="potential">potential</T> place is one
    plus the drivers in quicker cars, from the car's pace that weekend with its drivers taken out.</>],
  ['The scale', "A win scores 100 and finishing at the car's potential 90, in between in proportion; below the potential, down to 30 for last place."],
  ['Qualifying (14 %)', "His place by the time he set (never the grid) against the car's potential. From the sixth race the car's pace is half this weekend and half its last five races, so two drivers both going out early still count against them."],
  ['Result (14 %)', "His finish among the classified against the potential halfway between his starting grid and the car's place, so a recovery from a grid penalty earns credit and a faster car's retirement does not."],
  ['Race pace (14 %)', "His rank on clean laps against the car's; a leader of at least half the race scores at least 90, a winner up to 100 for his margin."],
  ['Racecraft (15 %)', 'The start and every restart scored the same way from where he began them, less 10 for each penalty that was his doing.'],
  ['Consistency (15 %)', "The scatter of his laps at racing speed (not the start, in- and out-laps or laps under the safety car), with each run's drift from fuel and tyres taken out, against the field's."],
  ['Overtaking (14 %)', '75, and 6 for each pass on track (more for a quicker car, less for a slower one), less for battles without a pass.'],
  ['Defending (14 %)', '75, and more for every lap with a car within a second behind, a close finish held; less 8 for each pass lost.'],
  ['Nothing to measure', 'A category with nothing to measure (no qualifying time, a wet race, never in a battle) shows a dash and its weight is shared by the others.'],
  ['The season', 'A driver who did not finish is not rated and the race does not count in his season. The season is the plain mean of his rated races.'],
  ['Fixed', "Fixed arithmetic: the same data always give the same score. It assumes a driver's skill carries over between cars."]] })

export const ratingsPair = method({ id: 'ratings-pair', area: 'Ratings', card: 'Head to head', at: '/ratings', parts: () => [
  ['The ratings', "As on the rest of the page: every Grand Prix rates what a driver did with that car that weekend, so two cars can be compared."],
  ['Every rated race', "Each driver's whole season, so one's retirement never hides the other's drive."],
  ['Both finished', 'Only the Grands Prix in which both were rated. The record always counts those.'],
  ['Categories', 'A category counts for a race when both had something to measure there; figures equal as shown are level. Bars run from 30 (last place) to 100.']] })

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
