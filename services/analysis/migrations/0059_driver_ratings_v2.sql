-- Ratings v2: a driver who did not finish is not rated (rated = false, status = why); a category that could not be measured
-- has no score (its weight goes to the others); each category's basis: measured, carried (a feature with no evidence) or none.
drop view analysis.driver_ratings_current;
alter table analysis.driver_ratings add column rated boolean not null default true, add column status text not null default '';
alter table analysis.driver_ratings alter column overall drop not null, alter column qualifying drop not null, alter column race_pace drop not null,
    alter column racecraft drop not null, alter column consistency drop not null, alter column result drop not null,
    alter column overtaking drop not null, alter column defending drop not null;
create view analysis.driver_ratings_current as
select t.* from analysis.driver_ratings t join analysis.outputs o on o.id = t.output_id where o.current;

drop view analysis.driver_rating_evidence_current;
alter table analysis.driver_rating_evidence alter column score drop not null, add column basis text not null default 'measured';
create view analysis.driver_rating_evidence_current as
select t.* from analysis.driver_rating_evidence t join analysis.outputs o on o.id = t.output_id where o.current;

drop view analysis.driver_rating_seasons_current;
alter table analysis.driver_rating_seasons alter column qualifying drop not null, alter column race_pace drop not null,
    alter column racecraft drop not null, alter column consistency drop not null, alter column result drop not null,
    alter column overtaking drop not null, alter column defending drop not null;
create view analysis.driver_rating_seasons_current as
select t.* from analysis.driver_rating_seasons t join analysis.outputs o on o.id = t.output_id where o.current;
