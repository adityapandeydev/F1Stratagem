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

export const pointsFlow = method({ id: 'points-flow', area: 'Championship', card: 'Where every point went', at: '/championship', parts: () => [
  ['The bands', 'The points of every race and sprint so far, from the nation of the driver to the driver, the team and the maker of the engine in the car. The taller, the more points; the smallest are drawn a little taller so their names fit.'],
  ['Results, not the table', 'They are the points of the results. Until 1990 the championship counted only a driver\'s best results, until 1978 only the first car of a team, and a team can be excluded: the note on the card names whoever has another total in the championship.'],
  ['Colours', 'A driver and a team in the colour of the team, an engine in that of its best team.']] })
