# Championship

After every race the rest of the season is simulated 10,000 times from the standings as they are, and the titles are
counted. `predictor weekend titles 2027` writes the chances (`predictor/title_chances.py`), and `publish-titles` prints
them for the website in the format `title-chances` of `contracts/import/v1`: every driver's and team's chance of the
title and of each final place, the points they are likely to end with, and what each possible winner of the next race
does to the drivers' title.

With 10,000 seasons, a chance near 50 % is exact to about 0.5 percentage points and every other chance to less. The
error shrinks only with the square root of the number, so half of it would take four times as many.

```mermaid
flowchart TD
    now["Standings at the cutoff"] --> add
    state["Pace model at the cutoff"] --> draw["Strength of every car and driver,<br/>drawn once per season"]
    draw --> ev["Next event"]
    ev --> wk["Weekend part drawn new"]
    wk --> q["Qualifying"] --> r["Race, and sprint if there is one"]
    r --> add["Points added"]
    add --> drift["Strength drifts<br/>until the next event"]
    drift --> ev
    add --> title["Final standings<br/>drivers and constructors"]
```

## Strength is drawn once

At the cutoff nobody knows exactly which car is fastest. In one simulated season that has one answer: a car that is
faster than believed is faster at every remaining event. So the car and driver parts of the [pace model](pace-model.md)
are drawn once per simulated season. Between two events, $\Delta$ days apart, they drift as the pace model says:

```math
x_{e+1} = x_{e} + N\!\left(0,\; q \cdot \frac{\Delta}{14}\right)
```

$x_e$ is the strength of a car or driver at event $e$, and $N(0, V)$ a random number around 0 with the variance $V$. The
variance grows in step with the days, because many small independent changes add up their variances: four times the time
gives twice the usual change. $q$ is the drift per 14 days, [learned](pace-model.md#settings) by the pace model; 14 days
is the usual time between two races and only sets the unit.

The weekend part is drawn again at each event. Drawing the strength anew every weekend would average the uncertainty
away and make the favourite look far too safe.

## A simulated event

An event is a race of the [calendar simulation](../calendar.md) at its real circuit and date: qualifying runs through
the [knockout](qualifying-forecast.md#the-knockout), and the race through the two models of the live forecast before a
weekend, half of the seasons each, as that forecast is the average of the two. Each model draws random numbers of its
own, so that no two simulated seasons share the luck of a race. A sprint has a grid of its own, races
alone over a third of the distance and has a third of the race's retirement chances: a sprint is about 100 km long and a
race about 305, and that the chance follows the distance is a judgement. A retired car scores nothing.

Over 122 moments of the seasons 2019 to 2024, the forecast of the final places scores 0.0395 for drivers and 0.0405 for
constructors (RPS, lower is better), and 82 % of the drivers' final points lie in the 80 % range.

## Points

| Rule | Applied |
|---|---|
| Points per position | By season, for Grands Prix and sprints |
| Fastest lap | One point for a driver in the top ten, 2019 to 2024. A simulated race gives it to one car, by how often each finishing position had it in the seasons before |
| Shortened races | A past race scores the share it was given; a simulated race scores in full |
| Deductions | From the constructor's total, once the FIA's decision is published |
| Equal points | More wins, then more second places, and so on, over Grands Prix only |

Replaying past seasons with these rules gives the official standings after every round.

## Who can still win

A driver or team can still win the title if it can pass everyone else with every point left while they score nothing
more. If that only makes it level on points, the rule for equal points decides, with every remaining Grand Prix won (and
for a team the second place as well). After the last race that leaves only the champion.

## Who races

The drivers and seats at the cutoff race every remaining event. A driver who has points but no seat keeps the points.
The events and sprints are those of the season's calendar.

## Limits

- No upgrades, seat changes or cancelled races are foreseen beyond the drift.
