-- Circuits: every championship race's circuit facts and layout, and a map per layout version.
create table analysis.event_circuits (
    output_id     bigint not null references analysis.outputs(id) on delete cascade,
    event_key     text not null,
    season        int not null,
    round         int not null,
    circuit_id    text not null,
    -- from 2018 the signed-off layout version (e.g. albert_park/2022), before F1DB's layout (circuit/f1db layout id)
    layout_id     text not null,
    -- f1db, f1db+track-layouts (2018 on: layout and numbered turns from the signed-off registry), or carried
    -- (a race F1DB does not list yet: facts of the latest race on the same layout)
    facts_source  text not null,
    -- street, race (permanent) or road
    circuit_type  text not null,
    direction     text not null,
    length_km     double precision,
    turns         int,
    laps          int,
    distance_km   double precision
);
create index event_circuits_output on analysis.event_circuits (output_id);
create view analysis.event_circuits_current as
select r.* from analysis.event_circuits r join analysis.outputs o on o.id = r.output_id where o.current;

create table analysis.layout_maps (
    output_id      bigint not null references analysis.outputs(id) on delete cascade,
    layout_id      text not null,
    circuit_id     text not null,
    -- the race weekend and session whose laps drew the outline
    source_event   text not null,
    source_session text not null,
    -- degrees to turn the timing frame so the map reads as F1's official map
    rotation       double precision not null,
    length_m       double precision not null,
    -- [[x, y, speed_kph], ...] along the lap, timing-frame decimetres, every 10 m
    points         jsonb not null,
    -- [{"number": 1, "letter": "", "x": .., "y": .., "distance_m": ..}], the official numbered turns
    corners        jsonb not null,
    corners_source text not null,
    -- largest distance from a turn marker to the outline (m): the turns sit on this outline
    corner_fit_m   double precision not null
);
create index layout_maps_output on analysis.layout_maps (output_id);
create view analysis.layout_maps_current as
select r.* from analysis.layout_maps r join analysis.outputs o on o.id = r.output_id where o.current;
