-- Consistency per driver: the standard deviation of racing laps' times minus the race pace fit's clear-air time for that
-- driver, lap and tyres (clear air and traffic alike); null under 10 placed laps.
alter table analysis.traffic_drivers add column consistency_laps int not null default 0, add column consistency_sd_s double precision;
create or replace view analysis.traffic_drivers_current as
select t.* from analysis.traffic_drivers t join analysis.outputs o on o.id = t.output_id where o.current;
