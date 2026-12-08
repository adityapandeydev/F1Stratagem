-- The official calendar: every circuit, and every season's race weekends as planned, with
-- races cancelled or added later. Written only by the API's calendar check.
create schema if not exists ref;

create table ref.circuits (
    -- the results' circuit id (Jolpica/Ergast ids, e.g. albert_park)
    id           text primary key,
    name         text not null,
    locality     text not null default '',
    country      text not null default '',
    -- the three-letter country code charts show (GBR, BHR, ...)
    country_code text not null default '',
    latitude     double precision,
    longitude    double precision,
    -- the circuit in bacinger/f1-circuits (MIT; outlines and locations), when it has one
    bacinger_id  text,
    updated_at   timestamptz not null default now()
);

create table ref.calendar_events (
    id            bigint generated always as identity primary key,
    season        int not null,
    -- the weekend's round in the season's calendar as first planned; null when added later
    planned_round int,
    -- the championship round on the official schedule; null once dropped from it
    round         int,
    name          text not null,
    circuit_id    text not null references ref.circuits (id),
    race_date     date not null,
    -- [{"name": "Practice 1", "start_utc": "2026-03-06T01:30:00Z"}, ...]
    sessions      jsonb not null default '[]',
    -- planned: in the season's first calendar; added: joined later (e.g. 2026 Malaysia)
    origin        text not null check (origin in ('planned', 'added')),
    -- listed by the latest schedule check (results-only seasons: always)
    on_schedule   boolean not null default true,
    -- where the row came from: schedule (the official schedule feed), results, history
    source        text not null,
    updated_at    timestamptz not null default now(),
    unique (season, circuit_id, race_date)
);
create index calendar_events_season on ref.calendar_events (season, race_date);

-- Every calendar check (at each API start, then weekly), for the weekly due time and review.
create table ref.calendar_checks (
    id          bigint generated always as identity primary key,
    started_at  timestamptz not null default now(),
    finished_at timestamptz,
    ok          boolean,
    summary     text,
    error       text
);
