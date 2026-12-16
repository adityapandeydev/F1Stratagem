-- The stops under a safety car or a virtual safety car whose time lost says nothing about what the stop cost (job
-- pits.unpriced, races and sprints from 2018), with the reason. Every other stop's time lost stands.
create table analysis.unpriced_stops (
    output_id     bigint not null references analysis.outputs(id) on delete cascade,
    session_id    text not null,
    event_key     text not null,
    season        int not null,
    session       text not null,
    driver_number text not null,
    driver_code   text not null,
    -- the in-lap
    lap           int not null,
    reason        text not null
);
create index unpriced_stops_output on analysis.unpriced_stops (output_id);
create view analysis.unpriced_stops_current as
select t.* from analysis.unpriced_stops t join analysis.outputs o on o.id = t.output_id where o.current;
