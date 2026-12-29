# Forecast ledger

A forecast is only worth something if it was made before the session and cannot be changed afterwards. The ledger is an
append-only record of every live forecast, with what it read and when it was made.

How to run a weekend is described in the [runbook](../../services/predictor/RUNBOOK.md).

## A weekend

```mermaid
sequenceDiagram
    participant O as Operator
    participant W as predictor weekend
    participant D as f1data
    participant A as Archive
    participant L as Ledger
    O->>W: capture 2027-05
    W->>D: fetch what is new
    D->>A: sessions, documents, rain forecast
    W->>A: read at each open moment's cutoff
    W->>L: append the forecasts that are new
    Note over O,L: repeated after every session
    O->>W: score 2027-05
    W->>D: fetch the result
    W->>L: write scores beside the forecasts
    O->>W: publish 2027-05
    W-->>O: documents for the website
```

## The season pack

Before a season every setting is fitted on the data up to 1 January and stored as one pack. All forecasts of the season
use it, so the first and the last race are forecast by the same model. The pack knows the code and the data it was made
from, and a capture refuses to run on other code. Results that arrive during the season change what the models know,
never their settings.

## Windows

A forecast is **live** only when it was written inside its window with all its inputs present.

| Moment | Opens | Closes |
|---|---|---|
| Before the weekend | The previous race is in the archive | First session starts |
| After FP1, FP2 or sprint qualifying | That session is in | 30 minutes into the next session |
| Latest session before qualifying | That session is in | Qualifying starts |
| After qualifying | Qualifying is in | The race starts |
| After the grid | The FIA's final starting grid is in | The race starts |

The 30 minutes give the forecast time to be calculated and are a judgement. Nothing of the next session gets in, because
a forecast reads only what was known at its moment.

A forecast written after its window is kept as **late** and one without all its inputs as **incomplete**. Neither is
ever the official one. A window that closes without a live forecast is a **miss**.

```mermaid
stateDiagram-v2
    [*] --> Waiting
    Waiting --> Due: inputs in the archive
    Due --> Live: captured in its window
    Due --> Missed: window closes
    Live --> Due: new information
    Live --> Official: latest complete one at closing
    Missed --> Late: captured afterwards
    Official --> Scored: result known
    Scored --> [*]
```

## An entry

| Field | Holds |
|---|---|
| Event, session, moment, weather version | What is forecast |
| Model, set of random numbers | Which forecast of it |
| Issuance | A hash of everything the forecast depends on: roster, grid, penalties, session files, reference tables, expected weather, the [values learned from finished races](weekend-evidence.md#learning-from-finished-races), the code and the season pack |
| Forecast | Every position's chance, outcome chances, expected points |
| Inputs | Each file by its hash; reference tables are stored with the ledger |
| Code and pack | Versions it ran on |
| Issued | Time, and whether it was live |
| Hash, previous hash | The chain |

The issuance decides whether a forecast is new. The same inputs give the same issuance and are not written twice, so a
capture can be repeated at any time. New information, such as an entry list or a changed grid, gives a new issuance
beside the old one. A forecast is the average of three sets of random numbers in each weather version, and it is only
official when all of them were made on the same code, pack and learned values.

## The chain

Each entry contains the SHA-256 of the entry before it:

```math
h_k = \text{SHA256}(\text{entry}_k,\; h_{k-1})
```

$h_k$ is the hash of entry $k$ and $h_{k-1}$ that of the entry before. SHA-256 turns any text into a number of 256 bits.
The smallest change to the text gives a completely different number, and no way is known to find a second text with the
same one.

Changing one forecast changes every hash after it. The head of the chain can be published, which commits to all
forecasts made so far. `verify` recomputes the chain and every stored input.

## Scores and results

Results never enter the ledger. A score names the forecast by its hash and the version of the result it was compared
with, because stewards change classifications. After a change the event is scored again and both versions stay on
record. Qualifying is scored against the qualifying order, the race against the final classification.

Both weather versions are scored, because they answer different questions. The season report shows for each moment:

| Figure | Answers |
|---|---|
| Score of the version for the weather that came | How good the forecast is once the weather is known |
| Score of the version that was expected | How good the forecast was that readers saw first |
| Weekends with the weather as expected | How good the choice between the two was |
| Dry races: score before the forecast was [made surer](race-forecast.md#dry-and-rain) | Whether making it surer helps |

## Files

All of it is under `data/forecasts/`:

| Path | Holds |
|---|---|
| `ledger/<season>.jsonl` | The forecasts, one per line |
| `scores/<season>.jsonl`, `results/<season>.jsonl` | Scores, and the result version each score run saw |
| `attempts/<season>.jsonl` | What every capture tried and fetched |
| `inputs/` | Reference tables and results, named by their hash |
| `packs/<season>/` | The season pack |
| `learning/<season>.jsonl` | [What finished races taught](weekend-evidence.md#learning-from-finished-races) |
| `reports/<season>.md` | The season so far |

After every capture and score the folder is copied to a backup on another disk.

## For the website

`publish`, `publish-scores` and `publish-head` print documents in the format of `contracts/import/v1`. Only official
forecasts are published. Each is the average of its three sets of random numbers and carries

- the weather version, whether it is the expected one, and the millimetres of rain forecast;
- `information_cutoff_utc`, the time up to which information was used. A page can use it to say that a forecast after
  qualifying does not contain penalties announced later.
