import { method } from './method'

export const otherPoints = method({ id: 'points-systems', area: 'History', card: 'Titles under other points systems', at: '/history/seasons', parts: () => [
  ['The idea', "The same race results, scored with another era's rules. The era a season belongs to is never re-scored: it is the championship as it was."],
  ['Points', '2010 to today 25-18-15-12-10-8-6-4-2-1; 2003 to 2009 10-8-6-5-4-3-2-1; 1991 to 2002 10-6-4-3-2-1; 1961 to 1990 9-6-4-3-2-1; 1950 to 1959 8-6-4-3-2 and one for the fastest lap (split when shared). 1960 had its own: 8-6-4-3-2-1.'],
  ['Results that count', "Every race from 1991 on. Before that only a driver's best results did, and how many depended on the calendar: for 1961 to 1990 the best 11 of 16 (its rule from 1981), for 1950 to 1959 the best 5 of 8 (its rule in 1956 and 1957). A longer or shorter season counts the same share of its races, to the nearest one."],
  ['Places', 'Each finisher has the place he was paid for on the day, so a disqualified car\'s empty place stays empty and a car that could not score does not.'],
  ['Shared cars', 'Until 1957 the drivers who shared a car split its points. From 1958 such a car scored for nobody, so under the later systems it does not.'],
  ['Shortened races', "A race paid at half points stays at half; today's rules give it their own reduced points for the distance run. Double points (the 2014 finale) count once."],
  ['Sprints', 'Only the seasons that had them count them, in their own era.'],
  ['Level on points', 'The driver with more wins is ahead, then more second places, and so on.']] })

export const engineReliability = method({ id: 'reliability-history', area: 'History', card: 'How often cars broke down', at: '/history/engines', parts: () => [
  ['What counts', 'A car that stopped because something on it failed, also when it was still classified, and one that failed before the start. Crashes, punctures, running out of fuel and an ill driver do not count. A car that drivers shared is one car.'],
  ['The share', 'Breakdowns over starts, in Grands Prix only.'],
  ['Engine makers', 'An engine counts for the company that built it, whatever name it was entered under. The five makers with the most starts can be chosen, those still racing first.'],
  ['Engine only', "Starts for each failure of the engine, the turbo or the hybrid system. Cooling, fuel and electrical failures are not in it: they can be the team's work."],
  ['Runs', 'Every start of every car with that engine, over races in a row in which none of them had an engine failure.'],
  ['Older seasons', 'The causes are as recorded at the time, and early records are shorter: "Engine" can cover what would now be named a leak or an ignition fault.']] })
