# F1Stratagem

F1Stratagem is a Formula 1 analysis, prediction and community platform. It
combines a permanent archive of F1 timing, telemetry, results, weather and
official documents with session analysis tools, a probabilistic prediction
engine and a calendar builder where fans design, simulate and share their own
seasons.

The project is under active development. The data archive is complete and
verified; the prediction engine and the analysis service are being built on it;
the backend has been restarted from scratch and is built step by step; the
frontend will be redone once the backend serves its data.

## Status

| Area | State |
|---|---|
| Data archive: FastF1 2018–2026, Jolpica 1950–2026, Open-Meteo, FIA documents 2019–2026 | Built, verified (37 GB) |
| Analysis service (Rust) | Publishing to Postgres: Grand Prix, sprint and qualifying results per event from 1950; championship standings after every event with each season's scoring rules and sourced notes; driver and constructor statistics as of any event. Race pace and the car performance envelope run from the command line |
| Backend (Go API) | Rebuilt from scratch: skeleton, accounts and secure login sessions, the history read API (seasons, events, results, standings, statistics as of any event), and the job queue with its runner (analysis commands, and the race download that triggers the analysis) done; schedules next |
| Prediction engine | Qualifying and race forecasts (pace model, lap-by-lap race simulation in Rust), evaluated walk-forward; forecast ledger with weekend capture and scoring from the command line |
| Frontend | Old prototype, to be redone |
| Calendar builder, community | Designed, built after the API and pages |
| News and contextual intelligence | Planned |

## Features

### Session and race analysis

Explore every session from 2018 onward: telemetry overlays for up to four
drivers, lap-by-lap and sector analysis, race pace and tyre degradation, pit
stops, qualifying evolution, practice programmes, and historical comparisons
across drivers, teams, circuits and regulation eras. The full catalogue of
metrics and views is in [DataUsePlan.md](DataUsePlan.md).

### Predictions

Probabilistic forecasts for qualifying, sprint and Grand Prix for every driver:
the full finishing-position distribution, pole and win probabilities, a likely
range ("P3–P7"), retirement risk and expected points. Forecasts are issued at
every stage of a weekend (after testing, each practice session, qualifying and
grid penalties) and update live during a race.

- Performance transfers between circuits through measured characteristics, not
  results: corners are classified from telemetry, each circuit is a mix of speed
  regimes, and each car has a measured performance envelope.
- Championship odds are recomputed after every race, for the real calendar and
  for calendars built by users.
- Every published forecast is frozen and hashed before its session starts and
  scored afterwards, so the track record is public and verifiable.

Design: [design/prediction-engine.md](design/prediction-engine.md).

### Strategy and scenarios

Tyre strategy, pit windows, undercut and overcut, degradation and weather
crossover windows, modelled from historical data and the remaining tyre sets of
each driver. Users can change race conditions (rain mid-race, a different
starting compound, safety-car likelihood, track temperature, aggressive or
conservative strategy) and see the simulated outcome.

### Driver and car profiling

Profiles built from telemetry and history: performance by corner type and
mini-sector, braking and throttle application, tyre management, wet-weather
pace, qualifying versus race execution, consistency and risk. Profiles relate
driver style to car characteristics, track layouts and regulation eras, and
track strengths, weaknesses and trends over time.

### Calendar builder

Design a season on a revolving 3D globe: pick the circuits, press a button and
the program suggests the best order and weeks, the shortest travel that avoids
back-and-forth trips and respects the season's rules. Snow rules a circuit out
for those weeks (Canada in winter, for example); extreme heat gives a warning.
Rotations let circuits take turns by year (Zandvoort and Baku, Suzuka and Fuji),
so a calendar shows a line per year of its cycle (Year 1, 2, 3) and then repeats.
A user's calendar has no real years: every year has the same 42 weekends, from the
first of March to the second of December. Calendars are scored for travel, regional flow and weather risk; signed-in
users can save as many as they like, publish them, and run a championship
simulation on them with a button.

### News and contextual intelligence

- Official evidence for the prediction engine: FIA documents, team and Pirelli
  releases, extracted into structured, timestamped records. Upgrade effects are
  measured from timing data, never taken from claims. Design:
  [design/news-intelligence.md](design/news-intelligence.md).
- A retrieval layer over news, FIA documents, technical directives and
  interviews to explain forecasts and track technical changes. Language models
  extract and explain; they never produce forecast numbers.
- A community news feed linking to the original articles, with discussion.

### Community

Public profiles, calendar sharing, voting and discussions.

## Architecture

A monorepo of independently deployable processes that talk only through HTTP and
the database, so each can move to its own machine without changing the design.
Today everything runs on one PC, which plays the production server.

| Component | Path | Technology | Role |
|---|---|---|---|
| Frontend | `frontend/` | React, TypeScript, Vite, Bun, ECharts, Three.js | The website: championship, analysis, lap explorer, history, calendar builder, community, ratings, control panel |
| Backend | `api/` | Go (`net/http`), PostgreSQL (pgx) | The only public entry point: serves every page's data, owns accounts and calendars, and starts the services' jobs on demand and on a schedule |
| Analysis service | `services/analysis/` | Rust (arrow-rs, Parquet, Postgres) | The only website-facing reader of the raw archive: computes results, standings, statistics, race pace and telemetry measurements, and publishes them to Postgres |
| Prediction engine | `services/predictor/` | Python (NumPy, SciPy, pandas, PyArrow) with Rust kernels (PyO3) | Qualifying, race and championship forecasts; the append-only, hash-chained forecast ledger |
| Data archive | `packages/f1data/` | Python, Parquet (PyArrow, pandas) | Sole writer of the archive: collection, extraction, verification, readers |

How data flows:

1. `f1data` downloads and verifies sessions into the Parquet archive in `data/`.
2. The analysis service reads the archive and publishes its outputs into Postgres
   (schema `analysis`). Every output is fingerprinted by its inputs and algorithm
   version, so a run recomputes only what changed and publishes it in one
   transaction.
3. The prediction engine reads the archive (through a cutoff gate, so a forecast
   only sees data available at its time) and writes forecasts to its ledger;
   published forecasts will reach Postgres through the backend.
4. The backend reads Postgres and serves the website; it never reads the raw
   archive. Accounts and calendars live in its own schema (`app`).

Each dataset has exactly one writer. Diagrams (system context, deployment, request
flows, schema) are in [Architecture.md](Architecture.md); the backend's design is
in [design/backend.md](design/backend.md).

## Repository layout

```
F1Stratagem/
├── frontend/              web application
├── api/                   Go backend (cmd/api, cmd/migrate, internal/, migrations/)
├── services/
│   ├── analysis/          Rust analysis service (outputs in Postgres)
│   └── predictor/         prediction engine (Python, Rust kernels in kernels/)
├── packages/
│   └── f1data/            data archive: collection, verification, readers
├── design/                subsystem designs (backend, analysis, prediction engine, archive, news)
├── data/                  the archive (not in version control)
├── Architecture.md        platform architecture and diagrams
└── DataUsePlan.md         catalogue of metrics and views
```

## Getting started

Requirements: Go 1.27+, a Rust toolchain, Python 3.10+ with
[uv](https://docs.astral.sh/uv/), Bun, PostgreSQL, and optionally GNU make (the
Makefile wraps the commands below).

```powershell
# configuration
copy .env.example .env                      # then set DATABASE_URL

# data archive tooling
uv pip install -e "packages/f1data[dev]"
f1data verify                               # audit an existing archive in data/

# analysis service: build, create its schema, compute and publish its outputs
cd services/analysis
cargo build --release
cargo run --release -- db-migrate
cargo run --release -- generate             # --preview lists what would be computed

# backend: create its schema, serve on :8080, and run jobs (needs RUNNER_TOKEN in .env)
cd api
go run ./cmd/migrate
go run ./cmd/api
go run ./cmd/runner                         # in another terminal
go run ./cmd/manage set-role <email> admin  # after registering, to start jobs

# prediction engine: the Python package, then its Rust modules
uv pip install -e "services/predictor[dev]"
cd services/predictor/kernels/pace; maturin develop --release
cd services/predictor/kernels/race; maturin develop --release

# frontend
cd frontend; bun install; bun run dev       # :5173
```

The archive is not distributed with the repository. Building it from scratch
takes one to two days and requires an F1TV account for FastF1; see
[packages/f1data/README.md](packages/f1data/README.md).

Tests:

```powershell
cd api; go test ./...                       # uses a throwaway database when DATABASE_URL is set
cd services/analysis; cargo test --release
python -m pytest packages/f1data
python -m pytest services/predictor
cd services/predictor/kernels/race; cargo test --release
```

## Data sources

| Source | Data | Licence |
|---|---|---|
| [FastF1](https://github.com/theOehrly/Fast-F1) | Timing, telemetry, weather and race control from the F1 live timing archive, 2018+ | Library MIT; data subject to Formula 1's terms |
| [Jolpica](https://github.com/jolpica/jolpica-f1) | Results, standings, pit stops and lap times, 1950+ | CC BY-NC-SA 4.0 |
| [Open-Meteo](https://open-meteo.com/) | Observed weather and forecasts as issued for every race weekend | CC BY 4.0 |
| [FIA](https://www.fia.com/documents) | Power unit and gearbox usage, car presentations, tyre nominations | All rights reserved; documents are not redistributed |

Weather data by Open-Meteo.com. Commercial use of Jolpica, Open-Meteo's API and
FIA documents requires the providers' permission and will be arranged before any
commercial release.

## Documentation

| Document | Contents |
|---|---|
| [Architecture.md](Architecture.md) | Services, data stores, deployment, request flows, schema, roadmap |
| [design/backend.md](design/backend.md) | The Go backend: what is built, accounts and logins, database, testing |
| [design/analysis/team-race-pace.md](design/analysis/team-race-pace.md) | Team race pace from a race's own laps |
| [design/analysis/car-only-race-pace.md](design/analysis/car-only-race-pace.md) | Race pace after adjusting for the drivers' estimated contributions |
| [design/analysis/circuit-fit.md](design/analysis/circuit-fit.md) | What each car is good at, and which circuits that suits on paper |
| [design/analysis/pit-crews.md](design/analysis/pit-crews.md) | Pit crews: quick against dependable, and when an undercut works |
| [design/analysis/circuit-passing.md](design/analysis/circuit-passing.md) | Passes by circuit: harder or easier than most, and against the season before |
| [design/points-systems.md](design/points-systems.md) | Every season's title under the points rules of every other era |
| [design/reliability.md](design/reliability.md) | How often cars broke down since 1950, what failed and whose engine they had |
| [design/analysis/driver-skills.md](design/analysis/driver-skills.md) | Teammate gaps and the driver skill models |
| [design/analysis/rookies.md](design/analysis/rookies.md) | Every first season since 1980, race by race, and what the typical rookie gains |
| [design/analysis/qualifying-pace.md](design/analysis/qualifying-pace.md) | Team and car-only qualifying pace |
| [design/analysis/combined-pace.md](design/analysis/combined-pace.md) | One number per team per weekend from qualifying and race |
| [design/analysis/published-tables.md](design/analysis/published-tables.md) | Published tables, reasons, versions and status |
| [design/data-archive.md](design/data-archive.md) | Sources, layout, integrity, extraction, time semantics |
| [design/prediction-engine.md](design/prediction-engine.md) | Model components, simulators, forecast ledger, evaluation |
| [design/news-intelligence.md](design/news-intelligence.md) | News pipeline and upgrade measurement |
| [DataUsePlan.md](DataUsePlan.md) | Metrics and views the platform will offer |
| [services/analysis/README.md](services/analysis/README.md) | Analysis modules and commands |
| [services/predictor/README.md](services/predictor/README.md) | Prediction engine modules and commands |
| [packages/f1data/README.md](packages/f1data/README.md) | Building and verifying the archive |

## Roadmap

| Phase | Focus |
|---|---|
| 1 | Core analysis: session browser and telemetry comparison (prototype, to be rebuilt) |
| 1b | Monorepo, data archive and canonical driver, team, circuit and lineage identifiers (done); analysis service on the archive (in progress) |
| 2 | Prediction engine, built and evaluated one component at a time (in progress); forecast ledger; championship odds after every race |
| 2b | Backend rebuilt from scratch (in progress: accounts, history read API and job runner done; schedules, pages and cards, forecasts, track map next); new frontend |
| 3 | Driver, car and circuit profiling |
| 4 | Calendar builder and community; championship simulation on user calendars |
| 5 | Live forecasting and replay; news and contextual intelligence |
| 6 | Strategy tools and user-defined scenarios |

Details per phase: [Architecture.md](Architecture.md#roadmap).

## License

No licence has been chosen yet.

## Disclaimer

F1Stratagem is an unofficial project and is not associated in any way with the
Formula 1 companies. F1, FORMULA ONE, FORMULA 1, FIA FORMULA ONE WORLD
CHAMPIONSHIP, GRAND PRIX and related marks are trade marks of Formula One
Licensing B.V.

---

Built by a Formula 1 fan, for Formula 1 fans.
