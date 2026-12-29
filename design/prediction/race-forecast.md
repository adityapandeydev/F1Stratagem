# Race forecast

The race forecast gives every driver's chance of every finishing position and of each outcome: win, points, no points,
mechanical retirement, or an incident.

It is the average of two race models. Both get the same pace and the same grid, and they make different mistakes: the
[simulator](race-simulator.md) knows what happens during a race but depends on many inputs, the score model knows
little and is steady.

```math
P(i, p) = \tfrac{1}{2} P_{1}(i, p) + \tfrac{1}{2} P_{2}(i, p)
```

This is the same as putting the simulated races of both into one pool. Equal parts are a judgement: neither model is
preferred.

```mermaid
flowchart TD
    pace["Pace model<br/>qualifying and race pace drawn together"] --> draws["Race pace of every car<br/>in every simulation"]
    ev["Weekend evidence"] --> draws
    draws --> m1["First model<br/>lap-by-lap simulator"]
    draws --> m2["Second model"]
    grid["Starting grid"] --> m1
    grid --> m2
    m1 --> r1["Retirements<br/>by circuit and team"]
    m2 --> r2["Retirements<br/>field average"]
    r1 --> avg["Average"]
    r2 --> avg
    avg --> slot["Retirement chance by starting place<br/>after qualifying"]
    slot --> dry["Dry version made surer<br/>from qualifying on"]
    dry --> out["Race forecast"]
```

## Race pace

Qualifying and race pace are drawn together from the [pace model](pace-model.md). In a simulation where a car turns out
fast in qualifying, it is fast in the race as well. The noise of a race is added per car, with one Student-t scale
shared by the field. The [weekend evidence](weekend-evidence.md) then moves the means.

## Starting grid

| Known at the cutoff | Grid used |
|---|---|
| Nothing yet | Simulated: the [knockout](qualifying-forecast.md#the-knockout) in each simulation, with the qualifying correction |
| Penalties announced before qualifying | The same, with the penalties applied in every simulation |
| Qualifying | The qualifying order with the published penalties applied |
| The FIA starting grid | That grid: pit lane starters behind it, withdrawn cars out of the race |

In 2021 and 2022 the sprint set the race grid, so its result takes the place of qualifying in those seasons.

Penalties are applied by the FIA's procedure (`predictor/gridrules.py`):

1. A driver with a drop of $k$ places from qualifying position $q$ gets the temporary slot $q + k$. If two share a slot,
   the slower qualifier keeps it and the other takes the slot ahead.
2. Drivers without a penalty fill the free slots in qualifying order.
3. Penalised drivers move up into any gaps.
4. Drivers sent to the back follow in qualifying order. Since 19 October 2022 more than 15 places in total also means
   the back.
5. Pit lane starters come last.

A decision that the stewards replaced before the cutoff does not count. Penalties that are not decided yet are not
guessed.

## The score model

The second model from qualifying on orders the cars by one score, lower first:

```math
\text{score}_i = \text{pace}_i + \kappa \cdot s_i - \beta \cdot [\text{start}_i \le 3] + \sigma \cdot n_i
```

| Term | Meaning |
|---|---|
| $\kappa \cdot s_i$ | What a place on the grid is worth, in % of a lap; $s_i$ is the number of cars ahead at the start |
| $\beta$ | Extra for starting in the first three places |
| $\sigma \cdot n_i$ | Race-day noise beyond the pace model's |

The bracket is 1 for the first three starting places and 0 behind them; that the extra ends there is a judgement.
$n_i$ is a random number with mean 0 and spread 1 from the normal distribution. Everything is in % of a lap, so a grid
place and a difference in pace can be added.

After the grid is published, a car's qualifying place and its starting place can differ. The grid term then reads

```math
s_i = (q_i - 1) + \rho\,(g_i - q_i)
```

with $q_i$ the qualifying place, $g_i$ the starting place and $\rho$ how much a penalty costs compared with a place lost
on pace. With $\rho = 1$ only the starting place counts, with 0 only the qualifying place. A fast car put back by a
penalty is still a fast car, so its places need not cost as much.

Before qualifying the second model is the lap simulator without stops, tyres and safety cars: start, pace and battles.

## Settings

Each race model has a few settings that cannot be measured directly. For a season and a moment they are the values that
gave the lowest [ranked probability score](evaluation.md#scores) on the races of earlier seasons, forecast from the same
moment.

| Model | Setting | Values tried |
|---|---|---|
| Score model | $\kappa$, % of a lap per place | 0, 0.01, 0.02, 0.03, 0.05, 0.075, 0.1, 0.15, 0.2, 0.3, 0.5 |
| | $\sigma$, % of a lap | 0, 0.1, 0.2, 0.3, 0.45, 0.6, 0.8, 1.0, 1.4 |
| | $\beta$, % of a lap | 0 to 1.4 in 12 steps |
| | $\rho$ | 1, 0.75, 0.5, 0.25, 0 |
| Simulator | Start noise, s | 0, 0.25, 0.5, 1, 2 |
| | Race-day noise, % of a lap | 0, 0.15, 0.3, 0.45, 0.6 |
| | Spread of planned stops, laps | 0, 1.5, 3 |

The values tried lie closer together near 0, so that a small effect is not missed; the lists are a judgement. $\kappa$
and $\sigma$ are chosen together; $\beta$ and then $\rho$ with the others held. All candidates run on the same random
numbers, and each runs every earlier race 5,000 times. Before the weekend a candidate is judged by the average of itself and its neighbours, so a single lucky value
cannot win. The forecasts after practice use the settings of the forecast before the weekend.

## Race day values

Three things in real races differ from what the simulator's inputs give. They are set per season from the races before
it (`predictor/race_day.py`) and put on the simulator when a forecast is made, never while settings are fitted. A season
without values of its own uses the latest ones, so 2027 runs on those of 2026.

| Value | 2026 | Meaning |
|---|---|---|
| Wear scale | 1.93 | Times the field's tyre wear, so that a new set gains the time it gains in real races |
| Exit shift | 1.70 | Added to the log-odds of a pass on the first flying lap after a green-flag stop |
| Pace spread | 0.85 | Times the spread of each car's race pace, from qualifying on |

- **Wear scale.** The simulator's gain from a new set is measured at several wear rates; the scale is the one at which
  it equals the gain in real races.
- **Exit shift.** With it the simulator has as many passes on that lap as real races. On the log-odds 1.70 multiplies
  the odds by $e^{1.70} = 5.5$.
- **Pace spread.** 0.85 gave the best score of the values tried. Below 1 means that the pace is known a little better
  than the pace model says.

After qualifying, the wear scale and the pace spread also follow the races of the season so far, see [learning from
finished races](weekend-evidence.md#learning-from-finished-races).

## Retirements

Each simulation retires cars by the chances described in [race inputs](race-inputs.md#retirements). A retired car is
placed behind all finishers and everyone behind it moves up. The simulator uses chances by circuit and team, the second
model the field's average.

In the forecast after qualifying, the chance also depends on the starting place, because cars at the back retire more
often. The outcome table is moved on the log-odds:

```math
\text{logit}\, P_i^{\text{new}} = \text{logit}\, P_i + a + b \cdot \frac{\text{slot}_i - 10.5}{10}
```

with $a$ and $b$ fitted per season on the races before it (2026, and 2027 until it has its own: $-0.153$ and $0.400$).
$\text{logit}(P) = \ln \frac{P}{1 - P}$ is the logarithm of the odds; moved on this scale, a chance always stays between
0 and 1. 10.5 is the middle of 20 starting places and 10 makes $b$ the change over ten places: from the front to the
back half the odds rise by $e^{0.400} = 1.5$ times. The chance to win and the split between mechanical failures and
incidents stay as they were. The positions do not move here, and points follow the position, so the chance to score
stays as well: what the retirements gain or lose is taken from or given to finishing outside the points.

## Dry and rain

A race has one set of simulations and two versions. The rain version is the forecast as simulated. The dry version, from
qualifying on, is the same forecast made surer of itself, because dry races follow the forecast more closely than the
simulations say:

```math
P^{\text{dry}}(i, p) \propto P(i, p)^{1.35}
```

scaled until every driver's chances and every position's chances sum to 1 again. Retirement chances stay, unless a
favourite's chance to win leaves no room for them. The chances to score follow the new positions, and nobody's is larger
than the chance to finish in the top ten, so together they never pass ten cars. In the first 11 races of a season with new technical regulations the two versions are the same, and so are they before qualifying.

- **A power** makes likely results more likely and unlikely ones less, and keeps their order. Of two results with
  chances of 2 to 1 it makes $2^{1.35} = 2.5$ to 1.
- **1.35** is the power with the best score on dry races under settled rules.
- **11 races** are half a season. In the first halves of 2022 and 2026 the forecasts were not too cautious but a little
  too sure.

**Which one is expected** comes from the newest rain forecast: rain when at least 0.5 mm fall over the hours of the
session, 2 hours for qualifying and 3 for the race. Without a rain forecast, dry is expected. With forecasts made two
hours before the start this names the right version in 94 % of 67 races and finds five of the seven rainy ones.

## Number of simulations

A race forecast runs 20,000 simulations per model and repeats them with three sets of random numbers. The published
forecast is the average of the three. The random error of a chance $P$ from $D$ simulations is

```math
\sqrt{\frac{P\,(1 - P)}{D}}
```

It is largest at 50 %: 0.35 percentage points with one set, 0.2 with three. The root is why more simulations soon help
little.
