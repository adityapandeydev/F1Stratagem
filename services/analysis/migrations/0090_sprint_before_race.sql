-- A sprint's result is published the day before its race. An event is in the results once its race is; until then its sprint is in a
-- view of its own (the Weekend page's points before the race).
create or replace view analysis.event_results_current as
select r.*
from analysis.event_results r
join analysis.outputs o on o.id = r.output_id and o.current
where r.session = 'race'
   or exists (select 1 from analysis.outputs x where x.current and x.kind = 'results.race' and x.scope_key = r.event_key);

create view analysis.sprint_before_race as
select r.*
from analysis.event_results r
join analysis.outputs o on o.id = r.output_id and o.current
where r.session = 'sprint'
  and not exists (select 1 from analysis.outputs x where x.current and x.kind = 'results.race' and x.scope_key = r.event_key);
