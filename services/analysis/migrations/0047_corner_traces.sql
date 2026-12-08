-- Sector boundaries on the reference lap; braking into each numbered turn; each measured driver's lap trace.
alter table analysis.corner_sessions add column sector1_m double precision, add column sector2_m double precision;
create or replace view analysis.corner_sessions_current as
select t.* from analysis.corner_sessions t join analysis.outputs o on o.id = t.output_id where o.current;

-- apex_at_m: where the driver's lowest speed near the turn was; brake_at_m and entry_speed: the highest speed before it
-- (back to the previous turn, at most 600 m), where braking begins; null when the turn takes under 30 km/h off.
alter table analysis.corner_driver_turns add column apex_at_m double precision, add column brake_at_m double precision,
    add column entry_speed double precision;
create or replace view analysis.corner_driver_turns_current as
select t.* from analysis.corner_driver_turns t join analysis.outputs o on o.id = t.output_id where o.current;

-- A driver's lap every 10 m of the reference lap: speed (km/h), throttle (%), time from the line (s); the lap's top speed
-- and the gear and engine speed there.
create table analysis.corner_driver_traces (
    output_id     bigint not null references analysis.outputs(id) on delete cascade,
    session_id    text not null,
    driver_number text not null,
    driver_code   text not null,
    driver_id     text,
    team_name     text not null,
    team_id       text,
    lap_time_s    double precision not null,
    step_m        double precision not null,
    speed         double precision[] not null,
    throttle      double precision[] not null,
    time_s        double precision[] not null,
    top_speed     double precision not null,
    top_gear      int,
    top_rpm       double precision
);
create index corner_driver_traces_output on analysis.corner_driver_traces (output_id);
create view analysis.corner_driver_traces_current as
select t.* from analysis.corner_driver_traces t join analysis.outputs o on o.id = t.output_id where o.current;
