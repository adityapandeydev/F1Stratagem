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

## Process and code layout

```
api/
  cmd/api/            HTTP server (net/http); refuses to start on an unmigrated database
  cmd/migrate/        applies the API's migrations
  internal/
    config/           settings from the environment, else the repository .env
    db/               pgx pool, migration runner
    web/              JSON in and out, error body, middleware, rate limiter
    auth/             accounts, passwords, sessions, account routes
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
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` |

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

## Testing

`go test ./...` runs the unit tests and, when `DATABASE_URL` is set, the HTTP tests
against a fresh database per test (created on the same Postgres server, migrated, and
dropped afterwards). The HTTP tests go through the full middleware stack and cover:
cookie flags; the stored password and token being hashes; one account per address
whatever its case; validation; one user's password, cookie or CSRF token never opening
another account; signing out one user leaving others signed in; the same answer for
unknown addresses; the account lock and its expiry; the per-address rate limit;
other-origin and token-less requests refused; session replacement at login; idle,
absolute and disabled-account expiry; password change ending every session.

## Running

```
make migrate   # apply migrations to DATABASE_URL
make api       # serve on API_HOST:API_PORT
make api-test
```

## Next steps

Read API over the analysis results (seasons, events, results, standings and statistics
as of any event), then the job queue and runner that start the services' commands on
demand and on a schedule, then pages and cards, forecasts, the track map, and the
calendar builder.
