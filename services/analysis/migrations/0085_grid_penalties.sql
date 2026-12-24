-- Every grid penalty of a race or sprint from 2018, whose it was and why (job results.grid_penalties).
create table analysis.grid_penalties (
    output_id     bigint not null references analysis.outputs(id) on delete cascade,
    event_key     text not null,
    season        int not null,
    round         int not null,
    session       text not null,          -- 'race' or 'sprint': where it was served
    driver_id     text not null,
    team_id       text not null,
    car_number    text not null,
    places        int,                    -- a drop of so many places
    back_of_grid  boolean not null,
    pit_lane      boolean not null,
    whose         text not null check (whose in ('car', 'driver')),
    reason        text not null,
    source        text not null           -- the stewards' decision, or the page the 2018 ones come from
);
create index grid_penalties_output on analysis.grid_penalties (output_id);
create view analysis.grid_penalties_current as
select t.* from analysis.grid_penalties t join analysis.outputs o on o.id = t.output_id where o.current;
