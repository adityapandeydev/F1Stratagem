-- Each qualifying run's quickest lap per driver (a run = the laps between leaving and re-entering the pits), placed on the
-- session's reference lap every 10 m: speed (km/h), throttle (%), time from the line (s). segment: Q1-Q3 or SQ1-SQ3 (null
-- when the session's parts cannot be established); run: 1, 2, ... within the segment; free: no car within 2 s ahead.
create table analysis.corner_run_laps (
    output_id     bigint not null references analysis.outputs(id) on delete cascade,
    session_id    text not null,
    driver_number text not null,
    driver_code   text not null,
    driver_id     text,
    team_name     text not null,
    team_id       text,
    segment       text,
    run           int not null,
    started_s     double precision not null,
    lap_time_s    double precision not null,
    s1_s          double precision,
    s2_s          double precision,
    s3_s          double precision,
    compound      text not null,
    free          boolean not null,
    step_m        double precision not null,
    speed         real[] not null,
    throttle      real[] not null,
    time_s        real[] not null
);
create index corner_run_laps_output on analysis.corner_run_laps (output_id);
create view analysis.corner_run_laps_current as
select t.* from analysis.corner_run_laps t join analysis.outputs o on o.id = t.output_id where o.current;
