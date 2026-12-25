-- The simulated races of fan calendars: every circuit on every weekend its climate allows, made in advance by the predictor after each
-- real race weekend (contracts/import/v1/calendar-races). One copy: an import replaces the one before it (manage calendar-races).
create schema if not exists forecast;

create table forecast.calendar_races_made (
    one_row       boolean primary key default true check (one_row),
    as_of_event   text not null,          -- the last real race known to it
    season_rules  int not null,
    draws         int not null check (draws > 0),
    drivers       jsonb not null,         -- [{driver_id, constructor_id}], the order of the places
    constructors  jsonb not null,         -- [constructor_id], the order that settles a full tie
    points        jsonb not null,         -- points by place, the winner's first
    versions      jsonb not null,
    places_sha256 text not null,
    made_at       timestamptz not null,
    imported_at   timestamptz not null default now()
);

create table forecast.calendar_races (
    circuit_id            text not null,
    weekend               smallint not null check (weekend between 1 and 42),
    layout                text not null,
    estimated             boolean not null,       -- not raced since 2018: simulated as an average circuit
    wet_qualifying_chance real not null,
    places                bytea not null,         -- zlib of one byte per driver and season, driver after driver: the place, 0 = retired
    primary key (circuit_id, weekend)
);
alter table forecast.calendar_races alter column places set storage external;
