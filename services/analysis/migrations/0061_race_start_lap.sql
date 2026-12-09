-- The lap at whose end the race is first run at racing speed: 1, or after a start behind the safety car the lap after the
-- standing start (or the safety car coming in) that race control announced.
drop view analysis.race_event_sessions_current;
alter table analysis.race_event_sessions add column start_lap int not null default 1;
create view analysis.race_event_sessions_current as
select t.* from analysis.race_event_sessions t join analysis.outputs o on o.id = t.output_id where o.current;
