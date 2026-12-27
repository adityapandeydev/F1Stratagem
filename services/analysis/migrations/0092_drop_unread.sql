-- Tables and views nobody reads. The seasons' race pace is on the site from measure_events (the season tables of
-- `analysis.measure_season`), the qualifying adjustments stay inside their method.
drop view analysis.car_quali_adjustments_current;
drop view analysis.car_quali_drivers_current;
drop view analysis.car_quali_pace_current;
drop view analysis.car_quali_publication_current;
drop view analysis.car_race_pace_current;
drop view analysis.car_race_pace_drivers_current;
drop view analysis.combined_pace_current;
drop view analysis.driver_swaps_current;
drop view analysis.full_skill_cov_current;
drop view analysis.full_skill_links_current;
drop view analysis.full_skill_noise_current;
drop view analysis.grid_penalties_current;
drop view analysis.measure_events_current;
drop view analysis.measure_publication_current;
drop view analysis.measure_reasons_current;
drop view analysis.qualifying_valid_times_current;
drop view analysis.season_pace_current;
drop view analysis.season_pace_races_current;
drop view analysis.team_quali_sessions_current;
drop view analysis.teammate_qualifying_gaps_current;
drop view analysis.teammate_race_gaps_current;
drop view analysis.teammate_race_history_gaps_current;

drop table analysis.season_pace;
drop table analysis.season_pace_races;
delete from analysis.outputs where kind = 'pace.season';
drop table analysis.car_quali_adjustments;
