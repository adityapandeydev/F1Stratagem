-- What happened in each race and sprint from 2018 (job races.events).
create table analysis.race_event_sessions (
    output_id  bigint not null references analysis.outputs(id) on delete cascade,
    session_id text not null,
    event_key  text not null,
    season     int not null,
    round      int not null,
    session    text not null,
    laps       int,
    starters   int not null,
    passes     int not null
);
create index race_event_sessions_output on analysis.race_event_sessions (output_id);
create view analysis.race_event_sessions_current as
select t.* from analysis.race_event_sessions t join analysis.outputs o on o.id = t.output_id where o.current;

-- grid: the slot after penalties (null for a pit lane start); lap1: place at the end of lap 1; cause: why the car did not
-- finish (null when it did); passes made and lost on track.
create table analysis.race_event_drivers (
    output_id      bigint not null references analysis.outputs(id) on delete cascade,
    session_id     text not null,
    driver_number  text not null,
    driver_code    text not null,
    driver_id      text,
    team_name      text not null,
    team_id        text,
    grid           int,
    pit_lane_start boolean not null,
    lap1           int,
    finish         int,
    position_text  text,
    status         text not null,
    laps           int,
    cause          text,
    passes_made    int not null,
    passes_lost    int not null
);
create index race_event_drivers_output on analysis.race_event_drivers (output_id);
create view analysis.race_event_drivers_current as
select t.* from analysis.race_event_drivers t join analysis.outputs o on o.id = t.output_id where o.current;

-- Safety car (sc), virtual safety car (vsc) and red flag (red) periods: the leader's laps and the session times (s).
create table analysis.race_neutral (
    output_id  bigint not null references analysis.outputs(id) on delete cascade,
    session_id text not null,
    kind       text not null,
    from_lap   int,
    to_lap     int,
    start_s    double precision not null,
    end_s      double precision
);
create index race_neutral_output on analysis.race_neutral (output_id);
create view analysis.race_neutral_current as
select t.* from analysis.race_neutral t join analysis.outputs o on o.id = t.output_id where o.current;

-- Penalties and flags (kind: time, drive_through, stop_go, black_flag, damage_flag, warning, reprimand, grid,
-- back_of_grid, pit_lane_start).
create table analysis.race_penalties (
    output_id     bigint not null references analysis.outputs(id) on delete cascade,
    session_id    text not null,
    driver_number text not null,
    driver_code   text not null,
    lap           int,
    kind          text not null,
    seconds       int,
    places        int,
    reason        text not null,
    message       text not null
);
create index race_penalties_output on analysis.race_penalties (output_id);
create view analysis.race_penalties_current as
select t.* from analysis.race_penalties t join analysis.outputs o on o.id = t.output_id where o.current;

-- Passes on track: on this lap the passer (driver code) moved ahead of the passed car, to this position.
create table analysis.race_passes (
    output_id  bigint not null references analysis.outputs(id) on delete cascade,
    session_id text not null,
    lap        int not null,
    passer     text not null,
    passed     text not null,
    position   int not null
);
create index race_passes_output on analysis.race_passes (output_id);
create view analysis.race_passes_current as
select t.* from analysis.race_passes t join analysis.outputs o on o.id = t.output_id where o.current;
