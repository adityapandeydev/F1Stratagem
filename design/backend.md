# Backend

The backend is the Go API in `api/`: the website's only entry point and the glue
between the services (analysis, prediction engine, data ingestion). It is built in
small steps; this document describes what exists and grows with each step.

Today everything runs on one PC, which plays the production server. Every part talks
to the others through HTTP or the database contract, so deployment changes where
processes and data live, not the design.

## Built so far

| Step | Contents |
|---|---|
| 1. Skeleton | Configuration, Postgres pool, migrations, middleware, JSON and errors, health checks |
| 2. Accounts | Users, password hashing, login sessions, CSRF and Origin checks, login limits |
| 4. Jobs | Job queue, runner, command registry (the analysis service's commands), retries, cancellation, lost-runner recovery, live progress, admin routes |
| 3. History read API | Seasons, events, results, standings and statistics as of any event, from the analysis service's published outputs; response cache per data version; JSON Schema contracts |
| Control panel | `/control`: one password (Argon2id hash in the database), ratings review and approval, race downloads, the analysis, predictions once connected |

## Process and code layout

```
api/
  cmd/api/            HTTP server (net/http); refuses to start on an unmigrated database
  cmd/migrate/        applies the API's migrations
  cmd/runner/         runs the API's jobs on this machine
  cmd/manage/         account administration without a web route (set-role)
  internal/
    config/           settings from the environment, else the repository .env
    db/               pgx pool, migration runner, published analysis version (LISTEN)
    web/              JSON in and out, error body, middleware, rate limiter, response cache
    auth/             accounts, passwords, sessions, account routes
    history/          seasons, events, results, standings, statistics (reads schema analysis)
    contract/         JSON Schemas from the response types, and a validator for tests
    commands/         registry of the service commands jobs may run (shared with the runner)
    jobs/             queue, claims and leases, retries, logs, admin and runner routes, live stream
    runner/           the runner: claim, run the process, stream its output, heartbeat, report
    server/           assembles routes and middleware
    testdb/           a throwaway migrated database per test
  migrations/         SQL, embedded in the binaries
```

Standard library first; the only dependencies are `github.com/jackc/pgx/v5` (Postgres)
and `golang.org/x/crypto` (Argon2id). No web framework, no ORM: SQL is written next to
the code that runs it.

### Configuration

| Variable | Default | Meaning |
|---|---|---|
| `DATABASE_URL` | required | Postgres connection string |
| `API_HOST`, `API_PORT` | `127.0.0.1`, `8080` | where the API listens |
| `API_ALLOWED_ORIGINS` | `http://localhost:5173,http://localhost:8080` | browser origins allowed to send requests that change something |
| `API_TRUSTED_PROXIES` | empty | comma-separated proxy CIDRs allowed to supply client addresses through `X-Forwarded-For` for per-address rate limits |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` |
| `RUNNER_TOKEN` | none | secret shared by the API and its runners; without it the runner routes answer 503 |
| `RUNNER_NAME`, `RUNNER_API_URL` | computer name, `http://127.0.0.1:API_PORT` | the runner's identity and where it finds the API |
| `F1DATA_PYTHON` | `python` | the runner's Python interpreter with `f1data` installed |

Values already in the environment win over the `.env` file (`F1S_ENV_FILE` names
another file). Secrets are never logged.

### Requests

Every request passes, in order: panic recovery, a request id (`X-Request-Id`), one log
line (method, path, status, duration; never bodies, cookies or headers), security
headers (`nosniff`, no framing, `default-src 'none'`), the Origin check, and session
loading.

- Errors have one shape: `{"error": {"code": "...", "message": "..."}}`. Unexpected
  errors are logged with the request id and answered with a generic 500.
- JSON bodies must be `application/json`, one object, at most 64 KiB, with no unknown
  fields (so a client can't slip in, say, a `role`).
- The server bounds header, read, write and idle times and header size.

## Database

The API owns the schema `app` (and, later, `ops` for jobs and `forecast` for published
forecasts). Each writer owns its schemas' migrations: the analysis service migrates
`analysis`; the API migrates its own, recorded in `api_meta.migrations`, each file once,
in name order, in a transaction.

```mermaid
erDiagram
    USERS ||--o{ SESSIONS : "signed in as"
    USERS {
        bigint id PK
        text email
        text email_normalized UK "lower-cased, trimmed"
        text display_name
        text password_hash "Argon2id, PHC string"
        text role "member or admin"
        timestamptz email_verified_at
        timestamptz password_changed_at
        timestamptz disabled_at
    }
    SESSIONS {
        bytea token_hash PK "SHA-256 of the cookie token"
        bigint user_id FK
        text csrf_token
        timestamptz last_seen_at
        timestamptz expires_at
        text ip
        text user_agent
    }
    LOGIN_FAILURES {
        bigint id PK
        text email_normalized
        text ip
        timestamptz at
    }
```

## Accounts and logins

Reading the site needs no account. Accounts exist to save calendars (any number per
user) and to run championship simulations on them.

### Why sessions, not JWT

Every request passes through this one API, so a token any service can verify on its own
brings nothing. A server-side session can be ended at once: logout, password change, a
disabled account, a stolen device.

### Rules

| Concern | How |
|---|---|
| Passwords | Stored only as Argon2id hashes (64 MiB, 3 passes, random 16-byte salt). Old-cost hashes are upgraded at the next login. At least 12 characters, at most 256 bytes, at least 5 distinct characters, not containing the email's name part or the display name. At most 4 hashes run at once |
| Session | A random 256-bit token in the cookie `__Host-session`: `HttpOnly` (scripts can't read it), `Secure`, `SameSite=Lax`, `Path=/`, no domain (sent only to this host). The database stores only its SHA-256, so a database copy gives no usable session. Ends after 30 days unused or 90 days in any case; last use written at most hourly |
| Session fixation | Logging in or registering ends the browser's earlier session and issues a new token |
| Forged requests | Every request that changes something needs an allowed `Origin` (requests without one are refused) and, when signed in, the session's CSRF token in `X-CSRF-Token`. The token is returned at sign-in and by `/me`, and works only with its own session |
| Password guessing | Per account: 5 failures within 15 minutes lock the address for the rest of the window, even for the right password. Per client address: 10 password checks at once, then one every 6 seconds |
| Account discovery | Wrong password and unknown address give the same answer, and an unknown address is checked against a dummy hash so it takes as long. (Registration does say an address is taken; that is unavoidable without email confirmation) |
| Other users' data | The signed-in user comes only from the session, never from the request. Future routes over user data (calendars) filter by that id |
| Password change | Needs the current password; ends every session of the account and starts a new one for this browser |
| Caching | Account answers carry `Cache-Control: no-store` |
| Disabled accounts | Their sessions and logins stop working at once |

Expired sessions and day-old login failures are deleted hourly.

### Routes

```
POST /api/v1/auth/register     {email, password, display_name} → 201 {user, csrf_token}
POST /api/v1/auth/login        {email, password}               → 200 {user, csrf_token}
POST /api/v1/auth/logout                                       → 204
POST /api/v1/auth/logout-all                                   → 204
POST /api/v1/auth/password     {current_password, new_password} → 200 {user, csrf_token}
GET  /api/v1/auth/me                                           → 200 {user, csrf_token}
GET  /healthz                                                  → process up
GET  /readyz                                                   → database up, migrations applied
```

The frontend keeps the CSRF token in memory and sends it on every change; after a
reload it calls `/me` to get it back.

## History

The championship history from 1950: everything the analysis service publishes into
schema `analysis`. The API reads only the published versions (the `*_current` views)
and never computes: it selects, joins, orders and caches.

### Routes

```
GET /api/v1/seasons                                        every season: rounds, sprints, champions, "?" flag
GET /api/v1/seasons/{season}                               events with winners, scoring rules, notes, sources, differences, penalties
GET /api/v1/seasons/{season}/standings?championship=&as_of=  drivers (default) or constructors
GET /api/v1/seasons/{season}/stats?entity=&as_of=          driver (default) or constructor, season to date
GET /api/v1/events/{event}                                 event, published sessions, winners, previous and next event
GET /api/v1/events/{event}/results?session=                race (default) or sprint classification
GET /api/v1/events/{event}/qualifying                      qualifying classification (from 1994)
GET /api/v1/drivers/{id}?as_of=                            profile, career and every season as of an event
GET /api/v1/constructors/{id}?as_of=                       the same for a constructor
```

Event keys are `YYYY-RR` (`2024-05`); IDs are the results source's (`max_verstappen`,
`lotus-climax`). Invalid parameters answer 422, unknown things 404.

### As of an event

Every season, driver and constructor view can be seen as it stood after any event.

- `as_of` defaults to the latest event (of the season, for season routes); on a season
  route it must belong to that season. An event counts (as a default, an `as_of`, and in
  previous/next links) once its Grand Prix result is published: on a sprint weekend the
  sprint comes a day earlier.
- Standings: the rows of that event.
- Statistics: for each driver or constructor, their latest row at or before the event.
  A driver who missed the event keeps the figures after their last one.
- Driver and constructor pages: profile from their latest result, career from their
  latest career row, and per season the latest season row, the championship position
  at that point, and their teams (or drivers) in order of first appearance.
- A season's champion is known only once the title is credited, at the scheduled
  finale; until then it is null.

### Sealed events

2026 rounds 21-23 are never served. The analysis service never computes them; the API
also refuses them (404) and excludes them from every list, "next event" link and
default, even if the database held them. The list is in `internal/history/store.go`
and is removed when the owner unseals them.

### Versions and caching

- The analysis service sends `NOTIFY analysis_published` in the transaction that
  publishes a job. The API listens on its own connection and also re-reads the version
  every minute, so a missed notification costs a minute at most.
- The version is the id of the latest succeeded analysis job.
- Successful history responses are cached in memory (64 MiB, least recently used
  dropped first) for the current version; a new version empties the cache. Errors are
  never cached.
- Responses carry `ETag` (process start and version) and `Cache-Control: no-cache`:
  browsers revalidate and get `304 Not Modified` until the data or the API changes.
- Measured on this PC against the full history: under 20 ms uncached, about 1 ms cached.

### Contracts

`contracts/api/v1/*.schema.json` are JSON Schemas generated from the Go response types
(`internal/contract`): every field required, nullable fields marked, no extra fields.
A test fails when a schema and its type differ; after changing a type, regenerate with
`go test ./internal/history -run Contracts -update` and review the diff. The frontend
generates its TypeScript types from these files.

## Jobs

The backend starts the services' commands as jobs: today from admin buttons, later from
schedules (race weekends) and users' simulations. A **runner** on the machine that has
the service executes them. Today one runner runs on this PC; at deployment each machine
runs its own, declaring the commands it can run. Nothing else changes.

```mermaid
stateDiagram-v2
    [*] --> queued: requested (an identical queued request joins it)
    queued --> running: claimed by a runner (dependencies succeeded, group free, no identical job running)
    running --> succeeded: exit status 0 (its follow-up jobs are requested)
    running --> queued: failed or lease lost, attempts left (after the retry delay)
    running --> failed: failed or lease lost with no attempts left, or timed out
    running --> cancelled: cancel requested, process stopped
    queued --> cancelled: cancelled before it started
    failed --> queued: retried by hand
    cancelled --> queued: retried by hand
    succeeded --> [*]
    failed --> [*]
    cancelled --> [*]
```

### Commands

Only commands in the registry (`internal/commands`) can run. Each entry has its
arguments (each checked against a pattern in full), how many attempts it gets, the delay
before a retry, a timeout, its group (one running job per group) and how to recognise
progress lines. The runner passes arguments as an argument vector, never through a
shell.

| Command | Runs | Group | Attempts | Timeout |
|---|---|---|---|---|
| `analysis.generate` | `analysis generate [--kind K]` | archive | 2 (retry after 1 min) | 6 h |
| `analysis.standings-check` | `analysis standings-check` | archive | 1 | 30 min |
| `f1data.race-download` | `python -m f1data race download EVENT [--sources ...] [--no-previous] [--refresh-results]`, then `analysis.generate` | archive | 3 (retry after 15 min) | 12 h |

**One archive group.** Every command that reads or writes the data archive is in the
group `archive`: one at a time. The analysis reads the results, sprint and qualifying
tables and the session files, which a download replaces one by one; sharing the group
means it never reads a download half-applied (one table from before, another from
after), and the archive keeps one writer. An analysis requested during a download
waits for it, which is what it should do anyway.

The prediction engine's commands are added when they are wired in.

**Follow-ups.** A command can name the jobs to request when one of its jobs succeeds.
They are requested in the transaction that records the success (requested by
`job:<id>`), so a finished race download always leads to an analysis run: it joins a
queued `analysis.generate`, else a new one is queued. A failed or cancelled job requests
nothing.

**Identical requests.** A job's identity is its command, its arguments and its
prerequisites (`depends_on`, sorted, duplicates removed): a request to analyse after a
download is not the same as one without. A request joins an identical job only while
that job is still queued. Once it runs, a new request queues behind it and starts after
it ends: its inputs may have changed meanwhile. A failed attempt that would go back to
the queue while an identical job is already queued is not requeued: it fails, naming
the queued job, which does the work (the same when its lease expires).

**The race download** (`f1data race download`, see `packages/f1data/README.md`) brings
in everything the archive keeps for one race weekend and the one before it: FastF1
sessions with telemetry, Jolpica results and standings (laps for the season in
progress), Open-Meteo weather, FIA documents, then the reference tables. Every step
runs even when one fails; the job fails if any did, and its retry resumes (verified files
are skipped). Arguments: `event` (`2027-05`), `sources` (comma-separated subset of
`fastf1,jolpica,openmeteo,fia`), `previous` and `refresh_results` (`yes`/`no`).

**Sealed seasons.** While a season has sealed events (2026 rounds 21-23), no race
download may run in it: besides the event, a download refetches the season's results
and standings pages (which list every round run so far), weather and documents, so any
event of that season would bring the sealed rounds into the archive. The list is in
`internal/sealed`, shared with the history API.

### The runner

1. **Hello.** At start it registers its name and commands; jobs it held before a
   restart are released at once.
2. **Claim.** It long-polls `POST /internal/runner/claim` (up to 20 s). Claims are
   serialised; a job is given only when it is due, its dependencies succeeded and no
   job of its group is running. The claim holds a 2-minute lease.
3. **Run.** The command runs in the repository root with the registry's arguments and
   timeout. Standard output and error go up line by line (once a second, at most 20,000
   lines per job); progress lines (`computed 340 of 1169`) update the job's progress.
4. **Heartbeat.** Every 20 s it renews the lease; the answer can ask it to cancel. If
   the job is no longer its own (lease expired and reassigned), it stops the process.
5. **Finish.** Exit status, error and the last output line as a summary. A failure
   with attempts left goes back to the queue after the retry delay.

Stopping a job (cancel, timeout, lost lease, runner shutdown) stops the process and
every process it started (the process tree on Windows, the process group elsewhere),
so no child of a download keeps writing to the archive.

The API releases jobs whose lease expired every 30 s: back to the queue while attempts
remain, else failed ("runner lost"). This is safe because every registered command can
run again (analysis generate holds its own lock, reconciles abandoned work and publishes
in one transaction; every f1data step resumes and writes files atomically). The runner authenticates with `RUNNER_TOKEN`; it has no database
access and accepts no connections.

### Routes

Admin (the control panel's session, or an account with the admin role: `manage set-role <email> admin` grants it):

```
GET  /api/v1/admin/commands                 the registry: commands, arguments, patterns
POST /api/v1/admin/jobs                     {command, args, priority, depends_on} → 201 job, or 200 {joined: true}
GET  /api/v1/admin/jobs?status=&command=&before=&limit=
GET  /api/v1/admin/jobs/{id}
GET  /api/v1/admin/jobs/{id}/log?after=&limit=
GET  /api/v1/admin/jobs/{id}/events         live stream (Server-Sent Events): job, log, end
POST /api/v1/admin/jobs/{id}/cancel
POST /api/v1/admin/jobs/{id}/retry
GET  /api/v1/admin/runners                  runners and when each was last seen
```

Runner (bearer `RUNNER_TOKEN`; exempt from the Origin check, never accepts cookies):

```
POST /internal/runner/hello
POST /internal/runner/claim
POST /internal/runner/jobs/{id}/heartbeat | log | finish
```

Every report names the runner and the attempt it claimed. A report about any other
attempt (a runner that lost its lease, or a second process with the same name) answers
409 `job_lost`.

### Database

Schema `ops`: `jobs` (one row per job, with its rules copied from the registry at
request time, its lease, progress, outcome), `job_logs` (lines by sequence number) and
`runners`. A unique index over queued jobs makes identical requests join.

## Testing

`go test ./...` runs the unit tests and, when `DATABASE_URL` is set, the HTTP tests
against a fresh database per test (created on the same Postgres server, migrated, and
dropped afterwards; a crashed run's leftovers are removed by the next run after an
hour). Tests that need schema `analysis` create it from the analysis service's own
migration files. The HTTP tests go through the full middleware stack and cover:
cookie flags; the stored password and token being hashes; one account per address
whatever its case; validation; one user's password, cookie or CSRF token never opening
another account; signing out one user leaving others signed in; the same answer for
unknown addresses; the account lock and its expiry; the per-address rate limit;
other-origin and token-less requests refused; session replacement at login; idle,
absolute and disabled-account expiry; password change ending every session.

The history tests build a small published history (two seasons, a sprint, notes, an
older unpublished version and a sealed event present in the data) and check every
route against its contract: as-of rules (a driver absent from an event keeps their
earlier figures), titles only after the finale, unpublished versions and sealed events
never served, parameter errors, cache hits until a new version and 304 revalidation,
the publish notification updating the version, and a sprint published before its race
(the event is not served, nor the default "latest", until its Grand Prix result is).

The job tests use a fake command (the test binary run again in a chosen mode) and a
runner in the same process: admin-only and token-only access, validation, identical
requests joining while queued and queueing behind a running one, a full run with log
and progress, retries then failure, retry by hand, cancellation stopping the process
(and the processes it started) within seconds, timeouts, lost runners (lease expiry,
stale reports refused, restart release), groups and dependencies ordering the queue,
follow-ups requested on success only and joining a queued twin, a failure or an expired
lease with an identical job queued (not requeued), reports about an earlier attempt of
the same runner refused, requests with other prerequisites not joined, the race
download's arguments, shared group and sealed-season refusal, and the live stream to
its end. A live run on this
PC put the real `analysis standings-check` and `analysis generate` through the API and a
runner. The race download was run for real into an isolated archive (a copy of the
small sources in a temporary folder) and a throwaway database, with its follow-up
analysis; the real archive was checked unchanged afterwards.

## Control panel

The site's administration at `/control` (outside the site's navigation). One password and no user name: `ADMIN_PASSWORD`
in `.env`, stored in the database only as its Argon2id hash (`app.control_password`) by `manage admin-password`
(`make admin-password`), which also ends every control session. A correct password starts a control session: its own
cookie (`__Host-control`, HttpOnly, Secure, SameSite=Strict, 12 hours, 2 hours idle) and CSRF token; every admin route
accepts it like an admin account's session. Only use moves the idle deadline: a request that changes something, or one the
panel marks with `X-Control-Active: 1` because someone clicked, typed or scrolled since its last one. The panel's polling
and the site's own pages do not. Wrong passwords are counted per address (5 in 15 minutes lock it) and
rate-limited.

```
POST /api/v1/control/login                  {password} → {signed_in, csrf_token} and the cookie
POST /api/v1/control/logout
GET  /api/v1/control/me                     {signed_in, csrf_token}
GET  /api/v1/control/ratings                seasons with ratings (from 2018)
GET  /api/v1/control/ratings/{season}       its rated races (published, approved, reviews, what is left to explain) and the season as shown
GET  /api/v1/control/ratings/{season}/{round}   every drive: computed, as shown, the reviews
PUT  /api/v1/control/ratings/{season}/{round}/{driver}   {category, reason (empty clears), score (custom only), note}
POST|DELETE /api/v1/control/ratings/{season}/{round}/approval
```

Ratings reviews (`app.rating_reviews`): the owner gives a reason, each with a fixed effect (car failure, stopped by others, nothing to gain:
neutral; own mistake, qualifying only: last place); only a custom review carries a score (0-150, or the race rating 0-9.9, the only way
to rate a driver who did not finish) and it needs its reason in words. The race rating follows at once. The season values and the best drives are stored
one per key (`app.rating_store`) and replaced when the rating output, the reviews or the published races change. Publication: every race through 2026;
from 2027 once approved (`app.rating_approvals`) or by itself five days after the race.

Jobs from the panel: a race weekend download (`f1data.race-download`: the archive in the repository's `data/`, then the
analysis), the analysis (`analysis.generate`: the local database; the cloud copy only with `cloud=yes`), the standings
check, and the predictor's commands once it is connected. The runner on the same machine runs them.

## Running

```
make dev       # the API, the job runner and the frontend together (http://localhost:5173, the control panel at /control)
make admin-password   # store ADMIN_PASSWORD (.env) as the control panel's password
make migrate   # apply migrations to DATABASE_URL
make api       # serve on API_HOST:API_PORT
make api-test
```

## Next steps

Schedules (time rules and the race-weekend timeline) and the data download commands, then that start the services' commands on
demand and on a schedule, then pages and cards, forecasts, the track map, and the
calendar builder.
