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
traffic. A car finishing an in-lap is in the pit lane and does not count.

Laps in clear air measure a car directly. The other laps are used too, for
[what they can say](#laps-behind-another-car).

A driver needs at least five laps to be measured.

## The fit

All laps in clear air are fitted together by least squares:

> lap time = driver + compound offset + tyre wear rate (per compound) × tyre age + track term (per lap number)

- **Driver** is the pace of that driver and car.
- **Compound offset** is the difference between each compound and the most-used
  one.
- **Tyre wear** is the time lost per lap of tyre age, one rate per compound,
  measured from cars running different tyre ages on the same lap.
- **Track term** is a separate time for every lap number, shared by all cars. It
  absorbs fuel burn, track evolution and changing weather lap by lap.

Tyre age resets at every stop while the fuel load keeps falling, so the race
separates the two by itself: no fuel consumption figure is assumed.

Laps that sit far from the fit (a mistake, a lock-up, a lap spent behind a car
that was not caught by the clear-air rule) are removed once: anything more than
three robust standard deviations away. The fit is then repeated. The five-lap
minimum of this fit, for cars with laps in clear air, is checked again after
this step.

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

The usual losses and gaps are the same for every car. They were measured on
whole seasons (2019 and 2021 for the cars up to 2021, 2023 and 2025 for the
cars from 2022), against the clear-air pace of the same drivers in the same
races. Only the race's own laps say how quick a car is: neither qualifying nor
another race enters.

Tyre, fuel and track terms come from the fit of the clear laps. A lap that fit
cannot place (a tyre or lap number no car ran in clear air) takes them from a
fit of all laps together, in which a held lap counts as what the driver could
have done.

Each driver's pace is then a density: that of the clear laps times that of the
others. The laps of one driver in traffic are alike, so they count with a share
of 0.6 and carry a common error of 0.12 % of a lap; the laps in clear air carry
2.5 times their variance and the same common error. The middle of the density
is the figure.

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

Gaps are given as a percentage of the quickest car's lap and in seconds.

## How firm a gap is

The middle 80 % of a driver's density is the range shown with the figure. Every
car has its own range, the quickest car included. It is narrow for a car that
ran in clear air and wide for one held up most of the race. The chance of having
been the quickest car comes from 2,000 joint draws of the drivers' densities.

A figure needs a range that says something:

| Figure | 80 % range up to |
|---|---|
| Driver | 1 % of a lap either way; marked as less sure from 0.75 % |
| Team | 0.75 % either way, from the quicker driver who meets it |

A driver whose range is too wide for a team figure can stand slightly ahead of
the quickest team.

A race that took its tyre wear from an earlier race also carries that wear's own
uncertainty. A borrowed rate is typically this far from the rate the race itself
would have measured (the spread of that difference over every earlier pair of
races on one layout with one tyre). The race is refitted with each borrowed rate
drawn from that spread, 200 times, and the middle 80 % of the resulting gaps is
the race's wear band. The range shown on the site combines the two in quadrature
(each side separately). The spread needs at least ten such earlier pairs; a race
before that (with the 2019 tyre names, the 2020 British Grand Prix) has no wear
band.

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
with the number of races behind it.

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
analysis season --season 2024
```

`--json` writes the full result, including every driver's figures, the ranges
and the evidence counts.
