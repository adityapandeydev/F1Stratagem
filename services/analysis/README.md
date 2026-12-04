# Analysis service

Measurements computed from the archive's raw data (laps, timing, telemetry,
weather). Every number describes the recorded data of the session(s) it covers:
no priors, no weighting or smoothing across sessions. Smoothed estimates are the
prediction engine's job.

Written in Rust. It reads the archive (`data/`, written by `packages/f1data`)
and never writes to it.

## Build

```powershell
cargo build --release
cargo test --release
```

The archive is found at `--data-root`, else `F1_DATA_ROOT`, else the
repository's `data/`.

## Methodology

Two views of race pace, each documented in full:

- [Team race pace](../../design/analysis/team-race-pace.md): each car with its
  quicker driver, measured from one race's own laps on equal tyres and fuel, in
  clear air.
- [Car-only race pace](../../design/analysis/car-only-race-pace.md): the same
  measurement with each driver's contribution removed, using teammate
  comparisons in Grands Prix and sprints since 2018; each race measured with
  earlier races only.

## Modules

| Module | Does |
|---|---|
| `table` | Column access over Parquet files (arrow-rs) |
| `archive` | Session lookup from `reference/sessions.parquet`, per-session tables |
| `laps` | Laps in seconds, green/slick/pit tests, gap to the car ahead from lap completion times |
| `pace` | Team race pace from a per-race lap-time regression, stint-resampled intervals, per-driver evidence |
| `season` | A recipe over every race of a season: per-race results, mean and median summaries over all and common races |
| `car_pace` | Car-only race pace: driver skills per season from teammate comparisons, shrunk towards the average, removed race by race |
| `calibrate` | Runs every team-pace recipe on an event and ranks them by agreement with a reference table |
| `envelope` | Car performance envelope from qualifying telemetry: acceleration, braking and cornering by speed band, the 2026 deployment fade and circuit demand per session; the coverage gate and the teammate-transfer validation |
| `store` | Output database (Postgres at `DATABASE_URL`): migrations and status |
| `pipeline` | Output kinds, fingerprints of their inputs, the generate plan (new, changed, up to date) and the job that computes and publishes them together |
| `history` | Grand Prix, sprint and qualifying classifications per event; championship standings after every event with each season's scoring rules (`config/scoring-rules.csv`), penalties (`config/championship-penalties.json`) and per-season notes (`config/standings-notes.json`); tables by engine (as entered and by the company that built it) and by driver nationality after every event, from each car's engine and the rebadged engines in f1data's `config/engines/`; driver and constructor statistics after every event (the event, season to date, career to date; anyone's figures as of an event are their latest rows at or before it) |
| `tyre_history` | Historical tyre wear per track layout and physical tyre, for races that cannot measure their own |
| `timing` | Every lap of every race and sprint from 2018 (times, sectors, position, pit flags, tyre, track status, deleted and accurate flags, speed traps, gaps to the car ahead at the three timing lines), each judged by the team race pace method's lap rules: `clean`, or the first rule it fails (`excluded`); the team race pace of every race from 2018 (teams and drivers, gaps, intervals from 200 stint resamples, lap counts, and whether the race counts in a season) and the season tables as of every event (all counted races and common races, mean and median, percent and seconds, as measured and rebased) |

## Commands

```powershell
analysis calibrate --event 2024-20 --reference table.csv [--top 25] [--detail 3] [--filter text]
```

`table.csv` holds `team,gap` rows, the reference gap of each team to the quickest,
in percent, or in seconds when the file starts with `unit,s`.

```powershell
analysis race --event 2024-20 [--resamples 200] [--json race.json]
analysis season --season 2024 [--resamples 100] [--json season.json]
```

`race` prints one race's teams and drivers; `season` prints each race's team gaps
and the season summaries. `--json` writes the full result. Optional flags change
one part of the standard recipe for comparisons: `--compounds all|slick|inter`,
`--min-gap S` (0 keeps all laps), `--trim K` (0 = no
trim), `--trend linear|lapxcomp|perlap|timeblocks`, `--team-wear`,
`--traffic-term`, `--skip-after-neutral N`, `--agg best|mean|lapbest`.

```powershell
analysis car-race --event 2024-20
analysis car-season --season 2024 [--json car-season.json]
```

`car-race` prints one race's car-only figures for dry and wet laps; `car-season`
prints each race's car-only gaps and the season summaries. Driver skills come
from every Grand Prix and sprint race since 2018 up to the race measured. The
internal driver skill table is printed with `--show-skills`; it is not part of
the published outputs.

```powershell
analysis envelope --season 2024 [--season 2025 ...] --out <dir>
analysis envelope-validate --bins <dir> --json validation.json
```

`envelope` writes `bins_<season>.parquet` (one row per driver and qualifying or
sprint qualifying session) and `sessions_<season>.parquet` (one row per session:
dry, measured or why not, sampling rate, circuit demand) into `<dir>`. Absolute
values are this program's measure (car telemetry at about 4 Hz reads g levels
low); comparisons are made as deviations from the session's field.
`envelope-validate` runs the coverage gate and the teammate-transfer check on
those tables. The transfer factor it fits across seasons exists only inside this
validation and is never published.

```powershell
analysis db-migrate
analysis db-status
analysis generate [--preview] [--kind standings]
analysis standings-check
```

`generate` computes every output whose inputs or algorithm version changed and
publishes them in one job; `--preview` only lists them. A publish sends `NOTIFY analysis_published`
(payload: the job id) in the same transaction, so readers such as the API refresh their
caches only when it commits. `standings-check` compares
every season's final standings with the results source's own table and passes when
every difference is recorded, with its sources, in `config/standings-notes.json`.
It also checks that every car of every event has an engine in f1data's `config/engines/engines.csv`.

The engine tables add every point awarded for a car in a Grand Prix or sprint to the
engine it used in that race, with no results dropped (there is no official engine
championship). Where a driver who shared several cars scored only for the best of them,
only that car's points count. The nation tables add up the drivers' championship points
of each nationality, as in the drivers' table after the event. Where the engine data comes from:
`packages/f1data/src/f1data/config/engines/SOURCES.md`.
Positions shared because of a full tie (equal points and countback) are shown as
shared rather than ordered.

The race pace outputs run the same code as the `race` and `season` commands with the
standard recipe, so a stored race or season table equals the command's result. A
season table as of an event uses the races up to and including that event. A race
with no lap data in the archive is listed in the season with that reason.
A team entered under two names in one season is one team in that season's tables when
`config/season-team-merges.csv` says so (2018: Force India and Racing Point Force India);
each race keeps the name it was entered under, and the championship standings keep the
entries apart.

Historical tyre wear: a race whose cars can only be compared without the tyre-wear term
(nearly every car changed tyres on the same lap) takes each kept compound's wear from the
most recent earlier race on the same track layout with the same physical tyre (f1data
`config/tyres/`), and then counts in the season; the race records which races the wear came
from. A compound with no such race takes the wear of the race's other borrowed compounds plus
the typical difference between the two tyres (the median over at least 3 earlier races that
measured both). A race with an unknown layout, intermediate or wet laps, or a compound neither
rule covers stays measured without the wear term, with the reason, and does not count.
`race` and `season` apply it with the standard recipe; `wear-test` is the test behind it,
through the same fit and lookup.
