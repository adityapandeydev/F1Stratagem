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

