-- The control panel (/control): one password, no user name. The password's Argon2id hash (set from ADMIN_PASSWORD in
-- .env by `manage admin-password`), its sessions and failed attempts; the owner's rating overrides and race approvals.

create table app.control_password (
    id         int primary key check (id = 1),
    hash       text not null,
    updated_at timestamptz not null default now()
);

create table app.control_sessions (
    token_hash   bytea primary key,
    csrf_token   text not null,
    created_at   timestamptz not null default now(),
    last_seen_at timestamptz not null default now(),
    expires_at   timestamptz not null,
    ip           text,
    user_agent   text
);
create index control_sessions_expires on app.control_sessions (expires_at);

create table app.control_login_failures (
    ip text not null,
    at timestamptz not null default now()
);
create index control_login_failures_ip on app.control_login_failures (ip, at);

-- An override of one drive's rating: a category score (0-100) or the race rating itself ('overall', 0-10, which also
-- rates a driver who did not finish). Replaces the computed value wherever ratings are shown.
create table app.rating_overrides (
    event_key  text not null,
    driver_id  text not null,
    category   text not null check (category in ('qualifying', 'race_pace', 'racecraft', 'consistency', 'result',
                                                  'overtaking', 'defending', 'overall')),
    score      double precision not null,
    note       text not null default '',
    updated_at timestamptz not null default now(),
    primary key (event_key, driver_id, category),
    check ((category = 'overall' and score between 0 and 10) or (category <> 'overall' and score between 0 and 100))
);

-- A race whose ratings the owner approved: from 2027 a race's ratings are published only once approved (2026 is
-- published as computed).
create table app.rating_approvals (
    event_key   text primary key,
    approved_at timestamptz not null default now(),
    note        text not null default ''
);
