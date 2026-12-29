-- A driver of a season race by race: the Grands Prix of the season so far, in order, and at each of them the driver's figure (none: did
-- not race). mean_pct is their average.
drop view analysis.season_skill_fits_current;
alter table analysis.season_skill_fits add column events text[] not null default '{}';
create view analysis.season_skill_fits_current as
select t.* from analysis.season_skill_fits t join analysis.outputs o on o.id = t.output_id where o.current;

drop view analysis.season_skills_current;
alter table analysis.season_skills add column by_race double precision[] not null default '{}';
create view analysis.season_skills_current as
select t.* from analysis.season_skills t join analysis.outputs o on o.id = t.output_id where o.current;
