# Championship

The season simulator plays the rest of a season thousands of times, from the standings as they are, and counts who wins
the titles.

No command runs it on a race weekend yet and its results are not published. It is available as `SeasonSimulator` in
`predictor/season.py`, with the points and standings in `predictor/championship.py`.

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

$$
x_{e+1} = x_{e} + N\!\left(0,\; q \cdot \frac{\Delta}{14}\right)
$$

The weekend part is drawn again at each event. Drawing the strength anew every weekend would average the uncertainty away
and make the favourite look far too safe.

## A simulated event

Qualifying runs through the [knockout](qualifying-forecast.md#the-knockout) and the race through the [score
model](race-forecast.md#the-score-model), which is fast enough for whole seasons. A sprint has a qualifying of its own
and a third of the race's retirement chances. A retired car scores nothing.

## Points

| Rule | Applied |
|---|---|
| Points per position | By season, for Grands Prix and sprints |
| Fastest lap | One point for a driver in the top ten, 2019 to 2024 |
| Shortened races | A past race scores the share it was given; a simulated race scores in full |
| Deductions | From the constructor's total, once the FIA's decision is published |
| Equal points | More wins, then more second places, and so on, over Grands Prix only |

Replaying past seasons with these rules gives the official standings after every round.

## Who races

The drivers and seats at the cutoff race every remaining event. A driver who has points but no seat keeps the points. The
events and sprints are those of the season's calendar.

## Limits

- The score model has no memory of circuits, so every remaining track is an average one.
- No upgrades, seat changes or cancelled races are foreseen beyond the drift.
