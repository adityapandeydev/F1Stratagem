# Analysis service

Computes every measurement the website shows, from the archive's laps, timing, telemetry, weather and results, and publishes them
to PostgreSQL. Written in Rust. It reads the archive (`data/`, written by `packages/f1data`) and never writes to it.

Team figures describe the laps that were driven. Car-only figures take the drivers out, using each driver's skill as
known before the weekend.

```powershell
cargo build --release
cargo test --release
```

The archive is found at `--data-root`, else `F1_DATA_ROOT`, else the repository's `data/`. The database is `DATABASE_URL`.

## Pipeline

```mermaid
flowchart LR
    arc[("Archive")] --> fp["Fingerprint every target"]
    fp --> diff{"Changed?"}
    diff -->|"no"| keep["Keep the published figures"]
    diff -->|"yes"| comp["Compute, store unpublished"]
    comp --> pub["Publish all in one transaction"]
    pub --> notify["NOTIFY analysis_published"]
    pub --> cloud["Copy to the second database"]
```

- A **kind** is one sort of output. It lists its **targets** (a session, an event, a season, or everything) and what each reads.
- A target's **fingerprint** is the SHA-256 of its kind and its inputs: the hashes of the session files and tables it reads, and the fingerprints of the outputs it builds on.
- `generate` computes the targets whose fingerprint is new, in dependency order, and publishes them together: each takes the
  place of the one before it, so there is one copy of every figure. If one fails, nothing changes. The simulated driver swaps
  (`swap.season`) follow in a second round of the same kind, so nothing waits for them.
- One `generate` runs at a time, held by a Postgres advisory lock.
- Within a run, several targets are computed at once, each worker with its own database connection. At most 10 threads work, and
  never more than half of the computer's (`src/threads.rs`). A target starts when every output it reads is finished
  (`src/pipeline/queue.rs`). The figures do not depend on the number of threads.
- The rows of a table are saved in one copy per target (`src/rows.rs`). A worker keeps the files of its session open, so the kinds
  that read the same session share them (`src/table.rs`).
- Figures that could not be measured are published with a reason code and text.

## Jobs

Fifty-one kinds of output.

**Results and history** ([design](../../design/analysis/history.md))

| Kind | Holds | From |
|---|---|---|
| `results.race`, `results.sprint`, `results.qualifying` | Classifications | 1950, 2021, 1994 |
| `standings.event`, `standings.notes` | Drivers' and constructors' standings after every event; notes on their sources | 1950 |
| `standings.groups` | Tables by engine and by nationality | 1950 |
| `stats.event` | Statistics of every driver, constructor, engine and nation after every event | 1950 |
| `teammates.h2h` | Who was ahead in qualifying and race | 1950 |
| `circuits.facts`, `circuits.maps` | Circuit facts; a map of every layout raced | 1950, 2018 |
| `results.reliability` | Breakdowns by part ([design](../../design/reliability.md)) | 1950 |
| `results.grid_penalties` | Grid penalties, the car's or the driver's, with their reason ([design](../../design/analysis/history.md#grid-penalties)) | 2018 |

**Laps and races** ([design](../../design/analysis/laps-and-races.md))

| Kind | Holds | From |
|---|---|---|
| `laps.session`, `weather.session` | Every lap with its lap rules; the session's weather | 2018 |
| `laps.traffic`, `laps.steady` | Clean air, time lost in traffic, consistency; the laps behind it | 2018 |
| `laps.following` | Time lost close behind another car ([design](../../design/analysis/following.md)) | 2018 |
| `tyres.wear` | Tyre wear by compound and stint | 2018 |
| `pits.stops`, `pits.unpriced`, `pits.undercuts` | Every stop and its cost; stops without a price; undercuts and overcuts | 2018 |
| `races.events` | Start, neutralisations, penalties, retirements, passes | 2018 |
| `races.win_chance` | Every driver's chance of winning after every lap, the turning point, comebacks and lost wins ([design](../../design/analysis/turning-point.md)) | 1996 |
| `races.rewatch` | How much every race is worth watching again: thrillers, comebacks, masterclasses ([design](../../design/analysis/rewatch.md)) | 1996 |
| `races.held_off` | Who was attacked by whom on track, the chance of a pass, and the places lost ([design](../../design/analysis/held-off.md)) | 2018 |
| `races.findings` | The five rarest things each race showed ([design](../../design/analysis/five-things.md)) | 2018 |
| `season.without_luck` | The championships with luck taken out ([design](../../design/analysis/without-luck.md)) | 1996 |
| `races.starts` | Standing starts ([design](../../design/analysis/starts.md)) | 2020 |
| `races.safety_car_luck` | Who each neutralisation moved ([design](../../design/analysis/safety-car-luck.md)) | 2018 |
| `cars.updates` | Parts declared to the FIA | 2024 |

**Telemetry** ([design](../../design/analysis/telemetry.md))

| Kind | Holds | From |
|---|---|---|
| `telemetry.corners` | Straights, corners, braking points and lap traces of qualifying | 2018 |
| `telemetry.corner_speeds` | How fast every car and driver takes slow, medium and fast corners, by season | 2018 |
| `telemetry.envelope` | Acceleration, braking and cornering by speed | 2018 |
| `telemetry.passes` | Where on the lap each pass was made | 2018 |
| `telemetry.race_laps` | Traces of every race and sprint lap | 2025 |

**Pace and skill**

| Kind | Holds | From |
|---|---|---|
| `pace.race` | [Team race pace](../../design/analysis/team-race-pace.md) of every race | 2018 |
| `pace.team_qualifying`, `pace.car_qualifying` | [Qualifying pace](../../design/analysis/qualifying-pace.md), team and car only | 1996 |
| `pace.car_race` | [Car-only race pace](../../design/analysis/car-only-race-pace.md) | 2018 |
| `pace.combined` | [Combined pace](../../design/analysis/combined-pace.md) | 2018 |
| `teammates.qualifying`, `.sprint_qualifying`, `.race_history`, `.race_modern`, `.unified` | Teammate gaps and the one table that joins them | 1996 |
| `skills.speeds` | The measured speeds of every driver behind the [driver skill](../../design/analysis/driver-skills.md), one output per season | 1950 |
| `skills.weekend`, `skills.full` | The driver skill as known before each weekend, and one figure per season as known at its end | 1996 |
| `skills.season_end`, `swap.season` | [Driver swap](../../design/analysis/driver-swap.md): skills race by race as known at the end of each season; every driver in every car, simulated lap by lap | 1996, 2018 |
| `skills.rookies` | [Rookies](../../design/analysis/rookies.md) | 1980 |

**Champions, careers and ratings**

| Kind | Holds | From |
|---|---|---|
| `champions.cars`, `drivers.fastest`, `drivers.careers`, `teammates.pairs` | [Champions and eras](../../design/analysis/champions.md) | 1950 |
| `drivers.same_car` | [The same car with an average driver](../../design/analysis/champions.md#the-same-car-with-an-average-driver) | 1996 |
| `ratings.drivers` | [Driver ratings](../../design/analysis/driver-ratings.md) | 2018 |
| `ratings.all_time` | [All-time rating](../../design/analysis/all-time-rating.md) | 1950 |

**Calendar and site**

| Kind | Holds |
|---|---|
| `calendar.climate` | Each circuit's weather for every weekend of a season ([design](../../design/calendar.md#climate)) |
| `calendar.race_laps` | How many laps a race has at every circuit, and how long one takes ([design](../../design/calendar.md#race-laps)) |
| `tables.measurements` | The season tables and cards of the pace measures ([design](../../design/analysis/published-tables.md)) |
| `site.copy` | The catalog of measures and the reader-facing wording |

## Modules

| Module | Does |
|---|---|
| `main` | Commands |
| `pipeline`, `store`, `cloud` | Kinds, fingerprints, plan and publication; database and migrations; the copy to the second database |
| `table`, `archive` | Column access over Parquet; session lookup and per-session tables |
| `laps`, `timing::*` | Lap rules; laps, weather, traffic, following, starts, race events, stops, undercuts, tyre wear, safety-car luck |
| `pace`, `held_up`, `sprint_runs` | The race pace fit; what the laps behind other cars say; sprints on dry and wet tyres |
| `win_chance` | The chance of winning after every lap: `races` what is known of each race, `model` the chances, `story` the turn |
| `rewatch` | The races worth watching again; `pace` how far a winner was ahead in pure pace |
| `findings` | The five things a race showed: `measure` the best of every kind, `load` what it reads |
| `without_luck` | The championships with luck taken out: `load` finds the luck, `rerun` runs a race again without it |
| `tyre_history` | Tyre wear by layout and physical tyre, for races that cannot measure their own |
| `corners`, `envelope`, `pass_places`, `race_laps`, `circuit_maps` | Telemetry measurements |
| `level::*` | Drivers and cars solved together: `speeds` what was measured, `skill` the driver skill of the site, `course` a season looked back on from its end, `results` what the all-time rating also hears |
| `teammates::*`, `skills`, `weekend_skills`, `season_skills`, `full_skills` | Teammate gaps; the driver skill before each weekend, race by race as known at a season's end, and one figure per season |
| `swap::*` | Driver swaps on the prediction engine's race simulator, a path dependency |
| `team_quali`, `car_quali`, `car_race`, `combined` | Qualifying, car-only and combined pace |
| `champions`, `champion_pace`, `title_odds` | Champions and their cars |
| `same_car` | The winners' races with an average driver in their seat |
| `fastest_drivers`, `careers`, `teammate_pairs`, `rookies` | Drivers across eras |
| `ratings`, `all_time` | Driver ratings of each race and season; the all-time rating |
| `history::*` | Results, standings, groups, statistics, circuit facts, head-to-heads, reliability |
| `calendar_climate`, `circuit_race_laps`, `car_updates` | Climate by weekend; laps and lap time of a race at every circuit; FIA car updates |
| `sweeps` | What the last full re-download of a season covered |
| `calibration` | Pinned settings with the first weekend each applies to |
| `normals` | The fixed generator behind every range: the same inputs give the same draws |
| `tables`, `site_copy` | Published tables; catalog and wording |

## Configuration

| File in `config/` | Holds |
|---|---|
| `catalog.json` | Every published measure: address, card family, session, first season |
| `wording.json` | Reader-facing names and reasons |
| `breakdown-parts.csv` | The part of the car each retirement reason belongs to |
| `car-failures.csv` | Crashes a car caused and qualifyings it spoiled, each with its source |
| `history/` | Settings of the 1996 to 2017 teammate gaps |

Facts about the sport (scoring rules, penalties, engines, tyres, circuits, retirements, where the computed standings differ from the
results source) live in f1data's
`packages/f1data/src/f1data/config/` and are read from there.

## Commands

```powershell
analysis generate [--preview] [--kind K]... [--again] [--no-cloud-sync]   # compute and publish what changed
analysis db-migrate                                             # create or update the tables
analysis db-status
analysis db-sync-cloud                                          # copy the database to NEON_DATABASE_URL

analysis race --event 2024-20 [--resamples 200] [--json race.json]

analysis driver-swap --season 2023 --driver hamilton --from 2016 [--car red_bull --replacing perez]   # simulate one more swap for the site

analysis standings-check                                        # final standings against the results source

analysis results-check                                          # race and sprint results against a second source

analysis record-sweep --kind summer|year_end --season 2027 [--through 2027-14] [--no-cloud-sync]
analysis calibration-values [--all-seasons]
```

- `generate --preview` lists what would be computed and why. `--kind` selects kinds by the start of their name.
- `generate --again` computes everything, also what has the same inputs. It is run after a change to how a figure is worked out.
- `race` prints the race pace of one race with the code behind the published figures.
- `record-sweep` marks a season's cards as covered by a full re-download of its data ([card
  status](../../design/analysis/published-tables.md)). Without
  `--through` it takes the last race of the finished `f1data race sweep SEASON` and refuses while that is not finished. From 2027 on, the year-end check also opens the season for driver swaps: run
  `generate` after it.
- `calibration-values` prints the settings derived from the data so far, to pin for the next season. They are measured against the driver skill, so a change of
  the skill's method sets all of them again (`--all-seasons`).
- `standings-check` passes when every difference from the results source is recorded with its sources, and every car of every event
  has an engine.
- `results-check` passes when every start, place and point agrees with F1DB or the difference is settled with its page
  ([results](../../design/analysis/history.md#results)). It needs `f1data f1db tables`.
