# Evaluation

Evaluation measures how good forecasts are by making them again for past races, as if each race were still to come.

## Walking forward

```mermaid
flowchart LR
    h["Seasons before"] --> fit["Settings fitted"]
    fit --> f1["Race 1 forecast"] --> s1["Scored"]
    s1 --> f2["Race 2 forecast,<br/>race 1 now known"] --> s2["Scored"]
    s2 --> dots["..."]
    dots --> next["Season joins<br/>the seasons before"]
    next -.-> h
```

Every forecast reads the archive through the [cutoff gate](../prediction-engine.md#rules-the-engine-keeps). Settings are
fitted once per season on earlier seasons. 2018, the first season with session timing, is only used to learn from;
forecasts start in 2019.

The entrants are those known at the cutoff, found [the same way](qualifying-forecast.md#who-is-forecast) as for a live
forecast. A listed driver who withdrew is forecast but not scored. A substitute named later cannot be forecast.

Before the first weekend of 2018, 2019 and 2025 there was neither an entry list in the archive nor an earlier session of
the season, so a live forecast could not have been made. These three are forecast with the entrants of the result, and an
evaluation names them and gives the scores with and without them.

## Scores

The main score is the **ranked probability score**. For a driver who finished in position $a$ of $n$, with $F(p)$ the
forecast chance to finish in position $p$ or better:

```math
\text{RPS} = \frac{1}{n - 1} \sum_{p=1}^{n} \left( F(p) - [\,p \ge a\,] \right)^2
```

It is averaged over the drivers. Zero is perfect. It rewards being close: a forecast of fifth for a driver who finishes
sixth costs little, a forecast of fifteenth costs a lot, and being sure and wrong costs most.

- $[p \ge a]$ is 1 when position $p$ is the actual one or worse, else 0: what a perfect forecast would have said.
- **Position or better**, because positions have an order. A score of single positions would call fifth and fifteenth
  equally wrong for a driver who finishes sixth.
- **The square** makes one large error cost more than several small ones, and makes the honest chance the best one to
  give.
- **$n - 1$**: everybody finishes in position $n$ or better, so the last term is always 0. Dividing by the others puts
  every race between 0 and 1, however many cars start.

In a field of 20, a forecast that is sure of one position and misses it by one place costs $1/19 = 0.053$; by ten places
it costs $10/19 = 0.53$.

| Score | Says |
|---|---|
| Ranked probability score | How good the whole distribution is; decides |
| Expected-position error | Average number of places between the expected and the actual position |
| Winner log loss | How much chance the actual winner had |
| Brier score, top 3 and top 10 | Quality of those chances |
| 80 % range: coverage and width | Whether 8 of 10 results fall inside, and how wide it is |
| Outcome log loss, retirement Brier score | Quality of the outcome chances |

Qualifying forecasts are scored on the qualifying order, never on the starting grid.

## Comparing two models

Two models are compared race by race, because some races are hard for every model. The interval around the average
difference comes from drawing the races again with replacement, single races and blocks of four in a row, since
neighbouring races share the state of the cars. The length of four is a judgement.

Race forecasts also contain simulation noise. A comparison therefore uses the average of three sets of random numbers,
and both models get the same ones. With one set, the random numbers alone can move a comparison by 0.00013, more than
some real improvements.

## Calibration

A forecast is calibrated when results it gives 30 % happen 30 % of the time. `calibrate` places each result within its
forecast distribution (the randomised probability integral transform). Calibrated forecasts spread the results evenly;
a pile in the middle means the forecasts are too cautious, piles at the ends that they are too sure.

## Reference forecasts

| Name | Order it expects |
|---|---|
| `uniform` | None: everybody has the same chance |
| `championship` | The standings before the event |
| `persistence` | The latest qualifying of an earlier event |
| `practice` | Best laps of this weekend's practice |
| `qualifying` | The qualifying order (races) |

They show what a forecast is worth: a model has to beat the simple order before it is of use.

## Commands

The commands are listed in the [predictor's README](../../services/predictor/README.md#evaluation).
