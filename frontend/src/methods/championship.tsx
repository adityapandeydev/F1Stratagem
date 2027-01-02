import { method } from './method'

export const titleLeader = method({ id: 'title-leader', area: 'Championship', card: 'The leader', at: '/championship', parts: () => [
  ['Who can still win it', "Those who would have at least the leader's points of today by winning every race and sprint still to come. Level on points, the wins decide. One name left: the title is decided."],
  ['Points left', 'The most one driver can still score: a win in every race and sprint, with the point for the fastest lap in the seasons that gave one. For a team, first and second place with its two cars. A race cut short is not known beforehand.'],
  ['Since 1991', "Before that only a driver's best results counted, so it is not worked out for those seasons."],
  ['Every race', 'The place in the classification, for a team that of its better car. ×: did not finish.']] })

export const titleGraph = method({ id: 'title-graph', area: 'Championship', card: 'The championship race', at: '/championship', parts: () => [
  ['Points, gap, position', 'The official standings after every round. A line is as thick as the weekend brought points, and the space between first and second is the lead.'],
  ['Together', 'The order, the gaps and the weekends in one drawing. The leader is on top. A ribbon is as thick as the weekend brought points, and the space between two ribbons is the points between them, on one scale for the whole season. A gold dot is a win.'],
  ['One race', 'Point at a race, or use the arrow keys, and the standings on the right turn back to that day.']] })

const LUCK = '/season/without-luck'
export const luckStandings = method({ id: 'luck-standings', area: 'Championship', card: 'The title without luck', at: LUCK, parts: () => [
  ['The idea', 'The season is scored again with the luck of every car taken out: of all of them, by the same rules. Every race is put in its new order and the points of that season are given again.'],
  ['Breakdowns', 'The car failed: also a tyre that failed and a crash the car caused. It goes on from the place it held while it was still well, and its place at the flag is drawn from what became of cars that ran there, that long before the end. So a lead on lap 10 is worth less than one on the last lap.'],
  ['Qualifying', 'The car failed before a proper lap could be set. The driver starts from one of their own usual places of that season. Starting further up helps, but by less than the places gained. Which qualifyings these were is read from reports, so it is known for some seasons only.'],
  ['Slow stops', 'A green stop that kept the car at least 2 s longer in the pit lane than the usual stop of that race gets the time back. It counts for the places it cost right after it.'],
  ['Safety cars', 'The places it moved, from “Who the safety car moved”. What the teams chose themselves, staying out with a stop still to make, stays in, and so do places won on the restart lap between cars on equal tyres.'],
  ['A breakdown that caused it', 'When a safety car or red flag came out for a car that broke down, and the breakdown never happened, neither did the safety car nor its restart: every place it moved goes back, for everybody.'],
  ['Later in the race', 'A place won back early is partly lost again by the flag. How much of it is kept is learned from how places in real races lasted.'],
  ['2,000 reruns', 'Nobody knows where a car would have finished, so the season is run 2,000 times. The points are the average, the line under the car covers the middle 8 of 10.'],
  ['What stays in', 'Collisions and driver errors, sprints, grid penalties, and points the stewards took. Whoever was put out of the championship stays out of it.'],
  ['From when', 'Breakdowns since 1996. Slow stops and safety cars are measured from 2018; wet races, and safety cars in the first 15 % or the last 5 % of a race, are not.'],
  ['What it is not', 'A forecast, or a rating. Nobody drives differently here, and what teams would have done instead is not known.']] })

export const luckMoments = method({ id: 'luck-moments', area: 'Championship', card: 'The moments that counted most', at: LUCK, parts: () => [
  ['The figure', 'The points this one piece of luck was worth to the driver in that race: + what it cost, − what it gave. For this the race is run again with only that one undone.'],
  ['Which ones', 'The three that cost most and the two that gave most. Where nothing known gave points, as before 2018, the five that cost most.'],
  ['The car', 'Lit: what failed. Nothing is lit when the source only says that the car stopped.']] })

export const luckRaces = method({ id: 'luck-races', area: 'Championship', card: 'Where luck gave and took', at: LUCK, parts: () => [
  ['A field', 'The points of that race without luck, less the real ones, on average over the reruns. Under one point it stays grey.'],
  ['No sign', 'Nothing happened to this driver, but the luck of others is taken out as well: when a car ahead goes on instead of breaking down, everybody behind it loses a place.'],
  ['Season', 'All races together.']] })

export const luckTitles = method({ id: 'luck-titles', area: 'Championship', card: 'The titles without luck', at: LUCK, parts: () => [
  ['Height', 'The share of the 2,000 reruns each of them ends as champion. The one with the most average points stands at the bottom and is the champion here.'],
  ['The strip below', 'The real champions.'],
  ['Before 2018', 'Only breakdowns are known, so those seasons are less complete.'],
  ['Best results only', 'All seasons shown count every race, so nothing is dropped.']] })
