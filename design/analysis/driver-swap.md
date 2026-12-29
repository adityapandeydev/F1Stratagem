# Driver swap

What if a driver, as good as in one season, had driven another car? A theoretical what-if, never a forecast: the car without its
own drivers plus the other driver's skill, taken to carry over in full. Any driver-season since 1996; cars from 2018 with race pace and
the simulated season, from 1996 with qualifying pace only.

- **The driver** is as good at every race as they were at it, lasting level and form together, from everything up to the end of their season and
  nothing after it.
- **Same season**: a straight exchange. Each drives the other's car in the races the replaced driver started in it.
- **Another season**: the replaced driver sits out, everybody else races on.

**A season joins once it is final**, its cars and its drivers: when its year-end check of the source data, covering its last race, is
recorded (`analysis record-sweep --kind year_end --season 2027 --through 2027-24`), after which `analysis generate` simulates it. Until then
the API refuses the season with the reason and `swap.season` leaves it out. 2026 came before the rule and is open.

How a driver suits one car more than another, needs time in a new team or is used by it is not measured and not simulated.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 280}}}%%
flowchart TB
    skill["<b>The driver's skill at that race</b><br/>as known at the end of their season"] --> pace["<b>Pace in the other car</b><br/>race by race"]
    measured["The car's measured pace"] --> car["<b>The car without its drivers</b>"]
    own["Skills of its own drivers<br/>at that race"] --> car
    car --> pace
    pace --> sim["<b>5,000 seasons, lap by lap</b><br/>everybody else at their measured pace"]
    real["Real grid penalties,<br/>breakdowns and points rules"] --> sim
    sim --> out["Points, places and title chances,<br/>against the season without the swap"]
```

## Skills as known at the end of a season

`skills.season_end` holds the [driver skill](driver-skills.md) of every driver as everything up to the end of a season says (the running season: up to its latest
race): the race and the qualifying skill and what the rain adds to each, at every race of it, and how the errors of all of them hang together.

- **Race by race.** A driver in form in spring and out of it in autumn brings just that. A race the driver missed lies on a straight line between the
  races around it; before the first and after the last one it is that race's figure.
- **A driver of another season** brings that season in order: their first race at the first race here, their last at the last, the others spread evenly
  between, on a straight line where one falls between two. 17 races of 2008 so cover the 24 of 2024, start and end of the year in their
  place.

```mermaid
flowchart LR
    subgraph theirs ["Their season, 17 races"]
        a1["1st"] ~~~ a9["9th"] ~~~ a17["17th"]
    end
    subgraph here ["The season here, 24 races"]
        b1["1st"] ~~~ b12["12th and 13th"] ~~~ b24["24th"]
    end
    a1 --> b1
    a9 --> b12
    a17 --> b24
```

- **On today's scale.** That driver is as far from the average driver here as from the one there. The distance is counted in points, so it is turned into % of a lap of the
  season they are put in: today's gaps are smaller than those of 2000, and so is the lead of the same driver.
- **Race and qualifying together.** Both skills come from one calculation, which also says how their errors hang together. It is needed because a driver who is better than
  thought on Saturday is probably better than thought on Sunday too.
- **The driver's own skill only.** How well somebody would suit the other car is not in it; how well the car suited its own drivers stays with the car.

## The car without its drivers

At a race, over the measured drivers $d$ of the car:

```math
\text{car} = \frac{\sum_d h_d\,(g_d - s_d - \omega_d w_d)}{\sum_d h_d},
\qquad
h_d = \frac{1}{\sigma_d^2 + e_d^2}
```

$g_d$ is the driver's gap, $s_d$ the skill at that race, $w_d$ what the rain adds and $\omega_d$ the share of wet laps. The weight $h_d$ is one over
the variance of the skill and the noise of the day together, so the driver known better counts more. Where no driver of the car was
measured: the median of its season (three races at least) with the spread of its races as noise.

## Pace

The car's pace plus the driver's skill at that race, against the measured pace of the others; over a season the median over the races. The API works
this out on request (`GET /driver-swap`, `/driver-swap/matrix`).

## The season simulated

`swap.season` runs each season 5,000 times on the prediction engine's lap by lap simulator (`predictor-race-native`, the same code); a
chance is then known to less than one percentage point. How
a season's races run (tyres, stops, passing, safety cars, accidents) comes from the engine's settings file of that season; everything
else is measured by the analysis.

| Part | How |
|---|---|
| Pace | Everybody keeps the measured pace of that race. The changed seats get the car without its drivers plus the skill. How far a skill is off its best estimate is drawn once per simulated season, race and qualifying together: whoever is better than thought is so at every race |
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

- Each driver in their own car, simulated against the real season points: correlation at least 0.97 in every season since 2018. The middle of
  the simulated points lies 2 to 4.5 points a season below the real ones on average. With every driver at their measured pace it is less than
  1 point, so the difference comes from the car and the skill in its place. The champion of a dominant season comes out clearly too low: Verstappen 2023 with 411 points
  and not 575.
- The chances of every place and of retiring add up to 1 for every seat and race. The title chances of a season do not: each driver's own season is a
  simulation of its own.
- The same inputs give the same figures on any number of threads.
