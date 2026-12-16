-- Each counted lap behind a driver's lap scatter (job laps.steady, races and sprints from 2018): the lap number and how far its
-- time lies from the driver's own pace (s, above nought slower), the field's effect on the lap and the run's drift taken out.
create table analysis.steady_laps (
    output_id     bigint not null references analysis.outputs(id) on delete cascade,
    session_id    text not null,
    event_key     text not null,
    season        int not null,
    session       text not null,
    driver_number text not null,
    driver_code   text not null,
    laps          int[] not null,
    off_s         double precision[] not null,
    check (cardinality(laps) = cardinality(off_s))
);
create index steady_laps_output on analysis.steady_laps (output_id);
create view analysis.steady_laps_current as
select t.* from analysis.steady_laps t join analysis.outputs o on o.id = t.output_id where o.current;
