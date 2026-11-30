# Running a race weekend

How the forecasts of a live weekend are captured, scored and checked, by hand, with
three commands. Everything runs from the repository root with the project's Python
environment (`predictor` and `f1data` on the path).

What gets forecast, and when, is fixed in `src/predictor/shadow.py`: the serving
champions on every route, the official challenger where there is one (race after the
published grid: the top-three bonus with the pooled split; race at the last cutoff:
the simulator alone), the bonus alone as a diagnostic, each in seed batches 3, 4 and 5.
You never name a model.

## Once before the season

1. Download the season's schedule and the winter's data:
   `f1data fastf1 discover --years 2027`, then `f1data reference build`.
2. Build the season pack (every model fitted on data before 1 January; hours, once):
   `predictor weekend prepare-season 2027`. It ends with `season pack ready`.
   Do not change the predictor's code during the season: a changed code refuses the
   pack (`status` says so) and the season's forecasts stop.
3. Choose a backup folder outside this repository (another drive or a synced folder)
   and set it for every session: `setx F1_FORECAST_BACKUP D:\f1-forecast-backup`.
   Captures and scores copy the ledger there; `status` shows when it was last done.

## Every weekend

| When | Command | Captures |
|---|---|---|
| After the previous race is in, before first practice | `predictor weekend capture 2027-05` | qualifying and race before the weekend |
| After the last practice is in, before qualifying | the same | qualifying at its last cutoff |
| After qualifying is in, before the race | the same | race at its last cutoff |
| After the FIA starting grid is published, before the race | the same | race after the grid |
| Once the race results are in (from three hours after the race) | `predictor weekend score 2027-05` | scores, season report |

Run `capture` as often as you like: it fetches what is new (FastF1 sessions from two
hours after their start, FIA documents, Jolpica, then the reference), forecasts every
route that is open and not yet in the ledger, and leaves everything already written
alone. If it stops halfway (a crash, a closed laptop), run it again: it fills only the
gaps.

After every command, read what `status` prints (it also runs on its own:
`predictor weekend status 2027-05`):

```
2027-05 at 2027-05-02T15:10:00+00:00
season pack: ready
  Q pre_weekend captured: 6 live, 0 late of 6; closes 2027-05-01T10:00:00+00:00
  Q last        DUE NOW: 0 live, 0 late of 6; closes 2027-05-02T14:00:00+00:00
  R pre_weekend captured: 3 live, 0 late of 3; ...
  R last        not open yet (waiting for 2027-05-4 (Q) in the archive)
  R after_grid  not open yet (no FIA starting grid published yet)
last capture 2027-05-02T15:02: fetch ok
scored: 0 forecasts
backup: last 2027-05-02T15:09 to D:\f1-forecast-backup
ledger: verified
```

- `DUE NOW`: run `capture`.
- `not open yet (...)`: the reason names what it waits for. Waiting for a session that
  ended more than two hours ago usually means FastF1 has not published it yet: try
  again in half an hour.
- `MISSED`: the window closed without a forecast in it. Nothing can repair that; a
  later `capture` still writes the forecasts, labelled `late` (kept, but never part of
  the season-end decision).
- `FETCH FAILED`: the line shows the step and its last output. A failed FIA or Jolpica
  step matters only if a route waits on it; rerun `capture`.

### A session that never runs

If a session is cancelled (weather, a track problem), a route that waits for it waits
forever. Declare it once, with the reason:

```
predictor weekend declare-missing 2027-05-3 --reason "FP3 cancelled (rain)"
```

Session IDs are `<season>-<round>-<slot>`; `status` names the one a route waits for.
Only declare a session that will never have data: one that has not arrived yet is
not missing.

### A changed result

Stewards can change a classification after the race. Run `score` again once the
change is in the archive: the new scores are added beside the old ones, each naming
the result version it read; reports use the latest.

## Checking

- `predictor weekend verify 2027`: every entry's hash and the chain of the season's
  ledger (also shown by `status`).
- `predictor weekend backup 2027`: copy now.
- The season report: `data/forecasts/reports/2027.md` (and `.csv`), rewritten by each
  `score`. It is descriptive: the promotion decision is taken once, after the last race.

## Where things are

`data/forecasts/`: `ledger/<season>.jsonl` (forecasts, append-only, hash-chained),
`attempts/` (every capture and score, with fetch output), `scores/`, `inputs/`
(reference tables the forecasts read, by content), `reports/`, `packs/`.
Never edit these files by hand: an edit breaks the chain and `verify` reports it.

## Rehearsal

A rehearsal runs the same commands on a past weekend whose result is held back, with
a set clock (`--now`, refused outside a rehearsal):

```
predictor weekend rehearsal-init --data-root data/rehearsal/r2026-20 --source data --season 2026
predictor weekend prepare-season 2026 --data-root data/rehearsal/r2026-20 --source data
predictor weekend capture 2026-20 --data-root data/rehearsal/r2026-20 --now 2026-11-06T12:00Z
...
predictor weekend rehearsal-remove --data-root data/rehearsal/r2026-20
```

The rehearsal links the source archive (never writes to it); each `capture` links in
the sessions available at its clock and rebuilds the rehearsal's own reference.
