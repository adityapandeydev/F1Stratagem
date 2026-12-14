-- How quickly every car got away at each standing start (job races.starts, races and sprints from 2020), from the cars' positions.
create table analysis.race_starts (
    output_id  bigint not null references analysis.outputs(id) on delete cascade,
    session_id text not null,
    event_key  text not null,
    season     int not null,
    round      int not null,
    session    text not null check (session in ('race', 'sprint')),
    measured   boolean not null,
    reason     text not null default '',
    -- cars read, and the middle car's time over the first 50 m from the moment the session starts (s)
    cars       int not null,
    middle_s   double precision
);
create index race_starts_output on analysis.race_starts (output_id);
create view analysis.race_starts_current as
select t.* from analysis.race_starts t join analysis.outputs o on o.id = t.output_id where o.current;

create table analysis.race_start_drivers (
    output_id     bigint not null references analysis.outputs(id) on delete cascade,
    session_id    text not null,
    driver_number text not null,
    driver_code   text not null,
    driver_id     text,
    team_name     text not null,
    team_id       text,
    -- time over the first 50 m against the middle car (s; minus is quicker); null with the reason
    launch_s      double precision,
    reason        text not null default '',
    check ((launch_s is null) = (reason <> ''))
);
create index race_start_drivers_output on analysis.race_start_drivers (output_id);
create view analysis.race_start_drivers_current as
select t.* from analysis.race_start_drivers t join analysis.outputs o on o.id = t.output_id where o.current;
