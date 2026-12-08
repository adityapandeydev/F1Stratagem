-- Every pit stop of every race and sprint from 2018: time in the pit lane and time the stop cost against the field.
create table analysis.pit_stops (
    output_id     bigint not null references analysis.outputs(id) on delete cascade,
    session_id    text not null,
    event_key     text not null,
    season        int not null,
    round         int not null,
    session       text not null check (session in ('race', 'sprint')),
    driver_number text not null,
    driver_code   text not null,
    driver_id     text,
    team_name     text not null,
    team_id       text,
    stop          int not null,
    -- the in-lap
    lap           int not null,
    compound_from text,
    compound_to   text,
    fresh_tyre    boolean,
    -- pit exit minus pit entry (s)
    pit_lane_s    double precision,
    -- in-lap + out-lap minus the field's two laps minus twice the driver's usual pace against the field (s)
    loss_s        double precision,
    condition     text not null check (condition in ('green', 'sc', 'vsc', 'red')),
    -- why there is no time lost
    note          text not null default ''
);
create index pit_stops_output on analysis.pit_stops (output_id);
create view analysis.pit_stops_current as
select p.* from analysis.pit_stops p join analysis.outputs o on o.id = p.output_id where o.current;
