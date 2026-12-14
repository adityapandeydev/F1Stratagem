-- Ratings v13: the facts of a drive that the pages show beside its scores, and an evidence table without the columns no version
-- fills any more. The battles and the season means are no longer stored (the API works the season out with the corrections in).
drop view analysis.driver_rating_battles_current;
drop table analysis.driver_rating_battles;
drop view analysis.driver_rating_seasons_current;
drop table analysis.driver_rating_seasons;

-- basis: measured, neutral (it says nothing about the driver and counts as the average drive) or none (its weight goes to the others)
drop view analysis.driver_rating_evidence_current;
alter table analysis.driver_rating_evidence drop column m, drop column v, drop column prior_mean, drop column prior_var, drop column post_mean;
create view analysis.driver_rating_evidence_current as
select t.* from analysis.driver_rating_evidence t join analysis.outputs o on o.id = t.output_id where o.current;

create table analysis.driver_rating_facts (
    output_id       bigint not null references analysis.outputs(id) on delete cascade,
    event_key       text not null,
    driver_id       text not null,
    wet             boolean not null,
    grid            int,                       -- null: from the pit lane
    finish          int not null,              -- among the classified finishers
    finishers       int not null,
    expected_finish double precision not null, -- the usual finish of that car from that place
    pace_pct        double precision,          -- % of a lap quicker (+) than the car
    clear_laps      int,
    passes          int not null,
    passes_likely   double precision not null,
    lost            int not null,
    lost_likely     double precision not null,
    pressed_laps    int not null,              -- laps with a car within a second behind
    scatter_s       double precision,
    field_scatter_s double precision
);
create index driver_rating_facts_output on analysis.driver_rating_facts (output_id, event_key);
create view analysis.driver_rating_facts_current as
select t.* from analysis.driver_rating_facts t join analysis.outputs o on o.id = t.output_id where o.current;
