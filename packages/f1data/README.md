# f1data

Builds, verifies and reads the F1Stratagem data archive: FastF1 sessions
(2018+), Jolpica results history (1950+), Open-Meteo weather and FIA documents.
It is the only code that writes the archive's source data; the analysis service
and the prediction engine read it. The one other writer is the prediction engine, which
writes only to `data/forecasts/`, `data/simulations/` and `data/yearly-values/`. Design: [design/data-archive.md](../../design/data-archive.md).

## Install

Python 3.10+.

```powershell
uv pip install -e "packages/f1data[dev]"
```

The archive lives in `<repository>/data` unless `F1_DATA_ROOT` or `--data-root`
points elsewhere.

## Rebuild the archive from scratch

FastF1 needs an F1TV account. Authenticate once on the machine; credentials never
go in the repository.

```powershell
python -m fastf1 auth f1tv --authenticate

f1data fastf1 ingest --years 2018 2019 2020 2021 2022 2023 2024 2025 2026 --testing --telemetry --wait-on-rate-limit 30
f1data fastf1 ingest --years 2018 2019 2020 2021 2022 2023 2024 2025 2026 --testing --telemetry --retry-failed
f1data jolpica download --laps
f1data openmeteo download
f1data fia index
f1data fia download
f1data fia extract
f1data reference build
f1data verify
```

Every command resumes: verified files are skipped and cached responses reused.
Each source respects its provider's rate limit and keeps its request window
across restarts (FastF1 500 calls/h, Jolpica ≤ 400 requests/h, fia.com one
request per 10 s). A full FastF1 download takes one to two days.

## Commands

| Command | Does |
|---|---|
| `f1data fastf1 discover\|ingest\|report\|compact\|verify` | Session discovery, download, ledger report, lossless cleanup, checksum audit |
| `f1data jolpica download\|tables\|report\|verify` | API pages, flattened tables, inventory, checksum audit |
| `f1data openmeteo download\|climate\|capture\|tables\|report\|verify` | Observed weather, archived forecast runs, climate; `capture` stores the live forecast for weekends within 16 days (append-only, fetch time and model run times) |
| `f1data fia index\|download\|extract\|report\|verify` | Document index, PDFs, parsed tables (PU and gearbox usage, car updates, tyre nominations) |
| `f1data reference build\|report\|verify` | Canonical events, sessions, entrants, drivers, teams, circuits and team lineages (Ergast IDs) |
| `f1data labels export --seasons ...` | Workbook of race and sprint retirements and suspicious finishes, to label by hand |
| `f1data f1db update` | F1DB's newest release (CC BY 4.0): qualifying times, pit stops, race results to compare with, and the retirement causes and circuit facts of new races |
| `f1data f1db download\|tables\|report\|verify [--release TAG]` | One release and the tables built from it |
| `f1data tyres check\|update [--events KEY ...]` | Check the compound table against the FIA nomination documents; add new events from them |
| `f1data surroundings download\|build [--circuit ...]` | Map, land height and road width around every circuit; `build` makes the lap explorer's files, with the API running |
| `f1data labels import --workbook FILE` | Merge the reviewed rows into `config/race-incident-labels.json` |
| `f1data race download EVENT` | Everything for one race weekend (and the one before it): FastF1 sessions, Jolpica, Open-Meteo, the rain forecast, FIA documents, the reference, F1DB, tyre compounds, race lengths |
| `f1data race check EVENT` | What the weekend still lacks compared with the last races, and what a person has to fill in |
| `f1data race sweep SEASON` | Every race of a season so far, fetched again: results that changed weeks after their race |
| `f1data verify` | Checksum audit of every source; exits non-zero on any mismatch, missing or unlisted file |

`f1data fastf1 ingest` takes `--years` (whole seasons) or `--weekends FILE` (a
selection like `src/f1data/config/pilot-weekends.json`).

## One race weekend

```powershell
f1data race download 2027-05                       # every source, this event and the one before it
f1data race download 2027-05 --sources fia         # only the FIA documents (and the reference)
f1data race download 2027-05 --refresh-results     # corrected classifications: fetch Q/sprint/race of both again first
f1data race check 2027-05                          # what is still missing, by name
```

It runs the source commands above in order: FastF1 sessions with telemetry (a session
three hours after its scheduled start, `--holdback-minutes`), Jolpica (the two events'
per-race pages; laps only for the season in progress), Open-Meteo for the season, the
FIA index of the two events with every document from four days before the event, table
extraction, `reference build`, F1DB's newest release, and the facts kept with the code (tyre compounds, race lengths).
`--sources` takes `fastf1 jolpica openmeteo rain fia f1db facts`. Every step runs even if one fails; the command
exits non-zero naming the failed steps, and running it again resumes. The steps run in
one process, so stopping it stops every write. The backend runs it as the job
`f1data.race-download`, followed by the analysis.

## The season again

```powershell
f1data race sweep 2027
```

A result can change weeks after its race. This command fetches every session run so far again, past the HTTP cache, and
then the season's results, laps, weather and FIA documents. A session that differs replaces the stored one, whose
content stays as a snapshot. At the end it names the sessions that changed. `data/sweeps/2027.json` keeps the same list.

- Run it in the middle of the summer break and on 31 December. From 1 January Jolpica's results and the FIA's index of
  the old season stay as stored.
- FastF1 allows a limited number of requests an hour. The command waits when they are used up, so a full season takes
  hours.
- Stopped or failed, it is run again and goes on where it was, for two days.

## Configuration

`src/f1data/config/` holds facts about the sport and corrections of the source data, hand-kept with their sources and
shared by every service (the analysis service and the predictor read them from here). How a service measures or words
things stays in that service's own `config/`.

- `src/f1data/config/fia-corrections.json`: manual readings of FIA pages without a
  text layer, applied on top of parsed data. Hand-verified; keep it under version
  control.
- `src/f1data/config/pilot-weekends.json`: example weekend selection.
- `src/f1data/config/team-lineage.json`: constructor IDs grouped into team
  lineages since 1996; every constructor-season must map to exactly one.
- `src/f1data/config/race-incident-labels.json`: hand-reviewed causes of race and
  sprint retirements and poor finishes, with sources. Reviewed human work; keep it
  under version control.
- `src/f1data/config/circuits/`: the layouts raced on from 2018 (`layouts.csv`) and every race's lap length and
  scheduled laps (`race-distances.csv`); `f1data circuits distances --seasons 2027` adds a season's races.
- `src/f1data/config/qualifying/`: the qualifying format of every season and session
  (`formats.csv`: fuel, and whether teammates can be compared) and the settled differences
  between F1DB and the results source (`resolutions.csv`); sources in `SOURCES.md`.
- `src/f1data/config/tyres/`: Pirelli's dry compounds at every Grand Prix from 2018
  (`compounds.csv`) and which physical tyre each compound name stood for
  (`compound-specs.csv`); sources and updating in `SOURCES.md`.
- `src/f1data/config/engines/`: the engine of every car in every Grand Prix and sprint
  from 1950 (`engines.csv`) and engines entered under another company's name
  (`engine-builders.csv`); sources, checks and decisions in `SOURCES.md`. Read by the
  analysis service's tables by engine.
- `src/f1data/config/championship/`: each season's points system (`scoring-rules.csv`) and the championship
  exclusions and deductions (`championship-penalties.json`).
- `src/f1data/config/history/`: circuit facts of every championship race (`circuit-facts.csv`), the fastest lap of
  every race before 2004 (`fastest-laps-1950-2003.csv`), the driver who started a shared pole car (`pole-starters.csv`),
  the weather of every race from 1950 to 1995 (`race-conditions-1950-1995.csv`), and the 1996-2017 race and qualifying conditions, review verdicts and constructor aliases; sources in `SOURCES.md`.
- `src/f1data/config/season-team-merges.csv`: a team entered under two names in one season that counts as one team
  in that season (2018: Force India and Racing Point Force India).
- `src/f1data/config/corner-offsets.csv`: qualifying sessions whose car positions run out of step with lap timing
  (2018-19), with the distance their numbered turns are moved along the lap, measured against the same layout's other
  seasons.

## Rules

- One `f1data` writer per data root. Never run two `f1data` downloads against
  the same archive at once, and never write to `forecasts/` from here.
- `config/sealed-rounds.json` lists the rounds nobody may read yet, for every service. They are refused by the
  downloads, except in a folder marked by a file `SEALED.md`; a rehearsal of the predictor opens them session by session
  (`opened-sessions.json` in its data root).
- Values are stored as published. Source errors are flagged, not corrected.

## Tests

```powershell
python -m pytest packages/f1data
```

All tests run offline.

## Reviewed repairs

Some sessions reach us with laps, clock times or tyre sets missing or on the wrong lap. `source/` keeps the provider's extract; the
corrections go into `normalized/` and are applied again after every re-ingestion:

- `config/session-repairs.json` (`session_repairs.py`): qualifying times, tyre sets (each from its pit stop), and races in which the
  feed lost laps: the laps come back with their official time, the later ones get their right number, clock, position and track status.
  A rule holds the checksum of the table it starts from and of its result, and refuses anything else.
- `config/lap-fills.json` (`lapfill.py`): the end of a race the feed never had, from OpenF1 or Jolpica, with the clock rebuilt from the
  lap times and checked against OpenF1's own lap starts.

Added laps are marked in `LapSource`.
