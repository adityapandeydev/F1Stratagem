# F1Stratagem: architecture

F1Stratagem is a monorepo of separate programs that share one data archive and one database. Each program has one job, and
they talk only through files, PostgreSQL and HTTP.

| Section | |
|---|---|
| [System context](#system-context) | Who uses the system and where its data comes from |
| [Components](#components) | The programs and what each one owns |
| [Data flow](#data-flow) | From a race weekend to a published figure |
| [Analysis pipeline](#analysis-pipeline) | How figures are computed and published |
| [Storage](#storage) | The archive and the database schemas |
| [Request flows](#request-flows) | Reading a page, live timing, saving a calendar, sharing a card |
| [Running the system](#running-the-system) | Processes, ports and configuration |
| [Prediction engine](#prediction-engine) | Its place in the system |
| [Verification](#verification) | Tests and checks |

## System context

```mermaid
flowchart LR
    visitor(["Visitor"])
    member(["Member with an account"])
    calapp(["Calendar app"])

    platform["F1Stratagem"]

    ff1["FastF1 / F1 timing"]
    jol["Jolpica"]
    f1db["F1DB"]
    om["Open-Meteo"]
    fia["FIA documents"]

    visitor -->|"reads every page"| platform
    member -->|"saves and publishes calendars"| platform
    calapp -->|"reads calendar.ics"| platform
    platform -->|"timing, telemetry, live timing"| ff1
    platform -->|"results, schedule"| jol
    platform -->|"circuits, engines, retirements"| f1db
    platform -->|"weather, climate, forecast"| om
    platform -->|"car updates, entry lists, penalties"| fia
```

Every page is public. An account is needed only to keep calendars and the picks of My garage across devices, and to publish calendars.

## Components

```mermaid
flowchart TB
    subgraph web["Browser"]
        fe["Website<br/>React"]
    end

    subgraph server["Server"]
        api["API<br/>Go"]
        runner["Job runner<br/>Go"]
        analysis["Analysis service<br/>Rust, one run per job"]
        f1data["f1data<br/>Python, one run per job"]
        bridge["Live timing bridge<br/>Python"]
    end

    subgraph stores["Stores"]
        pg[("PostgreSQL")]
        arc[("Data archive<br/>Parquet files")]
    end

    pred["Prediction engine<br/>Python + Rust"]

    fe -->|"HTTP, server-sent events"| api
    api -->|"SQL"| pg
    runner -->|"claims jobs over HTTP"| api
    runner -->|"starts"| analysis
    runner -->|"starts"| f1data
    runner -->|"starts"| pred
    f1data -->|"writes"| arc
    arc -->|"read"| analysis
    analysis -->|"publishes"| pg
    bridge -->|"a snapshot a second"| api
    arc -->|"read"| pred
    pred -->|"forecasts, as files"| arc
```

| Component | Path | Owns |
|---|---|---|
| Website | `frontend/` | Everything the reader sees. Displays figures; computes none of them |
| API | `api/cmd/api` | The only public entry point: page data, accounts, calendars, the job queue |
| Job runner | `api/cmd/runner` | Starts registered commands on its machine and reports their progress |
| Analysis service | `services/analysis/` | Every measurement. Sole writer of the database schema `analysis` |
| f1data | `packages/f1data/` | Sole writer of the archive's source data |
| Live timing bridge | `services/live/` | Relays the live timing feed during a session |
| Prediction engine | `services/predictor/` | Forecasts and the forecast ledger |

**Boundaries**

- **One writer per dataset.** f1data writes source data, the analysis service writes `analysis`, the API writes its own
  schemas, the prediction engine writes `forecasts/`. Everyone else reads.
- **The API never reads the archive.** Lap windows, telemetry alignment and distance grids live in the analysis service alone;
  the API selects and combines stored figures.
- **Figures are ready before they are asked for.** A page read is a database read. The few figures formed at request time
  (driver swap, circuit fit, points systems, development) combine stored measurements and are cached per data version.

### Repository layout

```
F1Stratagem/
├── frontend/          website
├── api/               API, job runner, migrations (cmd/, internal/, migrations/)
├── services/
│   ├── analysis/      analysis service (Rust crate, its migrations and wording)
│   ├── live/          live timing bridge
│   └── predictor/     prediction engine (Python, Rust kernels)
├── packages/
│   └── f1data/        archive: collection, verification, readers, curated facts about the sport
├── contracts/         JSON Schemas of the API's responses and of the forecast files
├── design/            design documents
└── data/              the archive (not in version control)
```

## Data flow

```mermaid
sequenceDiagram
    autonumber
    participant Q as Job queue (API)
    participant R as Job runner
    participant F as f1data
    participant A as Archive
    participant S as Analysis service
    participant P as PostgreSQL

    Note over Q: after a race weekend
    R->>Q: claim the weekend download
    R->>F: f1data race download 2027-05
    F->>A: sessions, results, weather, documents (verified, SHA-256)
    F->>A: rebuild the reference tables
    R->>Q: succeeded, analysis requested in the same transaction
    R->>Q: claim the analysis
    R->>S: analysis generate
    S->>A: read what changed
    S->>P: publish every new figure in one transaction, notify
    P-->>Q: API drops its cache and serves the new figures
```

A download covers the weekend and the one before it, so late corrections to a result reach the archive. Both jobs can be
repeated safely: f1data skips files that verify, and the analysis recomputes only what changed.

## Analysis pipeline

The analysis service has 51 kinds of output (listed in [its README](services/analysis/README.md#jobs)). Each kind names its
targets, such as one session, one race, or a season as of a race, and the data each target reads.

```mermaid
flowchart LR
    subgraph plan["Plan"]
        t["Targets of every kind"] --> f["Fingerprint<br/>SHA-256 of kind and inputs"]
        f --> d{"Same as the<br/>published one?"}
    end
    d -->|"yes"| keep["Up to date"]
    d -->|"no"| run["Compute<br/>stored unpublished"]
    run --> all{"All succeeded?"}
    all -->|"yes"| pub["Publish together<br/>one transaction + notify"]
    all -->|"no"| drop["Discard this run<br/>published figures unchanged"]
```

- **Correct by construction.** A corrected input changes the fingerprints of exactly the figures built on it.
- **One copy.** A new figure takes the place of the one before it in the publishing transaction.
- **Readers never see a half-finished run.** They read the `*_current` views, which switch over in the publishing transaction.
- **One run at a time.** A Postgres advisory lock is held from the plan to the publication.
- **Several figures at once.** Within a run at most 10 threads work, and never more than half of the computer's. A figure starts when
  everything it is built on is finished.
- **Simulations last.** The driver swaps take longest and nothing is built on them. They are computed and published after
  everything else, in a transaction of their own.

How the measurements build on each other:

```mermaid
flowchart TB
    laps["Laps of every session<br/>2018 on"] --> race["Team race pace"]
    laps --> traffic["Traffic, consistency"]
    laps --> stops["Stops, undercuts,<br/>tyre wear, race events"]
    tel["Car telemetry"] --> corners["Straights and corners"]
    tel --> env["Car envelope"]
    tel --> traces["Lap traces, circuit maps,<br/>passing places"]
    qtimes["Qualifying times"] --> tq["Team qualifying pace"]
    early["Best times and finishes 1950-1995,<br/>lap times 1996-2017"] --> speeds["Measured speeds<br/>of every driver, 1950 on"]
    race --> gaps["Teammate gaps<br/>1996 on"]
    race --> speeds
    qtimes --> gaps
    qtimes --> speeds
    speeds --> skills["Driver skill<br/>before each weekend"]
    speeds --> season["Driver skill<br/>at the end of each season"]
    speeds --> full["Driver skill<br/>of every season as known at its end,<br/>and over the whole career"]
    full --> eras["Fastest drivers,<br/>careers, rookies"]
    gaps --> pairs["Teammates, pairs,<br/>rookies"]
    skills --> carrace["Car-only race pace"]
    race --> carrace
    skills --> carq["Car-only qualifying pace"]
    tq --> carq
    carrace --> comb["Combined pace"]
    carq --> comb
    carrace --> champs["Champions and their cars"]
    carq --> champs
    full --> compare["Driver comparison"]
    season --> swap["Driver swap,<br/>season simulated"]
    carrace --> swap
    race --> ratings["Driver ratings"]
    skills --> ratings
    stops --> ratings
    traffic --> ratings
    results["Results, qualifying,<br/>retirements since 1950"] --> alltime["All-time rating"]
    speeds --> alltime
```

**As of the weekend.** A weekend's figures use only data that existed by that weekend: skills come from the speeds measured
before it, season tables from the races up to it. A later race never changes an earlier one's card. Figures of a
whole season (driver comparison, careers year by year, title odds, driver swap) use the races up to the end of that season and nothing later. Only the
fastest drivers and the ages at which drivers are at their best look at whole careers: they use every race up to the latest and say so. The all-time
rating is added up race by race, so a later race leaves every earlier rating as it was.

## Storage

### Archive

Parquet files under `data/`, 37 GB: every session since 2018 with telemetry, results since 1950, weather, and FIA documents
since 2019. Every file is listed in a manifest with its SHA-256. Layout and integrity rules: [design/data-archive.md](design/data-archive.md).

### PostgreSQL

| Schema | Written by | Holds |
|---|---|---|
| `analysis` | Analysis service | Every published figure, the laps and lap traces behind them, and the reasons for missing ones |
| `app` | API | Accounts, login sessions, saved calendars and their revisions, rating reviews |
| `ref` | API | Circuits, the official calendar, each season's route |
| `ops` | API | Jobs, job logs, runners |
| `api_meta` | API | Applied migrations |

Each writer owns the migrations of its schemas. The shape shared by every analysis table:

```mermaid
erDiagram
    JOBS ||--o{ OUTPUTS : "computed"
    OUTPUTS ||--o{ FIGURES : "holds"
    OUTPUTS {
        bigint id PK
        text kind "e.g. pace.race"
        text scope_key "a session, an event, a season"
        text as_of_event
        text fingerprint "SHA-256"
        jsonb inputs "the versions it was computed from"
        bigint job_id FK
        boolean current
    }
    FIGURES {
        bigint output_id FK
        text reason "why a figure is missing"
    }
```

`FIGURES` stands for the measurement tables (`race_pace_teams`, `driver_skills`, `corner_sections` and so on); each has a
`*_current` view with the published rows.

## Request flows

### Reading a page

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser
    participant A as API
    participant P as PostgreSQL

    B->>A: GET /api/v1/analysis/... (If-None-Match)
    alt the browser's copy is current
        A-->>B: 304 Not Modified
    else cached for this data version
        A-->>B: 200, from memory
    else
        A->>P: SELECT from the *_current views
        P-->>A: rows
        A-->>B: 200, gzip JSON, ETag
    end
```

A response cache of 64 MiB is keyed by the data version. Publishing an analysis run changes the version and empties it.
Equal requests that arrive together share one computation, and one address can only have a limited number of answers computed.

### Live timing

```mermaid
sequenceDiagram
    autonumber
    participant F as F1 live timing
    participant L as Live timing bridge
    participant A as API
    participant B as Browser

    L->>F: connect (FastF1 client)
    loop about once a second
        F-->>L: timing, positions, race control, weather
        L->>A: POST snapshot
        A-->>B: server-sent event
    end
    Note over A: only the latest snapshot, in memory. Nothing is stored
```

### Building and saving a calendar

```mermaid
sequenceDiagram
    autonumber
    actor M as Member
    participant B as Browser
    participant A as API
    participant P as PostgreSQL

    M->>B: picks venues and rotations
    B->>A: POST /api/v1/calendar/check
    A->>P: climate by venue and weekend
    A->>A: check the rules, search the shortest order
    A-->>B: order, weekends, travel, broken rules
    M->>B: saves, then publishes
    B->>A: POST /api/v1/calendars
    A->>P: new revision
    A->>A: publish only when no rule is broken
```

### Sharing a card

The picture is made in the browser: the card is laid out again in a hidden page of the picture's size and painted on a canvas.
No picture is uploaded or stored. Details: [design/frontend.md](design/frontend.md#sharing-and-downloading).

## Running the system

All programs run on one machine. The website's development server forwards `/api` to the API.

| Process | Address | Started by |
|---|---|---|
| Website | `localhost:5173` | `bun run dev` |
| API | `127.0.0.1:8080` | `go run ./cmd/api` |
| Job runner | none; it connects to the API | `go run ./cmd/runner` |
| Live timing bridge | none; it connects to the API | `python live_bridge.py` |
| PostgreSQL | `localhost:5432` | system service |

- `make dev` starts the first three.
- Configuration comes from the environment or the repository's `.env` ([.env.example](.env.example)).
- The runner reaches the API by HTTP with a shared token, and needs no database access, so it can run on another machine.
- `analysis generate` can copy the published database to a second PostgreSQL server (`NEON_DATABASE_URL`) in one transaction.

## Prediction engine

The prediction engine forecasts qualifying and races. It reads the archive, writes its forecasts to an
append-only ledger and runs from the command line. Its design is in [design/prediction-engine.md](design/prediction-engine.md);
the files it hands to the rest of the system are defined in `contracts/import/v1`.

The website shows its forecasts, but never reads its files. After each forecast the engine writes documents, `manage forecasts` checks
them against their contract and stores them in the schema `forecast`, and the API serves them from there:

| Page | Shows |
|---|---|
| Weekend | The race and qualifying forecast of every moment of the weekend, and the title chances |
| Championship | The title chances after each race |

The jobs of a race weekend start by themselves ([design/backend.md](design/backend.md#a-race-weekend)).

For fan calendars the engine races every circuit on every weekend after each real race weekend, from inputs the API writes
(`manage simulation-inputs`), and the API adds up any calendar from the imported races ([design/calendar.md](design/calendar.md)). The
driver swap is simulated by the analysis service itself on the engine's race simulator ([design/analysis/driver-swap.md](design/analysis/driver-swap.md)).

## Verification

| Check | Covers |
|---|---|
| `go test ./...` | API: every route against its contract, accounts, jobs, calendar rules and route search, on a throwaway database |
| `cargo test --release` | Analysis: the fits, lap rules, standings rules, pipeline and publication |
| `analysis standings-check` | Every season's final standings against the results source, every difference explained by a recorded source |
| `pytest` | f1data and the prediction engine |
| `f1data verify` | Re-hashes every file of the archive |
| `bun run build` | Website: type check against the API's contracts, production build |
