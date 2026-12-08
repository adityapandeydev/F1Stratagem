-- Drivers left out of a session's corner measurement, each with the reason (e.g. the car's speed feed froze).
alter table analysis.corner_sessions add column left_out text[] not null default '{}';
create or replace view analysis.corner_sessions_current as
select t.* from analysis.corner_sessions t join analysis.outputs o on o.id = t.output_id where o.current;
