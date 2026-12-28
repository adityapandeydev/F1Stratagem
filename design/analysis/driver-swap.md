# Driver swap

What if a driver, as good as in one season, had driven another car? A theoretical what-if, never a forecast: the car without its
own drivers plus the other driver's skill, taken to carry over in full. Any driver-season since 1996; cars from 2018 with race pace and
the simulated season, from 1996 with qualifying pace only.

- **The driver** is as good as everything up to the end of their season says, and nothing after it.
- **Same season**: a straight exchange. Each drives the other's car in the races the replaced driver started in it.
- **Another season**: the replaced driver sits out, everybody else races on.

**A season joins once it is final**, its cars and its drivers: when its year-end check of the source data, covering its last race, is
recorded (`analysis record-sweep --kind year_end --season 2027 --through 2027-24`), after which `analysis generate` simulates it. Until then
the API refuses the season with the reason and `swap.season` leaves it out. 2026 came before the rule and is open.

How a driver suits one car more than another, needs time in a new team or is used by it is not measured and not simulated.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 280}}}%%
flowchart TB
    skill["<b>The driver's skill</b><br/>as known at the end of their season"] --> pace["<b>Pace in the other car</b><br/>race by race"]
    measured["The car's measured pace"] --> car["<b>The car without its drivers</b>"]
    own["Skills of its own drivers"] --> car
    car --> pace
    pace --> sim["<b>5,000 seasons, lap by lap</b><br/>everybody else at their measured pace"]
    real["Real grid penalties,<br/>breakdowns and points rules"] --> sim
    sim --> out["Points, places and title chances,<br/>against the season without the swap"]
```

## Skills as known at the end of a season

`skills.season_end` fits the [skill model](driver-skills.md) once per season, on every teammate comparison up to its end (the running
season: up to its latest race), with the settings in force at the first race of the next. Stored are the skills and wet adjustments of
that season's drivers with their covariance, and the mean skill of the field of every season so far.

Skill is only defined against other drivers, and each fit has its own middle. A driver of another season therefore keeps their distance
to the field of their own season, and that field is put where the later of the two fits, which knows both fields, has it. The distance
between the fields rests on the drivers who raced in both.

Race and qualifying are fitted apart. The correlation $\rho$ of true race and qualifying skill is estimated from teammate differences:

```math
\rho = \frac{r}{\sqrt{R_r\,R_q}},
\qquad
R = \frac{v}{v + e}
```

$r$ is the correlation as observed. $R$ is how reliable the skills of one kind are, with $v$ the variance observed and $e$ the mean
variance of their error. Two unsure figures agree less than the true values behind them, and dividing by the reliabilities gives that
back. Each driver's correlation is that of a bivariate normal prior with $\rho$, updated with what each fit's own data says. It is
needed because a driver who is better than thought on Saturday is probably better than thought on Sunday too.

## The car without its drivers

At a race, over the measured drivers $d$ of the car:

```math
\text{car} = \frac{\sum_d h_d\,(g_d - s_d - \omega_d w_d)}{\sum_d h_d},
\qquad
h_d = \frac{1}{\sigma_d^2 + e_d^2}
```

$g_d$ is the driver's gap, $s_d$ the skill, $w_d$ the wet adjustment and $\omega_d$ the share of wet laps. The weight $h_d$ is one over
the variance of the skill and the noise of the day together, so the driver known better counts more. Where no driver of the car was
measured: the median of its season (three races at least) with the spread of its races as noise.

## Pace

The car's pace plus the driver's skill, against the measured pace of the others; over a season the median over the races. The API works
this out on request (`GET /driver-swap`, `/driver-swap/matrix`).

## The season simulated

`swap.season` runs each season 5,000 times on the prediction engine's lap by lap simulator (`predictor-race-native`, the same code); a
chance is then known to less than one percentage point. How
a season's races run (tyres, stops, passing, safety cars, accidents) comes from the engine's settings file of that season; everything
else is measured by the analysis.

| Part | How |
|---|---|
| Pace | Everybody keeps the measured pace of that race. The changed seats get the car without its drivers plus the skill. Every skill is drawn once per simulated season, race and qualifying together |
| Grid | Knockout qualifying from qualifying pace, then the real grid penalties: a car keeps its own, a driver's go when somebody else drives |
| Race | Lap by lap: pace, tyres, stops, traffic, passing, safety cars |
| Retirements | A car that really broke down or was disqualified is out again. Accidents are drawn |
| Sprints | A third of the laps without stops; they count for points and the championship |
| Points | The rules of the season, the fastest lap and countback included |

Tyre management is not carried over. Every random number is named by what it is for, so the season with the swap and the one without have
the same luck and differ by the drivers alone, whatever the number of threads. Two drivers who lead their cars and exchange them are
one season seen from two sides, simulated once.

**What is stored**, one output per season since 2018 (`driver_swap_seasons`, `driver_swaps`, `driver_swap_races`): every driver in every
car in the place of its lead (the driver with the most measured races in it, then qualifyings, then the fewest points, then the worse finishes), and every driver's own season simulated the same way, to
compare with. For each: the chance of every place and of retiring at each race, the average finish over the races finished, the season's
points (10, 50 and 90 % marks), and the chance of every championship place.

An output carries a hash of everything it was made from, the simulation's code included. While that is the same its swaps are copied,
and only those it does not have are simulated.

**Any other swap**, another driver replaced or a driver of another season, is simulated when somebody asks for it: `analysis driver-swap`,
run by the [job runner](../backend.md#jobs), a few seconds a seat. The latest 2,000 are kept with the season's output.

## Checks

- Each driver in their own car, simulated against the real season points: correlation at least 0.97 in every season since 2018, with no
  lean of more than 3 points.
- The chances of every seat and race add up to 1.
- The same inputs give the same figures on any number of threads.
