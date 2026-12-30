-- What a driver of the latest season can still add to: their figure now for every record that grows race by race, and how much
-- of it they add a start. With the calendar this says when a record can fall.
create table analysis.record_chances (
    output_id   bigint not null references analysis.outputs(id) on delete cascade,
    entity_type text not null,
    record_id   text not null,
    entity_id   text not null,
    -- how it is counted: over a career, with the present team, at one circuit, in the season, in the first season, or in a row
    way         text not null check (way in ('total', 'team', 'circuit', 'season', 'first_season', 'row')),
    counted     text not null,
    -- the team, circuit or season it is counted with, at or in
    key         text,
    value       double precision not null,
    -- the average of the last 24 starts
    pace        double precision not null
);
create index record_chances_output on analysis.record_chances (output_id, entity_type);

create view analysis.record_chances_current as
select t.* from analysis.record_chances t join analysis.outputs o on o.id = t.output_id where o.current;
