-- Statistics: cars started (a constructor, engine or nation counts every car; a driver their one start), the share
-- denominator for top tens and the like.
alter table analysis.stats add column car_starts int not null default 0;
create or replace view analysis.stats_current as
select s.* from analysis.stats s join analysis.outputs o on o.id = s.output_id where o.current;
