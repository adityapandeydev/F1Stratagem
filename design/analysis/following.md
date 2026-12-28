# How closely they can follow

How much lap time a car loses close behind another, season by season from 2018, and where on the lap it goes. Shown on Analysis,
Overtaking, the season ("How closely can they follow?").

```
GET /api/v1/seasons/{season}/following   every season from 2018 to this one, the loss by gap, where it goes
```

## One race (job `laps.following`, `services/analysis/src/timing/following.rs`)

Grands prix only.

1. **Laps.** The racing laps of the clear-air and traffic measure: green flag, after lap 1, no pit lap, not deleted, accurate, a
   known tyre age, and not the two laps after a safety car, virtual safety car or red flag. Slick tyres only.
2. **Time lost.** The lap's time $t$ less $\hat t$, what the race pace fit gives for that driver, on that lap and those tyres, in clear
   air. In seconds and as % of the race's median racing lap $\tilde t$:

   ```math
   \text{lost} = 100 \cdot \frac{t - \hat t}{\tilde t}
   ```

   Tyres, fuel and the driver are in $\hat t$ already, so what remains is the car ahead. Percent makes a short lap and a long one
   comparable.
3. **Gap.** The smallest gap to the car physically ahead at the three timing lines.
4. **Laps left out.** The car ahead (the last other car over the finish line before him, in-laps aside) lapped slower than the
   driver's clear-air time: he was held up. Or it was over 1.5 % of a lap quicker: it was pulling away. Or the driver's place changed
   between the lap before and the lap after: a pass makes the loss look two to three times larger.
5. **Sums.** Per band of the gap (0-0.5, 0.5-1, 1-1.5, 1.5-2, 2-2.5, 2.5-3 s, and 3-6 s as the far reference): the laps and the
   sum of their time lost.

**Where it goes.** The laps within 1 s are laid on the car traces (speed on distance, as in the envelope). The reference lap is the
median of the race's clear laps (over 2.5 s behind) on lap fractions. Its corners are its lowest speeds at least 15 km/h below the
highest in the 150 m before them, and the lowest within 60 m either side. The kind of corner comes from that lowest speed: slow under
120 km/h, medium 120-200, fast 200 and over. Per lap and corner: the lowest speed within 40 m, as % of the reference's lowest there,
averaged over each kind; and the lap's top speed. Each driver's own clear laps (at least 8 with a trace) give his level, with tyre
age and lap number taken out by least squares. A close lap's figure is its value less that level, clipped to ±10 % and ±40 km/h. A
lap whose speed feed holds one value for over 4 s is not read; a race needs 30 clear laps with a trace.

| Case | Stored as |
|---|---|
| No dry laps the race fit can place (rain) | race not measured, with the reason |
| No car traces in the archive | no corner figures, with the reason |
| Too few clear laps with a readable trace | no corner figures, with the reason |

## A season (API)

- **The figure.** Within 1 s of the car ahead: each race's laps in the bands up to 1 s added up, then the season's total time lost over
  its laps. It needs 3 races and 40 laps. Every lap counts the same, so a race with two close laps does not weigh as much as one with a
  hundred. One second is the distance at which the tow and DRS begin, and most of the loss lies inside it.
- **The range.** 10th to 90th percentile of the same figure over the season's races drawn again with replacement, 2,000 times, with a
  fixed seed, so the same data give the same range. Races are drawn and not laps, because the laps of one race share its circuit and its
  weather.
- **Against the season before.** The difference. It counts as a clear change only when the two ranges do not overlap.
- **No loss from.** The lowest band from which every band further back, up to 3 s, has a range reaching nought.
- **By gap.** The picked season, and the seasons of each set of rules before it (2018-2021, 2022-2025, 2026 on).
- **Where it goes.** The picked season and the one before. A kind of corner, or the top speed, needs 8 races.

The tow and DRS (from 2026 the overtake mode) are part of every figure: it is what following costs once they are counted. Teams
are not ranked: a team's figure follows how quick its car is, not how well it follows.
