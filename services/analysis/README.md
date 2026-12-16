# Analysis service

Measurements computed from the archive's raw data (laps, timing, telemetry,
weather) and the published tables built from them. Team figures describe the
recorded laps of the session they cover. Car-only figures adjust for the drivers
with skills estimated only from teammate comparisons made before the weekend.
Forecasts are the prediction engine's job.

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

- [Team race pace](../../design/analysis/team-race-pace.md): each car with its
  quicker driver, from one race's own laps on equal tyres and fuel, in clear air.
- [Driver skills](../../design/analysis/driver-skills.md): teammate gaps from
  1996 and the race and qualifying skill models, one fit per weekend.
- [Car-only race pace](../../design/analysis/car-only-race-pace.md): race pace
  after adjusting for the drivers' estimated contributions.
- [Qualifying pace](../../design/analysis/qualifying-pace.md): team qualifying
  pace and car-only qualifying pace from 1996.
- [Combined pace](../../design/analysis/combined-pace.md): one number per team
  per weekend from qualifying and race.
- [Published tables](../../design/analysis/published-tables.md): the event and
  season tables, publication, reasons, versions and status.

## Modules

| Module | Does |
|---|---|
| `table` | Column access over Parquet files (arrow-rs) |
| `archive` | Session lookup from `reference/sessions.parquet`, per-session tables |
| `laps` | Laps in seconds, green/slick/pit tests, gap to the car ahead from lap completion times |
| `pace` | Team race pace from a per-race lap-time regression, stint-resampled intervals, per-driver evidence |
| `season` | A recipe over every race of a season: per-race results, mean and median summaries over all and common races |
| `sprint_runs` | A sprint measured on its dry-tyre and wet-tyre laps separately, for the sprint teammate gaps |
| `calibrate` | Runs every team-pace recipe on an event and ranks them by agreement with a reference table |
| `envelope` | Job `telemetry.envelope`: car performance envelope from qualifying telemetry: acceleration, braking and cornering by speed band, the 2026 deployment fade, and each session's circuit demand |
| `corners` | Job `telemetry.corners`: each qualifying and sprint-qualifying session's corner speeds, sections, braking points and lap traces on one reference lap; a few 2018-19 sessions whose car positions run out of step with lap timing have their numbered turns moved along the lap by f1data's `config/corner-offsets.csv` |
| `pass_places` | Job `telemetry.passes`: where on the lap each counted pass of every race and sprint (2018 on) was made, from the cars' positions laid on the race's own line (positions pinned to each car's timed line crossings), put at the numbered turn it led into or the one just behind on the exit; the layout map supplies the start line and turns when it shares the race's frame |
| `timing::sc_luck` | Job `races.safety_car_luck`: who each safety car, virtual safety car and red flag moved (dry races from 2018), every car's place counting the stops it still owed, before it and at the end of the first green lap; see `design/analysis/safety-car-luck.md` |
| `timing::pit_stops` | Jobs `pits.stops` (every pit stop from 2018: time in the pit lane and time lost) and `pits.unpriced` (the stops under a safety car or virtual safety car whose time lost is not what the stop cost, with the reason: the cars had already queued up, or fewer than five stayed out) |
| `timing::steady_laps` | Job `laps.steady`: every counted lap behind a driver's lap scatter (races and sprints from 2018), seconds from the driver's own pace; the scatter itself is `laps.traffic`'s |
| `timing::starts` | Job `races.starts`: how quickly every car got away at each standing start (races and sprints from 2020), its time over the first 50 m from the cars' positions against the middle car; see `design/analysis/starts.md` |
| `store` | Output database (Postgres at `DATABASE_URL`): migrations and status |
| `pipeline` | Output kinds, fingerprints of their inputs, the generate plan (new, changed, up to date) and the job that computes and publishes them together |
| `history` | Grand Prix, sprint and qualifying classifications per event; championship standings after every event with each season's scoring rules and penalties (f1data's `config/championship/`) and per-season notes (`config/standings-notes.json`); tables by engine (as entered and by the company that built it) and by driver nationality after every event, from each car's engine and the rebadged engines in f1data's `config/engines/`; driver and constructor statistics after every event (the event, season to date, career to date; anyone's figures as of an event are their latest rows at or before it) |
| `history::reliability` | Job `results.reliability`: every car of every Grand Prix from 1950 with its engine and whether it broke down, by what failed (`config/breakdown-parts.csv`); see `design/reliability.md` |
| `tyre_history` | Historical tyre wear per track layout and physical tyre, for races that cannot measure their own |
| `teammates` | Teammate gaps: qualifying 1996 on, races 2018 on (from team race pace and sprints), races 1996-2017 (times-only), one unified table |
| `skills` | Race and qualifying skill models, one fit per weekend over its entry list, joint uncertainty |
| `rookies` | Job `skills.rookies`: every driver's first season from 1980 against the teammate and (from 1996) the average driver, and the typical rookie's gain; see `design/analysis/rookies.md` |
| `weekend_skills` | Every entered driver's race and qualifying skill before every weekend |
| `team_quali` | Team qualifying pace per session: class, comparison segment, achieved pace, segment-adjusted diagnostic |
| `car_race` | Car-only race pace per race, strong-link rule |
| `car_quali` | Car-only qualifying pace per session: segment improvements and their calibration from earlier sessions |
| `champions`, `champion_pace`, `title_odds` | Champions and their cars: every season's cars in qualifying (from 1950) and in the race (from 1996), car only (the drivers taken out, each with the skill known before that weekend) and team pace, the field, each title and runner-up, every driver's seasons and figures over four spans. From 1996 qualifying and from 2018 race figures are the published ones; before, best qualifying times and the times-only race method. Seasons whose drivers are not linked across the teams by earlier teammates have team pace only, with the reason. Each title from 1998 also with an average driver in the champion's place: the chance that the car, and that driver, still win it |
| `fastest_drivers` | Every driver ranked by speed against teammates, in qualifying from 1950 and in the race from 1996, each season in steps of its own era's spread between drivers, with 80 % ranges of figure and place; and that spread per season. `fastest-drivers-check` compares the model with its alternatives on teammates left out |
| `careers` | Every driver's speed in each season of their career against that season's field, with the fastest drivers' skills; their best three seasons with the years they could lie in; and the typical career by year in F1 and by age, each driver compared only with themselves, with 80 % ranges |
| `teammate_pairs` | Teammates with 15 counted sessions together or more since 1996, in qualifying and race: the gap pulled towards level by its uncertainty, its 80 % range, and the pairs' order from one-sided and from closest |
| `combined` | Combined team and car-only pace per weekend |
| `tables` | The published event and season tables, publication, reasons, card versions |
| `site_copy` | The site's catalog of published measures (`config/catalog.json`: address, card family, session, first season) and the reader-facing wording (`config/wording.json`), published with the data; a new measure is added to the catalog when it is published |
| `calibration` | Pinned calibration versions with the first weekend each applies to: the race and qualifying skill settings (qualifying spreads recalibrated every season end), the race-history variance, the race-day and qualifying-day form correlation |
| `normals` | The fixed generator behind every range (same inputs, same draws) |
| `timing` | Every lap of every race and sprint from 2018 (times, sectors, position, pit flags, tyre, track status, deleted and accurate flags, speed traps, gaps to the car ahead at the three timing lines), each judged by the team race pace method's lap rules: `clean`, or the first rule it fails (`excluded`); the team race pace of every race from 2018 (teams and drivers, gaps, intervals from 200 stint resamples, lap counts, and whether the race counts in a season) and the season tables as of every event (all counted races and common races, mean and median, percent and seconds, as measured and rebased) |

## Configuration

`config/` holds only how this service measures and words things: the site's catalog and reader-facing wording
(`catalog.json`, `wording.json`), the official references the race pace recipe was chosen on (`calibration-references/`),
the notes on where our standings differ from the official ones (`standings-notes.json`) and the frozen driver-graph
settings (`history/`). Facts about the sport and corrections of the source data (scoring rules, penalties, team names,
circuit facts, early fastest laps, engines, tyres, retirements, feed corrections) live in f1data's
`packages/f1data/src/f1data/config/`, shared by every service, and are read from there.

## Commands

```powershell
analysis calibrate --event 2024-20 --reference table.csv [--top 25] [--detail 3] [--filter text]
```

`table.csv` holds `team,gap` rows (the official references the adopted recipe was chosen on: `config/calibration-references/`), the reference gap of each team to the quickest,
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
analysis db-migrate
analysis db-status
analysis generate [--preview] [--kind standings]
analysis standings-check
```

`generate` computes every output whose inputs or algorithm version changed and
publishes them in one job; `--preview` only lists them. After a publish the whole
database is copied to the cloud database (`NEON_DATABASE_URL`; `--no-cloud-sync`
skips it, `db-sync-cloud` copies on demand).

```powershell
analysis record-sweep --kind summer|year_end --season 2026 --through 2026-14
analysis calibration-values [--all-seasons]
```

`record-sweep` records a re-download and correction of the season's data through
an event (summer: those events become swept; year_end: final) and copies the
database to the cloud without recomputing anything. `calibration-values` prints
today's data-derived calibration values, to propose a new pinned version: the
race-history variance and the qualifying spreads for the season after each of the
last two seasons (`--all-seasons`: after every season, reproducing every pinned
qualifying version). At the end of a season its qualifying spreads are added to
`calibration.rs` as a new version effective from the next season's first event.

A publish sends `NOTIFY analysis_published` (payload: the job id) in the same transaction, so readers such as the API refresh their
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
f1data's `config/season-team-merges.csv` says so (2018: Force India and Racing Point Force India);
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
Each borrowed rate carries its uncertainty: the robust spread of (a race's own rate - the rate
it would have borrowed) over every earlier pair of races on one layout with one tyre (at least
10 pairs; a relation-rule rate adds the spread of its typical difference). The race is refitted
with the rates drawn from it 200 times; each team's 10th-90th percentile is its wear band,
combined with the calibrated range on the site (`tables`).
`race` and `season` apply it with the standard recipe.
