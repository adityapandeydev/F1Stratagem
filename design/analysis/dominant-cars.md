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
| 1950-1995 | best times, drivers taken out | average lap of the finish, drivers taken out; a lapped car half a lap further than counted |
| 1996-2017 | car-only, not 2003-2005 (race fuel, running order) | lap times, drivers taken out as in [champions](champions.md) |
| from 2018 | [car-only qualifying pace](qualifying-pace.md) | [car-only race pace](car-only-race-pace.md) |

Each driver's skill as known before that weekend ([driver skills](driver-skills.md)) is taken out. A season with too few linked drivers uses that session as driven and is
marked. The Indianapolis 500 is left out.

- **Half a lap.** The finish says how many full laps a lapped car did, not how far it was into the next. That is anything from nothing
  to nearly one lap, half on average.
- **Not 2003-2005 in qualifying.** Each car drove one lap alone, with the fuel for the race on board and on a track that changed with
  the running order, so the time says little of the car's pace.

## A season's figure

- **Session.** The median over the Grands Prix of a car's distance ahead of the middle car, divided by the usual gap between two
  teammates (median of the three seasons before it), then drawn towards the middle by how unsure the session's cars are:

  $\displaystyle a = \frac{m - c}{u} \cdot \frac{s^2}{s^2 + \overline{e^2}}$

  - $c$ is the car's gap to the quickest and $m$ that of the middle car, both in % of a lap; $u$ is the usual gap between two teammates.
    The result is written 1x: one such gap.
  - **Why divided by $u$.** Fields were once much wider than today. Two teammates drive the same car in every year, so the
    gap between them is a measure that means the same in 1955 and in 2025.
  - **Why the middle car.** The quickest car's own rivals may be good or poor; the middle of the field stands still.
  - **Why drawn in.** $s$ is how far apart cars usually are, 1.34 usual gaps in every season (the 257 points of the [driver skill](driver-skills.md#settings)), and $\overline{e^2}$
    the average squared error of the season's cars in that session. The most extreme of many unsure figures is
    usually also the luckiest; the second factor takes about that luck out. Figures without error keep all of their lead.
  - **Why the same factor for every car.** Drawn in each by its own error, a car could be passed by one that was measured slower, only because its
    drivers are known less well.
- **Season.** Qualifying and race count the same: no reason makes a quick lap say more of a car than a quick race. A car needs both,
  each from at least half of the Grands Prix.
- **Lead.** To the second best car and to the middle car. The lead in one session is over the best other car there.
- **Range.** 80 % of 1,000 draws of the season; the chance of being the best car is its share of the draws. In each draw the Grands Prix are drawn
  with replacement, and every driver's skill is moved by as much as it is unsure. It is moved **once for the whole season, in qualifying and race together, and
  together with the drivers it is linked to**: a driver who is better than thought is so at every race of the year, and that car is then worse than
  thought at every race. Drawn anew for each session, such errors would cancel out and the best car would look surer than it is. How the errors of two
  drivers hang together is taken from the Grand Prix nearest the middle of the season that both took part in.

## Grand Prix by Grand Prix

- **Weekend.** The same distances of one weekend, not drawn towards the middle, behind that weekend's best car.
- **Line.** Each car's distances smoothed with Gaussian weights 1.5 Grands Prix wide, weekends far off weighed down, behind the
  best line. A Grand Prix one step away counts $e^{-1/(2 \cdot 1.5^2)} = 0.80$, three steps away 0.14, so the line follows a few
  weekends and not a single one. The width is a judgement.
- **Most alone, beaten.** The best car's clearest weekend and the one it was furthest behind.
- **Biggest climb.** First point of the line to the last, among the cars that end in the front half and have a line over three
  quarters of the season.

## Car and result

Races won and breakdowns are the car's own. "Cars like it usually win" is the average share of races won by the 15 best cars of
other seasons with the closest lead. Fifteen is a judgement: enough for a steady average, few enough to be cars like it. There is no
constructors' title before 1958.
