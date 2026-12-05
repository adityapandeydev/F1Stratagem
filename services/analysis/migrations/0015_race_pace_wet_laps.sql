-- Per driver: of the laps in the final race pace fit (after the trim and lap minimum), how many were on intermediate or wet
-- tyres. Null on outputs made before this column existed (pace.race version 4 writes it). The current view is recreated so
-- that it carries the new column.
alter table analysis.race_pace_drivers add column wet_laps int;
create or replace view analysis.race_pace_drivers_current as
select r.* from analysis.race_pace_drivers r join analysis.outputs o on o.id = r.output_id where o.current;
