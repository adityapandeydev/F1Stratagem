-- The driver ratings in six categories (race pace, result, qualifying, racecraft, consistency, mistakes); a race ended by the
-- driver's own mistake is rated and has no finish; what a car adds to the lap scatter of its driver, by race.
drop view analysis.driver_ratings_current;
delete from analysis.outputs where kind = 'ratings.drivers';
alter table analysis.driver_ratings drop column overtaking, drop column defending, add column mistakes double precision;
create view analysis.driver_ratings_current as
select t.* from analysis.driver_ratings t join analysis.outputs o on o.id = t.output_id where o.current;

drop view analysis.driver_rating_facts_current;
alter table analysis.driver_rating_facts
    alter column finish drop not null,            -- null: his own mistake ended his race
    alter column expected_finish drop not null,
    add column start_places double precision,     -- places better (+) than usual at the start, among the cars on the same kind of tyre
    add column restart_places double precision,   -- the same over all restarts
    add column allowed_scatter_s double precision; -- scatter_s as it would be in the middle car; field_scatter_s is the race's middle one of these
create view analysis.driver_rating_facts_current as
select t.* from analysis.driver_rating_facts t join analysis.outputs o on o.id = t.output_id where o.current;

create table analysis.car_scatter (
    output_id bigint not null references analysis.outputs(id) on delete cascade,
    event_key text not null,
    season    int not null,
    driver_id text not null,
    factor    double precision not null           -- lap scatter / factor = the scatter as it would be in the middle car
);
create index car_scatter_output on analysis.car_scatter (output_id, season);
create view analysis.car_scatter_current as
select t.* from analysis.car_scatter t join analysis.outputs o on o.id = t.output_id where o.current;
