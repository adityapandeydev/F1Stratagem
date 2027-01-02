# Backend

The Go API in `api/` is the website's only entry point. It serves the published figures, keeps accounts and calendars, relays
live timing, and queues the jobs that download races and run the analysis.

| Section | |
|---|---|
| [Layout](#layout) | Programs and packages |
| [Configuration](#configuration) | Settings |
| [Requests](#requests) | What every request passes through |
| [Page data](#page-data) | Analysis, history and ratings routes, versions and caching |
| [Live timing](#live-timing) | The relay |
| [Accounts](#accounts) | Passwords, sessions, protection |
| [Jobs](#jobs) | Queue, commands, runner |
| [Database](#database) | Tables the API owns |
| [Contracts](#contracts) | Response schemas |
| [Testing](#testing) | What the tests cover |

## Layout

```mermaid
flowchart TB
    req(["Request"]) --> mw["Middleware<br/>recovery, request id, log, security headers,<br/>origin check, session"]
    mw --> cache["Response cache<br/>64 MiB, one data version"]
    cache --> an["analysis<br/>measurements, ratings"]
    cache --> hi["history<br/>seasons, events, people, circuits"]
    mw --> ca["calendar<br/>official and fan calendars"]
    mw --> au["auth<br/>accounts"]
    mw --> li["live<br/>latest snapshot"]
    mw --> jo["jobs<br/>queue"]
    an --> pg[("PostgreSQL")]
    hi --> pg
    ca --> pg
    au --> pg
    jo --> pg
```

```
api/
  cmd/api/            HTTP server; refuses to start on an unmigrated database
  cmd/migrate/        applies the API's migrations
  cmd/runner/         runs jobs on its machine
  cmd/manage/         maintenance commands
  internal/
    config/           settings from the environment, else the repository's .env
    db/               connection pool, migrations, published analysis version (LISTEN)
    web/              JSON in and out, errors, middleware, rate limiter, response cache
    analysis/         pace, skills, telemetry, race, champions, driver swap and ratings routes
    history/          seasons, events, standings, statistics, directories
    circuits/         circuit maps
    calendar/         official calendar, calendar files, rules, route search, fan calendars
    forecast/         the prediction engine's forecasts, scores and title chances: import and routes
    weekend/          the timetable of a race weekend and the two checks of a season's results: which jobs start when
    auth/             accounts, passwords, sessions
    garage/           the driver and the team a member has picked
    live/             live timing snapshot and stream
    commands/         the commands jobs may run
    jobs/             queue, leases, retries, logs
    runner/           claims a job, runs it, reports
    sealed/           events held back from every route and download
    contract/         JSON Schemas from the response types
    server/           assembles routes and middleware
    testdb/           a throwaway migrated database per test
  migrations/         SQL, embedded in the binaries
```

Dependencies beyond the standard library: `jackc/pgx/v5` (PostgreSQL) and `golang.org/x/crypto` (Argon2id). SQL is written next
to the code that runs it.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `DATABASE_URL` | required | PostgreSQL connection |
| `API_HOST`, `API_PORT` | `127.0.0.1`, `8080` | Where the API listens |
| `API_ALLOWED_ORIGINS` | `http://localhost:5173,http://localhost:8080` | Browser origins allowed to send changes |
| `APP_ORIGIN` | none | The site's public address, added to the allowed origins |
| `API_TRUSTED_PROXIES` | none | Proxy address ranges whose `X-Forwarded-For` is trusted |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` |
| `RUNNER_TOKEN` | none | Secret shared with the runners and the live timing bridge |
| `RUNNER_NAME`, `RUNNER_API_URL` | computer name, the local API | The runner's identity and where it finds the API |
| `F1DATA_PYTHON` | `python` | The runner's Python with `f1data` installed |
| `PREDICTOR_PYTHON` | `F1DATA_PYTHON` | The runner's Python with the prediction engine installed |
| `WEEKEND_JOBS` | `no` | `yes`: the API starts the jobs of a race weekend and the two checks of a season by itself |

Variables already in the environment win over the `.env` file. Secrets are never logged.

## Requests

Every request passes panic recovery, a request id (`X-Request-Id`), one log line (method, path, status, duration), security
headers, the origin check and session loading.

- Errors have one shape: `{"error": {"code": "...", "message": "..."}}`. Unexpected errors are logged with the request id and
  answered with a generic 500. Invalid parameters answer 422, unknown things 404.
- Request bodies are one JSON object with no unknown fields, at most 64 KiB by default.
- Header, read, write and idle times and the header size are bounded.

## Page data

The API reads only published figures (the `*_current` views). It selects, joins, orders and combines stored figures.

### Routes

All under `/api/v1`. Event keys are `YYYY-RR` (`2024-05`).

**Measurements**

```
GET /analysis                                       the catalog of published measures
GET /analysis/{measure}/seasons/{season}            a season's table        (+ /events for every round)
GET /analysis/{measure}/events/{event}              one weekend's card
GET /analysis/{measure}/drivers/{id}                one driver
```

**A season**

```
GET /seasons
GET /seasons/{season}
GET /seasons/{season}/{part}
    standings  stats  progression  races  points-systems  reliability  calendar  calendar.ics  calendar/route
    car-and-drivers  driver-pace  teammates  saturday-sunday  development  circuit-fit  circuit-passing
    corners  corner-speeds  cornering-style  envelope  envelope/rounds  top-speeds  fastest-laps  traffic  following
    tyre-wear  pit-stops  undercuts  starts  race-events  car-updates  lap-explorer  turning-points
    held-off  tenth  without-luck
```

**A race weekend**

```
GET /events/{event}
GET /events/{event}/{part}
    results  qualifying  laps  lap-traces  lap-explorer  fastest-laps  quali-runs
    corners  cornering-style  envelope  top-speeds  traffic  tyre-wear  pit-stops  undercuts
    starts  race-events  race-summary  safety-car-luck  car-updates  turning-point
    held-off  tenth
```

**Drivers and eras**

```
GET /drivers/{id}              GET /constructors/{id}          GET /careers/{id}
GET /typical-career            GET /fastest-drivers            GET /closest-grids
GET /champions                 GET /champions/drivers/{id}     GET /rookies
GET /dominant-cars             GET /seasons/{season}/dominant-car
GET /comebacks                 every winner by the lowest chance, every lost win, when each season's races were decided
GET /same-car                  how many of the winners' races an average driver would have won in the same cars, careers and seasons since 1996
GET /rewatch                   every race by how much it is worth watching again, with the reasons and the result
GET /without-luck              who wins every title since 1996 with luck taken out
GET /findings?event=           the five rarest things a race showed, with everybody's chance of winning; the latest race without an event
GET /teammate-pairs            GET /teammate-graph             GET /driver-compare
GET /driver-swap               GET /driver-swap/{matrix | people | seasons/{season}}
GET /driver-swap/simulation    GET /driver-swap/simulation/matrix
POST /driver-swap/simulation   (asks for a swap that is not simulated yet)
GET /ratings/{season}          GET /ratings/{season}/{round}   GET /ratings/drives
GET /ratings/all-time
```

**History and circuits**

```
GET /history/{drivers | constructors | engines | nations | circuits | points-systems | reliability}
GET /search/index
GET /garage/{drivers | constructors}/{id}?circuit=
GET /history/drivers/{driver}/starts
GET /history/strike-rate?count=wins|podiums|poles|points    every career in figures, the ranking by share, the careers start by start
GET /history/strike-rate/{driver}                          one career start by start, with its teams
GET /records/{drivers | constructors | engines | nations}     every record, and the careers drawn beside them
GET /records/{kind}/{record}                               one record: its holders, its places, who is next
GET /history/circuits/{circuit}          GET /history/circuits/{circuit}/leaderboard
GET /circuits/{circuit}/map              GET /circuits/{circuit}/rain
GET /circuits/{circuit}/races            GET /seasons/{season}/rounds/{round}/stakes
GET /seasons/{season}/rounds/{round}/records               the records that can fall from this weekend on
```

**Forecasts**

```
GET /seasons/{season}/rounds/{round}/forecast       every moment of the weekend: made, missed (with the reason) or still to come
GET /seasons/{season}/title-chances                 the newest, or with ?as_of= those after one race
```

`/search/index` is the list of every driver, team, circuit, race and season; the site searches it in the browser.

The calendar routes are in [calendar.md](calendar.md).

### As of an event

Every season, driver and constructor view can be read as it stood after any race, with `?as_of=`.

- The default is the latest race (of the season, on a season's route). An event counts once its Grand Prix result is published.
- Standings are the rows of that event. Statistics are each participant's latest row at or before it, so a driver who missed the
  event keeps the figures of their last one.
- A season's champion is shown once the title is credited, at the scheduled finale.

### Held-back events

Rounds can be held back for the prediction engine's evaluation; none is at the moment. They are not downloaded, computed or served: the API
answers 404 for them and leaves them out of every list, link and default.

### Versions and caching

```mermaid
sequenceDiagram
    autonumber
    participant S as Analysis service
    participant P as PostgreSQL
    participant A as API
    participant B as Browser

    S->>P: publish a run, NOTIFY analysis_published
    P-->>A: new version
    A->>A: empty the response cache
    B->>A: GET with the old ETag
    A-->>B: 200 with the new figures and ETag
```

- The version is the id of the latest published analysis job. The API also re-reads it every minute, so a missed notification
  costs a minute at most.
- Successful responses are kept in memory for the current version, least recently used dropped first. Errors are never cached.
- A response is kept under its path and the query parameters its route names; any other parameter is removed before the route
  sees the request, so it can neither change an answer nor make a second copy of it.
- Requests for the same answer that is not in memory wait for one computation. It goes on when the client that started it
  leaves, and stops after 20 seconds.
- Responses carry an `ETag` made of their content and `Cache-Control: no-cache`: the browser asks each time and gets
  `304 Not Modified` until the answer itself changes. The tag is the same after a restart and from another server.
- Forecasts, title chances and ratings change without an analysis run: they are kept for 20 seconds, and a review or approval
  saved on the control panel empties the ratings at once.
- One address can have 300 answers computed at once, then 10 a second; answers in memory are not counted. The database stops any
  query of the API after 25 seconds.

## Live timing

```
POST /internal/live/snapshot      from the bridge, with the shared token
GET  /api/live                    the latest snapshot
GET  /api/live/stream             server-sent events
GET  /api/live/weekend            the weekend's sessions so far: first three, drivers, laps, weather
```

The bridge ([services/live](../services/live/README.md)) posts a snapshot about once a second. The API keeps only the latest one,
in memory, and sends it to every open page. No snapshot is written to disk or to the database. Only what each session of
the weekend ended with (first three, laps, weather) is kept there, one row that the next weekend replaces, so a restart in the middle
of a weekend loses nothing. An open stream sends a ping every 15 seconds; a page that hears nothing for 40 seconds connects again.

## Accounts

Reading the site needs no account. An account keeps a member's calendars and publishes them, and keeps the picks of My garage.

| Concern | Rule |
|---|---|
| Passwords | Argon2id (64 MiB, 3 passes, random 16-byte salt); older-cost hashes are upgraded at the next login. At least 12 characters and 5 distinct ones, at most 256 bytes, not containing the email's name part or the display name |
| Session | A random 256-bit token in the cookie `__Host-session` (`HttpOnly`, `Secure`, `SameSite=Lax`). The database stores its SHA-256. Ends after 30 days unused, or 90 days |
| Session fixation | Signing in or registering ends the browser's earlier session and issues a new token |
| Forged requests | Every change needs an allowed `Origin` and the session's CSRF token in `X-CSRF-Token` |
| Password guessing | 5 failures within 15 minutes lock the address for the rest of the window. Per client: 10 checks at once, then one every 6 seconds |
| Account discovery | A wrong password and an unknown address give the same answer in the same time |
| Other members' data | The member comes only from the session; every query on their data filters by it |
| Password change | Needs the current password and ends every session of the account |

```
POST /api/v1/auth/register     {email, password, display_name}
POST /api/v1/auth/login        {email, password}
POST /api/v1/auth/logout
POST /api/v1/auth/logout-all
POST /api/v1/auth/password     {current_password, new_password}
GET  /api/v1/auth/me
GET  /api/v1/my-garage
PUT  /api/v1/my-garage         {driver, constructor, mark}
GET  /healthz                  process up
GET  /readyz                   database up, migrations applied
```

## Jobs

Downloads and analysis runs are jobs in a queue. A **runner** on the machine that holds the archive claims them over HTTP and
runs them; it has no database access and accepts no connections.

```mermaid
stateDiagram-v2
    [*] --> queued: requested
    queued --> running: claimed by a runner
    running --> succeeded: exit status 0, follow-up jobs requested
    running --> queued: failed or runner lost, attempts left
    running --> failed: no attempts left, or timed out
    running --> cancelled: cancel requested, process stopped
    queued --> cancelled: cancelled before it started
    succeeded --> [*]
    failed --> [*]
    cancelled --> [*]
```

### Commands

Only registered commands can run. Every argument is checked in full against its pattern and passed as an argument vector, never
through a shell.

| Command | Runs | Attempts | Timeout |
|---|---|---|---|
| `f1data.race-download` | `f1data race download EVENT`, then `analysis.generate` | 3, 15 min apart | 12 h |
| `f1data.season-sweep` | `f1data race sweep SEASON` | 3, 15 min apart | 24 h |
| `predictor.capture` | `predictor weekend capture EVENT`: every forecast that is due, then `forecasts.publish` and the sprint's result (`analysis.generate kind=results.sprint`), which counts on the Weekend page before its race | 1 | 8 h |
| `predictor.score` | `predictor weekend score EVENT`, then `predictor.titles` | 1 | 8 h |
| `predictor.titles` | `predictor weekend titles`, then `forecasts.publish` | 2 | 1 h |
| `predictor.calendar` | `predictor calendar simulate EVENT`, then `calendar.import` | 2 | 2 h |
| `predictor.yearly-state` | What of the four yearly steps is done, needed or outdated | 2 | 5 min |
| `predictor.yearly-values` | `predictor yearly-values SEASON` | 1 | 24 h |
| `predictor.season-fit` | `predictor weekend prepare-season SEASON` | 1 | 24 h |
| `predictor.race-settings` | `predictor race-settings SEASON`, then `analysis.generate kind=swap.season` | 1 | 12 h |
| `predictor.calendar-prepare` | `predictor calendar prepare SEASON` | 1 | 12 h |
| `forecasts.publish` | `manage forecasts EVENT` | 3 | 15 min |
| `calendar.import` | `manage calendar-races FILE` | 2 | 15 min |
| `analysis.generate` | `analysis generate` | 2, 1 min apart | 6 h |
| `analysis.standings-check` | `analysis standings-check` | 1 | 30 min |
| `analysis.results-check` | `analysis results-check` | 1 | 10 min |
| `analysis.record-check` | `analysis record-sweep --kind KIND --season SEASON` | 2, 1 min apart | 5 min |
| `analysis.driver-swap` | `analysis driver-swap` | 2, 5 s apart | 15 min |

- **One at a time on the archive.** Downloads, analysis runs and the prediction engine belong to the group `archive`, and one job of a
  group runs at a time, so nothing reads a half-finished download.
- **Swaps on request.** `analysis.driver-swap` is the one command a visitor can start, through `POST /driver-swap/simulation`: 20 at once
  and then one every 5 s per address, never more than 20 waiting, and nothing that is stored or queued already. It has a group of its own
  and reads the database and the season's race settings only. Without a runner the page says why there is no result.
- **Follow-ups.** A finished download requests an analysis in the transaction that records its success.
- **Identical requests join.** A request equal to a queued job joins it. While the job runs, a new request queues behind it,
  because its inputs may have changed.

### A race weekend

With `WEEKEND_JOBS=yes` the API looks every minute which step of a weekend is due and starts its jobs. The times follow from the
session times of the official calendar.

| When | Step |
|---|---|
| 72 h before the first session | The first forecasts and the title chances |
| 6 h before the first session | The first forecasts again, with the news since |
| 2 h after the start of each session | The forecasts that session changes, again until they are made or their window closes |
| 3 h before the race | Late grid penalties |
| 55 min before the race | The forecast with the final grid, every 10 min until it is published |
| 3 h 30 min after the start of the race | The forecasts are scored, then the new title chances |
| 18 h after | The result, the championship table and the statistics |
| 66 h after | The whole weekend is downloaded and analysed, and the fan calendars are raced again |
| 5 days after | The ratings |
| 10 days after | Corrected results and settled weather |

- A forecast or score command that ends with exit status 75 waits for something late: a session, the final grid or a source. It is run
  again every 10 minutes until it is done, its window closes or the next step takes over.
- A step whose time passed while the computer was off is made up, unless it is closed. A forecast is never made after its session began.
- Until 66 h after the race the analysis service holds the weekend back, so no figure is made from half of its data.

`manage weekend-report EVENT` prints each step of a weekend with its jobs and how long they took.

### The two checks of a season

A result can change weeks after its race. From 2027 on, every race of the season so far is fetched again twice a year.

| Check | Starts | Covers |
|---|---|---|
| Summer | 00:00 UTC of the day in the middle of the summer break, the longest gap between two races in July and August | Every race before the break |
| Year end | 31 December, 00:00 UTC | The whole season |

Each check is five jobs. `f1data.season-sweep` comes first. `predictor.score` with the last race then scores every forecast again whose
race has a new result. `analysis.generate`, `predictor.calendar` with the last race and `analysis.record-check` wait for the sweep and
for each other, not for the scores, which change none of their figures. The record comes last, so a season never counts as checked while its figures are still the old ones.

- With `WEEKEND_JOBS=yes` they start by themselves. An administrator can start them at any time (`POST /admin/season-checks`).
- A check whose day passed while the computer was off is made up: the summer check until six days before the next race, when the jobs of
  that weekend begin, the year-end check until the end of January.
- A check that failed starts again after 12 hours. A sweep that finished less than 48 hours before is not repeated.

### Between two seasons

After the year-end check four commands prepare the new season, in this order: `predictor.yearly-values` and `predictor.season-fit` with
the new season, `predictor.race-settings` with the finished one, `predictor.calendar-prepare` with the new one. They take hours and are
started by an administrator, never by the timetable. The season fit refuses to start without the yearly values.

`predictor.yearly-state` says which of the four are needed. The season pack names the model code and the data it was fitted on. While both
are the same as now, the values and the fit are done, and so are race settings and calendar model made after the pack. A change of the
model code or of an earlier season's data makes the values and the fit needed again, and the other two after them. It also names the long
prediction commands that run on the computer, so that none is started beside another.

### The runner

1. **Hello.** Registers its name and commands; jobs it held before a restart are released.
2. **Claim.** Long-polls for a job that is due, whose prerequisites succeeded and whose group is free. The claim is a lease of
   two minutes.
3. **Run.** Sends output once a second, at most 20,000 lines per job, and the progress it reads from them.
4. **Heartbeat.** Renews the lease every 20 seconds. The answer can tell it to stop.
5. **Finish.** Reports the exit status and the last line.

Stopping a job stops every process it started. The API releases jobs whose lease expired every 30 seconds. Every registered
command can be run again safely. Each report names the attempt it belongs to; a report about another attempt is refused.

```
POST /internal/runner/hello
POST /internal/runner/claim
POST /internal/runner/jobs/{id}/heartbeat | log | finish
```

## Database

```mermaid
erDiagram
    USERS ||--o{ SESSIONS : "signed in with"
    USERS ||--o{ CALENDARS : "owns"
    USERS ||--o| GARAGES : "picked"
    CALENDARS ||--|{ CALENDAR_REVISIONS : "saved as"
    CIRCUITS ||--o{ CALENDAR_EVENTS : "hosts"
    RUNNERS ||--o{ JOBS : "runs"
    JOBS ||--o{ JOB_LOGS : "writes"
    USERS {
        bigint id PK
        text email_normalized UK
        text display_name
        text password_hash "Argon2id"
    }
    SESSIONS {
        bytea token_hash PK "SHA-256 of the cookie"
        bigint user_id FK
        timestamptz expires_at
    }
    CALENDARS {
        bigint id PK
        bigint owner_id FK
        text title
        text status "draft or published"
        int current_revision
    }
    CALENDAR_EVENTS {
        int season
        int round
        text circuit_id FK
        date race_date
        jsonb sessions "name and start, UTC"
    }
    JOBS {
        bigint id PK
        text command
        text status
        timestamptz lease_until
    }
```

| Schema | Tables |
|---|---|
| `app` | `users`, `sessions`, `login_failures`, `calendars`, `calendar_revisions`, `garages`, `rating_reviews`, `rating_approvals`, `rating_store` |
| `ref` | `circuits`, `calendar_events`, `calendar_checks`, `season_routes` |
| `ops` | `jobs`, `job_logs`, `runners`, `weekend_steps` |
| `forecast` | `sessions`, `scores`, `title_chances`, `ledger_heads`, and the simulated races of the fan calendars |
| `api_meta` | `migrations` |

Each migration file is applied once, in name order, in a transaction.

## Contracts

`contracts/api/v1/*.schema.json` are JSON Schemas generated from the Go response types: every field required, nullable fields
marked, no extra fields. A test fails when a schema and its type differ. The website generates its TypeScript types from the same
files, so a changed response is a type error in the website.

## Testing

`go test ./...` runs the unit tests and, when `DATABASE_URL` is set, the HTTP tests, each on a fresh database that is migrated and
dropped afterwards. They go through the full middleware and cover:

- **Accounts:** cookie flags, stored hashes, one account per address, CSRF and origin refusal, locks and limits, expiry, session
  replacement;
- **Page data:** every route against its contract, as-of rules, unpublished and held-back events never served, cache and
  revalidation, publication;
- **Jobs:** joining, ordering, retries, timeouts, cancellation of whole process trees, lost runners, follow-ups;
- **Calendar:** status rules, calendar files, the builder's rules, the route search on seasons with a known shortest order.

## Running

```
make dev          the API, the job runner and the website
make migrate      apply migrations
make api          the API alone
make runner       the job runner alone
make api-test
```
