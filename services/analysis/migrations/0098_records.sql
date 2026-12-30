-- Every record of the drivers, constructors, engines and nations since 1950, worked out again after every race.

-- one row per record: who holds it, and what the second source says
create table analysis.records (
    output_id     bigint not null references analysis.outputs(id) on delete cascade,
    entity_type   text not null check (entity_type in ('driver', 'constructor', 'engine', 'nation')),
    record_id     text not null,
    place         int not null,
    group_name    text not null,
    title         text not null,
    -- how the value is read: count, points, age or span (both in days)
    unit          text not null check (unit in ('count', 'points', 'age', 'span')),
    -- the smallest value holds the record
    lowest        boolean not null,
    -- the holder and value with the second source's results; null where they are the same
    second_holder text,
    second_value  double precision,
    -- the nearest one still racing: what is missing to take the record, and the races that takes at the pace of the last 24 starts
    chaser        text,
    missing       double precision,
    races_needed  double precision
);
create index records_output on analysis.records (output_id, entity_type);

-- the first places of every record; the holder is first, and of two equal ones the one who got there earlier
create table analysis.record_places (
    output_id   bigint not null references analysis.outputs(id) on delete cascade,
    entity_type text not null,
    record_id   text not null,
    place       int not null,
    entity_id   text not null,
    value       double precision not null,
    -- the race that brought the value, and the first race of a run or a span
    event_key   text not null,
    from_event  text,
    -- the team, circuit or season it was done with, at or in; races: how many that season had
    key_kind    text check (key_kind in ('team', 'circuit', 'season')),
    key         text,
    races       int
);
create index record_places_output on analysis.record_places (output_id, entity_type, record_id);

-- every race after which a record had a new holder or a new value
create table analysis.record_steps (
    output_id   bigint not null references analysis.outputs(id) on delete cascade,
    entity_type text not null,
    record_id   text not null,
    event_key   text not null,
    entity_id   text not null,
    value       double precision not null,
    -- a new holder, not the same one again
    taken       boolean not null
);
create index record_steps_output on analysis.record_steps (output_id, entity_type, record_id);

-- the careers behind a career total: the races where the line bends, the starts and the total after each
create table analysis.record_lines (
    output_id   bigint not null references analysis.outputs(id) on delete cascade,
    entity_type text not null,
    record_id   text not null,
    entity_id   text not null,
    -- held the record once, or is among the first of it; the others are stored by season
    named       boolean not null,
    events      text[] not null,
    starts      int[] not null,
    totals      double precision[] not null
);
create index record_lines_output on analysis.record_lines (output_id, entity_type, record_id);

-- everyone who started a race: the team they are drawn in, and the race of every first
create table analysis.record_people (
    output_id     bigint not null references analysis.outputs(id) on delete cascade,
    entity_type   text not null,
    entity_id     text not null,
    name          text not null,
    born          date,
    -- a driver's team with most of the wins, or of the starts where there is no win; the season of its (or their own) last start
    team_id       text,
    team_name     text,
    team_season   int not null,
    racing        boolean not null,
    first_start   text not null,
    first_points  text,
    first_podium  text,
    first_pole    text,
    first_win     text,
    first_title   text
);
create index record_people_output on analysis.record_people (output_id, entity_type);

-- how many starts the 1st, 2nd, 3rd ... took: the quickest at any number, and the ones with most
create table analysis.record_quickest (
    output_id   bigint not null references analysis.outputs(id) on delete cascade,
    entity_type text not null,
    counted     text not null check (counted in ('wins', 'podiums', 'poles', 'points')),
    entity_id   text not null,
    starts      int[] not null,
    total       int not null,
    all_starts  int not null
);
create index record_quickest_output on analysis.record_quickest (output_id, entity_type);

create view analysis.records_current as
select t.* from analysis.records t join analysis.outputs o on o.id = t.output_id where o.current;
create view analysis.record_places_current as
select t.* from analysis.record_places t join analysis.outputs o on o.id = t.output_id where o.current;
create view analysis.record_steps_current as
select t.* from analysis.record_steps t join analysis.outputs o on o.id = t.output_id where o.current;
create view analysis.record_lines_current as
select t.* from analysis.record_lines t join analysis.outputs o on o.id = t.output_id where o.current;
create view analysis.record_people_current as
select t.* from analysis.record_people t join analysis.outputs o on o.id = t.output_id where o.current;
create view analysis.record_quickest_current as
select t.* from analysis.record_quickest t join analysis.outputs o on o.id = t.output_id where o.current;
