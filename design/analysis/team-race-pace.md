# Team race pace

Team race pace answers one question for every Grand Prix: on equal tyres and
fuel, in clear air, how far was each car from the quickest car in that race?

It is a measurement, not a model of the season. Every number comes from the
recorded laps of the race it describes. Nothing is carried over from other
races, nothing is weighted by hand, and the same rules apply to every team. Run
the same laps through the method and you get the same numbers.

The figure describes a car together with its quicker driver: the best race pace
the team demonstrated that day. A separate view, [car-only race
pace](car-only-race-pace.md), takes the drivers out.

## Why raw lap times are not enough

A raw lap time mixes the car with conditions that have nothing to do with it:

- **Tyre age.** A lap on a 25-lap-old set is slower than one on a fresh set.
- **Fuel.** Early in the race a car carries far more fuel than at the end.
- **Track.** The circuit gets quicker as rubber goes down, and changes with the
  weather.
- **Traffic.** A car close behind another loses time in disturbed air.
- **Compound.** Soft, medium, hard, intermediate and wet tyres have different
  pace.

Two cars on different strategies drive their laps under different conditions,
so averaging their raw laps compares the strategies as much as the cars. Team
race pace separates these effects using the race's own laps.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 280}}}%%
flowchart TB
    laps["Every green racing lap of the race"] --> clear["In clear air<br/>more than 2 s behind"]
    laps --> behind["Behind another car"]
    clear --> fit["<b>One fit of all clear laps</b><br/>driver, compound, tyre wear, lap number"]
    fit -- "tyres, fuel, track" --> slower["<b>The slower of two</b><br/>the driver's own pace, or<br/>what the car ahead allowed"]
    behind --> slower
    fit -- "pace" --> density["<b>Each driver's pace</b><br/>with its range"]
    slower --> density
    density --> team["<b>The team</b><br/>its quicker driver"] --> gap["Gap to the quickest car"]
```

## Which laps count

A lap is used when all of these hold:

| Rule | Reason |
|---|---|
| Green flag for the whole lap | Safety cars, virtual safety cars and red flags change pace for everyone |
| Not the first lap | Standing start and first-lap congestion |
| Not a pit in-lap or out-lap | Pit lane time is not race pace |
| A known tyre compound (dry, intermediate or wet) with a recorded tyre age | Both enter the fit |
| Not deleted, and marked accurate by the timing feed | Unreliable timing is left out |

**Clear air** means more than 2 seconds behind the car physically ahead at
each of the three timing lines of the lap: the two sector lines and the finish
line. The car ahead is whichever car crossed that line last, whatever its race
position or lap count, so lapping a slower car or being lapped counts as
traffic. A car finishing an in-lap is in the pit lane and does not count. Two
seconds is where following stops costing time: a lap begun further back than that
is within 0.03 % of the driver's pace in clear air.

Laps in clear air measure a car directly. The other laps are used too, for
[what they can say](#laps-behind-another-car).

A driver needs at least five laps to be measured (a judgement: with fewer, one
mistake would decide the figure).

## The fit

All laps in clear air are fitted together by least squares:

```math
t = P_d + C_c + r_c\,a + T_n
```

- **Driver**, $P_d$: the pace of that driver and car.
- **Compound offset**, $C_c$: the difference between each compound and the
  most-used one.
- **Tyre wear**, $r_c$: the time lost per lap of tyre age $a$, one rate per
  compound, measured from cars running different tyre ages on the same lap.
- **Track term**, $T_n$: a separate time for every lap number $n$, shared by all
  cars. It absorbs fuel burn, track evolution and changing weather lap by lap.

The parts are added because each costs time on its own: an older tyre costs its
tenths whatever the fuel load. Wear is a straight line because one race shows a
rate per compound reliably, but not the shape of a curve.

Tyre age resets at every stop while the fuel load keeps falling, so the race
separates the two by itself: no fuel consumption figure is assumed.

Laps that sit far from the fit (a mistake, a lock-up, a lap spent behind a car
that was not caught by the clear-air rule) are removed once: anything more than
three robust standard deviations away. The fit is then repeated. The five-lap
minimum of this fit, for cars with laps in clear air, is checked again after
this step.

The robust standard deviation is $1.4826 \times$ the median distance from the
fit. The factor turns a median distance into a standard deviation, and unlike the
usual formula it is not stretched by the very laps it has to find. Of ordinary
laps, only about 3 in 1,000 lie beyond three of them.

## Laps behind another car

A lap close behind another car is the slower of two things: what the driver
could do in disturbed air, or what the car ahead allowed. Nothing decides
beforehand which of the two it was. The likelihood of the lap time is that of
the slower of the two:

- **The driver's own pace** is the pace in clear air plus the usual loss for the
  gap at the start of the lap. Laps on which the car ahead changed (a pass,
  being passed, lapping, being lapped) have usual losses of their own.
- **What the car ahead allowed** is the car ahead's own lap, with the gap at
  which held cars usually settle. A gap at the line wider than that speaks for
  the driver's own pace.

So a lap behind a quick car is nearly a measurement, and a lap right behind a
slower one only says "at least this quick".

```math
L(x) = \frac{\varphi(u)}{\sigma}\,\Phi(v) + \frac{\varphi(v)}{s\,h}\,\Phi(u)
\qquad
u = \frac{t - \ell - x}{\sigma}, \quad v = \frac{\ln h - m}{s}
```

- $L(x)$ is how likely the lap time $t$ is for a driver whose pace is $x$;
  $\ell$ is the usual loss and $\sigma$ the scatter of a lap.
- $h$ is the gap at the end of the lap, $m$ and $s$ the middle and the spread of
  the logarithm of the gap at which held cars settle. The logarithm, because a gap
  cannot fall below zero and is wide on one side only.
- $\varphi$ is the bell curve and $\Phi$ the share of it below a value.
- The first half is the case "own pace": the lap shows the pace, and the car ahead
  would have allowed a quicker one. The second half is the case "held": the gap
  shows a held car, and the own pace is quicker than the lap. Adding the two leaves
  the choice to the lap itself.

What one such lap says, for a driver 0.5 s behind (blue) and 1.8 s behind (orange). Right behind, every quicker pace stays likely; with
the gap open, the pace lies close to the lap driven.

```mermaid
%%{init: {"xyChart": {"width": 640, "height": 260, "titleFontSize": 15}, "themeVariables": {"xyChart": {"backgroundColor": "transparent", "plotColorPalette": "#3b7ae0, #e0862a"}}}}%%
xychart-beta
    title "How likely each pace of the driver is after one lap"
    x-axis "own pace against the lap driven, % (minus = quicker)" -1.2 --> 1.2
    y-axis "likelihood" 0 --> 100
    line [98, 98, 98, 99, 99, 100, 100, 100, 98, 94, 89, 81, 70, 59, 47, 35, 25, 17, 11, 6, 4, 2, 1, 0, 0]
    line [6, 7, 10, 13, 19, 28, 40, 54, 69, 83, 94, 100, 99, 93, 81, 66, 50, 35, 24, 15, 8, 5, 2, 1, 0]
```

The usual losses and gaps are the same for every car. They were measured on
whole seasons (2019 and 2021 for the cars up to 2021, 2023 and 2025 for the
cars from 2022), against the clear-air pace of the same drivers in the same
races. The two are apart because the cars from 2022 follow each other more
easily: held cars settle at 0.63 s, before at 0.75 s. Only the race's own laps say
how quick a car is: neither qualifying nor another race enters.

Tyre, fuel and track terms come from the fit of the clear laps. A lap that fit
cannot place (a tyre or lap number no car ran in clear air) takes them from a
fit of all laps together, in which a held lap counts as what the driver could
have done.

Each driver's pace is then a density: that of the clear laps times that of the
others. The laps of one driver in traffic are alike, so they count with a share
of 0.6 and carry a common error of 0.12 % of a lap; the laps in clear air carry
2.5 times their variance and the same common error. The middle of the density
is the figure.

- **Why densities.** A lap that only says "at least this quick" has no single
  value that could be averaged. As a density it takes part with exactly what it
  says.
- **Why 0.6, 0.12 % and 2.5.** Ten laps in one stint share the tyres, the car ahead
  and the engine mode, so they know less than ten independent laps. With these
  values an 80 % range holds the pace shown by laps kept out of the figure in 80
  to 85 of 100 cases.
- **Why the middle and not the mean.** The density of a held car has a long tail on
  the quick side. It would pull the mean towards paces for which nothing speaks.

## Comparing cars

Each driver is compared at the same reference point: the most-used compound, the
median tyre age, the median lap and clear air. Only the differences between
drivers are reported. They are anchored to the race's median kept lap so that
percentages are always taken against a real lap time.

Two checks protect the comparison:

- **Connected cars only.** Cars can only be compared through laps they share.
  If some cars ran only at the start of a race and others only at the end, they
  cannot be placed on one scale, and only the larger connected group is
  reported.
- **Tyre wear must be measurable.** When nearly every car changes tyres on the
  same lap, tyre wear cannot be told apart from the track terms. Each kept
  compound then takes the wear it showed at the most recent earlier race on the
  same track layout with the same physical tyre (or, for a tyre with no such
  race, the wear of the race's other tyres plus the typical difference between
  the two), and the race counts with that noted. When a compound has neither,
  the race is reported as not tyre-corrected and does not count towards season
  figures.

## The team figure

A team's figure is its quicker driver: the car's best demonstrated pace in that
race. Both drivers' figures are reported alongside it.

The quicker driver and not the mean, because a bad day of one driver says nothing
about the car.

Gaps are given as a percentage of the quickest car's lap, which makes a short and a
long circuit comparable, and in seconds:

```math
\text{gap} = 100 \cdot \frac{t - t_{\text{quickest}}}{t_{\text{quickest}}}
```

## How firm a gap is

The middle 80 % of a driver's density is the range shown with the figure. Every
car has its own range, the quickest car included. It is narrow for a car that
ran in clear air and wide for one held up most of the race. The chance of having
been the quickest car comes from 2,000 joint draws of the drivers' densities, enough to
know the chance to about one percentage point.

A figure needs a range that says something:

| Figure | 80 % range up to |
|---|---|
| Driver | 1 % of a lap either way; marked as less sure from 0.75 % |
| Team | 0.75 % either way, from the quicker driver who meets it |

Both limits are a judgement: wider than that, the figure could stand too far up or
down the field to say anything. The team's is narrower because season tables and
car-only pace build on it.

A driver whose range is too wide for a team figure can stand slightly ahead of
the quickest team.

A race that took its tyre wear from an earlier race also carries that wear's own
uncertainty. In races that measured their own wear, a borrowed one moves a team's
gap by typically 0.05 % of a lap; no wear at all would move it by 0.09 %. A borrowed rate is typically this far from the rate the race itself
would have measured (the spread of that difference over every earlier pair of
races on one layout with one tyre). The race is refitted with each borrowed rate
drawn from that spread, 200 times, and the middle 80 % of the resulting gaps is
the race's wear band. The range shown on the site combines the two in quadrature
(each side separately):

```math
\text{range} = \sqrt{\text{range of the laps}^2 + \text{wear band}^2}
```

Two errors with separate causes rarely point the same way with full force, so
their squares add up and not the errors themselves. The spread needs at least ten
such earlier pairs (a judgement); a race before that (with the 2019 tyre names, the
2020 British Grand Prix) has no wear band.

When fewer than six cars have laps in clear air, the race is measured on those
laps alone, and the ranges come from redraws of the race's stints.

For each driver the evidence behind the number is reported too: laps used,
stints, and laps shared with other measured cars.

## Season figures

A season figure summarises the race figures; it is never fitted across races.
For each team:

| Figure | Meaning |
|---|---|
| Mean | Average gap across the races measured |
| Median | Gap in a typical race, less affected by one unusual weekend |
| As measured | The season's best car is above zero when it was not the quickest in every race |
| Rebased | The season's best car is set to zero |
| All races | Every race that counts, each team over the races it was measured in |
| Common races | Only the races in which every team was measured |

Common races exist because a team that could not be measured in a difficult
race (both cars out early, or in traffic all race) would otherwise have a
flattering season figure. A race counts when it is tyre-corrected and at least
half of its teams are measured. Each figure is given in percent and in seconds,
with the number of races behind it. The half is a judgement: with fewer teams the
quickest car of the race may be missing, and every gap would be measured from
another one.

## What the figure does not show

- **Chosen pace, not maximum pace.** Drivers manage tyres, protect gaps and save
  energy. Lap times show the pace a team chose to run.
- **The driver is included.** A strong driver lifts the car's figure. The
  car-only view addresses this.
- **Wet and mixed races are harder.** The track terms absorb changing conditions
  lap by lap, but grip changes within a lap and differences in how each compound
  copes with a drying track are only partly captured.
- **Some races cannot be measured.** A race run under neutralisation has no
  figure rather than a guessed one. The same holds for a team whose cars both
  retired early or spent almost the whole race behind slower cars.

## Reproducing a figure

The method is implemented in [`services/analysis`](../../services/analysis):

```powershell
analysis race --event 2024-20
```

`--json` writes the full result, including every driver's figures, the ranges
and the evidence counts.
