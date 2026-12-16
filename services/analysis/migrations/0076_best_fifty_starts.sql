-- The best run of 50 starts race by race beside its totals: the events in order (the first and the last replace their own two
-- columns), how each ended (won, podium or neither) and whether it was started from pole.
drop view analysis.champion_driver_spans_current;
alter table analysis.champion_driver_spans drop column best50_from, drop column best50_to,
  add column best50_events text[], add column best50_results text[], add column best50_on_pole bool[];
create view analysis.champion_driver_spans_current as
select t.* from analysis.champion_driver_spans t join analysis.outputs o on o.id = t.output_id where o.current;
