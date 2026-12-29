# Prediction engine

The prediction engine forecasts two sessions of every race weekend: the order of qualifying and the finishing order of
the race. It forecasts each of them several times, from before the first practice until the starting grid is published,
and every forecast is a probability for every driver in every position.

It answers with probabilities because one race is not predictable to the place. A forecast says how likely each result
is, given what was known at that moment and nothing later.

## How a forecast is made

```mermaid
flowchart TD
    arc[("Archive")] --> gate["Cutoff gate<br/>only what was known at that moment"]
    gate --> pace["Pace model<br/>car, driver, session and weekend"]
    pace --> form["Qualifying correction<br/>recent form, circuit, practice"]
    form --> knock["Q1, Q2, Q3 simulated"]
    knock --> qf["Qualifying forecast"]
    knock --> grid["Starting grid<br/>simulated or known, penalties applied"]
    pace --> shift["Weekend evidence<br/>long runs, push laps, sprint"]
    shift --> sim["Lap-by-lap race simulator"]
    shift --> simple["Second race model"]
    grid --> sim
    grid --> simple
    events["Race inputs<br/>stops, tyres, passing, safety cars"] --> sim
    sim --> mix["Average of the two"]
    simple --> mix
    retire["Retirement chances"] --> mix
    mix --> rf["Race forecast"]
    qf --> ledger[("Forecast ledger")]
    rf --> ledger
```

| Part | Does | Document |
|---|---|---|
| Pace model | Tracks how fast every car and driver is, from every session since 2018 | [Pace model](prediction/pace-model.md) |
| Qualifying forecast | Corrects the pace with form and practice, then runs Q1, Q2 and Q3 | [Qualifying forecast](prediction/qualifying-forecast.md) |
| Race forecast | Combines two race models for each forecast moment | [Race forecast](prediction/race-forecast.md) |
| Race simulator | Runs a race lap by lap: battles, stops, safety cars | [Race simulator](prediction/race-simulator.md) |
| Race inputs | Learns stops, tyre wear, passing, neutralisations and retirements from earlier races | [Race inputs](prediction/race-inputs.md) |
| Weekend evidence | Moves race pace towards what this weekend's sessions show | [Weekend evidence](prediction/weekend-evidence.md) |
| Championship | Simulates the rest of a season from the current standings | [Championship](prediction/championship.md) |
| Ledger and operations | Records, scores and publishes the forecasts | [Forecast ledger](prediction/forecast-ledger.md) |
| Evaluation | Measures forecasts on past seasons as if they were live | [Evaluation](prediction/evaluation.md) |

The code is in [services/predictor](../services/predictor/README.md). A race weekend is run from the
[runbook](../services/predictor/RUNBOOK.md).

## Forecast moments

A forecast is made after every session that comes before its target.

```mermaid
flowchart LR
    subgraph normal ["Normal weekend"]
        direction LR
        a0["Before the weekend"] --> a1["After FP1"] --> a2["After FP2"] --> a3["After FP3"] --> a4["After qualifying"] --> a5["After the grid"]
    end
    subgraph sprint ["Sprint weekend"]
        direction LR
        b0["Before the weekend"] --> b1["After FP1"] --> b2["After sprint qualifying"] --> b3["After the sprint"] --> b4["After qualifying"] --> b5["After the grid"]
    end
```

| Moment | Name in the code | Qualifying | Race | What is new |
|---|---|---|---|---|
| Before the weekend | `pre_weekend` | yes | yes | Entry list, all earlier events |
| After FP1, FP2 or sprint qualifying | `after_FP1`, `after_FP2`, `after_SQ` | yes | yes | That session |
| After the latest session before qualifying | `last` (qualifying), `after_practice` (race) | yes | yes | FP3, or the sprint |
| After qualifying | `last` (race) | | yes | The qualifying order and the penalties published by then |
| After the starting grid is published | `after_grid` | | yes | The FIA grid with every penalty |

A penalty announced after the qualifying forecast is counted in the forecast after the grid. The one after qualifying
stays as it was made. Every published forecast carries the time of the information it used.

A session's data counts as known 30 minutes after a practice or qualifying ends and 60 minutes after a sprint or race.
Both times are a judgement, because past data carry no time of publication.

## Which models serve which moment

Every race forecast is the average, in equal parts, of two race models that run on the same pace. They make [different
mistakes](prediction/race-forecast.md), which the average partly evens out.

| Moment | Qualifying pace | Race: first model | Race: second model |
|---|---|---|---|
| Before the weekend | With race estimation error | Simulator with stops, tyres and safety cars | Simulator with battles only |
| After practice | Without it | The same, moved by the weekend's evidence | The same, moved by the weekend's evidence |
| After qualifying | | Simulator with stops, tyres, safety cars, driver battles and held-up gaps | Score model with a front-row bonus |
| After the grid | | The same without driver battles | Score model with a front-row bonus and split grid |

If the session that sets the grid has no classification when the forecast after qualifying is due, a version without the
race day values takes its place.

## Two versions for the weather

Every session is forecast dry and in rain. The rain forecast on hand decides which one is expected and shown first; the
other says what to expect if the weather turns out differently. How the versions differ is described in [the race
forecast](prediction/race-forecast.md#dry-and-rain) and [the qualifying
forecast](prediction/qualifying-forecast.md#rain).

## What a forecast holds

Everything in a forecast comes from the same simulated sessions, so its numbers agree with each other: every simulation
has one winner, each driver's position chances sum to 1 and so do each position's. Later steps that change a forecast
keep this: winning is never likelier than scoring, scoring never likelier than a position that pays points, and no more
cars score than there are such positions. A forecast that breaks one of these is refused.

| Field | Qualifying | Race |
|---|---|---|
| Chance of every position, expected position, central 80 % range | yes | yes |
| Win, or fastest in qualifying, top 3, top 10 | yes | yes |
| Outcome: win, other points, outside points, mechanical retirement, incident or other | | yes |
| Expected championship points | | yes |

With $c_{ip}$ the number of the $D$ simulations in which driver $i$ of $n$ finishes in position $p$, the forecast is

```math
P(i, p) = \frac{c_{ip} + 1/n}{D + 1}
```

The added share is one imaginary simulation with a random order. It keeps every result possible, whatever the number of
simulations. Without it, a result that no simulation happened to give would have a chance of exactly 0, although it can
happen. With 20,000 simulations it moves no chance by more than 0.005 percentage points.

## Rules the engine keeps

- **Nothing from the future.** Every read passes a gate that knows the forecast's cutoff. Asking for a session that was
  not yet available is an error, not a warning. Settings for a season are fitted on data from before 1 January of that
  season.
- **Known facts count in full.** A published penalty, withdrawal or starting grid is applied as the rules say, never by
  a weight.
- **No favourites.** Every driver, team and season goes through the same formulas. No name appears in the model.
- **Measured inputs only.** Car upgrades, news and betting odds are not inputs.
- **Repeatable.** The random numbers come from the event, the session and the moment, so the same inputs give the same
  forecast.

## Data it reads

| Source | Used for |
|---|---|
| Session timing, tyres and track status (FastF1, 2018 on) | Pace, tyres, stops, battles, neutralisations |
| Results, lap times and pit stops (Jolpica, 1996 on) | Circuit incident and safety car rates, stop times and counts |
| FIA documents | Entry lists, grid penalties, starting grids |
| Rain forecasts (Open-Meteo) | Which weather version is expected |
| Reviewed retirement causes, circuit layouts, race distances | Outcomes, race length |

## Limits

- Fuel loads, engine modes and run plans are not published. They stay in the forecast as uncertainty.
- The race simulator has no wet race of its own. The rain version of a race is the forecast without the extra certainty
  of a dry race.
- Cars that start far behind their pace, usually after a penalty, recover more places in real races than in the
  simulator.
- Before the weekend the typical lap comes from an earlier race at the circuit. A new layout uses its own only once
  qualifying has run.
- Past data carries no publication time, so past forecasts are rebuilt with estimated times and may use results that
  were corrected later.
- From 2023 the timing feed gives most retirements no cause. The causes come from race reports reviewed by hand, and an
  unknown cause stays unknown.
