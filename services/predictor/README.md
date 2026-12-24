# Predictor

The prediction engine: qualifying and race forecasts for every moment of a race weekend, and the ledger that records
them.

How the forecasts are made is described in [design/prediction-engine.md](../../design/prediction-engine.md). A weekend is
run from the [runbook](RUNBOOK.md).

```mermaid
flowchart LR
    arc[("Archive")] --> view["archive, targets"]
    view --> pace["laps, program, pace"]
    pace --> quali["practice_facts,<br/>qualifying_form"]
    pace --> race["race, race_sim,<br/>battles, retirements"]
    race --> part["evidence, mixtures,<br/>race_day, race_learning,<br/>conditions"]
    quali --> route["models<br/>which one serves when"]
    part --> route
    route --> week["routes, live, weekend"]
    route --> eval["evaluation"]
    week --> led[("ledger")]
    led --> pub["publish"]
```

## Modules

**Data**

| Module | Does |
|---|---|
| `archive` | Reads the archive as it was at a cutoff. Any later data raises `CutoffViolation` |
| `targets` | Final classifications and race outcomes |
| `rules`, `gridrules` | Points by season, regulation changes; the FIA's grid penalty procedure |
| `track` | Circuit layouts and race distances |

**Pace**

| Module | Does |
|---|---|
| `laps` | Clean laps; race, push and long-run pace on equal tyres and fuel; wet sessions |
| `program`, `kernels/pace` | The pace filter: its steps are recorded in Python and replayed in Rust |
| `pace` | The pace model, the fit of its settings, the simulated knockout |
| `stintnoise` | How far a race pace's reported error understates its real error |
| `practice_facts`, `qualifying_form` | The correction of the qualifying forecast |

**Race**

| Module | Does |
|---|---|
| `race` | Grids, the two race models and the fit of their settings |
| `race_sim`, `kernels/race` | What a race needs (passing, stops, wear, neutralisations) and the lap-by-lap simulation in Rust |
| `battles` | Each driver's attack and defence |
| `retirements` | Retirement chances by circuit and team |
| `evidence` | What the weekend has shown about race pace |
| `mixtures` | The race forecast pooled from two models, with the weekend's evidence and the values of the race day |
| `race_day`, `race_learning` | Values set per season from real races, and how they follow new races |
| `conditions` | The dry and rain versions; the rain forecast |

**Season, forecasts and operations**

| Module | Does |
|---|---|
| `championship`, `season` | Points and standings; the rest of a season simulated |
| `forecast`, `baselines` | The forecast every model returns; the simple reference forecasts |
| `models` | Which model serves which moment, and how each is built |
| `evaluation`, `calibration` | Forecasts of past seasons, scores and comparisons |
| `fitcache` | Saved settings |
| `routes`, `live`, `weekend` | What is forecast and when; cutoffs and windows; season pack, captures and scores |
| `ledger`, `publish` | The forecast ledger; the documents for the website |
| `cli` | Commands |

**Tables in the package**

| File | Holds |
|---|---|
| `circuit_layouts.csv`, `event_distances.csv` | Layout of every event; race distances |
| `qualifying_form.csv` | Weights of the qualifying correction, by season and moment |
| `race_learning.csv` | Measurements of finished races |

Some values are measured once a year, on the seasons before the new one: `pace.STINT_SCALE`, `race_day.RACE_DAY`,
`race_day.SLOT_RISK` and the rows of `qualifying_form.csv`.

## Install

```powershell
make predictor-install      # the package and both Rust modules (needs a Rust toolchain)
make predictor-native       # the Rust modules again after a change
f1data reference build      # the reference tables, after every change of the archive
```

## Evaluation

```powershell
predictor evaluate --session Q --cutoff last --models uniform champion --reference uniform
predictor evaluate --session R --cutoff last --models qualifying race_champion --reference qualifying `
    --seasons 2024 2025 --seed-batch 3 --fit-draws 4000 --draws 20000 --save-forecasts
predictor compare-batches --runs <run of batch 3> <run of batch 4> <run of batch 5> --reference qualifying
predictor calibrate --run <run saved with --save-forecasts> --models race_champion
```

- `champion` and `race_champion` are the served forecasts: for every moment they use the model of that moment.
- `--cutoff` takes `pre_weekend`, `after_FP1` (or another session), `last` and, for races, `after_practice` and
  `after_grid`.
- `--seasons` defaults to 2019 to 2023.
- `--seed-batch` chooses a set of random numbers; `compare-batches` compares models on the average of several.
- A run is written to `services/predictor/data/runs/`: scores per event, summary, comparison with the reference, settings
  and a manifest with the code and data it used.

What the scores mean is described in [Evaluation](../../design/prediction/evaluation.md).

## Tests

```powershell
python -m pytest services/predictor
```
