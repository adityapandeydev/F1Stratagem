-- Lap traces for the lap explorer: gear, brake (1 on, 0 off) and height (m, the position feed's vertical axis) every 10 m of
-- the reference lap, for each driver's measured lap and each qualifying run's lap (telemetry.corners v13).
alter table analysis.corner_driver_traces add column gear smallint[], add column brake real[], add column height_m real[];
create or replace view analysis.corner_driver_traces_current as
select t.* from analysis.corner_driver_traces t join analysis.outputs o on o.id = t.output_id where o.current;
alter table analysis.corner_run_laps add column gear smallint[], add column brake real[], add column height_m real[];
create or replace view analysis.corner_run_laps_current as
select t.* from analysis.corner_run_laps t join analysis.outputs o on o.id = t.output_id where o.current;
