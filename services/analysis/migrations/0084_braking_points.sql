-- Where each driver brakes for each turn, from the same laps as the speed through it (job telemetry.corner_speeds): the middle lap's
-- metres before the turn, and the speed there (null when under half the laps took 30 km/h or more off).
alter table analysis.corner_turn_speeds add column brake_m double precision, add column brake_speed double precision;
create or replace view analysis.corner_turn_speeds_current as
select t.* from analysis.corner_turn_speeds t join analysis.outputs o on o.id = t.output_id where o.current;

-- The turns of a session's reference lap and where they are; what the drivers do there is in corner_turn_speeds.
create table analysis.corner_turns (
    output_id  bigint not null references analysis.outputs(id) on delete cascade,
    session_id text not null,
    turn       text not null,
    turn_order int not null,
    distance_m double precision not null
);
insert into analysis.corner_turns
select distinct output_id, session_id, turn, turn_order, distance_m from analysis.corner_driver_turns;
create index corner_turns_output on analysis.corner_turns (output_id);
create view analysis.corner_turns_current as
select t.* from analysis.corner_turns t join analysis.outputs o on o.id = t.output_id where o.current;
drop view analysis.corner_driver_turns_current;
drop table analysis.corner_driver_turns;

-- The envelope holds acceleration from 150 km/h (150-200, 200-250, 250-300, 300+) and braking; cornering is in corner_turn_speeds.
drop view analysis.envelope_drivers_current;
alter table analysis.envelope_drivers drop column cornering;
update analysis.envelope_drivers set accel = accel[2:5] where cardinality(accel) = 5;
create view analysis.envelope_drivers_current as
select t.* from analysis.envelope_drivers t join analysis.outputs o on o.id = t.output_id where o.current;
drop view analysis.envelope_sessions_current;
alter table analysis.envelope_sessions drop column corners;
update analysis.envelope_sessions set demand = demand[2:8] where cardinality(demand) = 11;
create view analysis.envelope_sessions_current as
select t.* from analysis.envelope_sessions t join analysis.outputs o on o.id = t.output_id where o.current;
