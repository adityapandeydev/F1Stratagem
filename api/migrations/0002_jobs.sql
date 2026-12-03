-- Jobs: every run of a service command the API starts (admin button, later schedules
-- and users' simulations), executed by runners that claim them. Written only by the API.
create schema if not exists ops;

create table ops.jobs (
    id                bigint generated always as identity primary key,
    command           text not null,
    args              jsonb not null default '{}',
    status            text not null check (status in ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
    priority          int not null default 0,
    -- identical requests share one active job
    dedupe_key        text not null,
    -- one running job per group (e.g. every analysis command)
    concurrency_group text not null default '',
    requested_by      text not null,
    depends_on        bigint[] not null default '{}',
    attempt           int not null default 0,
    max_attempts      int not null default 1,
    retry_delay_s     int not null default 60,
    run_after         timestamptz not null default now(),
    runner            text,
    lease_until       timestamptz,
    heartbeat_at      timestamptz,
    cancel_requested  boolean not null default false,
    progress_done     int,
    progress_total    int,
    progress_message  text,
    log_lines         int not null default 0,
    exit_code         int,
    summary           text,
    error             text,
    requested_at      timestamptz not null default now(),
    started_at        timestamptz,
    finished_at       timestamptz
);
create unique index jobs_one_active on ops.jobs (dedupe_key) where status in ('queued', 'running');
create index jobs_queue on ops.jobs (status, priority desc, id);
create index jobs_running_lease on ops.jobs (lease_until) where status = 'running';

create table ops.job_logs (
    job_id  bigint not null references ops.jobs (id) on delete cascade,
    seq     int not null,
    at      timestamptz not null default now(),
    stream  text not null check (stream in ('stdout', 'stderr', 'runner')),
    line    text not null,
    primary key (job_id, seq)
);

create table ops.runners (
    name          text primary key,
    commands      text[] not null,
    version       text not null default '',
    started_at    timestamptz not null default now(),
    last_seen_at  timestamptz not null default now()
);
