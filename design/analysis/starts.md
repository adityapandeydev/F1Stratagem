# Starts

How quickly each car got away from the grid, at every standing start of a Grand Prix or sprint from 2020. Shown on Analysis,
Overtaking: the season ("Who gets away best") and one race ("Who got away best").

```
GET /api/v1/events/{event}/starts[?session=sprint]   every car's launch at one start
GET /api/v1/seasons/{season}/starts                  every driver's and team's usual launch over the Grand Prix
```

## The launch (job `races.starts`, `services/analysis/src/timing/starts.rs`)

1. The start is the last moment the session status reads "Started" before the cars finish lap 1.
2. A car's slot is the middle of its positions from 5 s to 0.5 s before it. From there, its distance from the slot is read from the
   position feed: about four samples a second, to a decimetre.
3. Its time $t$ is when that distance reaches 50 m, read between two samples. Its launch is that time less the middle car's:

   ```math
   \text{launch} = t_{50} - \mathrm{median}(t_{50})
   ```

   Minus is quicker. Against the middle car, because the moment of the lights is not known: whatever is wrong in it is the same for
   every car and falls out.

50 m is the part of the start in which the clutch, the tyres and the driver decide. Further on the power of the car and the cars ahead
come in, and a shorter distance holds too few samples: a car covers it in some three or four seconds.

Distance is used because it can be read to about a hundredth of a second even across a missing sample. Speed worked out from positions
cannot, and the speed feed can hold one value for seconds.

The time of the lights is not in the data, so a driver's reaction is part of the launch and is not shown on its own.

## When a car or a start is not read

| Case | Rule |
|---|---|
| Not standing in a slot | moved more than 1.5 m in the seconds before the start |
| Did not leave with the others | 50 m not reached within 8 s: a pit lane start, or a car left on the grid |
| Positions jump | 10 m to 50 m in under 1 s |
| Positions break off | over 1 s between two samples during the launch |
| The feeds disagree | a launch over 0.3 s from the middle must be borne out by the speed feed (the same 50 m, against its own middle car): no more than 0.2 s slower for a quick launch, no more than 0.4 s quicker for a slow one. A speed feed that holds a value only makes a car look slower, so it cannot disprove a slow launch |
| The whole start | behind the safety car, or fewer than 10 cars or half the cars read |

Before 2020 the positions run seconds out of step with timing, by a different amount for each car.

## The season (`api/internal/analysis/starts.go`)

- A driver's figure is the median of his Grand Prix launches, a team's the median of both cars'. Pit lane starts and sprints are left out.
- The range is the 80 % range of the median, from the launches themselves (binomial places, no shape assumed); none under 4 starts.
- A driver needs 5 starts; early in the season, half of those measured so far.
- Places gained: grid slot minus the place at the end of the first racing lap, the average of the same starts.

## How far it can be trusted

2,705 Grand Prix starts, 2020 to 2026 round 20. Split at random into two halves, the drivers' figures agree at 0.85 over all years and 0.70
within a season, against their teammates at 0.59, teams within a season at 0.79. The quickest fifth of launches gain 0.56 places on
lap 1 (against the usual for their grid slot), the slowest fifth lose 0.94.
