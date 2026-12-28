# Who developed their car

How each car's race pace moved through a season, against the quickest car. Shown on Analysis, Race pace, the whole season ("Who
developed their car?"), from 2018.

```
GET /api/v1/seasons/{season}/development   every team's first and last third, the change with its range, every race, the parts declared
```

Worked out in the API (`api/internal/analysis/development.go`) from the current published cards; nothing new is stored.

## The figure

1. **Pace.** Two views: the published [car-only race pace](car-only-race-pace.md) and the [team race pace](team-race-pace.md), each
   as the gap to the quickest car of the race, in % of a lap. A team-race that is not published is not used.
2. **Thirds.** The season's measured races in order. The first and the last third are `n / 3` races each, rounded down; the middle
   takes the rest.
3. **Change.** The average gap of the last third less that of the first. Minus: closer to the quickest car. Thirds and not the first
   race against the last, because one circuit can suit a car or not; the middle third is left out, because it holds the change itself.
4. **80 % range.** Student's t with unequal spreads (Welch), from how much the team's gap moves from race to race in each third:

   ```math
   (\bar g_2 - \bar g_1) \pm t \sqrt{\frac{s_1^2}{n_1} + \frac{s_2^2}{n_2}}
   ```

   $\bar g$ is the average gap of a third, $s$ its spread from race to race, $n$ its number of races. The factor $t$ is wider than the
   1.28 of a normal distribution, because a spread measured on six to eight races is itself unsure. The two spreads stay apart because a
   car can be steadier at one end of the season. The change is clear when the range does not reach nought. With no real change, about one
   team in five still comes out clear.

| Case | Shown as |
|---|---|
| Fewer than 4 races with a figure in the first or the last third | no change, with the reason; the third that has enough is still drawn |
| Fewer than 12 races measured in the season | no change for any team yet |
| A race with no measured race pace | in none of the thirds |

**Parts.** The performance parts each team declared to the FIA over the season, from 2024 (the documents start at its second race).

## What the figure does not show

- The reference is the quickest car. When that car stops gaining every other car closes in, and the quickest car itself can only
  stay at nought or fall back.
- The two thirds are driven on different circuits, so a car suited to those of the last third can look improved.
- It gives no verdict on a single package of parts.
