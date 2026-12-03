-- Accounts and login sessions. Logins exist only for saving calendars and running
-- simulations on them; reading the site needs no account.
create schema if not exists app;

create table app.users (
    id                   bigint generated always as identity primary key,
    email                text not null,
    -- lower-cased, trimmed: one account per address whatever its case
    email_normalized     text not null unique,
    display_name         text not null,
    -- Argon2id in PHC form ($argon2id$v=19$m=...,t=...,p=...$salt$hash); never the password
    password_hash        text not null,
    role                 text not null default 'member' check (role in ('member', 'admin')),
    email_verified_at    timestamptz,
    password_changed_at  timestamptz not null default now(),
    disabled_at          timestamptz,
    created_at           timestamptz not null default now(),
    updated_at           timestamptz not null default now()
);

-- A login session. The browser holds a random token in a cookie; only its SHA-256 is
-- stored, so the table gives nobody a usable session.
create table app.sessions (
    token_hash    bytea primary key,
    user_id       bigint not null references app.users(id) on delete cascade,
    -- sent back by the browser in a header on every request that changes something
    csrf_token    text not null,
    created_at    timestamptz not null default now(),
    last_seen_at  timestamptz not null default now(),
    expires_at    timestamptz not null,
    ip            text,
    user_agent    text
);
create index sessions_user on app.sessions (user_id);
create index sessions_expires on app.sessions (expires_at);

-- Failed logins per address (whether or not the address has an account), for the
-- per-account limit on password guessing.
create table app.login_failures (
    id                bigint generated always as identity primary key,
    email_normalized  text not null,
    ip                text not null,
    at                timestamptz not null default now()
);
create index login_failures_email on app.login_failures (email_normalized, at);
