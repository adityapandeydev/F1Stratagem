-- The season's corner speeds (job telemetry.corner_speeds): how much slower than the quickest every team (its quicker driver of each
-- session) and driver takes slow, medium and fast corners, at their slowest point, in dry qualifying.
create table analysis.corner_speeds (
    output_id   bigint not null references analysis.outputs(id) on delete cascade,
    season      int not null,
    who         text not null,             -- driver or team
    driver_id   text,
    driver_code text,
    team_id     text,
    team_name   text not null,
    kind        text not null,             -- slow, medium or fast
    turns       int not null,
    sessions    int not null,
    off_kmh     double precision not null,
    off_pct     double precision not null
);
create index corner_speeds_output on analysis.corner_speeds (output_id);
create view analysis.corner_speeds_current as
select t.* from analysis.corner_speeds t join analysis.outputs o on o.id = t.output_id where o.current;
