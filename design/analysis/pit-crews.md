# Pit crews and undercuts

How quick and how dependable each crew is, and when an undercut works. Shown under Analysis → Strategies for a season.
Computed by the API (`api/internal/analysis/pitcrews.go`, `pits.go`, `undercuts.go`) from the stored pit stops, undercut
pairs and race penalties, from 2018. A season's page uses only the seasons up to it.

```
GET /api/v1/seasons/{season}/pit-stops   crews (this season's stops, each season since 2018, the share of slow stops) and what a stop cost
GET /api/v1/seasons/{season}/undercuts   each team and race, and the odds since 2018 by gap, by wait and by circuit
```

## A crew's stop

The time is the whole time in the pit lane, entry line to exit line. The time standing still is not in the data. Pit lanes
differ in length, so each stop is measured against the median green-flag stop of its race.

Counted: Grand Prix stops under green. Left out, because their time is not the crew's work:

| Left out | Rule |
|---|---|
| Penalty | a time, drive-through or stop-and-go penalty was served at it: the driver's first stop from the lap the penalty was given |
| Damage | a stop in the first three laps |
| Second car | a team stopping both cars on one lap: the one that took longer |
| Repair | over 10 s more than the typical stop |

A new front wing in an ordinary stop and a car held for traffic cannot be told apart from a slow crew.

- **Typical stop:** the median of a crew's stops.
- **Slow stop:** more than 2 s over the typical stop of its race. Four stops in five lie within 2 s of it, so that much is normal.
  Time lost adds up what the slow ones took over it.
- **Share of slow stops:** over every season since 2018, with Wilson's 80 % range, from 100 stops on. One season has three or
  so per crew, too few to compare crews by. With the share $p$ of $n$ stops and $z = 1.2816$:

  $\displaystyle \frac{p + \frac{z^2}{2n} \pm z\sqrt{\frac{p(1-p)}{n} + \frac{z^2}{4n^2}}}{1 + \frac{z^2}{n}}$

  1.2816 standard deviations either way hold 80 % of a normal distribution. The simpler $p \pm z\sqrt{p(1-p)/n}$ goes wrong for a rare
  thing like a slow stop: it can fall below zero, and for a crew without one it would claim to be certain.
- **A crew** keeps its record when its team changes name (`crewNow`, checked against f1data's `config/team-lineage.json`).

## Undercut odds

The pairs are those of the undercut job: two cars within 3 s, the other stopping one to five laps later, all laps green, no long
stops. Pairs in which a car served a penalty at its stop are left out here and in every undercut figure of the site. An
undercut worked when the car that was behind came out ahead.

Counted since 2018 by the gap (half seconds), by the laps the other car stayed out, and by circuit (from 10 undercuts, with the
80 % range). It is a count of what happened, not a forecast: teams try an undercut when they expect it to work.

## Penalties in the other pit figures

What a stop cost (per race and per crew) leaves out long stops and stops with a penalty served. The list of a race's stops
keeps them and names them.
