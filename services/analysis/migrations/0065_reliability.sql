-- Every car of every Grand Prix from 1950: its engine, and whether it broke down, crashed, stopped for another reason or kept
-- running. A car that broke before the start is included (started = false); one withdrawn for any other reason is not.
create table analysis.reliability (
    output_id      bigint not null references analysis.outputs(id) on delete cascade,
    event_key      text not null,
    season         int not null,
    round          int not null,
    -- the driver at the end of the car's race (shared cars are one car), as in event_results
    driver_id      text not null,
    constructor_id text not null,
    car_number     text,
    -- as entered, and the company that built it
    engine         text not null,
    engine_id      text not null,
    engine_builder text not null,
    started        boolean not null,
    outcome        text not null check (outcome in ('ran', 'broke', 'crash', 'other', 'no_cause')),
    -- what failed, for a car that broke
    part_group     text check (part_group in ('engine', 'systems', 'drive', 'chassis', 'unnamed')),
    part           text,
    -- the cause in the source's words, for a car that stopped
    cause          text,
    check ((outcome = 'broke') = (part_group is not null)),
    check ((part_group is null) = (part is null))
);
create index reliability_output on analysis.reliability (output_id);
create view analysis.reliability_current as
select t.* from analysis.reliability t join analysis.outputs o on o.id = t.output_id where o.current;
