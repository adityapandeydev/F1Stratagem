-- Analysis outputs: every computed result, what it was made from, and the jobs that
-- made it. Only the analysis service writes this schema; the API reads it.
create schema if not exists analysis;

-- One row per computed result: a set of measurements (per session or event) or a card.
-- The fingerprint covers the input data versions and the algorithm version, so a result
-- is recomputed only when one of them changes. Old versions are kept; `current` marks
-- the published one.
create table analysis.outputs (
    id                bigserial primary key,
    stage             text        not null check (stage in ('measurement', 'card')),
    kind              text        not null,
    -- session id, event key or season the result describes
    scope_key         text        not null,
    -- season cards: the latest event included (a version per event, viewable later);
    -- empty for everything else
    as_of_event       text        not null default '',
    algorithm_version integer     not null,
    fingerprint       text        not null,
    inputs            jsonb       not null,
    job_id            bigint,
    created_at        timestamptz not null default now(),
    current           boolean     not null default false
);
create unique index outputs_one_current on analysis.outputs (stage, kind, scope_key, as_of_event) where current;
create index outputs_lookup on analysis.outputs (kind, scope_key, as_of_event, created_at desc);

-- Card payloads (the contract JSON a page shows).
create table analysis.cards (
    output_id bigint primary key references analysis.outputs (id) on delete cascade,
    payload   jsonb  not null
);

-- Every requested run (CLI or admin button): what it planned, did and logged.
create table analysis.jobs (
    id           bigserial primary key,
    command      text        not null,
    args         jsonb       not null default '{}',
    status       text        not null check (status in ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
    requested_at timestamptz not null default now(),
    started_at   timestamptz,
    finished_at  timestamptz,
    plan         jsonb,
    log          text        not null default '',
    error        text
);

alter table analysis.outputs add constraint outputs_job foreign key (job_id) references analysis.jobs (id);
