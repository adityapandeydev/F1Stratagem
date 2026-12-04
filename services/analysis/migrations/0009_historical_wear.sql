-- Historical tyre wear: a race that cannot measure tyre wear itself (nearly every car changed
-- tyres on the same lap) takes each compound's wear from the most recent earlier race on the
-- same layout with the same physical tyre, and then counts in the season.
alter table analysis.race_pace add column historical_wear jsonb;
alter table analysis.race_pace add column wear_note text;
alter table analysis.season_pace_races add column historical_wear boolean not null default false;

create or replace view analysis.race_pace_current as
select r.* from analysis.race_pace r join analysis.outputs o on o.id = r.output_id where o.current;
create or replace view analysis.season_pace_races_current as
select s.* from analysis.season_pace_races s join analysis.outputs o on o.id = s.output_id where o.current;
