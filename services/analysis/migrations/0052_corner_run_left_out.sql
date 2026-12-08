-- Runs whose lap is not stored, with the reason (e.g. 'RUS Q1 run 1: the car's speed feed froze').
alter table analysis.corner_sessions add column run_left_out text[];
create or replace view analysis.corner_sessions_current as
select t.* from analysis.corner_sessions t join analysis.outputs o on o.id = t.output_id where o.current;
