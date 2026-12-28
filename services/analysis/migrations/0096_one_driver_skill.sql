-- One driver skill (skills.speeds) behind every table of skills: what only the fits before it had goes.
drop view analysis.full_skill_fits_current;
alter table analysis.full_skill_fits drop column settings, drop column observations, drop column params;
create view analysis.full_skill_fits_current as
select t.* from analysis.full_skill_fits t join analysis.outputs o on o.id = t.output_id where o.current;

drop view analysis.full_skills_current;
alter table analysis.full_skills drop column exp_bin;
create view analysis.full_skills_current as
select t.* from analysis.full_skills t join analysis.outputs o on o.id = t.output_id where o.current;

-- what 100 points are worth in a season, % of a lap
alter table analysis.full_skill_noise add column race_pct double precision, add column quali_pct double precision;

drop view analysis.season_skill_levels_current;
drop table analysis.season_skill_levels;
drop view analysis.season_skill_fits_current;
alter table analysis.season_skill_fits drop column race_comparisons, drop column quali_comparisons, drop column teammate_pairs, drop column rho,
    drop column tau_race_pct, drop column tau_quali_pct, add column race_pct double precision, add column quali_pct double precision;
create view analysis.season_skill_fits_current as
select t.* from analysis.season_skill_fits t join analysis.outputs o on o.id = t.output_id where o.current;

-- other_cov: of a skill, the covariance with the driver's skill in the other session; own_pct: of a wet adjustment, quicker or slower in
-- the rain than drivers of the same level
drop view analysis.season_skills_current;
alter table analysis.season_skills add column other_cov double precision, add column own_pct double precision, add column own_sd_pct double precision;
create view analysis.season_skills_current as
select t.* from analysis.season_skills t join analysis.outputs o on o.id = t.output_id where o.current;
