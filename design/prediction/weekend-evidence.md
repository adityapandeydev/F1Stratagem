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

The uncertainty is how far a reading lies from the pace in the race, typically. From 2018 to 2025 it was 0.53 % of a lap
for push laps, 0.62 % for long runs and 0.40 % for sprints. Push laps are trusted less than that, because they are
driven with little fuel, and long runs a little more. How much less and more is a judgement, and so are the laps for
half weight.

Wet sessions are not used. Each driver's fastest practice lap is left out, because the pace model has already read it.

## How it is combined

For each source, the difference between what a driver showed and the expected race pace is taken against the field's
median and limited to ±2 %. Only 1 % of the push-lap readings and 5 % of the long-run ones differ from the race by more;
the limit keeps one odd run from moving a car far. Several sessions are averaged with the weights

```math
w = \frac{\text{laps}}{\text{laps} + c} \cdot \min\!\left(1, \frac{n - 1}{9}\right)
```

where $c$ is the last column of the table and $n$ the number of drivers in the session. The average is pulled to zero by
an extra weight of 0.25.

- **Laps.** Laps of one run share the fuel load, the tyres and the set-up, so the twentieth adds much less than the
  first. A fraction of this form rises fast, levels off and never passes 1.
- **Drivers.** The field's median is shaky with few cars. From ten drivers on a session counts in full.
- Both, and the 0.25, are a judgement. The 0.25 matters only where little is known: a weight of 0.25 is halved by it, a
  weight of 2 loses a ninth.

```mermaid
%%{init: {"xyChart": {"width": 640, "height": 260, "titleFontSize": 15}, "themeVariables": {"xyChart": {"backgroundColor": "transparent", "plotColorPalette": "#3b7ae0, #e0862a"}}}}%%
xychart-beta
    title "Weight by the number of laps, in %"
    x-axis "laps, from 0 to 20" 0 --> 20
    y-axis "%" 0 --> 100
    line [0, 50, 66.7, 75, 80, 83.3, 85.7, 87.5, 88.9, 90, 90.9, 91.7, 92.3, 92.9, 93.3, 93.8, 94.1, 94.4, 94.7, 95, 95.2]
    line [0, 16.7, 28.6, 37.5, 44.4, 50, 54.5, 58.3, 61.5, 64.3, 66.7, 68.8, 70.6, 72.2, 73.7, 75, 76.2, 77.3, 78.3, 79.2, 80]
```

The upper curve is for push laps ($c = 1$), the lower one for long runs ($c = 5$).

How far a car may move depends on a prior: teammates move together by 0.10 % and each driver by another 0.07 %, and
never by more than the forecast itself was unsure.

```math
P_0 = 0.10^2 \cdot [\text{same team}] + 0.07^2 \cdot I
```

$P_0$ holds variances, so the two spreads are squared. $[\text{same team}]$ is 1 for two drivers of one car and 0
otherwise; $I$ adds the driver's own part. Both spreads are a judgement, and small: the usual difference between a
reading and the race is three to five times as large as both together.

The three sources then update that prior one after the other, comparing drivers only with each other:

```math
m \leftarrow m + P A^{\top} (A P A^{\top} + R)^{-1} (A x - A m)
```

This is the step of the [pace model](pace-model.md#how-the-estimate-moves): what stands before the last bracket is the
doubt before the reading, divided by that doubt and the reading's own error together. A sure forecast moves little, and
so does an unsure reading. $A$ takes differences between the drivers that have a value, $x$ are the values, and $R$ is
$\sigma^2$, raised when a source disagrees strongly with the rest. The moves sum to zero over the field. They are small
on purpose, because practice is a poor guide to races.

## The sprint

A sprint is a short race with the same cars, usually a day before the Grand Prix, so it gets a second step. Of what
still differs from the expected pace after the first step, each driver keeps

```math
0.2 \cdot \frac{\text{laps}}{\text{laps} + 6} \cdot \text{difference}
```

with the difference limited to ±1.5 %, which about 1 % of the sprint readings pass. At least five drivers need a pace,
and the sprint has to be dry. The 0.2 is a judgement on the careful side: a sprint is one short race without planned
stops. After 6 laps half of it is given, after 18 three quarters.

## Learning from finished races

The forecast after qualifying also learns from how earlier races went compared with their own forecasts
(`predictor/race_learning.py`). After each race two things are measured:

| Measurement | How |
|---|---|
| What a new set of tyres gained | Laps 2 to 4 after a green stop against laps 4 to 2 before it, both against cars that did not stop. The simulator gives the same figure at half, normal and double wear |
| Size of the pace errors | Each finisher's race pace against the forecast, in units of the forecast's spread |

From these, the next forecast takes

- the **wear scale** at which the simulator's gain equals the measured one, and
- the **pace spread** of the season, moved by the size of recent errors and held between 0.7 and 1.3 times its value:

```math
\text{spread} = \text{spread}_{\text{season}} \cdot \sqrt{\frac{\overline{e^2}_{\text{recent}}}{\overline{e^2}_{\text{all}}}}
```

$\overline{e^2}$ is the mean squared error of the race pace, in units of the forecast's spread; the root undoes the
square. The two limits are a judgement.

A race counts half as much for every 10 races since. With this memory the gain of a new set in the next race is foreseen
to 0.61 s, with a value fixed for the season to 0.72 s. Nothing moves until 30 races are measured, a judgement. The race
being forecast never takes part.

Every measurement carries the time from which it was known, and a forecast reads only those known at its cutoff. For a
new race that is when its result came in. If the stewards change a result, the race is measured again; the new values
count from the time of that measurement, and the old ones stay on record. So a forecast made again later reads what it
read the first time.

Measurements that came with the season's settings are in `race_learning.csv`. `predictor weekend score` adds each new
race to the forecasts folder, with the version of the result and the code it was measured on.
