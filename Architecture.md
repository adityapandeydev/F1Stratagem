# F1Stratagem — Architecture

F1Stratagem is an F1 analysis and community platform: detailed session and race
analysis, telemetry comparison, a calendar builder, community sharing, and
probabilistic predictions for every driver in every session.

The repository is a monorepo of independently deployable services that share one
data archive. Subsystem designs live in [`design/`](design/):

- [Data archive](design/data-archive.md): sources, layout, integrity, time semantics.
- [Prediction engine](design/prediction-engine.md): model, simulators, evaluation, forecast ledger.
- [News and upgrade intelligence](design/news-intelligence.md): official evidence for the engine.

### Diagrams

Diagrams are Mermaid, kept next to the text they illustrate, and updated with
the decision they describe. Mermaid has no native UML component, deployment or
use-case notation, so those views are drawn as flowcharts.

| View | Kind | Location |
|---|---|---|
| System context | Flowchart | [System context](#system-context) |
| Containers and data stores | Flowchart | [System overview](#system-overview) |
| Production deployment and network | Flowchart | [Deployment](#deployment) |
| Local development | Flowchart | [Deployment](#deployment) |
| Database schema (target) | ER | [PostgreSQL](#postgresql) |
| Ingestion job lifecycle | State | [Ingestion](#ingestion) |
| Missing-session ingestion | Sequence | [Ingestion](#ingestion) |
| Session analysis request | Sequence | [Request flows](#request-flows) |
| Forecast publication at a cutoff | Sequence | [Request flows](#request-flows) |
| Championship on a user calendar | Sequence | [Request flows](#request-flows) |
| Live race forecast (planned) | Sequence | [Request flows](#request-flows) |
| Archive data flow, `f1data` packages, session manifest states, FastF1 ingestion | Flowchart, class, state, sequence | [design/data-archive.md](design/data-archive.md) |
| Prediction pipeline, pace model, Python/Rust split of the filter, cutoff timeline, forecast lifecycle, output model, feature evaluation | Flowchart, state, class | [design/prediction-engine.md](design/prediction-engine.md) |
| News pipeline, upgrade-effect measurement | Flowchart, sequence | [design/news-intelligence.md](design/news-intelligence.md) |

---

## Decisions

| Decision | Choice | Rationale |
|---|---|---|
| API language | Go | Concurrency, mature HTTP/Postgres ecosystem. Public entry point and orchestrator of all services. |
| Numerical work | Prediction engine: Python with Rust kernels. Analysis service: Rust | Prediction engine: NumPy, SciPy, pandas and PyArrow do the heavy work in native code; components move to Rust extension modules (PyO3, built with maturin, in `services/predictor/kernels/`) when that makes them faster or better with the same forecasts; Python stays for optimisers, data handling and evaluation. In place: the pace model's Kalman filter (4.3–6.4× faster fits) and the race simulation (27–41×), with the same forecasts (identical for the filter; the same distribution for the simulation, which draws its own random numbers). The analysis service is a Rust crate: telemetry and lap maths for the website, one process. |
| Repository | Monorepo, independently deployable services | Shared contracts and data code; separate processes and deploys. |
| F1 timing, telemetry, documents | Parquet archive | Columnar, compressed, partition-scanned; hundreds of millions of telemetry rows. SQLite rejected. |
| Archive access | `f1data` is the only writer. Readers: the prediction engine (its own needs) and the analysis service (raw timing and telemetry for the website). The Go API never reads the raw archive | The archive layout and the telemetry maths (lap windows, merging car and position data, distance, alignment between drivers, time deltas) live in one place. Rejected: the API reading telemetry itself, with DuckDB or otherwise (one race's raw telemetry is about 60 MB in 44 files and reading one driver's file takes about 1 s; every lap would be cut, merged with positions, resampled and repaired at each request, and the logic would exist twice); moving analysis into `api/` (folders do not change efficiency, processes do: the maths would be rewritten in Go or called from Go through a C interface). |
| Analysis results | Precomputed by the analysis service into PostgreSQL (schema `analysis`) after each download; the API serves them from there | Every page reads ready figures: results, standings, pace, ratings, and the processed telemetry (each lap on a 10 m distance grid: speed, throttle, gear, brake, height, time) that the lap explorer and lap comparison draw. Three laps of telemetry answer in 11–45 ms (24–64 KB gzip). Growth is about 200 MB a season (race-lap traces 130–180 MB, qualifying laps about 15 MB); lookups go by session and lap, so speed does not change as it grows. The API only combines stored figures at request time (for example a driver swap). |
| Hosting | One small VPS behind an HTTPS front, static frontend on a CDN, training and ingestion off the server | Fits the current load; services talk over HTTP, so any of them can move to its own machine without code changes. See [Deployment](#deployment). |
| Application data | PostgreSQL (local in development) | Users, calendars, community content, small reference tables they join to. |
| Archive ownership | One writer per dataset, many readers: `packages/f1data` writes source data, the prediction engine writes `forecasts/` | No two processes ever write the same files; each dataset is defined in one place. |
| Historical source of record | Own archive | FastF1 requires an F1TV subscription since October 2026; data is needed for retraining, backtests, replay and analysis. |
| Live data | OpenF1 (provisional) + FastF1 (authoritative), both kept | Post-session corrections; real receipt times enable strict backtests. |
| Charts | Apache ECharts; Three.js / React Three Fiber for 3D | Large telemetry series; 3D track and globe. |
| Authentication | Server-side sessions in a `__Host-` cookie (HttpOnly, Secure, SameSite=Lax), Argon2id passwords, Origin + CSRF-token checks; built | Reading the site needs no account; logins exist only to save calendars and run simulations on them. Rejected JWT: every request passes through the one API, so self-verifying tokens bring nothing, while a server-side session can be ended at once. See [design/backend.md](design/backend.md). |

---

## System context

```mermaid
flowchart LR
    visitor(["Visitor"])
    member(["Registered member"])
    operator(["Operator"])

    platform["F1Stratagem<br/>analysis · predictions · calendars · community"]

    fastf1["FastF1 / F1 live timing archive"]
    jolpica["Jolpica (Ergast)"]
    meteo["Open-Meteo"]
    fia["FIA documents (fia.com)"]
    openf1["OpenF1 live timing (planned)"]
    press["Team and Pirelli releases (planned)"]
    outlets["F1 news sites (planned)"]

    visitor -->|"browses analysis and forecasts"| platform
    member -->|"builds and shares calendars, discusses"| platform
    operator -->|"confirms grid penalties before publication"| platform

    platform -->|"sessions, telemetry"| fastf1
    platform -->|"results history, laps"| jolpica
    platform -->|"observed weather, forecasts as issued"| meteo
    platform -->|"usage sheets, car updates, tyre nominations"| fia
    platform -.->|"live timing and position"| openf1
    platform -.->|"upgrade and compound evidence"| press
    platform -.->|"links for the community feed"| outlets
```

---

## System overview

```mermaid
graph TB
    subgraph Frontend["Frontend — React + TypeScript + Vite"]
        UI["Analysis, predictions, calendar, community"]
    end

    subgraph API["Go API"]
        REST["REST / WebSocket"]
        Jobs["Job orchestration"]
    end

    subgraph Services["Internal services"]
        Analysis["Analysis service (Rust)"]
        Predictor["Prediction engine (Python + Rust kernels)"]
        News["News service (planned)"]
    end

    subgraph Data["Data"]
        PG["PostgreSQL<br/>accounts, calendars, job queue,<br/>analysis schema: results, pace, ratings, telemetry traces"]
        Archive["Parquet archive"]
    end

    F1Data["packages/f1data — source data writer"]
    Sources["FastF1 · Jolpica · Open-Meteo · FIA documents · OpenF1 (planned)"]

    UI --> REST
    REST -->|SQL| PG
    REST --> Jobs
    Jobs -->|"queue in Postgres; the runner starts the command"| Analysis
    Jobs -->|"runner: race download"| F1Data
    Jobs -.->|"planned"| Predictor
    Jobs -.->|"planned"| News
    Analysis -->|"read timing, telemetry"| Archive
    Analysis -->|"publish (fingerprinted)"| PG
    Predictor -->|read| Archive
    Predictor -->|write forecasts/| Archive
    Predictor -->|"published forecasts"| PG
    News -->|read FIA tables| Archive
    News -->|structured records| Predictor
    Sources --> F1Data
    F1Data -->|write| Archive
```

| Component | Location | Responsibility |
|---|---|---|
| Frontend | `frontend/` | UI, charts, 3D track and globe, calendar builder, community |
| API | `api/` | Public HTTP/WebSocket API, Postgres access, caching, job orchestration, auth |
| Analysis service | `services/analysis/` | Rust command-line program. The only reader of raw timing and telemetry for the website: lap and telemetry maths, run by the job runner after each download; publishes everything the site shows to Postgres |
| Prediction engine | `services/predictor/` | Probabilistic forecasts, championship simulation, forecast ledger. No user state. |
| News service | `services/news/` | Team and Pirelli releases, selected outlets; structured upgrade records |
| Data archive | `packages/f1data/` | Sole writer of the archive's source data: collection, extraction, verification, readers |

The Go API is the only public entry point. The services are internal: the API puts
work in a job queue in Postgres and a runner (`api/cmd/runner`) starts the
registered command (`analysis generate`, the race download). The API never reads the
raw archive: it reads Postgres only and adds caching, auth and rate limits.
Published forecasts will reach the API through Postgres; the frozen ledger files
stay the prediction engine's.

Analysis outputs are their own dataset with one writer, the analysis service, in
Postgres schema `analysis` (never inside `data/` source datasets). Every output is
fingerprinted by the versions of the data it was computed from and its algorithm
version, so a re-ingested session recomputes exactly what depends on it.

---

## Deployment

Production target. One small VPS (1 vCPU / 2 GB is workable, 2 vCPU / 4 GB
comfortable, swap for memory spikes) runs the server side with Docker Compose or
system services. Only the HTTPS front is reachable from the internet (TLS ends
there); the API, the job runner and PostgreSQL stay on the machine's private
network. The API and the job runner meet only in Postgres, so either can
move to its own machine later without code changes.

- **On the VPS:** an HTTPS front (Caddy or nginx), the Go API, the job runner, the
  Rust analysis service, PostgreSQL (tuned small, or a managed database; the
  `analysis` schema grows about 200 MB a season, so a managed free tier capped at
  1 GB is outgrown within a season), and the session Parquet files (about 22 GB)
  with the reference and results tables. Disk: a 40–80 GB SSD covers
  several seasons; object storage (S3 or R2) also works with the same layout, but
  reads are slower.
- **On a CDN** (Cloudflare Pages or Netlify): the frontend's static files.
- **Off the server:** predictor training, evaluation and forecast publishing, and
  `f1data` ingestion run on the developer PC or a short-lived cloud machine, which
  uploads new session files and frozen forecasts. Live in-race forecasting is a
  later phase and needs a stronger, always-on machine.
- **Never deployed:** the FastF1 download cache (`fastf1_http_cache.sqlite`, 11.5 GB,
  needed only to rebuild the archive; kept at home with a backup) and the FIA PDFs
  (private, for licensing reasons).

```mermaid
flowchart TB
    subgraph client["User device"]
        browser["Browser"]
    end

    subgraph edge["CDN"]
        spa["Frontend bundle"]
    end

    subgraph vps["VPS"]
        front["HTTPS front<br/>Caddy or nginx"]
        api["Go API<br/>cache · auth · rate limits"]
        runner["Job runner"]
        analysis["Analysis service (Rust)<br/>command run per job"]
        pg[("PostgreSQL<br/>app data, job queue, analysis schema")]
        archive[("Session Parquet files<br/>reference and results tables")]
    end

    subgraph offsite["Developer PC or short-lived cloud machine"]
        f1d["f1data ingestion"]
        pred["Prediction engine<br/>training, evaluation, publishing"]
    end

    providers["Data providers<br/>FastF1 · Jolpica · Open-Meteo · FIA · OpenF1"]

    browser -->|"HTTPS"| spa
    browser -->|"HTTPS REST · WebSocket"| front
    front --> api
    api -->|"SQL"| pg
    runner -->|"claim jobs"| pg
    runner -->|"runs"| analysis
    analysis -->|"read"| archive
    analysis -->|"publish"| pg
    f1d -->|"HTTPS, rate-limited"| providers
    f1d -->|"upload new session files"| archive
    pred -->|"upload frozen forecasts"| pg
```

Local development: every process runs on one machine and the archive is the
repository's `data/` directory.

```mermaid
flowchart LR
    browser["Browser"] -->|"localhost:5173"| vite["Vite dev server<br/>frontend/"]
    vite -->|"proxy /api"| api["Go API<br/>api/ · :8080"]
    api -->|"SQL · :5432"| pg[("PostgreSQL<br/>local: app data, job queue, analysis schema")]
    runner["Job runner<br/>api/cmd/runner"] -->|"claim jobs"| pg
    runner -->|"runs"| analysis["Analysis service (Rust)<br/>services/analysis/"]
    runner -->|"runs: race download"| cli
    analysis -->|"publish"| pg
    cli["f1data CLI<br/>by hand or from a job"] -->|"write"| data[("data/<br/>archive")]
    analysis -->|"read"| data
    predictor["Prediction engine<br/>services/predictor/"] -->|"read; write forecasts/"| data
```

---

## Repository layout

```
F1Stratagem/
├── frontend/                 React + TypeScript + Vite + Bun
├── api/                      Go API (cmd/, internal/, migrations/)
├── services/
│   ├── analysis/             Rust analysis service (Cargo crate); publishes to Postgres schema `analysis`
│   ├── predictor/            Prediction engine (pace model, race model, evaluation; Rust in kernels/pace, kernels/race)
│   └── news/                 News and upgrade service (planned)
├── packages/
│   └── f1data/               Archive collection, verification and readers; CLI `f1data`
├── contracts/                Service request/response schemas (added with the first contract)
├── design/                   Subsystem design documents
├── data/                     The archive (git-ignored)
├── Architecture.md
├── DataUsePlan.md            Catalogue of metrics and views
└── Makefile
```

- Each archive dataset has exactly one writer. `packages/f1data` writes all source
  data; the prediction engine writes only `data/forecasts/`, append-only. Every
  other service only reads. Services import `f1data`'s readers. Services keep their own caches under
  `services/<name>/data/`.
- `contracts/` holds JSON Schemas for every service endpoint. Go types and
  Pydantic models are tested against them.
- Each service and package has its own dependencies and is built and deployed
  alone. FastF1 is pinned to 3.9.0 everywhere, the version the archive was written
  with.
- Configuration comes from the repository's `.env` (see `.env.example`). The data
  root defaults to `<repository>/data`; `F1_DATA_ROOT` overrides it.

### Current state

- The analysis service is a Rust command-line program that reads the archive and
  publishes everything the site shows to Postgres (schema `analysis`): results and
  standings from 1950, statistics, race and qualifying pace, car-only pace, driver
  skills, laps and timing, telemetry measurements and processed lap traces, race
  events, weather and the driver ratings. The job runner starts it; it has no HTTP
  server.
- The lap explorer draws two or three laps (qualifying or race, 2D or 3D track with
  measured height) from the processed traces in Postgres.
- The Go API ([design/backend.md](design/backend.md)) is built: accounts and login
  sessions, every page's read API, calendars, the job queue with its runner
  (analysis commands, the race download that triggers the analysis) and the control
  panel. Forecast import and schedules follow.
- The frontend predates the archive and prediction design and will be redone.
- The prediction engine forecasts qualifying and races from the archive, is
  evaluated walk-forward, and keeps its forecast ledger from the command line; it
  does not serve forecasts over HTTP yet.

---

## Data

The archive holds 2018–2026 FastF1 sessions (958 of 981 complete; the 23 gaps are
missing upstream and listed in `data/missed-sessions.json`), Jolpica history from
1950, Open-Meteo weather for every race weekend since 1950 including forecasts as
issued, and FIA documents from 2019 with parsed PU and gearbox usage, car updates
and Pirelli nominations: 37 GB, growing 3–4 GB per season. Layout, integrity
rules, extraction and time semantics: [design/data-archive.md](design/data-archive.md).

```
f1data verify          re-hash every file of every source
f1data fastf1 ingest   new sessions (after each event)
f1data fia download    new documents
```

Commands and rebuild instructions: [packages/f1data/README.md](packages/f1data/README.md).

### Licences

Before any commercial launch: Jolpica data is CC BY-NC-SA (needs permission);
Open-Meteo's free API is non-commercial (paid plan or self-hosting); FIA documents
are all rights reserved (kept private, linked to fia.com; needs consent); FOM
timing data display rights.

### PostgreSQL

Holds data that user content joins to or that the API serves transactionally:

- Reference: `seasons`, `circuits`, `circuit_layouts`, `events`, `sessions`,
  `drivers`, `teams`, `team_seasons`, `driver_seasons`, `regulation_eras`.
- Operations: `ingestion_jobs`.
- Accounts (schema `app`, written only by the API; built): `users`, `sessions`,
  `login_failures`. See [design/backend.md](design/backend.md).
- Calendars: to be designed with the calendar builder (a versioned calendar
  document per save; rotations of 2 venues alternating years, later up to 3).
- Predictions: `forecast_index` (event, cutoff, model version, archive path) for
  listing; forecast payloads stay in the archive.

Postgres `sessions` rows carry the archive session ID (`<year>-<round>-<slot>`).
Canonical IDs for drivers, teams and circuit layouts are shared by Postgres, the
archive, the prediction engine and the calendar builder. A layout change (new
chicane, reprofiled corner) creates a new layout ID under the same circuit.

Target reference schema (not yet built; the old API's migration was deleted with
it). Attributes are shown only where the DDL below defines them.

```mermaid
erDiagram
    SEASONS ||--o{ EVENTS : schedules
    CIRCUITS ||--o{ CIRCUIT_LAYOUTS : "has layouts"
    CIRCUIT_LAYOUTS ||--o{ EVENTS : "raced on"
    EVENTS ||--o{ SESSIONS : contains
    SESSIONS ||--o{ INGESTION_JOBS : "ingested by"
    EVENTS ||--o{ FORECAST_INDEX : "forecast for"
    DRIVERS ||--o{ DRIVER_SEASONS : "drives in"
    TEAMS ||--o{ DRIVER_SEASONS : employs
    SEASONS ||--o{ DRIVER_SEASONS : covers
    TEAMS ||--o{ TEAM_SEASONS : "competes as"
    SEASONS ||--o{ TEAM_SEASONS : covers

    CIRCUITS {
        int id PK
        text circuit_key UK
        text name
        text country
        float latitude
        float longitude
        text region
    }
    CIRCUIT_LAYOUTS {
        int id PK
        int circuit_id FK
        text layout_key UK
        int valid_from
        int valid_to
        float track_length_m
        jsonb layout_data
    }
    SESSIONS {
        int id PK
        int event_id FK
        text archive_session_id "e.g. 2023-12-3"
    }
    INGESTION_JOBS {
        int id PK
        int session_id FK
        text status "PENDING to READY or FAILED"
        int retry_count
    }
    FORECAST_INDEX {
        int event_id FK
        text cutoff
        text model_version
        text archive_path
    }
```

```sql
CREATE TABLE circuits (
    id              SERIAL PRIMARY KEY,
    circuit_key     TEXT UNIQUE NOT NULL,      -- "monza"
    name            TEXT NOT NULL,
    country         TEXT NOT NULL,
    city            TEXT,
    latitude        DOUBLE PRECISION,
    longitude       DOUBLE PRECISION,
    altitude_m      DOUBLE PRECISION,
    region          TEXT,                      -- calendar logistics
    first_gp_year   INT
);

CREATE TABLE circuit_layouts (
    id              SERIAL PRIMARY KEY,
    circuit_id      INT REFERENCES circuits(id),
    layout_key      TEXT UNIQUE NOT NULL,      -- "monza-2000"
    valid_from      INT NOT NULL,              -- year
    valid_to        INT,                       -- NULL = current
    track_length_m  DOUBLE PRECISION,
    num_corners     INT,
    layout_data     JSONB                      -- corner positions, sectors, DRS zones
);

CREATE TABLE ingestion_jobs (
    id              SERIAL PRIMARY KEY,
    session_id      INT REFERENCES sessions(id),
    status          TEXT NOT NULL DEFAULT 'PENDING',
    -- PENDING → DOWNLOADING → PROCESSING → READY | FAILED
    requested_by    TEXT,
    error_message   TEXT,
    retry_count     INT DEFAULT 0,
    source_version  TEXT,
    processing_version TEXT,
    created_at      TIMESTAMPTZ DEFAULT now(),
    updated_at      TIMESTAMPTZ DEFAULT now()
);

CREATE UNIQUE INDEX idx_ingestion_active
    ON ingestion_jobs(session_id)
    WHERE status IN ('PENDING', 'DOWNLOADING', 'PROCESSING');

CREATE TABLE regulation_eras (
    id              SERIAL PRIMARY KEY,
    name            TEXT NOT NULL,             -- "Ground effect 2022"
    era_type        TEXT NOT NULL,             -- technical, tyre, aero, sporting
    year_start      INT NOT NULL,
    year_end        INT,
    key_changes     JSONB
);
```


---

## Ingestion

- **Scheduled.** `f1data` runs after every session and as a backfill command.
  Reruns resume: verified files are skipped and cached responses reused. Each
  source respects its provider's rate limit across restarts.
- **Missing sessions.** The API never downloads inside a request. A request for a
  session not yet archived inserts an `ingestion_jobs` row (the partial unique
  index deduplicates concurrent requests) and returns `202`; the ingestion runner
  claims pending jobs; the client follows `/ws/ingestion/{job_id}`. With the
  archive complete from 2018, this covers only sessions newer than the last run.
- **Live capture (planned).** OpenF1 data is stored as provisional with receipt
  times; the FastF1 version is loaded as authoritative after the session; both are
  kept and reconciled.

Ingestion job lifecycle. The partial unique index allows one active job per
session.

```mermaid
stateDiagram-v2
    [*] --> PENDING: API inserts job
    PENDING --> DOWNLOADING: runner claims
    DOWNLOADING --> PROCESSING: provider responses cached
    PROCESSING --> READY: files written, manifest verified
    DOWNLOADING --> FAILED: provider or network error
    PROCESSING --> FAILED: validation error
    FAILED --> PENDING: retry (retry_count + 1)
    READY --> [*]
```

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant FE as Frontend
    participant API as Go API
    participant PG as PostgreSQL
    participant Runner as f1data runner
    participant Src as Provider
    participant Arc as Archive

    User->>FE: open a session not yet archived
    FE->>API: GET /api/v1/sessions/{id}
    API->>PG: session status
    PG-->>API: not archived
    API->>PG: INSERT ingestion_jobs (PENDING)
    API-->>FE: 202 Accepted, job_id
    FE->>API: WS /ws/ingestion/{job_id}
    Runner->>PG: claim job (DOWNLOADING)
    Runner->>Src: download session (rate-limited)
    Src-->>Runner: timing, telemetry, weather
    Runner->>Arc: write tables, manifest with SHA-256
    Runner->>PG: status READY
    API-->>FE: job READY
    FE->>API: GET session data
    API->>Arc: read
    API-->>FE: 200 OK
```

---

## Request flows

Session analysis. Everything a page shows is computed when a race is downloaded and
read from Postgres afterwards; no page computes from the archive.

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant FE as Frontend
    participant API as Go API
    participant PG as PostgreSQL
    participant RN as Job runner
    participant F1D as f1data
    participant AN as Analysis service
    participant Arc as Archive

    Note over API,Arc: after a race weekend
    API->>PG: queue race download (admin, schedule or control panel)
    RN->>PG: claim the job
    RN->>F1D: download the weekend
    F1D->>Arc: write sessions, manifests
    RN->>PG: follow-up job: analysis generate
    RN->>AN: analysis generate
    AN->>Arc: read laps and telemetry of what changed
    AN->>AN: lap windows, merge car and position data, 10 m distance grid, repairs
    AN->>PG: publish outputs (fingerprinted) in one transaction
    Note over User,PG: any time later
    User->>FE: open the lap explorer, pick three laps
    FE->>API: GET /api/v1/events/{event}/lap-explorer?laps=...
    API->>PG: read the stored traces of those laps
    PG-->>API: rows
    API-->>FE: 200 OK, gzip JSON (about 25-65 KB, 11-45 ms)
```

Forecast publication at a cutoff (after a practice session, after qualifying,
and so on). Penalty confirmation applies to upcoming events only, never to
backtests.

```mermaid
sequenceDiagram
    autonumber
    participant Sched as API job orchestration
    participant F1D as f1data
    participant Arc as Archive
    participant PR as Prediction engine
    actor Op as Operator
    participant PG as PostgreSQL
    participant FE as Frontend

    Sched->>F1D: ingest the session that just ended
    F1D->>Arc: write session, manifest
    Sched->>PR: POST /forecast {event, cutoff, mode}
    PR->>Arc: read data available at or before the cutoff
    PR->>PR: update pace state, simulate 10k+ weekends
    opt upcoming event with grid penalties to apply
        PR->>Op: penalties about to be applied
        Op-->>PR: confirm or reject each
    end
    PR->>Arc: freeze forecast in the ledger (SHA-256)
    PR-->>Sched: forecast id, hash, cutoff
    Sched->>PG: INSERT forecast_index
    FE->>Sched: GET /api/v1/events/{id}/forecasts
    Sched-->>FE: forecasts by cutoff
```

Championship on a user-built calendar. Results are cached per calendar so
identical calendars share one simulation; calendar dates use climatology, not
forecasts.

```mermaid
sequenceDiagram
    autonumber
    actor Member
    participant FE as Frontend
    participant API as Go API
    participant PG as PostgreSQL
    participant PR as Prediction engine
    participant Arc as Archive

    Member->>FE: simulate a championship on my calendar
    FE->>API: POST /api/v1/calendar/posts/{id}/championship
    API->>PG: daily simulation quota
    API->>PG: cached result for this calendar
    alt cached
        PG-->>API: title probabilities
    else not cached
        API->>PR: POST /championship {season, calendar}
        PR->>Arc: car envelopes, layout geometry, circuit priors, climatology
        PR->>PR: simulate seasons, cancel races at risk in that share of draws
        PR-->>API: title probabilities, per-race breakdown
        API->>PG: cache result
    end
    API-->>FE: 200 OK
```

Live race forecast (planned). The pre-race and live forecasts are the same race
simulator, started from lap 0 or from the observed race state.

```mermaid
sequenceDiagram
    autonumber
    participant OF as OpenF1 live
    participant F1D as f1data live capture
    participant Arc as Archive
    participant PR as Prediction engine
    participant API as Go API
    participant FE as Frontend

    loop every lap and on events (pit stop, SC, rain, retirement)
        OF-->>F1D: timing, positions, race control
        F1D->>Arc: provisional records with receipt time
        F1D->>PR: race state changed
        PR->>Arc: read observed state
        PR->>PR: restart race simulator from current lap
        PR->>Arc: freeze live forecast (mode LIVE)
        PR-->>API: forecast id
        API-->>FE: WS /ws/forecasts/{event}
    end
```

### Open decisions

- **Scheduler.** Cutoff-triggered jobs are drawn under the API's job
  orchestration; a separate scheduler process is the alternative.

---

## Prediction engine

Forecasts for every entrant in qualifying (including sprint grid sessions),
sprint and Grand Prix: full position distributions, pole probability and 80%
intervals, five-way race outcomes, expected points, and championship
probabilities rerun after every race for the real calendar and for calendars built
by users. All quantities come from one joint simulation per event, so they are
consistent by construction. Every published forecast is frozen and hashed in the
forecast ledger before its session starts. Grid penalties the model is about to
apply to an upcoming race are confirmed by an operator before publication.

The engine is one Python service. Its hot loops are Rust extension modules that
the service imports like any Python package: the pace model's Kalman filter
(`predictor_native`) and the race simulation (`predictor_race_native`).
They run in the service's process, so the deployment diagrams show the service
only; the Go API sees only the service.

Design, components (pace model, car envelope and lap simulator, run
classification, learned race events, weather scenarios, grid penalties, tyre
strategy, simulators) and evaluation: [design/prediction-engine.md](design/prediction-engine.md).

---

## News

Two separate paths:

- **Model evidence** (`services/news`): team and Pirelli releases and selected
  outlets, deduplicated and extracted into structured, timestamped records. FIA
  documents are collected by the archive, not by this service. See
  [design/news-intelligence.md](design/news-intelligence.md).
- **Community feed** (community phase): an hourly scraper listing all F1 news as
  headline, source, time and link (never republished), each with a discussion
  thread. Unrelated to the model.

---

## API

The API is being rebuilt from scratch in Go (`net/http`), step by step; its
design and what is built so far are in [design/backend.md](design/backend.md).

Implemented routes:

```
GET  /healthz                                   process up
GET  /readyz                                    database reachable, migrations applied
POST /api/v1/auth/register                      create an account, sign in
POST /api/v1/auth/login
POST /api/v1/auth/logout                        end this session
POST /api/v1/auth/logout-all                    end every session of the account
POST /api/v1/auth/password                      change password (ends every session)
GET  /api/v1/auth/me                            signed-in user and CSRF token
GET  /api/v1/seasons                            every season, champions, notes flag
GET  /api/v1/seasons/{season}                   events, winners, scoring rules and notes
GET  /api/v1/seasons/{season}/standings         ?championship=&as_of=
GET  /api/v1/seasons/{season}/stats             ?entity=&as_of=
GET  /api/v1/events/{event}                     event, sessions, previous and next
GET  /api/v1/events/{event}/results             ?session=race|sprint
GET  /api/v1/events/{event}/qualifying
GET  /api/v1/drivers/{id}                       ?as_of=
GET  /api/v1/constructors/{id}                  ?as_of=
GET  /api/v1/admin/commands                     admin: runnable commands
POST /api/v1/admin/jobs                         admin: run a command (job)
GET  /api/v1/admin/jobs[/{id}[/log|/events]]    admin: queue, job, log, live stream
POST /api/v1/admin/jobs/{id}/cancel|retry       admin
GET  /api/v1/admin/runners                      admin
POST /internal/runner/hello|claim               runner token
POST /internal/runner/jobs/{id}/heartbeat|log|finish
```

Planned:

```
GET  /api/v1/drivers/{code}                     driver profile
GET  /api/v1/teams/{key}                        team and car profile
GET  /api/v1/circuits/{key}                     circuit profile, corner classes, regime mix
GET  /api/v1/events/{eventId}/forecasts         forecasts for the event, by cutoff
GET  /api/v1/forecasts/{forecastId}             full forecast payload
GET  /api/v1/forecasts/{forecastId}/review      post-race attribution
GET  /api/v1/seasons/{year}/championship        title probabilities and their history
GET  /api/v1/ledger                             frozen forecasts, hashes, track record
WS   /ws/forecasts/{eventId}                    live forecast updates
WS   /ws/ingestion/{jobId}                      ingestion progress
GET  /api/v1/news                               verified news

Phase 4
GET|POST /api/v1/user/history
GET|POST /api/v1/calendar/posts; GET|PUT /calendar/posts/{id}
GET  /api/v1/calendar/circuits
POST /api/v1/calendar/logistics
POST /api/v1/calendar/posts/{id}/championship   simulate a season on this calendar
GET  /api/v1/community/news                     community news feed and threads
```

Internal service endpoints:

```
analysis   (planned, Rust; replaces the old Python worker's routes)
           GET  /health
           POST /telemetry/compare   track map and traces: up to 4 drivers, one lap each
           POST /precompute          {session} → precomputed results after an upload
           (race pace, whole-race replay and the rest added with their features)
predictor  GET  /health
           POST /forecast            {event, cutoff, mode} → forecast
           POST /replay              {event, from_lap}     → stream of forecasts
           POST /championship        {season, calendar?}   → title probabilities
           GET  /models/current      model version, training data fingerprint
```

---

## Frontend

React 19, strict TypeScript, Vite, Bun, Tailwind CSS v4, React Router 7, Apache
ECharts, Three.js / React Three Fiber. No Next.js. The current pages (session
browser, multi-driver telemetry comparison, 3D track) are being rebuilt around the
archive, predictions and community features.

```
/, /season/:year          home, season browser
/session/:id              session analysis
/compare/:sessionId       telemetry comparison (up to 4 drivers)
/races/:year/:round       race analysis
/standings                championship standings
/drivers/:code            driver profile
/teams/:key               team and car profile
/circuits/:key            circuit profile
/predictions/:event       forecasts by cutoff, intervals, live view
/championship/:year       title probabilities through the season
/ledger                   forecast track record
/news                     verified news
/calendar, /calendar/create, /calendar/:id
/community                community feed and discussions
```

---

## Roadmap

| Phase | Focus |
|---|---|
| 1 | Core analysis: session browser, telemetry comparison (in place, to be rebuilt) |
| 1b | Monorepo and shared archive, canonical driver, team, circuit and lineage IDs (done); analysis service on the archive (in progress); typed contracts |
| 2b | Backend rebuilt from scratch, step by step (accounts, history read API and job runner done; schedules, pages and cards, forecasts, track map next); new frontend |
| 2 | (In progress: race model; qualifying pace model in place) Prediction engine, built one feature at a time: pace model, circuit and car profiles, envelope and lap simulator, qualifying and race simulators; forecasts published per cutoff; forecast ledger; championship forecast after every race |
| 3 | Deep analytics: driver, car and circuit profiles, sharing the prediction engine's profile pipeline (corner classes, track mixes, car profiles) |
| 4 | Calendar builder, accounts, community sharing and news feed; championship simulation on user calendars |
| 5 | Replay and live forecasting; news service |
| 6 | Strategy tools, scenario simulation, career priors |

---

## Verification

- `go test ./...` for the API; `pytest` per Python package and service.
- `f1data verify`: checksum audit of every archived file.
- Contract tests: Go and Python payloads validated against `contracts/` schemas.
- Prediction engine: walk-forward evaluation and consistency checks (probability
  sums, monotonic derived quantities) on every model version.
