# Dominant cars

The best car of every finished season since 1950 with its drivers taken out, how far ahead of the others it was, and the season
Grand Prix by Grand Prix. Shown under Analysis → Car → Dominant cars.

The analysis job `cars.dominant` (`services/analysis/src/dominant_cars.rs`) writes one output as of the last finished season into
`analysis.dominant_seasons`, `dominant_cars` and `dominant_races`. The API (`api/internal/analysis/dominant_cars.go`) adds names,
titles, reigns and the figures above the season's chart:

```
GET /api/v1/dominant-cars
GET /api/v1/seasons/{season}/dominant-car?session=both|qualifying|race
```

## The car's pace

| Seasons | Qualifying | Race |
|---|---|---|
| 1950-1995 | best times | average lap of the finish; a lapped car half a lap further than counted |
| 1996-2017 | car-only, not 2003-2005 (race fuel, running order) | lap times, drivers taken out as in [champions](champions.md) |
| from 2018 | [car-only qualifying pace](qualifying-pace.md) | [car-only race pace](car-only-race-pace.md) |

Each driver's skill, known from teammates, is taken out. A season with too few linked drivers uses that session as driven and is
marked. The Indianapolis 500 is left out.

## A season's figure

- **Session.** The median over the Grands Prix of a car's distance ahead of the middle car, divided by the usual gap between two
  teammates (median pair of the five seasons around it). Written 1x: one such gap.
- **Uncertainty.** The distance is drawn towards the middle by how unsure it is against how far apart cars usually are.
- **Season.** Qualifying and race count the same. A car needs both, each from at least half of the Grands Prix.
- **Lead.** To the second best car and to the middle car. The lead in one session is over the best other car there.
- **Range.** 80 % of 1,000 draws of the season's Grands Prix; the chance of being the best car is its share of the draws.

## Grand Prix by Grand Prix

- **Weekend.** The same distances of one weekend, not drawn towards the middle, behind that weekend's best car.
- **Line.** Each car's distances smoothed with Gaussian weights 1.5 Grands Prix wide, weekends far off weighed down, behind the
  best line.
- **Most alone, beaten.** The best car's clearest weekend and the one it was furthest behind.
- **Biggest climb.** First point of the line to the last, among the cars that end in the front half and have a line over three
  quarters of the season.

## Car and result

Races won and breakdowns are the car's own. "Cars like it usually win" is the average share of races won by the 15 best cars of
other seasons with the closest lead. There is no constructors' title before 1958.
