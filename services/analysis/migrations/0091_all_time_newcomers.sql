-- The rating of a new driver is the level driven at right now; to_learn is what the driver still lacks for being new. Changes are made to the level
-- without it, so a contest still adds up to zero.
alter table analysis.all_time_changes add column to_learn double precision not null default 0 check (to_learn >= 0);
create or replace view analysis.all_time_changes_current as
select t.* from analysis.all_time_changes t join analysis.outputs o on o.id = t.output_id where o.current;
