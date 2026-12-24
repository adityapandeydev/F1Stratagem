# Weekend evidence

The [pace model](pace-model.md) reads practice through one number, each driver's best lap. A weekend shows more about
race pace than that: laps at low fuel, long runs at race fuel, and on some weekends a whole sprint. The weekend evidence
reads those and moves each car's race pace towards them.

It is used in every race forecast once a session has run.

```mermaid
flowchart LR
    push["Push laps<br/>FP1 to FP3"] --> diff["Difference to the<br/>expected race pace"]
    long["Long runs<br/>FP1 to FP3"] --> diff
    spr["Sprint"] --> diff
    diff --> weigh["Weighed by how sure<br/>the forecast is"]
    weigh --> move["Pace moved"]
    spr --> trust["A fifth of what<br/>still differs"]
    move --> trust
    trust --> race["Race models"]
```

## What is read

| Source | Pace of each driver | Uncertainty $\sigma$ | Laps for half weight |
|---|---|---|---|
| Push laps | Best laps on fresh tyres, compounds made equal | 0.80 % | 1 |
| Long runs | Stints of 5 laps or more, with compound and tyre age taken out | 0.55 % | 5 |
| Sprint | [Race pace](pace-model.md#race-pace), from 4 clean laps | 0.40 % | 6 |

Wet sessions are not used. Each driver's fastest practice lap is left out, because the pace model has already read it.

## How it is combined

For each source, the difference between what a driver showed and the expected race pace is taken against the field's
median and limited to ±2 %. Several sessions are averaged with the weights

$$
w = \frac{\text{laps}}{\text{laps} + c} \cdot \min\!\left(1, \frac{n - 1}{9}\right)
$$

where $c$ is the last column of the table and $n$ the number of drivers in the session. The average is pulled to zero by an
extra weight of 0.25.

How far a car may move depends on a prior: teammates move together by 0.10 % and each driver by another 0.07 %, and never
by more than the forecast itself was unsure.

$$
P_0 = 0.10^2 \cdot [\text{same team}] + 0.07^2 \cdot I
$$

The three sources then update that prior one after the other, comparing drivers only with each other:

$$
m \leftarrow m + P A^{\top} (A P A^{\top} + R)^{-1} (A x - A m)
$$

$A$ takes differences between the drivers that have a value, $x$ are the values, and $R$ is $\sigma^2$, raised when a
source disagrees strongly with the rest. The moves sum to zero over the field. They are small on purpose, because
practice is a poor guide to races.

## The sprint

A sprint is a short race with the same cars, usually a day before the Grand Prix, so it gets a second step. Of what
still differs from the expected pace after the first step, each driver keeps

$$
0.2 \cdot \frac{\text{laps}}{\text{laps} + 6} \cdot \text{difference}
$$

with the difference limited to ±1.5 %. At least five drivers need a pace, and the sprint has to be dry.

## Learning from finished races

The forecast after qualifying also learns from how earlier races went compared with their own forecasts
(`predictor/race_learning.py`). After each race two things are measured:

| Measurement | How |
|---|---|
| What a new set of tyres gained | Laps 2 to 4 after a green stop against laps 4 to 2 before it, both against cars that did not stop. The simulator gives the same figure at half, normal and double wear |
| Size of the pace errors | Each finisher's race pace against the forecast, in units of the forecast's spread |

From these, the next forecast takes

- the **wear scale** at which the simulator's gain equals the measured one, and
- the **pace spread** of the season, times the square root of recent errors over all errors, between 0.7 and 1.3.

A race counts half as much for every 10 races since. Nothing moves until 30 races are measured. The race being forecast
never takes part.

Measurements that came with the season's settings are in `race_learning.csv`. `predictor weekend score` adds each new race
to the forecasts folder.
