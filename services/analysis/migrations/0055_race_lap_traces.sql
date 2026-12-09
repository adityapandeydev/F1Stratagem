-- Every race and sprint lap of 2025 on (the latest seasons only), placed every 10 m on the session's own reference lap (the median of the five
-- quickest drivers' quickest green laps), so any two laps line up metre by metre, also with the qualifying traces (scaled
-- by the two references' lengths). One row per session (with its reason when not measured) and one per lap with telemetry.
create table analysis.race_lap_sessions (
    output_id  bigint not null references analysis.outputs(id) on delete cascade,
    session_id text not null,
    event_key  text not null,
    season     int not null,
    round      int not null,
    session    text not null,
    length_m   double precision,
    sector1_m  double precision,
    sector2_m  double precision,
    laps       int not null default 0,
    reason     text,
    left_out   text[] not null default '{}'
);
create index race_lap_sessions_output on analysis.race_lap_sessions (output_id);
create view analysis.race_lap_sessions_current as
select t.* from analysis.race_lap_sessions t join analysis.outputs o on o.id = t.output_id where o.current;

-- speed km/h, throttle %, gear, brake on/off, height m (from the position feed, null where missing), time s from the line.
-- track_status: the feed's codes during the lap (1 green, 2 yellow, 4 safety car, 5 red, 6/7 virtual safety car).
create table analysis.race_lap_traces (
    output_id     bigint not null references analysis.outputs(id) on delete cascade,
    session_id    text not null,
    driver_number text not null,
    driver_code   text not null,
    driver_id     text,
    team_name     text not null,
    team_id       text,
    lap           int not null,
    position      int,
    lap_time_s    double precision not null,
    compound      text not null,
    tyre_life     int,
    stint         int,
    pit_in        boolean not null,
    pit_out       boolean not null,
    track_status  text not null,
    step_m        double precision not null,
    speed         smallint[] not null,
    throttle      smallint[] not null,
    gear          smallint[] not null,
    brake         boolean[] not null,
    height_dm     smallint[] not null,
    time_s        real[] not null
);
create index race_lap_traces_output on analysis.race_lap_traces (output_id, session_id, driver_number);
create view analysis.race_lap_traces_current as
select t.* from analysis.race_lap_traces t join analysis.outputs o on o.id = t.output_id where o.current;
