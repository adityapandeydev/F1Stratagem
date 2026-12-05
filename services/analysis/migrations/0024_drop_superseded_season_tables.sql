-- Season tables kept inside single measurements are superseded by the published tables (analysis.measure_season, built only
-- from published team-events as of every calendar round).
drop view if exists analysis.team_quali_season_current;
drop view if exists analysis.car_quali_season_current;
drop view if exists analysis.combined_season_current;
drop table if exists analysis.team_quali_season;
drop table if exists analysis.car_quali_season;
drop table if exists analysis.combined_season;
