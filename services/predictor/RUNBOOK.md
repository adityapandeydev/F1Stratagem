# Running a season

How a season is prepared, and how the forecasts of a live weekend are captured, scored and
checked, by hand. Everything runs from the repository root with the project's Python
environment (`predictor` and `f1data` on the path).

What gets forecast, and when, is fixed in `src/predictor/routes.py`: at every moment of
the weekend, the qualifying order and the race result, for a dry session and for one in
rain, each from three sets of random numbers (seed batches 3, 4 and 5). You never name a
model.

## At the end of a season

Once the last race is scored and the season's results were fetched again on 31 December
(`f1data race sweep 2027`), in this order:

1. `predictor yearly-values 2028`: measures what changes from year to year (tyre wear, passes
   after a stop, how sure a race pace is, retirements by starting place, the weights of the
   qualifying correction) on the seasons before 2028 and stores it in the package. It ends with
   `values of 2028 stored`. `--dry-run` shows the values and stores nothing. From this moment
   the pack of 2027 is refused, so score the last race first.
2. `predictor weekend prepare-season 2028`: the season pack, the models fitted on data before
   1 January (hours, once). It ends with `season pack ready`.
3. `predictor race-settings 2027`: how the races of the finished season run, for the driver
   swaps (hours).
4. `predictor calendar prepare 2028`: the race model of the fan calendars (hours).

Commit the changed tables `season_values.csv` and `qualifying_form.csv` in
`services/predictor/src/predictor/`.

The first step keeps what it worked out about past races in `data/yearly-values/`, so a year
adds only its own races. Without that folder it works out every season again.

## Once before the season

1. Download the season's schedule and the winter's data:
   `f1data fastf1 discover --years 2027`, then `f1data reference build`.
2. Check the season pack: `predictor weekend status 2027-01` says `season pack: ready`. If it
   names missing values, run `predictor yearly-values 2027` and then
   `predictor weekend prepare-season 2027`: without them no forecast is made.
   Do not change the predictor's code during the season: a changed code refuses the
   pack (`status` says so) and the season's forecasts stop.
3. The backup folder is `D:\Aditya\F1_forecasts` (another disk), set for your user as
   `F1_FORECAST_BACKUP`. Captures and scores copy the forecasts there; `status` shows
   when it was last done.
4. If FastF1 reports that access was refused, sign in again (interactive):
   `python -m fastf1 auth f1tv --authenticate`.

## Every weekend

| When | Command | Captures |
|---|---|---|
| After the previous race is in, before first practice (best after the FIA entry list) | `predictor weekend capture 2027-05` | qualifying and race before the weekend |
| After FP1 is in, until 30 minutes into the next session | the same | qualifying and race after FP1 |
| Normal weekend: after FP2 is in, until 30 minutes into FP3 | the same | qualifying and race after FP2 |
| Sprint weekend: after sprint qualifying is in, until 30 minutes into the sprint | the same | qualifying and race after sprint qualifying |
| After the latest session before qualifying is in (FP3; the sprint on a sprint weekend), before qualifying | the same | qualifying at its last cutoff, race after practice |
| After qualifying is in, before the race | the same | race at its last cutoff |
| After the FIA **final** starting grid, before the race (usually the last hour) | the same | race after the grid |
| Once the race results are in (from three hours after the race) | `predictor weekend score 2027-05` | scores, season report |
| After the scores | `predictor weekend titles 2027` | who becomes champion, from the new standings |
| Three days after the race, and again after ten | `f1data race download 2027-05`, `f1data race check 2027-05` | what the archive still lacks of the weekend, by name |

A forecast after a session the weekend does not have is neither made nor counted as
missed. If only one session runs before qualifying, there is one forecast, the one after
the latest session.

Each forecast is made twice: dry and in rain. The rain forecast on hand says which one is
expected (rain: 0.5 mm or more over the session's hours); that one is shown first, the
other is what to expect if the weather turns out the other way. Without a rain forecast
dry is expected. The two versions of a race come from the same simulated races; they
differ from the forecast after qualifying on (never in the first 11 races of a season
with new rules), where the dry one is surer of itself. Before that they are the same.

The race forecast after qualifying starts the cars where the stewards' published grid
penalties put them at the time it is made. A penalty announced later is in the forecast
after the final grid; the earlier one stays as it was, with the time it was made.

Run `capture` as often as you like. It fetches what is new for the previous and the
current event from every source the archive keeps (FastF1 sessions with telemetry from
two hours after their start, Jolpica with laps, Open-Meteo for weekends a week past,
FIA documents of every category) with `f1data race download`, the same download the
backend runs: first the rain forecast for the coming days and what the forecasts read,
then, after they are written, the rest. It rebuilds the reference, and forecasts every
open route whose inputs or expected conditions have changed since its last forecast.
Each forecast records exactly what it read; new information (the entry list, a late session, the final grid, a
revised grid) makes a new forecast beside the earlier one, and the official forecast of
a route is its latest one made in time with both conditions and every seed batch complete, all on the same code, season
pack and learned values. If a
capture stops halfway (a crash, a closed laptop), run it again: it completes the same
forecast and leaves everything written alone.

**Exit status.** `capture` and `score` exit with 0 when everything worked. If only a
fetch step failed they print `RETRY: ...` naming the step and exit with 75: run the
same command again (later, if a provider is down). A capture also exits with 75 and prints
`WAITING: ...` when a session, or in the last hour before the race the final grid, is due
but not in yet while its forecast can still be made in time: run it again every 10 to 15
minutes, or the forecast is missed. Any other failure (`ERROR: ...`, for
example no season pack) exits with 1: a rerun alone will not fix it. The forecasts or
scores they could make with what the archive holds are kept either way.

After every command, read what `status` prints (it also runs on its own:
`predictor weekend status 2027-05`):

```
2027-05 at 2027-05-02T15:10:00+00:00
season pack: ready
FIA entry list: in the archive (published 2027-05-01T08:00:00+00:00)
FIA starting grid: none yet
qualifying: dry expected (0.0 mm, forecast fetched 2027-05-02T15:01:12+00:00)
race: rain expected (1.4 mm, forecast fetched 2027-05-02T15:01:12+00:00)
  Q pre_weekend captured: official 3f2a...; issuances: 3f2a... 6/6 live; closes 2027-05-01T10:00:00+00:00
  Q after_FP1   captured: official 5b7d...; issuances: 5b7d... 6/6 live; closes 2027-05-01T14:30:00+00:00
  Q after_FP2   captured: official c914...; issuances: c914... 6/6 live; closes 2027-05-02T10:30:00+00:00
  Q last        DUE NOW: official none; closes 2027-05-02T14:00:00+00:00
  R pre_weekend captured: official 81c0...; issuances: 81c0... 6/6 live; ...
  R after_FP1   captured: official 27aa...; issuances: 27aa... 6/6 live; ...
  R after_FP2   captured: official e03f...; issuances: e03f... 6/6 live; ...
  R after_practice DUE NOW: official none; closes 2027-05-02T14:00:00+00:00
  R last        not open yet (waiting for 2027-05-4 (Q) in the archive): official none; ...
  R after_grid  not open yet (waiting for 2027-05-4 (Q) in the archive): official none; ...
last capture 2027-05-02T15:02: fetch ok
scored: 0 forecasts
backup: last 2027-05-02T15:09 to D:\Aditya\F1_forecasts
ledger: verified
```

- `DUE NOW`: run `capture`. `DUE NOW (new inputs since the official forecast)`: new
  information arrived; capturing again keeps the forecast current.
- `captured with inputs missing (...)`: a session due by the cutoff was not in the
  archive; the forecast is kept as `incomplete` (never official). Capture again once
  it is in.
- `not open yet (...)`: the reason names what it waits for. A session that ended more
  than two hours ago usually means FastF1 has not published it yet: try again in half
  an hour. The race after the grid waits for the final grid (`only a provisional ...`).
- `CANNOT CAPTURE (...)`: no roster could be formed (no entry list and no session), or
  two drivers share a car number. Fix the cause, then capture.
- `MISSED`: the window closed without an official forecast. Nothing can repair that; a
  later `capture` still writes forecasts, labelled `late` (kept, never published).
- `FIA DOWNLOAD FAILED: ...`: a document of this event did not download; every capture
  tries it again.
- `race: dry expected (no rain forecast in the archive)`: none was fetched yet, or none
  covers the session (they reach 7 days ahead). If the last capture says `rain forecast`
  failed, run it again.
- `FETCH FAILED`: the step and its last output; run the command again.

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

Stewards can change a classification after the race. Run `score` again: it fetches
the event's qualifying and race again from the provider and scores against what it
finds. A race before it whose stored result changed is scored and measured again at the same
time, so the next `score` picks up a correction of the race before. Each score names the result version it read (stored in `inputs/`); the version
observed by the latest `score` is the current one (`status`: `result R: version ...`),
earlier versions stay listed. If the refetch failed, `status` says `REFRESH FAILED`
and `score` exits non-zero: run it again.

## Publishing for the website

The website gets a published copy of the ledger, one JSON document per line
(contracts in `contracts/import/v1/`); the same ledger always prints the same documents:

```
predictor weekend publish 2027-05          the official forecasts, their three seed batches averaged
predictor weekend publish-scores 2027-05   those forecasts scored against the result observed last
predictor weekend publish-head 2027        the ledger's head (commits to every forecast)
predictor weekend publish-titles 2027-05   the title chances before the weekend and after the race
```

Both versions of a session are published, with `expected` (true for the one to show
first) and `rain_mm`. Scores cover the version for the conditions that happened, and the
expected one even when the weather was the other.

The title chances are written once per state of the standings: running `titles` again without a new result adds
nothing, and after a changed result it writes them anew.

A route with no official forecast (none made in time, or inputs missing) publishes
nothing.

## Checking

- `predictor weekend verify 2027`: every entry's hash and the chain, and every stored
  input and result target by its content (also shown by `status`).
- `predictor weekend verify 2027 --deep`: also that the archive can reproduce every
  forecast (each session snapshot a forecast read is there and intact); names the
  session if not. Slower; run it after the season and before trusting a restore.
- `predictor weekend verify 2027 --backup-dir D:\Aditya\F1_forecasts`: checks the
  backup itself. To restore, copy that folder to `data/forecasts`.
- `predictor weekend backup 2027`: copy now.
- The season report: `data/forecasts/reports/2027.md` (and `.csv`), rewritten by each
  `score`: every route each weekend owes, with its score or what is missing. `rps` is the version for the
  weather that came, `expected_rps` the one shown first, `plain_rps` a dry race before it was made surer.

## Where things are

`data/forecasts/`: `ledger/<season>.jsonl` (forecasts, append-only, hash-chained),
`attempts/` (every capture and score, with fetch output), `scores/`, `results/` (the
result version each score observed), `inputs/` (reference tables and result targets,
by content), `reports/`, `packs/`.
Never edit these files by hand: an edit breaks the chain and `verify` reports it.

## Rehearsal

A rehearsal runs the same commands on past weekends with a set clock (`--now`, refused
outside a rehearsal), on a data root of its own. It never writes to the archive:

```
predictor weekend rehearsal-init --data-root data/rehearsal/replay --source data --season 2026
predictor weekend prepare-season 2026 --data-root data/rehearsal/replay --source data
predictor weekend capture 2026-20 --data-root data/rehearsal/replay --now 2026-11-06T18:30Z
...
predictor weekend score 2026-20 --data-root data/rehearsal/replay --now 2026-11-08T22:00Z
predictor weekend rehearsal-remove --data-root data/rehearsal/replay
```

Each `capture` and `score` first brings the rehearsal to its clock: the sessions whose data
was available, the FIA documents published, and results, lap charts and F1DB of the races
finished by then; the rain forecast is the one issued by then. `rehearsal-fetch EVENT --now
TIME` does only that, for whatever else reads the data root; `f1data` refuses to download
there. Let the clock only go forward: the forecasts already written stay.

The clock stops before a weekend of a sealed round (`f1data`'s `config/sealed-rounds.json`)
until `rehearsal-open 2026-21 --data-root ... --source FOLDER` opens it and
names the folder that keeps it; its sessions then appear one by one.

To rehearse trouble: `"withhold": {"2026-20-4": "2026-11-08T06:00Z"}` in `REHEARSAL.json`
holds a session back until that time, as a download that failed. For a result that changes
afterwards, put a changed copy of the session's folder in place of its link and run `score`
again.
