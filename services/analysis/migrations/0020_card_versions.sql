-- Versioning (F21): per-weekend input hashes of every measurement, card versions of the published tables, and data sweeps.
-- A card (measure x event, or a season snapshot measure x season x as-of) gets a new version only when the inputs it used
-- change; old versions stay readable (their outputs are kept). Status (provisional / swept / final) comes from the recorded
-- sweeps, outside any computation.

-- What one output's weekend or session used, as a hash (own data, earlier evidence admitted, pinned calibrations, algorithm).
create table analysis.event_inputs (
    output_id   bigint not null references analysis.outputs(id) on delete cascade,
    kind        text not null,
    event_key   text not null,
    session     text not null default '',
    input_hash  text not null
);
create index event_inputs_output on analysis.event_inputs (output_id);

-- The cards of one published-tables output: card key, its version, input and content hashes.
create table analysis.measure_cards (
    output_id     bigint not null references analysis.outputs(id) on delete cascade,
    measure       text not null,
    card_key      text not null,
    event_key     text not null,
    version       int not null,
    input_hash    text not null,
    content_hash  text not null
);
create index measure_cards_output on analysis.measure_cards (output_id);
create index measure_cards_key on analysis.measure_cards (measure, card_key);

-- One row per card version ever published (the revision ledger).
create table analysis.card_versions (
    measure         text not null,
    card_key        text not null,
    event_key       text not null,
    version         int not null,
    input_hash      text not null,
    content_hash    text not null,
    output_id       bigint not null references analysis.outputs(id) on delete cascade,
    revises_version int,
    created_at      timestamptz not null default now(),
    primary key (measure, card_key, version)
);

-- Sweeps of the source data (ops records one after re-downloading and correcting).
create table analysis.data_sweeps (
    id             bigserial primary key,
    kind           text not null check (kind in ('summer', 'year_end')),
    season         int not null,
    through_event  text not null,
    recorded_at    timestamptz not null default now(),
    note           text not null default ''
);

-- Status of an event: final after its season's year-end sweep, swept when a summer sweep of its season covered it,
-- provisional otherwise.
create view analysis.event_status as
select e.event_key,
       case when exists (select 1 from analysis.data_sweeps s where s.kind = 'year_end' and s.season = left(e.event_key, 4)::int) then 'final'
            when exists (select 1 from analysis.data_sweeps s where s.kind = 'summer' and s.season = left(e.event_key, 4)::int
                                                         and s.through_event >= e.event_key) then 'swept'
            else 'provisional' end as status
from (select distinct event_key from analysis.measure_cards) e;

-- The published cards with their version and status; a version made after its event became final is a revision.
create view analysis.cards_current as
select c.measure, c.card_key, c.event_key, c.version, c.input_hash, s.status, v.revises_version, v.created_at as version_created_at
from analysis.measure_cards c
join analysis.outputs o on o.id = c.output_id and o.current
join analysis.event_status s on s.event_key = c.event_key
join analysis.card_versions v on v.measure = c.measure and v.card_key = c.card_key and v.version = c.version;

-- status moves to the event_status view: the event rows no longer carry it
drop view if exists analysis.measure_events_current;
alter table analysis.measure_events drop column status;
create view analysis.measure_events_current as
select r.* from analysis.measure_events r join analysis.outputs o on o.id = r.output_id where o.current;
