-- What the prediction engine publishes (contracts/import/v1): one copy of every forecast, its score, and the title chances of every
-- state of a season. Its own ledger keeps the history; the ledger's heads are kept here too, so that no forecast can change unseen.
create table forecast.sessions (
    event_key       text not null,
    session_type    text not null check (session_type in ('Q', 'R')),
    route           text not null,             -- the moment of the weekend it was made at
    condition       text not null check (condition in ('dry', 'wet')),
    publication_id  text not null unique,
    issued_at       timestamptz not null,
    document        jsonb not null,
    imported_at     timestamptz not null default now(),
    primary key (event_key, session_type, route, condition)
);

create table forecast.scores (
    event_key       text not null,
    session_type    text not null check (session_type in ('Q', 'R')),
    route           text not null,
    condition       text not null check (condition in ('dry', 'wet')),
    publication_id  text not null,
    result_version  text not null,
    observed_at     timestamptz not null,
    document        jsonb not null,
    imported_at     timestamptz not null default now(),
    primary key (event_key, session_type, route, condition)
);

create table forecast.title_chances (
    season          int not null,
    as_of_event     text not null,             -- the last race counted; '' before the season's first
    next_event      text not null,             -- '' after the last race
    publication_id  text not null unique,
    issued_at       timestamptz not null,
    document        jsonb not null,
    imported_at     timestamptz not null default now(),
    primary key (season, as_of_event)
);

create table forecast.ledger_heads (
    season          int not null,
    head_sha256     text not null,
    entries         int not null,
    document        jsonb not null,
    imported_at     timestamptz not null default now(),
    primary key (season, head_sha256)
);

-- The steps of a race weekend that were started, and the jobs of each (package weekend).
create table ops.weekend_steps (
    event_key   text not null,
    step        text not null,
    turn        int not null,                  -- a step that is repeated: 1, 2, ...
    clock       timestamptz not null,          -- the time it was due by; in a replay the replay's
    jobs        bigint[] not null default '{}',
    started_at  timestamptz not null default now(),
    primary key (event_key, step, turn)
);
